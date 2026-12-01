import type { Currency } from './prices.ts'

export interface FxRate {
  /** 1 unit of `from` = rate units of `to`. */
  rate: number
  from: Currency
  to: Currency
  /** Date the rate was published for (may be earlier than requested: weekends/holidays). */
  date: string
  source: string
}

export interface FxProvider {
  readonly id: string
  rate(date: string, from: Currency, to: Currency): Promise<FxRate>
}
