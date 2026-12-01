import type { FxProvider, FxRate } from '../../core/ports/fx.ts'
import type { Currency } from '../../core/ports/prices.ts'

/** Fixed rates for tests and local runs (not today's market rates). */
export class MockFxProvider implements FxProvider {
  readonly id = 'mock-fx'
  constructor(private toEur: Partial<Record<Currency, number>> = { EUR: 1, USD: 0.92, GBP: 1.17 }) {}
  async rate(date: string, from: Currency, to: Currency): Promise<FxRate> {
    if (to !== 'EUR') throw new Error('MockFxProvider only converts to EUR')
    const rate = this.toEur[from]
    if (rate === undefined) throw new Error(`No mock rate for ${from}`)
    return { rate, from, to, date, source: this.id }
  }
}
