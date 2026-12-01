import { readFileSync } from 'node:fs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { beforeAll, describe, expect, it } from 'vitest'
import { LocalJsonChecklistProvider } from '../adapters/checklist/local-json.ts'
import { MockFxProvider } from '../adapters/fx/mock.ts'
import { MockPriceProvider } from '../adapters/prices/mock.ts'
import { MemoryQueue } from '../adapters/queue/memory.ts'
import { LocalPhotoStorage } from '../adapters/storage/local.ts'
import { ReplayVisionProvider } from '../adapters/vision/replay.ts'
import { defaultConfig } from '../core/config/schema.ts'
import { runStep, type PipelineDeps } from '../core/pipeline/steps.ts'
import { ExternalUnavailableError } from '../core/ports/prices.ts'
import type { VisionProvider } from '../core/ports/vision.ts'
import { DrizzlePipelineRepo, type AnyDb } from '../db/pipeline-repo.ts'
import * as s from '../db/schema.ts'
import { createSubmission } from '../db/submissions.ts'

const SLUGS = [
  'dembele-chrome-sapphire-auto-orange-25',
  'giggs-topps-silky-skills-1of1',
  'gravenberch-topps-living-ucl-266-psa10',
  'mbappe-select-fifa-field-level-zebra',
  'mbappe-select-rtwc-auto-memorabilia',
  'reijnders-chrome-sapphire-black-10-psa10',
  'suarez-immaculate-autographs-10',
  'yamal-select-fifa-field-level-camo-30',
]
const CARDS = path.resolve('fixtures/cards')

let db: AnyDb
let client: PGlite
const slugOf = new Map<string, string>()

function deps(over: Partial<PipelineDeps> = {}, queue = new MemoryQueue()): PipelineDeps & { queue: MemoryQueue } {
  const replay = new ReplayVisionProvider(CARDS, 'claude-opus-5-5')
  const vision: VisionProvider = { id: 'replay', extract: (i) => replay.extract({ ...i, replayKey: slugOf.get(i.replayKey!) }) }
  return {
    repo: new DrizzlePipelineRepo(db),
    queue,
    storage: new LocalPhotoStorage(mkdtempSync(path.join(tmpdir(), 'baba-photos-'))),
    vision,
    checklist: new LocalJsonChecklistProvider(path.resolve('data/checklists')),
    prices: [new MockPriceProvider(path.resolve('fixtures/prices'), () => '2026-12-01')],
    fx: new MockFxProvider(),
    config: defaultConfig,
    configVersionId: null,
    prepareImage: async (data, side) => ({ side, mediaType: 'image/jpeg', data }),
    today: () => '2026-12-01',
    usdToEur: 0.92,
    ...over,
  } as PipelineDeps & { queue: MemoryQueue }
}

async function submit(d: PipelineDeps, slugs: string[], channelUserId = 'cli-test') {
  const r = await createSubmission(
    db,
    d.storage,
    {
      channel: 'cli',
      channelUserId,
      cards: slugs.map((slug) => ({
        photos: [
          { side: 'front' as const, data: readFileSync(path.join(CARDS, slug, 'front.jpg')) },
          { side: 'back' as const, data: readFileSync(path.join(CARDS, slug, 'back.jpg')) },
        ],
      })),
    },
    defaultConfig,
  )
  r.cardIds.forEach((id, i) => slugOf.set(id, slugs[i]!))
  return r
}

async function cardRow(id: string) {
  const [c] = await db.select().from(s.cards).where(eq(s.cards.id, id))
  return c!
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle(client, { schema: s }) as unknown as AnyDb
  await migrate(drizzle(client), { migrationsFolder: './db/migrations' })
})

describe('pipeline end-to-end (PGlite, replay vision, synthetic prices)', () => {
  it('takes all eight fixture cards from submission to their final status', async () => {
    const d = deps()
    const { cardIds } = await submit(d, SLUGS)
    for (const id of cardIds) await d.queue.enqueue('extract', { cardId: id })
    await d.queue.drain((step, job) => runStep(step, job, d))
    expect(d.queue.log.filter((l) => !l.ok)).toEqual([])

    const bySlug = Object.fromEntries(await Promise.all(cardIds.map(async (id) => [slugOf.get(id)!, await cardRow(id)] as const)))
    expect(bySlug['gravenberch-topps-living-ucl-266-psa10']!.status).toBe('auto_rejected')
    for (const slug of SLUGS.filter((x) => !x.startsWith('gravenberch'))) expect(bySlug[slug]!.status, slug).toBe('in_review')
    expect(bySlug['yamal-select-fifa-field-level-camo-30']!.statusReason).toBe('proposal ready for review')
    expect(bySlug['dembele-chrome-sapphire-auto-orange-25']!.statusReason).toMatch(/close-up/)
    expect(bySlug['giggs-topps-silky-skills-1of1']!.flags).toContain('no_data')
    expect(bySlug['suarez-immaculate-autographs-10']!.flags).toContain('indicative_value')
    expect(bySlug['reijnders-chrome-sapphire-black-10-psa10']!.canonicalName).toBe(
      '2024-25 Topps Chrome Sapphire UEFA Club Competitions #139 Tijjani Reijnders Black Sapphire /10 PSA 10',
    )

    // Everything is stored for the dashboard and the audit trail
    const yamal = bySlug['yamal-select-fifa-field-level-camo-30']!
    const [v] = await db.select().from(s.valuations).where(eq(s.valuations.id, yamal.currentValuationId!))
    expect(v).toMatchObject({ method: 'median_exact', zone: 'normal', gradingCandidate: true })
    expect((await db.select().from(s.comps).where(eq(s.comps.cardId, yamal.id))).length).toBeGreaterThan(0)
    expect((await db.select().from(s.apiCosts).where(eq(s.apiCosts.cardId, yamal.id))).length).toBeGreaterThan(0)
    const audits = await db.select().from(s.auditLog).where(eq(s.auditLog.action, 'auto_reject'))
    expect(audits).toHaveLength(1)
  })

  it('price source outage → waiting_external with reason, job retried later (not silent)', async () => {
    const d = deps({ prices: [new MockPriceProvider(path.resolve('fixtures/prices'), () => '2026-12-01', new ExternalUnavailableError('mock', 'HTTP 503'))] })
    const { cardIds } = await submit(d, ['yamal-select-fifa-field-level-camo-30'], 'cli-outage')
    await d.queue.enqueue('extract', { cardId: cardIds[0]! })
    await d.queue.drain((step, job) => runStep(step, job, d))
    const c = await cardRow(cardIds[0]!)
    expect(c.status).toBe('waiting_external')
    expect(c.statusReason).toMatch(/all price sources unavailable: mock \(HTTP 503\)/)
    expect(d.queue.log.at(-1)).toMatchObject({ step: 'price', ok: false })
  })

  it('unreadable photos → needs_photos, pipeline stops for that card', async () => {
    const replay = new ReplayVisionProvider(CARDS, 'claude-opus-5-5')
    const vision: VisionProvider = {
      id: 'replay',
      extract: async (i) => {
        const r = await replay.extract({ ...i, replayKey: slugOf.get(i.replayKey!) })
        return { ...r, extraction: { ...r.extraction, photo_check: { ...r.extraction.photo_check, readable: false, issues: ['back blurry'] } } }
      },
    }
    const d = deps({ vision })
    const { cardIds } = await submit(d, ['yamal-select-fifa-field-level-camo-30'], 'cli-blurry')
    await d.queue.enqueue('extract', { cardId: cardIds[0]! })
    await d.queue.drain((step, job) => runStep(step, job, d))
    const c = await cardRow(cardIds[0]!)
    expect(c.status).toBe('needs_photos')
    expect(c.flags).toContain('photo_unreadable')
    expect(d.queue.log.map((l) => l.step)).toEqual(['extract'])
  })

  it('more than the max cards → collection: never an automatic outcome', async () => {
    const d = deps({ config: { ...defaultConfig, submission: { maxCardsForAutoOffer: 1 } } })
    const { cardIds, isCollection } = await submit(d, ['gravenberch-topps-living-ucl-266-psa10', 'yamal-select-fifa-field-level-camo-30'], 'cli-collection')
    expect(isCollection).toBe(false) // createSubmission used defaultConfig (10)
    await db.update(s.submissions).set({ isCollection: true }).where(eq(s.submissions.id, (await cardRow(cardIds[0]!)).submissionId))
    for (const id of cardIds) await d.queue.enqueue('extract', { cardId: id })
    await d.queue.drain((step, job) => runStep(step, job, d))
    for (const id of cardIds) {
      const c = await cardRow(id)
      expect(c.status).toBe('in_review') // even the sub-€40 card is not auto-rejected
      expect(c.flags).toContain('collection')
    }
  })
})
