/**
 * Eval: run extraction on fixtures/cards/* and report per-field accuracy.
 *
 *   pnpm eval                      # replay recorded responses (free)
 *   pnpm eval --live               # call the Claude API (costs money, needs ANTHROPIC_API_KEY)
 *   pnpm eval --live --model claude-sonnet-5-5 --effort medium
 *   pnpm eval --only lamine-yamal-gold
 *
 * Results are written to eval-results/ so runs can be compared over time.
 */
import 'dotenv/config'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { loadCardDir, visionSide } from '../adapters/image/load-card-dir.ts'
import { measureImage, prepareForVision } from '../adapters/image/sharp-image.ts'
import { createVisionProvider, visionEnvFromProcess, type VisionEnv } from '../adapters/vision/index.ts'
import { saveRecording } from '../adapters/vision/replay.ts'
import { defaultConfig } from '../core/config/schema.ts'
import {
  calibration,
  expectedSchema,
  scoreExtraction,
  summarize,
  type FieldScore,
} from '../core/eval/score.ts'
import { LocalJsonChecklistProvider } from '../adapters/checklist/local-json.ts'
import { matchChecklist } from '../core/checklist/match.ts'
import { IDENTITY_CHECKS, scoreIdentity, type IdentityScore } from '../core/eval/identity-score.ts'
import { canonicalName } from '../core/naming/canonical.ts'
import { PROMPT_VERSION } from '../core/extraction/prompt.ts'
import { validateCardPhotos, validateVisionPhotoCheck } from '../core/intake/validate.ts'
import { VisionError } from '../core/ports/vision.ts'

const CARDS_DIR = path.resolve('fixtures/cards')
const RESULTS_DIR = path.resolve('eval-results')

const { values: args } = parseArgs({
  options: {
    live: { type: 'boolean', default: false },
    model: { type: 'string' },
    effort: { type: 'string' },
    only: { type: 'string' },
    'max-cost-eur': { type: 'string' },
    'confident-threshold': { type: 'string', default: '0.8' },
    checklists: { type: 'string', default: 'data/checklists' },
  },
})

const env = visionEnvFromProcess({
  provider: args.live ? 'anthropic' : 'replay',
  ...(args.model ? { model: args.model } : {}),
  ...(args.effort ? { effort: args.effort as VisionEnv['effort'] } : {}),
})
const usdToEur = Number(process.env.COST_USD_TO_EUR ?? 0.92)
const maxCostEur = Number(args['max-cost-eur'] ?? process.env.EVAL_MAX_COST_EUR ?? 5)
const confidentThreshold = Number(args['confident-threshold'])

const slugs = existsSync(CARDS_DIR)
  ? readdirSync(CARDS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
      .map((d) => d.name)
      .filter((s) => !args.only || s === args.only)
      .sort()
  : []

if (slugs.length === 0) {
  console.log('No fixture cards found in fixtures/cards/ (see fixtures/cards/README.md).')
  process.exit(0)
}

console.log(
  `Eval: ${slugs.length} card(s) | mode=${env.provider} model=${env.model} effort=${env.effort} prompt=${PROMPT_VERSION}` +
    (args.live ? ` | max cost €${maxCostEur.toFixed(2)}` : ''),
)

const provider = createVisionProvider(env, CARDS_DIR)
const allScores: (FieldScore & { slug: string })[] = []
const allIdentity: (IdentityScore & { slug: string })[] = []
const checklist = new LocalJsonChecklistProvider(path.resolve(args.checklists!))
const perCard: Record<string, unknown>[] = []
let totalCostEur = 0
let totalMs = 0

for (const slug of slugs) {
  const dir = path.join(CARDS_DIR, slug)
  const expFile = path.join(dir, 'expected.json')
  if (!existsSync(expFile)) {
    console.log(`- ${slug}: SKIP (no expected.json)`)
    continue
  }
  const expected = expectedSchema.safeParse(JSON.parse(readFileSync(expFile, 'utf8')))
  if (!expected.success) {
    console.log(`- ${slug}: SKIP (invalid expected.json: ${expected.error.issues[0]?.message})`)
    continue
  }

  const photos = loadCardDir(dir)
  const metrics = await Promise.all(photos.map((p) => measureImage(p.data)))
  const intakeIssues = validateCardPhotos(
    photos.map((p, i) => ({ name: p.name, side: p.side, metrics: metrics[i]! })),
    defaultConfig.intake,
  )
  if (intakeIssues.some((i) => i.code === 'missing_front' || i.code === 'missing_back')) {
    console.log(`- ${slug}: SKIP (${intakeIssues.map((i) => i.code).join(', ')})`)
    continue
  }

  if (args.live && totalCostEur >= maxCostEur) {
    console.log(`- ${slug}: SKIP (cost limit €${maxCostEur} reached)`)
    continue
  }

  try {
    const images = await Promise.all(photos.map((p) => prepareForVision(p.data, visionSide(p.side))))
    const noteFile = path.join(dir, 'seller_note.txt')
    const sellerNote = existsSync(noteFile) ? readFileSync(noteFile, 'utf8') : undefined
    const result = await provider.extract({ images, replayKey: slug, sellerNote })
    if (args.live) saveRecording(CARDS_DIR, slug, result)
    const costEur = result.usage.costUsd * usdToEur
    totalCostEur += args.live ? costEur : 0
    totalMs += result.usage.durationMs

    const scores = scoreExtraction(expected.data, result.extraction)
    allScores.push(...scores.map((s) => ({ ...s, slug })))
    const scored = scores.filter((s) => s.outcome !== 'skipped')
    const correct = scored.filter((s) => s.outcome === 'correct').length
    const photoIssues = validateVisionPhotoCheck(result.extraction.photo_check)
    console.log(
      `- ${slug}: ${correct}/${scored.length} correct` +
        (result.servedByFallback ? ' [fallback model]' : '') +
        (intakeIssues.length + photoIssues.length
          ? ` | intake: ${[...intakeIssues, ...photoIssues].map((i) => i.code).join(', ')}`
          : '') +
        (args.live ? ` | €${costEur.toFixed(3)} ${(result.usage.durationMs / 1000).toFixed(1)}s` : ''),
    )
    for (const s of scores.filter((s) => s.outcome === 'wrong' || s.outcome === 'abstained')) {
      console.log(
        `    ${s.outcome.padEnd(9)} ${s.field.padEnd(18)} expected=${JSON.stringify(s.expected)} got=${JSON.stringify(s.predicted)} (conf ${s.confidence.toFixed(2)})`,
      )
    }
    // Phase 2: checklist match + canonical name
    const sets = await checklist.findSets({ category: result.extraction.category.value ?? 'football', manufacturer: result.extraction.manufacturer.value })
    const match = matchChecklist(result.extraction, sets, defaultConfig.checklist)
    const canonical = match.resolved ? canonicalName(match.resolved) : null
    const identity = scoreIdentity(expected.data, match, canonical)
    allIdentity.push(...identity.map((s) => ({ ...s, slug })))
    console.log(
      `    → ${match.status}${canonical ? `: ${canonical}` : ''}` +
        (match.flags.length ? ` [${match.flags.join(', ')}]` : '') +
        (match.photoRequests.length ? ` photo: ${match.photoRequests.join(', ')}` : ''),
    )
    for (const s of identity.filter((s) => s.outcome === 'wrong')) {
      console.log(`    ✗ ${s.check.padEnd(15)} expected=${JSON.stringify(s.expected)} got=${JSON.stringify(s.got)}`)
    }
    perCard.push({
      slug,
      match: { status: match.status, flags: match.flags, photoRequests: match.photoRequests, candidates: match.candidates, corrections: match.corrections, confidence: match.confidence },
      canonical,
      identity,
      model: result.model,
      servedByFallback: result.servedByFallback,
      costEur,
      durationMs: result.usage.durationMs,
      intakeIssues: [...intakeIssues, ...photoIssues],
      metrics: photos.map((p, i) => ({ name: p.name, ...metrics[i] })),
      scores,
    })
  } catch (err) {
    if (err instanceof VisionError) {
      console.log(`- ${slug}: ERROR ${err.kind}: ${err.message}`)
      perCard.push({ slug, error: { kind: err.kind, message: err.message } })
      if (err.kind === 'invalid_request' || err.kind === 'config') {
        // Same request shape for every card: stop instead of failing N times.
        console.log('  Stopping: this error will repeat for every card. Fix the request/config first.')
        process.exitCode = 1
        break
      }
      continue
    }
    throw err
  }
}

const summary = summarize(allScores, confidentThreshold)
const calib = calibration(allScores)
const pct = (x: number) => (Number.isNaN(x) ? '   -' : `${(x * 100).toFixed(0).padStart(3)}%`)

console.log('\nPer field:')
console.log('  field              acc   correct wrong abstain confident-wrong')
for (const s of summary) {
  console.log(
    `  ${s.field.padEnd(18)} ${pct(s.accuracy)}  ${String(s.correct).padStart(7)} ${String(s.wrong).padStart(5)} ${String(s.abstained).padStart(7)} ${String(s.confidentWrong).padStart(15)}`,
  )
}
const answered = allScores.filter((s) => s.outcome !== 'skipped')
const overall = answered.length ? answered.filter((s) => s.outcome === 'correct').length / answered.length : NaN
console.log(`\nOverall field accuracy: ${pct(overall)} over ${answered.length} scored fields`)
console.log('Calibration (answered fields):')
for (const b of calib) console.log(`  conf ${b.range[0].toFixed(2)}–${b.range[1].toFixed(2)}: n=${String(b.count).padStart(3)} acc ${pct(b.accuracy)}`)
console.log('\nAfter checklist match:')
for (const c of IDENTITY_CHECKS) {
  const rows = allIdentity.filter((r) => r.check === c && r.outcome !== 'skipped')
  const ok = rows.filter((r) => r.outcome === 'correct').length
  console.log(`  ${c.padEnd(15)} ${pct(rows.length ? ok / rows.length : NaN)}  (${ok}/${rows.length})`)
}
if (args.live) console.log(`Cost: €${totalCostEur.toFixed(3)} | total time ${(totalMs / 1000).toFixed(1)}s`)

mkdirSync(RESULTS_DIR, { recursive: true })
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const out = path.join(RESULTS_DIR, `${stamp}__${env.model}__${PROMPT_VERSION}__${env.provider}.json`)
writeFileSync(
  out,
  JSON.stringify(
    { stamp, env, promptVersion: PROMPT_VERSION, overall, summary, calibration: calib, identity: IDENTITY_CHECKS.map((c) => { const rows = allIdentity.filter((r) => r.check === c && r.outcome !== 'skipped'); return { check: c, scored: rows.length, correct: rows.filter((r) => r.outcome === 'correct').length } }), totalCostEur, perCard },
    null,
    2,
  ) + '\n',
)
console.log(`\nWrote ${path.relative(process.cwd(), out)}`)
