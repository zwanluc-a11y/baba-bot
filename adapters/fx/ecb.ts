import type { FxProvider, FxRate } from '../../core/ports/fx.ts'
import { ExternalUnavailableError, type Currency } from '../../core/ports/prices.ts'

/**
 * ECB euro reference rates (free, no key): https://www.ecb.europa.eu/stats/eurofxref/
 * The 90-day history covers our comp window. ECB publishes "1 EUR = x USD"; we need USD→EUR = 1/x.
 * Weekends/holidays have no rate: we use the closest earlier publication date.
 * One download per day (in-memory cache); network errors become ExternalUnavailableError.
 */
const URL_90D = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml'

export function parseEcbXml(xml: string): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>()
  for (const day of xml.matchAll(/<Cube time=['"](\d{4}-\d{2}-\d{2})['"]>([\s\S]*?)<\/Cube>/g)) {
    const rates = new Map<string, number>()
    for (const r of day[2]!.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g)) rates.set(r[1]!, Number(r[2]))
    out.set(day[1]!, rates)
  }
  return out
}

export class EcbFxProvider implements FxProvider {
  readonly id = 'ecb'
  private data: { fetchedOn: string; days: Map<string, Map<string, number>> } | null = null
  constructor(private fetchFn: typeof fetch = fetch, private today: () => string = () => new Date().toISOString().slice(0, 10)) {}

  private async load() {
    if (this.data && this.data.fetchedOn === this.today()) return this.data.days
    let res: Response
    try {
      res = await this.fetchFn(URL_90D)
    } catch (e) {
      throw new ExternalUnavailableError(this.id, `ECB unreachable: ${(e as Error).message}`)
    }
    if (!res.ok) throw new ExternalUnavailableError(this.id, `ECB returned ${res.status}`)
    const days = parseEcbXml(await res.text())
    if (!days.size) throw new ExternalUnavailableError(this.id, 'ECB response had no rates')
    this.data = { fetchedOn: this.today(), days }
    return days
  }

  async rate(date: string, from: Currency, to: Currency): Promise<FxRate> {
    if (to !== 'EUR') throw new Error('EcbFxProvider only converts to EUR')
    if (from === 'EUR') return { rate: 1, from, to, date, source: this.id }
    const days = await this.load()
    const dates = [...days.keys()].sort()
    const use = dates.filter((d) => d <= date).pop() ?? dates[0]!
    const perEur = days.get(use)!.get(from)
    if (!perEur) throw new ExternalUnavailableError(this.id, `ECB has no ${from} rate for ${use}`)
    return { rate: 1 / perEur, from, to, date: use, source: this.id }
  }
}
