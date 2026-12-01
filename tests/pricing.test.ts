import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { EcbFxProvider, parseEcbXml } from '../adapters/fx/ecb.ts'
import { MockFxProvider } from '../adapters/fx/mock.ts'
import { MockPriceProvider } from '../adapters/prices/mock.ts'
import type { ResolvedCard } from '../core/checklist/match.ts'
import { defaultConfig } from '../core/config/schema.ts'
import { cached, MemoryCacheStore, RateLimiter } from '../core/infra/external.ts'
import { ExternalUnavailableError, type PriceProvider } from '../core/ports/prices.ts'
import { priceCard } from '../core/pricing/price-card.ts'

const card = { category: 'football' } as ResolvedCard
const ECB = `<?xml version="1.0"?><gesmes:Envelope><Cube>
<Cube time='2026-11-27'><Cube currency='USD' rate='1.0870'/><Cube currency='GBP' rate='0.8500'/></Cube>
<Cube time='2026-11-26'><Cube currency='USD' rate='1.0800'/><Cube currency='GBP' rate='0.8450'/></Cube>
</Cube></gesmes:Envelope>`

describe('ECB FX', () => {
  it('parses the XML', () => {
    const d = parseEcbXml(ECB)
    expect(d.get('2026-11-27')?.get('USD')).toBe(1.087)
  })
  it('converts USD→EUR as 1/rate and uses the last publication on weekends', async () => {
    const fx = new EcbFxProvider((async () => new Response(ECB)) as typeof fetch, () => '2026-11-29')
    const r = await fx.rate('2026-11-29', 'USD', 'EUR') // Sunday
    expect(r.date).toBe('2026-11-27')
    expect(r.rate).toBeCloseTo(1 / 1.087)
  })
  it('downloads once per day', async () => {
    let calls = 0
    const fx = new EcbFxProvider((async () => (calls++, new Response(ECB))) as typeof fetch, () => '2026-11-27')
    await fx.rate('2026-11-27', 'USD', 'EUR')
    await fx.rate('2026-11-26', 'GBP', 'EUR')
    expect(calls).toBe(1)
  })
  it('an outage is an ExternalUnavailableError, not a silent default rate', async () => {
    const fx = new EcbFxProvider((async () => { throw new Error('ENOTFOUND') }) as typeof fetch)
    await expect(fx.rate('2026-11-27', 'USD', 'EUR')).rejects.toBeInstanceOf(ExternalUnavailableError)
  })
})

describe('MockPriceProvider', () => {
  it('returns synthetic comps by canonical name with dates relative to today', async () => {
    const p = new MockPriceProvider(path.resolve('fixtures/prices'), () => '2026-12-01')
    const r = await p.findComps({ canonicalName: '2024-25 Panini Select FIFA #209 Kylian Mbappé Field Level Zebra', card })
    expect(r.comps.length).toBeGreaterThan(0)
    expect(r.comps[0]!.soldAt).toBe('2026-11-28') // days_ago 3
    expect((await p.findComps({ canonicalName: 'unknown card', card })).comps).toEqual([])
  })
})

describe('priceCard', () => {
  const comp = { source: 's', relation: 'exact' as const, title: 't', soldAt: '2026-11-20', gradeCompany: null, grade: null, priceMinor: 10000, currency: 'USD' as const, url: 'https://x/1' }
  const ok = (comps: unknown[]): PriceProvider => ({ id: 'ok', findComps: async () => ({ comps: comps as never, usage: { provider: 'ok', operation: 'q', costUsd: 0.01, durationMs: 5 } }) })
  const down: PriceProvider = { id: 'down', findComps: async () => { throw new ExternalUnavailableError('down', 'HTTP 503') } }

  it('converts to EUR with the NL correction and de-duplicates by URL', async () => {
    const r = await priceCard({ card, canonicalName: 'x', providers: [ok([comp, comp])], fx: new MockFxProvider() }, defaultConfig)
    expect(r.comps).toHaveLength(1)
    expect(r.comps[0]!.priceEurCents).toBe(Math.round(10000 * 0.92 * 0.9))
  })
  it('reports an unreachable provider and keeps the others', async () => {
    const r = await priceCard({ card, canonicalName: 'x', providers: [ok([comp]), down], fx: new MockFxProvider() }, defaultConfig)
    expect(r.comps).toHaveLength(1)
    expect(r.unavailable).toEqual([{ provider: 'down', message: 'HTTP 503', retryAfterMs: undefined }])
    expect(r.allFailed).toBe(false)
  })
  it('all providers down → allFailed (card must wait, no valuation)', async () => {
    const r = await priceCard({ card, canonicalName: 'x', providers: [down], fx: new MockFxProvider() }, defaultConfig)
    expect(r.allFailed).toBe(true)
  })
})

describe('infra', () => {
  it('cache: read-through, expires after TTL', async () => {
    let t = 0
    const store = new MemoryCacheStore(() => t)
    let calls = 0
    const fn = async () => ++calls
    expect((await cached(store, 'p', 'k', 1000, fn)).hit).toBe(false)
    expect((await cached(store, 'p', 'k', 1000, fn)).hit).toBe(true)
    t = 2000
    expect((await cached(store, 'p', 'k', 1000, fn)).value).toBe(2)
  })
  it('rate limiter waits when the bucket is empty', async () => {
    let t = 0
    const waits: number[] = []
    const rl = new RateLimiter(60, 2, () => t, async (ms) => { waits.push(ms); t += ms })
    await rl.take()
    await rl.take()
    await rl.take() // third within the same instant must wait ~1 s (60/min)
    expect(waits).toEqual([1000])
  })
})
