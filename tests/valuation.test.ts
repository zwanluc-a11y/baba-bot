import { describe, expect, it } from 'vitest'
import type { ResolvedCard } from '../core/checklist/match.ts'
import { appConfigSchema, defaultConfig, type AppConfig } from '../core/config/schema.ts'
import type { Comp } from '../core/ports/prices.ts'
import { median, offerPctFor, roundOffer, toEurCents, valueCard, zoneFor, type PricedComp } from '../core/valuation/value.ts'
import { makeExtraction } from './helpers.ts'

const cfg = defaultConfig
const TODAY = '2026-12-01'
const card: ResolvedCard = {
  category: 'football', manufacturer: 'Topps', season: '2025-26', setName: 'Chrome UEFA Club Competitions', number: '64', player: 'Lamine Yamal',
  team: 'FC Barcelona', rookie: false, subset: null, parallel: 'Gold Refractor', printRun: 50, serial: '23/50', autograph: 'none', relic: 'none', graded: null,
}
let n = 0
const comp = (eur: number, over: Partial<PricedComp> = {}): PricedComp => ({
  source: 'mock', relation: 'exact', title: `comp ${++n}`, soldAt: '2026-11-20', gradeCompany: null, grade: null,
  priceMinor: eur * 100, currency: 'EUR', url: null, priceEurCents: eur * 100, fxRate: 1, correction: 1, ...over,
})
const exact = (...eur: number[]) => eur.map((e) => comp(e))

describe('helpers', () => {
  it('median handles odd, even and empty', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([1, 2, 3, 4])).toBe(3) // (2+3)/2 = 2.5 → rounded
    expect(median([])).toBeNull()
  })
  it('converts USD with the NL correction, EUR without', () => {
    const usd: Comp = { ...comp(0), priceMinor: 10000, currency: 'USD' }
    expect(toEurCents(usd, 0.92, cfg.fx)).toEqual({ priceEurCents: Math.round(10000 * 0.92 * 0.9), fxRate: 0.92, correction: 0.9 })
    expect(toEurCents({ ...usd, currency: 'EUR' }, 1, cfg.fx).priceEurCents).toBe(10000)
  })
  it('rounds offers down to €5 by default', () => {
    expect(roundOffer(5499, cfg.rounding)).toBe(5000)
    expect(roundOffer(5500, cfg.rounding)).toBe(5500)
    expect(roundOffer(5499, { toNearestCents: 500, direction: 'nearest' })).toBe(5500)
  })
})

describe('zones (boundaries are exact)', () => {
  it.each<[number, string]>([
    [3999, 'auto_reject'],
    [4000, 'human_review'],
    [6499, 'human_review'],
    [6500, 'normal'],
    [24999, 'normal'],
    [25000, 'closeups_first'],
  ])('€%s cents → %s', (cents, zone) => {
    expect(zoneFor(cents, cfg.zones)).toBe(zone)
  })
  it('auto-reject can be switched off → human review', () => {
    expect(zoneFor(1000, { ...cfg.zones, autoRejectEnabled: false })).toBe('human_review')
  })
})

describe('offer bands', () => {
  it.each<[number, number]>([
    [9999, 0.55],
    [10000, 0.6],
    [24999, 0.6],
    [25000, 0.65],
    [100000, 0.7],
    [5_000_000, 0.7],
  ])('%s cents → %s', (cents, pct) => expect(offerPctFor(cents, cfg.offerBands)).toBe(pct))

  it('one expensive card gets a higher percentage than a cheap one', () => {
    const cheap = valueCard({ card, comps: exact(80, 80, 80), today: TODAY }, cfg)
    const dear = valueCard({ card, comps: exact(1200, 1200, 1200), today: TODAY }, cfg)
    expect(dear.offerPct!).toBeGreaterThan(cheap.offerPct!)
  })
})

describe('valueCard', () => {
  it('normal proposal: median of exact comps, band %, rounded down', () => {
    const v = valueCard({ card, comps: exact(100, 120, 140, 400 /* outlier */), today: TODAY }, cfg)
    expect(v).toMatchObject({ method: 'median_exact', marketValueCents: 13000, zone: 'normal', offerPct: 0.6, offerCents: 7500, proposalReady: true })
  })

  it('only uses comps with the same grade and within the window', () => {
    const v = valueCard(
      { card, comps: [...exact(100, 100, 100), comp(900, { gradeCompany: 'PSA', grade: '10' }), comp(50, { soldAt: '2026-01-01' })], today: TODAY },
      cfg,
    )
    expect(v.marketValueCents).toBe(10000)
    expect(v.usedComps).toHaveLength(3)
  })

  it('graded card uses only same-company same-grade comps', () => {
    const graded = { ...card, graded: { company: 'PSA', grade: '10', cert_number: null } }
    const v = valueCard({ card: graded, comps: [...exact(100, 100, 100), ...[900, 1000, 1100].map((e) => comp(e, { gradeCompany: 'PSA', grade: 'GEM MT 10' }))], today: TODAY }, cfg)
    expect(v.marketValueCents).toBe(100000)
  })

  it('no comps → no_data, no price, no offer', () => {
    const v = valueCard({ card, comps: [], today: TODAY }, cfg)
    expect(v).toMatchObject({ method: 'no_data', marketValueCents: null, zone: 'no_data', offerCents: null, proposalReady: false })
    expect(v.flags).toContain('no_data')
  })

  it('1-2 exact comps → thin_exact: value shown, human review, no normal proposal', () => {
    const v = valueCard({ card, comps: exact(200, 220), today: TODAY }, cfg)
    expect(v).toMatchObject({ method: 'thin_exact', zone: 'human_review', proposalReady: false })
    expect(v.marketValueCents).toBe(21000)
  })

  it('indicative value from neighbouring parallels is labelled and never a normal proposal', () => {
    const adj = [
      ...[300, 320].map((e) => comp(e, { relation: 'adjacent_parallel', parallel: 'Orange Refractor', printRun: 25 })),
      ...[100, 120].map((e) => comp(e, { relation: 'adjacent_parallel', parallel: 'Refractor', printRun: null })),
    ]
    const v = valueCard({ card, comps: adj, today: TODAY }, cfg)
    expect(v.method).toBe('indicative')
    expect(v.flags).toContain('indicative_value')
    expect(v.indicative).toMatchObject({ lowCents: 11000, highCents: 31000 })
    expect(v.indicative!.pointCents).toBe(Math.round(Math.sqrt(11000 * 31000)))
    expect(v.zone).toBe('human_review')
    expect(v.proposalReady).toBe(false)
  })

  it('indicative with only a rarer neighbour gives a bound, not a value', () => {
    const v = valueCard({ card, comps: [comp(300, { relation: 'adjacent_parallel', parallel: 'Orange', printRun: 25 })], today: TODAY }, cfg)
    expect(v.marketValueCents).toBeNull()
    expect(v.indicative).toMatchObject({ highCents: 30000, pointCents: null })
    expect(v.zone).toBe('human_review')
  })

  it('same-player comps never count', () => {
    const v = valueCard({ card, comps: [comp(500, { relation: 'same_player' }), comp(500, { relation: 'same_player' }), comp(500, { relation: 'same_player' })], today: TODAY }, cfg)
    expect(v.method).toBe('no_data')
  })

  it('too new set → flag + human review even with enough comps', () => {
    const v = valueCard({ card, comps: exact(100, 100, 100), today: TODAY, releaseDate: '2026-11-10' }, cfg)
    expect(v.flags).toContain('too_new')
    expect(v.zone).toBe('human_review')
  })

  it('below €40: auto-reject, no offer; €45: human review with below_floor', () => {
    const low = valueCard({ card, comps: exact(30, 30, 30), today: TODAY }, cfg)
    expect(low).toMatchObject({ zone: 'auto_reject', offerCents: null })
    const mid = valueCard({ card, comps: exact(45, 45, 45), today: TODAY }, cfg)
    expect(mid.zone).toBe('human_review')
    expect(mid.flags).toContain('below_floor')
    expect(mid.offerCents).toBe(2000) // 45 * 0.55 = 24.75 → €20
  })

  it('above €250: close-ups first', () => {
    expect(valueCard({ card, comps: exact(300, 300, 300), today: TODAY }, cfg).zone).toBe('closeups_first')
  })

  it('all thresholds come from config', () => {
    const custom: AppConfig = appConfigSchema.parse({ ...cfg, comps: { ...cfg.comps, minExact: 1 }, zones: { ...cfg.zones, humanReviewBelowCents: 20000, closeupsAboveCents: 50000 } })
    expect(valueCard({ card, comps: exact(150), today: TODAY }, custom)).toMatchObject({ method: 'median_exact', zone: 'human_review' })
  })
})

describe('grading candidate', () => {
  const psa10 = (...eur: number[]) => eur.map((e) => comp(e, { gradeCompany: 'PSA', grade: '10' }))
  it('flags when PSA 10 ≥ 3× raw and condition notes are clean', () => {
    const v = valueCard({ card, comps: [...exact(100, 100, 100), ...psa10(400, 420)], today: TODAY, extraction: makeExtraction() }, cfg)
    expect(v.gradingCandidate).toMatchObject({ rawCents: 10000, psa10Cents: 41000 })
    expect(v.flags).toContain('grading_candidate')
  })
  it('not when the condition notes mention a defect', () => {
    const ext = makeExtraction({ condition_notes: { value: { corners: 'soft corner top left', edges: null, surface: null, centering: null, summary: null }, confidence: 0.8, evidence: 'x', source: 'photo' } })
    const v = valueCard({ card, comps: [...exact(100, 100, 100), ...psa10(400, 420)], today: TODAY, extraction: ext }, cfg)
    expect(v.gradingCandidate).toBeNull()
  })
  it('negated defects ("no visible scratches") do not count, real ones do', () => {
    const cond = (surface: string) =>
      makeExtraction({ condition_notes: { value: { corners: 'sharp', edges: 'clean', surface, centering: '50/50', summary: null }, confidence: 0.8, evidence: 'x', source: 'photo' } })
    const comps = [...exact(100, 100, 100), ...psa10(400, 420)]
    expect(valueCard({ card, comps, today: TODAY, extraction: cond('no visible scratches or print lines') }, cfg).gradingCandidate).not.toBeNull()
    expect(valueCard({ card, comps, today: TODAY, extraction: cond('light scratch near the logo') }, cfg).gradingCandidate).toBeNull()
  })

  it('not for graded cards, and not below the factor', () => {
    expect(valueCard({ card, comps: [...exact(100, 100, 100), ...psa10(200, 200)], today: TODAY, extraction: makeExtraction() }, cfg).gradingCandidate).toBeNull()
  })
})
