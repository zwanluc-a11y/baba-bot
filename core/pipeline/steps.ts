import { matchChecklist } from '../checklist/match.ts'
import type { AppConfig } from '../config/schema.ts'
import { validateVisionPhotoCheck } from '../intake/validate.ts'
import { canonicalName } from '../naming/canonical.ts'
import type { ChecklistProvider } from '../ports/checklist.ts'
import type { FxProvider } from '../ports/fx.ts'
import { ExternalUnavailableError, type PriceProvider } from '../ports/prices.ts'
import { RetryLaterError, type JobQueue, type PipelineStep, type StepJob } from '../ports/queue.ts'
import type { PipelineRepo } from '../ports/repo.ts'
import type { PhotoStorage } from '../ports/storage.ts'
import { VisionError, type CardImage, type VisionProvider } from '../ports/vision.ts'
import { priceCard } from '../pricing/price-card.ts'
import { valueCard } from '../valuation/value.ts'

/**
 * Pipeline steps, one job each: extract → match → price → value.
 * Each step loads what it needs, stores its result, sets the card status and enqueues the next
 * step. External outages set status "waiting_external" (with the reason) and throw
 * RetryLaterError so the queue retries with backoff. Nothing fails silently.
 *
 * Human-in-the-loop: the pipeline never sends an offer. It ends in "in_review" (team decides) or
 * "auto_rejected" (below the threshold, only when enabled); the reject message is sent by the
 * messaging step (phase 5).
 */
export interface PipelineDeps {
  repo: PipelineRepo
  queue: JobQueue
  storage: PhotoStorage
  vision: VisionProvider
  checklist: ChecklistProvider
  prices: PriceProvider[]
  fx: FxProvider
  config: AppConfig
  configVersionId: string | null
  /** Prepare a stored photo for the vision API (resize/re-encode). */
  prepareImage: (data: Buffer, side: CardImage['side']) => Promise<CardImage>
  today: () => string
  usdToEur: number
}

export async function runStep(step: PipelineStep, job: StepJob, d: PipelineDeps): Promise<void> {
  const card = await d.repo.getCard(job.cardId)
  try {
    if (step === 'extract') return await extract(job, d)
    if (step === 'match') return await match(job, d)
    if (step === 'price') return await price(job, d)
    if (step === 'value') return await value(job, d)
  } catch (e) {
    if (e instanceof RetryLaterError) {
      await d.repo.setStatus(card.id, 'waiting_external', e.message, { attempts: (job.attempt ?? 0) + 1 })
      throw e
    }
    await d.repo.setStatus(card.id, 'error', `${step}: ${(e as Error).message}`)
    throw e
  }
}

async function extract(job: StepJob, d: PipelineDeps) {
  const card = await d.repo.getCard(job.cardId)
  await d.repo.setStatus(card.id, 'extracting')
  const order = { front: 0, back: 1, angle: 2, closeup: 3 }
  const photos = [...card.photos].sort((a, b) => order[a.side] - order[b.side])
  const images = await Promise.all(photos.map(async (p) => d.prepareImage(await d.storage.get(p.storageKey), p.side)))
  let result
  try {
    result = await d.vision.extract({ images, sellerNote: card.sellerNote ?? undefined, replayKey: card.id })
  } catch (e) {
    if (e instanceof VisionError && e.retryable) throw new RetryLaterError(`vision: ${e.message}`)
    throw e
  }
  await d.repo.recordCost(result.usage, { submissionId: card.submissionId, cardId: card.id }, d.usdToEur)
  await d.repo.saveExtraction(card.id, {
    provider: d.vision.id,
    model: result.model,
    promptVersion: result.promptVersion,
    servedByFallback: result.servedByFallback,
    fields: result.extraction,
    raw: result.raw,
  })
  const issues = validateVisionPhotoCheck(result.extraction.photo_check)
  const scope = result.extraction.scope
  if (scope.is_sticker || scope.is_match_attax_or_similar_game_card) {
    await d.repo.addFlags(card.id, ['out_of_scope'])
    await d.repo.setStatus(card.id, 'in_review', 'out of scope (sticker or game card): team decides')
    return
  }
  if (issues.length) {
    await d.repo.addFlags(card.id, issues.map((i) => `photo_${i.code}`))
    await d.repo.setStatus(card.id, 'needs_photos', issues.map((i) => i.code).join(', '))
    return
  }
  await d.queue.enqueue('match', { cardId: card.id })
}

async function match(job: StepJob, d: PipelineDeps) {
  const card = await d.repo.getCard(job.cardId)
  await d.repo.setStatus(card.id, 'matching')
  const ext = await d.repo.latestExtraction(card.id)
  const sets = await d.checklist.findSets({ category: ext.category.value ?? 'football', manufacturer: ext.manufacturer.value })
  const m = matchChecklist(ext, sets, d.config.checklist)
  const name = m.resolved ? canonicalName(m.resolved) : null
  await d.repo.saveMatch(card.id, m, name, m.resolved?.category ?? ext.category.value)
  await d.repo.addFlags(card.id, m.flags)
  if (!m.resolved) {
    await d.repo.setStatus(card.id, 'in_review', `checklist: ${m.flags.join(', ') || 'no match'}`)
    return
  }
  await d.queue.enqueue('price', { cardId: card.id })
}

async function price(job: StepJob, d: PipelineDeps) {
  const card = await d.repo.getCard(job.cardId)
  await d.repo.setStatus(card.id, 'pricing')
  const { match: m, canonicalName: name } = await d.repo.latestMatch(card.id)
  if (!m.resolved || !name) throw new Error('price step without a resolved card')
  let r
  try {
    r = await priceCard({ card: m.resolved, canonicalName: name, providers: d.prices, fx: d.fx }, d.config)
  } catch (e) {
    if (e instanceof ExternalUnavailableError) throw new RetryLaterError(`${e.provider}: ${e.message}`)
    throw e
  }
  for (const u of r.usages) await d.repo.recordCost(u, { submissionId: card.submissionId, cardId: card.id }, d.usdToEur)
  if (r.allFailed) throw new RetryLaterError(`all price sources unavailable: ${r.unavailable.map((u) => `${u.provider} (${u.message})`).join('; ')}`)
  if (r.unavailable.length) await d.repo.addFlags(card.id, r.unavailable.map((u) => `source_unavailable:${u.provider}`))
  await d.repo.saveComps(card.id, r.comps)
  await d.queue.enqueue('value', { cardId: card.id })
}

async function value(job: StepJob, d: PipelineDeps) {
  const card = await d.repo.getCard(job.cardId)
  await d.repo.setStatus(card.id, 'valuing')
  const { match: m } = await d.repo.latestMatch(card.id)
  const ext = await d.repo.latestExtraction(card.id)
  const comps = await d.repo.comps(card.id)
  const sets = await d.checklist.findSets({ category: m.resolved!.category, manufacturer: m.resolved!.manufacturer })
  const set = sets.find((s) => s.name === m.resolved!.setName && s.season === m.resolved!.season)
  const v = valueCard({ card: m.resolved!, comps, today: d.today(), releaseDate: set?.release_date ?? null, extraction: ext }, d.config)
  await d.repo.saveValuation(card.id, v, d.configVersionId)
  await d.repo.addFlags(card.id, v.flags)

  if (card.isCollection) {
    await d.repo.addFlags(card.id, ['collection'])
    await d.repo.setStatus(card.id, 'in_review', 'collection (> max cards): team handles the whole submission')
    return
  }
  // Uncertain identity never auto-rejects: a human checks first.
  if (v.zone === 'auto_reject' && m.status === 'matched') {
    await d.repo.setStatus(card.id, 'auto_rejected', `market value below €${(d.config.zones.autoRejectBelowCents / 100).toFixed(0)}`)
    await d.repo.audit({ actorUserId: null, entity: 'card', entityId: card.id, action: 'auto_reject', after: { marketValueCents: v.marketValueCents, zone: v.zone } })
    return
  }
  const reason =
    v.zone === 'closeups_first'
      ? 'value ≥ close-up threshold: ask corner/edge close-ups before review'
      : v.proposalReady
        ? 'proposal ready for review'
        : `review needed: ${v.method}${v.flags.length ? ` (${v.flags.join(', ')})` : ''}`
  await d.repo.setStatus(card.id, 'in_review', reason)
}
