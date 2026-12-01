import type { ResolvedCard } from '../checklist/match.ts'
import type { ApiUsage } from './vision.ts'

export type Currency = 'EUR' | 'USD' | 'GBP'
export type CompRelation = 'exact' | 'adjacent_parallel' | 'same_player'

/** One sold listing ("comp"). Prices in minor units (cents) of the source currency. */
export interface Comp {
  source: string
  relation: CompRelation
  title: string
  /** ISO date (YYYY-MM-DD) of the sale. */
  soldAt: string
  /** null = raw (ungraded). */
  gradeCompany: string | null
  grade: string | null
  priceMinor: number
  currency: Currency
  url: string | null
  /** For adjacent parallels: the print run of the sold card (null = unnumbered). */
  printRun?: number | null
  /** For adjacent parallels: the parallel name of the sold card. */
  parallel?: string | null
}

export interface CompQuery {
  canonicalName: string
  card: ResolvedCard
}

export interface PriceProvider {
  readonly id: string
  findComps(q: CompQuery): Promise<{ comps: Comp[]; usage: ApiUsage }>
}

/** External source unavailable: the card must wait in the queue with this reason, never fail silently. */
export class ExternalUnavailableError extends Error {
  constructor(
    readonly provider: string,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message)
    this.name = 'ExternalUnavailableError'
  }
}
