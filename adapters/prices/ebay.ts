import type { ResolvedCard } from '../../core/checklist/match.ts'
import { cached, MemoryCacheStore, RateLimiter, type CacheStore } from '../../core/infra/external.ts'
import { ExternalUnavailableError, type Comp, type CompQuery, type Currency, type PriceProvider } from '../../core/ports/prices.ts'
import { classifyListing, listingQuery } from '../../core/pricing/title-match.ts'

/**
 * eBay sold items via the Marketplace Insights API (limited-release API: eBay must grant access).
 * Auth: OAuth client-credentials with the buy.marketplace.insights scope; token cached until expiry.
 * Each sold item is classified from its title (core/pricing/title-match.ts) into exact /
 * adjacent_parallel / same_player; unrelated listings (lots, reprints, other players) are dropped.
 *
 * Free of charge, but rate limited by eBay: we cache results 24 h and throttle requests.
 * NOTE: endpoint and field names follow eBay's published API as known at build time; verify with
 * `pnpm ebay:probe` once access is granted.
 */
export interface EbayOptions {
  clientId: string
  clientSecret: string
  /** Marketplaces to search; sports cards trade mostly on EBAY_US, Dutch buyers also on EBAY_GB/EBAY_DE. */
  marketplaces?: string[]
  /** eBay category "Sports Trading Card Singles". */
  categoryId?: string
  fetch?: typeof fetch
  cache?: CacheStore
  cacheTtlMs?: number
  limiter?: RateLimiter
  baseUrl?: string
}

const SCOPE = 'https://api.ebay.com/oauth/api_scope/buy.marketplace.insights'

interface ItemSale {
  itemId?: string
  title?: string
  lastSoldDate?: string
  lastSoldPrice?: { value?: string; currency?: string }
  itemWebUrl?: string
  condition?: string
}

export class EbaySoldProvider implements PriceProvider {
  readonly id = 'ebay'
  private token: { value: string; exp: number } | null = null
  private f: typeof fetch
  private base: string
  private cache: CacheStore
  private limiter: RateLimiter

  constructor(private o: EbayOptions) {
    if (!o.clientId || !o.clientSecret) throw new Error('eBay: EBAY_CLIENT_ID and EBAY_CLIENT_SECRET are required')
    this.f = o.fetch ?? fetch
    this.base = o.baseUrl ?? 'https://api.ebay.com'
    this.cache = o.cache ?? new MemoryCacheStore()
    this.limiter = o.limiter ?? new RateLimiter(60, 5)
  }

  private async getToken(): Promise<string> {
    if (this.token && this.token.exp > Date.now() + 60_000) return this.token.value
    const basic = Buffer.from(`${this.o.clientId}:${this.o.clientSecret}`).toString('base64')
    let res: Response
    try {
      res = await this.f(`${this.base}/identity/v1/oauth2/token`, {
        method: 'POST',
        headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'client_credentials', scope: SCOPE }).toString(),
      })
    } catch (e) {
      throw new ExternalUnavailableError(this.id, `token request failed: ${(e as Error).message}`)
    }
    if (res.status === 400 || res.status === 401) {
      const body = await res.text()
      // invalid_scope = Marketplace Insights access not (yet) granted for this keyset
      throw new Error(`eBay rejected the credentials/scope (${res.status}): ${body.slice(0, 200)}`)
    }
    if (!res.ok) throw new ExternalUnavailableError(this.id, `token HTTP ${res.status}`)
    const j = (await res.json()) as { access_token: string; expires_in: number }
    this.token = { value: j.access_token, exp: Date.now() + j.expires_in * 1000 }
    return j.access_token
  }

  /** Raw search, exposed for the probe script. */
  async searchSold(q: string, marketplace: string): Promise<ItemSale[]> {
    const { value } = await cached(this.cache, `ebay:${marketplace}`, q, this.o.cacheTtlMs ?? 24 * 3600_000, async () => {
      await this.limiter.take()
      const token = await this.getToken()
      const url = new URL(`${this.base}/buy/marketplace_insights/v1_beta/item_sales/search`)
      url.searchParams.set('q', q)
      url.searchParams.set('category_ids', this.o.categoryId ?? '261328')
      url.searchParams.set('limit', '100')
      let res: Response
      try {
        res = await this.f(url, { headers: { authorization: `Bearer ${token}`, 'x-ebay-c-marketplace-id': marketplace } })
      } catch (e) {
        throw new ExternalUnavailableError(this.id, `search failed: ${(e as Error).message}`)
      }
      if (res.status === 429) throw new ExternalUnavailableError(this.id, 'rate limited by eBay (429)', Number(res.headers.get('retry-after') ?? 60) * 1000)
      if (res.status >= 500) throw new ExternalUnavailableError(this.id, `eBay HTTP ${res.status}`)
      if (res.status === 403) throw new Error(`eBay denied Marketplace Insights access (403): ${(await res.text()).slice(0, 200)}`)
      if (res.status === 204) return []
      if (!res.ok) throw new Error(`eBay search HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
      const j = (await res.json()) as { itemSales?: ItemSale[] }
      return j.itemSales ?? []
    })
    return value
  }

  async findComps(q: CompQuery) {
    const started = Date.now()
    const query = listingQuery(q.card)
    const comps: Comp[] = []
    for (const mp of this.o.marketplaces ?? ['EBAY_US']) {
      for (const s of await this.searchSold(query, mp)) {
        const c = toComp(s, q.card)
        if (c) comps.push(c)
      }
    }
    return { comps, usage: { provider: 'ebay', operation: 'item_sales_search', costUsd: 0, durationMs: Date.now() - started } }
  }
}

const CURRENCIES = new Set(['EUR', 'USD', 'GBP'])

export function toComp(s: ItemSale, card: ResolvedCard): Comp | null {
  if (!s.title || !s.lastSoldPrice?.value || !s.lastSoldDate) return null
  const currency = s.lastSoldPrice.currency ?? 'USD'
  if (!CURRENCIES.has(currency)) return null
  const cls = classifyListing(s.title, card)
  if (!cls.relation) return null
  return {
    source: 'ebay',
    relation: cls.relation,
    title: s.title,
    soldAt: s.lastSoldDate.slice(0, 10),
    gradeCompany: cls.gradeCompany,
    grade: cls.grade,
    priceMinor: Math.round(Number(s.lastSoldPrice.value) * 100),
    currency: currency as Currency,
    url: s.itemWebUrl ?? null,
    printRun: cls.printRun,
  }
}
