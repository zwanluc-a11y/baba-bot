import { describe, expect, it } from 'vitest'
import { EbaySoldProvider, toComp } from '../adapters/prices/ebay.ts'
import type { ResolvedCard } from '../core/checklist/match.ts'
import { ExternalUnavailableError } from '../core/ports/prices.ts'
import { classifyListing, listingQuery, parseGrade, parsePrintRun } from '../core/pricing/title-match.ts'

const reijnders: ResolvedCard = {
  category: 'football', manufacturer: 'Topps', season: '2024-25', setName: 'Chrome Sapphire UEFA Club Competitions', number: '139',
  player: 'Tijjani Reijnders', team: 'AC Milan', rookie: false, subset: null, parallel: 'Black Sapphire', printRun: 10, serial: '04/10',
  autograph: 'none', relic: 'none', graded: { company: 'PSA', grade: '10', cert_number: null },
}
const yamal: ResolvedCard = {
  ...reijnders, manufacturer: 'Panini', setName: 'Select FIFA', number: '221', player: 'Lamine Yamal', team: 'Spain', subset: 'Field Level',
  parallel: 'Winter Camo', printRun: 30, serial: '18/30', graded: null,
}

describe('title parsing', () => {
  it('reads grades and print runs', () => {
    expect(parseGrade('... PSA 10 GEM MT')).toEqual({ company: 'PSA', grade: '10' })
    expect(parseGrade('BGS 9.5 Gem Mint')).toEqual({ company: 'BGS', grade: '9.5' })
    expect(parseGrade('raw card')).toEqual({ company: null, grade: null })
    expect(parsePrintRun('Black 04/10 PSA 10')).toBe(10)
    expect(parsePrintRun('Gold /50')).toBe(50)
    expect(parsePrintRun('Superfractor')).toBe(1)
    expect(parsePrintRun('Black 1/1')).toBe(1)
  })
})

describe('classifyListing', () => {
  const cases: [string, ResolvedCard, string | null][] = [
    ['2024-25 Topps Chrome Sapphire UCC Tijjani Reijnders Black /10 PSA 10 #139 AC Milan', reijnders, 'exact'],
    ['2024-25 Topps Chrome Sapphire Tijjani Reijnders Black 04/10 PSA 10 🔥', reijnders, 'exact'],
    ['2024-25 Topps Chrome Sapphire Tijjani Reijnders Gold /50 PSA 10', reijnders, 'adjacent_parallel'],
    ['2024-25 Topps Chrome Sapphire Reijnders Red /5 RAW', reijnders, 'adjacent_parallel'],
    ['2024-25 Topps Chrome Sapphire Christian Pulisic Black /10 PSA 10', reijnders, null],
    ['2023-24 Topps Chrome Sapphire Tijjani Reijnders Black /10 PSA 10', reijnders, null],
    ['2024-25 Topps Chrome Sapphire Reijnders #140 Black /10', reijnders, null],
    ['LOT of 5 2024-25 Topps Chrome Sapphire Reijnders Black /10', reijnders, null],
    ['2024-25 Panini Select FIFA Field Level Lamine Yamal Winter Camo 12/30 #221 Spain', yamal, 'exact'],
    ['2024-25 Panini Select FIFA Lamine Yamal Field Level Zebra SSP', yamal, 'adjacent_parallel'],
    ['2024-25 Panini Prizm Lamine Yamal Silver', yamal, null],
  ]
  it.each(cases)('%s', (title, card, expected) => {
    expect(classifyListing(title, card).relation).toBe(expected)
  })

  it('reports the grade so valuation can filter on it', () => {
    const c = classifyListing('2024-25 Topps Chrome Sapphire Tijjani Reijnders Black /10 BGS 9.5', reijnders)
    expect(c).toMatchObject({ relation: 'exact', gradeCompany: 'BGS', grade: '9.5' })
  })
})

describe('listingQuery', () => {
  it('builds a focused search query', () => {
    expect(listingQuery(reijnders)).toBe('2024-25 Topps Chrome Sapphire Tijjani Reijnders #139 Black Sapphire /10 PSA 10')
  })
})

describe('EbaySoldProvider (mocked HTTP)', () => {
  function fakeEbay(handler: (url: string, init?: RequestInit) => Response) {
    const calls: string[] = []
    const f = (async (u: string | URL | Request, init?: RequestInit) => {
      calls.push(String(u))
      return handler(String(u), init)
    }) as typeof fetch
    return { f, calls }
  }
  const tokenOk = () => new Response(JSON.stringify({ access_token: 'tok', expires_in: 7200 }), { status: 200 })

  it('gets a token once, searches, and keeps only listings of this card', async () => {
    const { f, calls } = fakeEbay((url) => {
      if (url.includes('/oauth2/token')) return tokenOk()
      return new Response(
        JSON.stringify({
          itemSales: [
            { title: '2024-25 Topps Chrome Sapphire Tijjani Reijnders Black /10 PSA 10', lastSoldDate: '2026-11-20T10:00:00.000Z', lastSoldPrice: { value: '210.00', currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/1' },
            { title: '2024-25 Topps Chrome Sapphire Tijjani Reijnders Gold /50', lastSoldDate: '2026-11-18T10:00:00.000Z', lastSoldPrice: { value: '60.00', currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/2' },
            { title: 'Pulisic Black /10', lastSoldDate: '2026-11-18T10:00:00.000Z', lastSoldPrice: { value: '90.00', currency: 'USD' } },
          ],
        }),
        { status: 200 },
      )
    })
    const p = new EbaySoldProvider({ clientId: 'id', clientSecret: 'secret', fetch: f })
    const r = await p.findComps({ canonicalName: 'x', card: reijnders })
    await p.findComps({ canonicalName: 'x', card: reijnders }) // cached
    expect(r.comps.map((c) => c.relation)).toEqual(['exact', 'adjacent_parallel'])
    expect(r.comps[0]).toMatchObject({ source: 'ebay', soldAt: '2026-11-20', priceMinor: 21000, currency: 'USD', gradeCompany: 'PSA', grade: '10' })
    expect(calls.filter((c) => c.includes('oauth2')).length).toBe(1)
    expect(calls.filter((c) => c.includes('item_sales')).length).toBe(1)
    expect(calls[1]).toContain('category_ids=261328')
  })

  it('429 and 5xx are outages (card waits), missing access is a clear error', async () => {
    const rate = fakeEbay((url) => (url.includes('oauth2') ? tokenOk() : new Response('', { status: 429, headers: { 'retry-after': '30' } })))
    await expect(new EbaySoldProvider({ clientId: 'i', clientSecret: 's', fetch: rate.f }).findComps({ canonicalName: 'x', card: reijnders })).rejects.toBeInstanceOf(ExternalUnavailableError)
    const scope = fakeEbay(() => new Response('{"error":"invalid_scope"}', { status: 400 }))
    await expect(new EbaySoldProvider({ clientId: 'i', clientSecret: 's', fetch: scope.f }).findComps({ canonicalName: 'x', card: reijnders })).rejects.toThrow(/rejected the credentials\/scope/)
  })

  it('requires credentials', () => {
    expect(() => new EbaySoldProvider({ clientId: '', clientSecret: '' })).toThrow(/EBAY_CLIENT_ID/)
  })

  it('drops items in other currencies or without price/date', () => {
    expect(toComp({ title: 'x', lastSoldPrice: { value: '1', currency: 'JPY' }, lastSoldDate: '2026-01-01' }, reijnders)).toBeNull()
    expect(toComp({ title: 'x' }, reijnders)).toBeNull()
  })
})
