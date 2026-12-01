import type { MatchResult } from '../checklist/match.ts'
import type { Extraction } from '../extraction/schema.ts'
import type { ApiUsage } from './vision.ts'
import type { PricedComp, Valuation } from '../valuation/value.ts'

export type CardStatus =
  | 'received'
  | 'needs_photos'
  | 'extracting'
  | 'matching'
  | 'pricing'
  | 'valuing'
  | 'in_review'
  | 'auto_rejected'
  | 'waiting_external'
  | 'error'
  | 'approved'
  | 'rejected'
  | 'sent'

export interface CardRecord {
  id: string
  submissionId: string
  status: CardStatus
  flags: string[]
  canonicalName: string | null
  isCollection: boolean
  photos: { side: 'front' | 'back' | 'angle' | 'closeup'; storageKey: string }[]
  sellerNote: string | null
}

/** Everything the pipeline needs from storage. Implemented with Drizzle in db/pipeline-repo.ts. */
export interface PipelineRepo {
  getCard(id: string): Promise<CardRecord>
  setStatus(id: string, status: CardStatus, reason?: string | null, extra?: { attempts?: number }): Promise<void>
  addFlags(id: string, flags: string[]): Promise<void>
  saveExtraction(cardId: string, e: { provider: string; model: string; promptVersion: string; servedByFallback: boolean; fields: Extraction; raw: unknown }): Promise<void>
  latestExtraction(cardId: string): Promise<Extraction>
  saveMatch(cardId: string, m: MatchResult, canonicalName: string | null, category: string | null): Promise<void>
  latestMatch(cardId: string): Promise<{ match: MatchResult; canonicalName: string | null }>
  saveComps(cardId: string, comps: PricedComp[]): Promise<void>
  comps(cardId: string): Promise<PricedComp[]>
  saveValuation(cardId: string, v: Valuation, configVersionId: string | null): Promise<void>
  recordCost(usage: ApiUsage, ctx: { submissionId: string; cardId: string }, usdToEur: number): Promise<void>
  audit(entry: { actorUserId: string | null; entity: string; entityId: string; action: string; before?: unknown; after?: unknown; note?: string }): Promise<void>
}
