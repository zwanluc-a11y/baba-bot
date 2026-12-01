/**
 * Local test intake (CLI). Validates the photos of one or more cards and can run extraction.
 *
 *   pnpm intake ./mijn-kaart                # one card: front.jpg + back.jpg in the folder
 *   pnpm intake ./inzending                 # several cards: one subfolder per card
 *   pnpm intake ./mijn-kaart --extract      # + Claude extraction (paid API call, needs ANTHROPIC_API_KEY)
 *   pnpm intake ./mijn-kaart --extract --note "on-card auto, /25"   # with the seller's text (or seller_note.txt in the folder)
 *
 * From phase 3 this goes through the ChannelAdapter + job queue. For now it calls the steps directly.
 */
import 'dotenv/config'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { loadCardDir, visionSide } from '../adapters/image/load-card-dir.ts'
import { measureImage, prepareForVision } from '../adapters/image/sharp-image.ts'
import { AnthropicVisionProvider } from '../adapters/vision/anthropic.ts'
import { visionEnvFromProcess } from '../adapters/vision/index.ts'
import { defaultConfig } from '../core/config/schema.ts'
import { validateCardPhotos, validateVisionPhotoCheck, type IntakeIssue } from '../core/intake/validate.ts'

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: { extract: { type: 'boolean', default: false }, note: { type: 'string' } },
})

const root = positionals[0]
if (!root) {
  console.error('Usage: pnpm intake <folder> [--extract]')
  process.exit(1)
}

const subdirs = readdirSync(root).filter(
  (f) => statSync(path.join(root, f)).isDirectory() && f !== 'recordings' && !f.startsWith('_') && !f.startsWith('.'),
)
const cardDirs = subdirs.length ? subdirs.map((d) => path.join(root, d)) : [root]
const cfg = defaultConfig

if (cardDirs.length > cfg.submission.maxCardsForAutoOffer) {
  console.log(`⚠ ${cardDirs.length} cards > ${cfg.submission.maxCardsForAutoOffer}: treated as a COLLECTION (team review, no automatic offer).`)
}

const ISSUE_TEXT_NL: Record<IntakeIssue['code'], string> = {
  missing_front: 'We missen een foto van de voorkant.',
  missing_back: 'We missen een foto van de achterkant.',
  too_small: 'De foto is te klein. Kun je hem iets dichterbij of in hogere resolutie maken?',
  too_blurry: 'De foto is niet scherp genoeg. Kun je hem opnieuw maken met goed licht en een stilgehouden camera?',
  too_many_cards_in_photo: 'Er staan meerdere kaarten op één foto. Wil je per kaart een aparte foto van voor- en achterkant sturen?',
  front_back_mismatch: 'De voor- en achterkant lijken niet bij dezelfde kaart te horen.',
  unreadable: 'We kunnen niet alles goed lezen op de foto. Kun je hem opnieuw maken, scherp en zonder spiegeling?',
}

const vision = args.extract ? new AnthropicVisionProvider(visionEnvFromProcess({ provider: 'anthropic' })) : null

for (const dir of cardDirs) {
  const photos = loadCardDir(dir)
  const metrics = await Promise.all(photos.map((p) => measureImage(p.data)))
  console.log(`\n== ${path.basename(dir)} ==`)
  photos.forEach((p, i) =>
    console.log(`  ${p.name.padEnd(24)} side=${p.side.padEnd(7)} ${metrics[i]!.width}x${metrics[i]!.height} sharpness=${metrics[i]!.sharpness.toFixed(1)}`),
  )
  const issues = validateCardPhotos(
    photos.map((p, i) => ({ name: p.name, side: p.side, metrics: metrics[i]! })),
    cfg.intake,
  )
  if (issues.length) {
    console.log('  ✗ Intake issues:')
    for (const i of issues) console.log(`    - ${i.code}${i.photo ? ` (${i.photo})` : ''}${i.detail ? `: ${i.detail}` : ''}\n      → bot: "${ISSUE_TEXT_NL[i.code]}"`)
    if (issues.some((i) => i.code === 'missing_front' || i.code === 'missing_back')) continue
  } else {
    console.log('  ✓ Photos OK')
  }

  if (vision) {
    const images = await Promise.all(photos.map((p) => prepareForVision(p.data, visionSide(p.side))))
    const noteFile = path.join(dir, 'seller_note.txt')
    const sellerNote = args.note ?? (existsSync(noteFile) ? readFileSync(noteFile, 'utf8') : undefined)
    const result = await vision.extract({ images, sellerNote })
    const photoIssues = validateVisionPhotoCheck(result.extraction.photo_check)
    for (const i of photoIssues) console.log(`  ✗ ${i.code} → bot: "${ISSUE_TEXT_NL[i.code]}"`)
    console.log(JSON.stringify(result.extraction, null, 2))
    console.log(`  cost $${result.usage.costUsd.toFixed(4)} | ${(result.usage.durationMs / 1000).toFixed(1)}s | model ${result.model}`)
  }
}
