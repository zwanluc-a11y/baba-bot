import { and, desc, eq, sql } from 'drizzle-orm'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import type { MatchResult } from '../core/checklist/match.ts'
import type { Extraction } from '../core/extraction/schema.ts'
import type { CardRecord, CardStatus, PipelineRepo } from '../core/ports/repo.ts'
import type { ApiUsage } from '../core/ports/vision.ts'
import type { PricedComp, Valuation } from '../core/valuation/value.ts'
import * as s from './schema.ts'

// Works with both postgres-js (runtime) and PGlite (tests).
export type AnyDb = PgDatabase<PgQueryResultHKT, typeof s>

export class DrizzlePipelineRepo implements PipelineRepo {
  constructor(private db: AnyDb) {}

  async getCard(id: string): Promise<CardRecord> {
    const [c] = await this.db
      .select({ card: s.cards, isCollection: s.submissions.isCollection })
      .from(s.cards)
      .innerJoin(s.submissions, eq(s.cards.submissionId, s.submissions.id))
      .where(eq(s.cards.id, id))
    if (!c) throw new Error(`card ${id} not found`)
    const photos = await this.db.select().from(s.photos).where(and(eq(s.photos.cardId, id), sql`${s.photos.deletedAt} is null`))
    return {
      id: c.card.id,
      submissionId: c.card.submissionId,
      status: c.card.status as CardStatus,
      flags: c.card.flags,
      canonicalName: c.card.canonicalName,
      isCollection: c.isCollection,
      sellerNote: c.card.sellerNote,
      photos: photos.map((p) => ({ side: p.side, storageKey: p.storageKey })),
    }
  }

  async setStatus(id: string, status: CardStatus, reason: string | null = null, extra: { attempts?: number } = {}) {
    await this.db
      .update(s.cards)
      .set({ status, statusReason: reason, updatedAt: new Date(), ...(extra.attempts !== undefined ? { attempts: extra.attempts } : {}) })
      .where(eq(s.cards.id, id))
  }

  async addFlags(id: string, flags: string[]) {
    if (!flags.length) return
    const [c] = await this.db.select({ flags: s.cards.flags }).from(s.cards).where(eq(s.cards.id, id))
    await this.db.update(s.cards).set({ flags: [...new Set([...(c?.flags ?? []), ...flags])] }).where(eq(s.cards.id, id))
  }

  async saveExtraction(cardId: string, e: { provider: string; model: string; promptVersion: string; servedByFallback: boolean; fields: Extraction; raw: unknown }) {
    await this.db.insert(s.extractions).values({ cardId, ...e, raw: e.raw as object })
    await this.db.update(s.cards).set({ category: e.fields.category.value }).where(eq(s.cards.id, cardId))
  }

  async latestExtraction(cardId: string): Promise<Extraction> {
    const [e] = await this.db.select().from(s.extractions).where(eq(s.extractions.cardId, cardId)).orderBy(desc(s.extractions.createdAt)).limit(1)
    if (!e) throw new Error(`no extraction for card ${cardId}`)
    return e.fields as Extraction
  }

  async saveMatch(cardId: string, m: MatchResult, canonicalName: string | null, category: string | null) {
    await this.db.insert(s.cardMatches).values({ cardId, candidates: m as unknown as object, method: m.status, confidence: m.confidence })
    await this.db.update(s.cards).set({ canonicalName, category }).where(eq(s.cards.id, cardId))
  }

  async latestMatch(cardId: string) {
    const [m] = await this.db.select().from(s.cardMatches).where(eq(s.cardMatches.cardId, cardId)).orderBy(desc(s.cardMatches.createdAt)).limit(1)
    if (!m) throw new Error(`no match for card ${cardId}`)
    const [c] = await this.db.select({ name: s.cards.canonicalName }).from(s.cards).where(eq(s.cards.id, cardId))
    return { match: m.candidates as unknown as MatchResult, canonicalName: c?.name ?? null }
  }

  async saveComps(cardId: string, comps: PricedComp[]) {
    await this.db.delete(s.comps).where(eq(s.comps.cardId, cardId)) // replace on re-pricing
    if (!comps.length) return
    await this.db.insert(s.comps).values(
      comps.map((c) => ({
        cardId,
        source: c.source,
        relation: c.relation,
        title: c.title,
        soldAt: c.soldAt,
        gradeCompany: c.gradeCompany,
        grade: c.grade,
        priceMinor: c.priceMinor,
        currency: c.currency,
        priceEurCents: c.priceEurCents,
        fxRate: c.fxRate * c.correction,
        url: c.url,
      })),
    )
  }

  async comps(cardId: string): Promise<PricedComp[]> {
    const rows = await this.db.select().from(s.comps).where(eq(s.comps.cardId, cardId))
    return rows.map((r) => ({
      source: r.source,
      relation: r.relation,
      title: r.title,
      soldAt: r.soldAt ?? '',
      gradeCompany: r.gradeCompany,
      grade: r.grade,
      priceMinor: r.priceMinor,
      currency: r.currency as PricedComp['currency'],
      url: r.url,
      priceEurCents: r.priceEurCents,
      fxRate: r.fxRate,
      correction: 1,
    }))
  }

  async saveValuation(cardId: string, v: Valuation, configVersionId: string | null) {
    const [row] = await this.db
      .insert(s.valuations)
      .values({
        cardId,
        marketValueCents: v.marketValueCents,
        method: v.method,
        compCount: v.usedComps.length,
        zone: v.zone,
        offerPct: v.offerPct,
        offerCents: v.offerCents,
        gradingCandidate: v.gradingCandidate !== null,
        flags: v.flags,
        details: v as unknown as object,
        configVersionId,
      })
      .returning({ id: s.valuations.id })
    await this.db.update(s.cards).set({ currentValuationId: row!.id }).where(eq(s.cards.id, cardId))
  }

  async recordCost(u: ApiUsage, ctx: { submissionId: string; cardId: string }, usdToEur: number) {
    await this.db.insert(s.apiCosts).values({
      submissionId: ctx.submissionId,
      cardId: ctx.cardId,
      provider: u.provider,
      operation: u.operation,
      model: u.model ?? null,
      inputTokens: u.inputTokens ?? null,
      outputTokens: u.outputTokens ?? null,
      costUsd: Number.isFinite(u.costUsd) ? u.costUsd : null,
      costEurCents: Number.isFinite(u.costUsd) ? u.costUsd * usdToEur * 100 : 0,
      durationMs: u.durationMs,
    })
  }

  async audit(e: { actorUserId: string | null; entity: string; entityId: string; action: string; before?: unknown; after?: unknown; note?: string }) {
    await this.db.insert(s.auditLog).values({ ...e, before: (e.before ?? null) as object, after: (e.after ?? null) as object, note: e.note ?? null })
  }
}
