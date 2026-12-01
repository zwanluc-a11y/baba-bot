import type { ResolvedCard } from '../checklist/match.ts'
import type { AppConfig } from '../config/schema.ts'
import type { FxProvider } from '../ports/fx.ts'
import { ExternalUnavailableError, type Comp, type PriceProvider } from '../ports/prices.ts'
import type { ApiUsage } from '../ports/vision.ts'
import { toEurCents, type PricedComp } from '../valuation/value.ts'

export interface PricingResult {
  comps: PricedComp[]
  /** Providers that could not be reached: the card waits in the queue (status waiting_external). */
  unavailable: { provider: string; message: string; retryAfterMs?: number }[]
  usages: ApiUsage[]
  /** true when every provider failed: no valuation may be made. */
  allFailed: boolean
}

/** Ask every price provider, convert to EUR, de-duplicate. Outages are reported, never swallowed. */
export async function priceCard(
  args: { card: ResolvedCard; canonicalName: string; providers: PriceProvider[]; fx: FxProvider },
  cfg: AppConfig,
): Promise<PricingResult> {
  const unavailable: PricingResult['unavailable'] = []
  const usages: ApiUsage[] = []
  const raw: Comp[] = []
  for (const p of args.providers) {
    try {
      const r = await p.findComps({ canonicalName: args.canonicalName, card: args.card })
      raw.push(...r.comps)
      usages.push(r.usage)
    } catch (e) {
      if (e instanceof ExternalUnavailableError) unavailable.push({ provider: e.provider, message: e.message, retryAfterMs: e.retryAfterMs })
      else throw e
    }
  }
  const seen = new Set<string>()
  const unique = raw.filter((c) => {
    const k = c.url ?? `${c.source}|${c.title}|${c.soldAt}|${c.priceMinor}|${c.currency}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  const comps: PricedComp[] = []
  for (const c of unique) {
    const rate = await args.fx.rate(c.soldAt, c.currency, 'EUR') // FX outage propagates: card waits
    comps.push({ ...c, ...toEurCents(c, rate.rate, cfg.fx) })
  }
  return { comps, unavailable, usages, allFailed: args.providers.length > 0 && unavailable.length === args.providers.length }
}
