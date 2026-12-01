import type { ResolvedCard } from '../checklist/match.ts'
import type { AppConfig } from '../config/schema.ts'
import type { Extraction } from '../extraction/schema.ts'
import type { Comp } from '../ports/prices.ts'

/**
 * Valuation: market value from comps, zone, offer proposal and grading candidate.
 * Pure and deterministic; every number comes from the config. Never invents a price:
 * no comps → no_data; too few exact comps or only neighbouring parallels → a clearly
 * labelled value for a human, never a normal proposal.
 */

export interface PricedComp extends Comp {
  /** Price in EUR cents after FX and (for foreign markets) the NL correction. */
  priceEurCents: number
  fxRate: number
  correction: number
}

export type ValuationMethod = 'median_exact' | 'thin_exact' | 'indicative' | 'no_data'
export type Zone = 'auto_reject' | 'human_review' | 'normal' | 'closeups_first' | 'no_data'
export type ValuationFlag =
  | 'no_data'
  | 'thin_exact'
  | 'indicative_value'
  | 'too_new'
  | 'below_floor'
  | 'grading_candidate'
  | 'auto_reject_disabled'

export interface Valuation {
  marketValueCents: number | null
  method: ValuationMethod
  /** Exact comps that went into the value. */
  usedComps: PricedComp[]
  /** Only for method "indicative": derived from neighbouring parallels, never offered automatically. */
  indicative: { lowCents: number | null; highCents: number | null; pointCents: number | null; basis: string } | null
  zone: Zone
  offerPct: number | null
  offerCents: number | null
  /** true = a normal proposal for the team (still needs human approval before sending). */
  proposalReady: boolean
  gradingCandidate: { psa10Cents: number; rawCents: number; ratio: number } | null
  flags: ValuationFlag[]
  /** Human-readable explanation lines for the dashboard. */
  reasons: string[]
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2)
}

export function toEurCents(comp: Comp, rate: number, fx: AppConfig['fx']): Pick<PricedComp, 'priceEurCents' | 'fxRate' | 'correction'> {
  const correction = comp.currency !== 'EUR' && (fx.correctCurrencies as string[]).includes(comp.currency) ? fx.nlCorrectionFactor : 1
  return { priceEurCents: Math.round(comp.priceMinor * rate * correction), fxRate: rate, correction }
}

function daysBetween(a: string, b: string): number {
  return (Date.parse(b) - Date.parse(a)) / 86_400_000
}

const gradeKey = (company: string | null, grade: string | null) => (company ? `${company.toUpperCase()} ${String(grade).replace(/[^0-9.]/g, '')}` : 'RAW')

export function offerPctFor(valueCents: number, bands: AppConfig['offerBands']): number {
  const band = bands.find((b) => valueCents >= b.fromCents && (b.toCents === null || valueCents < b.toCents))
  if (!band) throw new Error(`No offer band for ${valueCents} cents`)
  return band.pct
}

export function roundOffer(cents: number, r: AppConfig['rounding']): number {
  const step = r.toNearestCents
  return r.direction === 'down' ? Math.floor(cents / step) * step : Math.round(cents / step) * step
}

export function zoneFor(valueCents: number, z: AppConfig['zones']): Exclude<Zone, 'no_data'> {
  if (valueCents < z.autoRejectBelowCents) return z.autoRejectEnabled ? 'auto_reject' : 'human_review'
  if (valueCents < z.humanReviewBelowCents) return 'human_review'
  if (valueCents >= z.closeupsAboveCents) return 'closeups_first'
  return 'normal'
}

function conditionLooksGood(ext: Extraction | undefined, g: AppConfig['grading']): boolean {
  const c = ext?.condition_notes
  if (!c?.value || c.confidence < 0.5) return false
  // Per note, so "no visible scratches" (negated) is fine but "light scratch on surface" is not.
  const notes = Object.values(c.value).filter((v): v is string => !!v).map((v) => v.toLowerCase())
  return !notes.some((note) => g.conditionRedFlags.some((w) => mentionsDefect(note, w.toLowerCase())))
}

const NEGATION = /\b(no|not|none|without|free of|zero|nothing)\b[\w\s/-]{0,25}$/

function mentionsDefect(note: string, word: string): boolean {
  let i = note.indexOf(word)
  while (i >= 0) {
    if (!NEGATION.test(note.slice(Math.max(0, i - 40), i))) return true
    i = note.indexOf(word, i + word.length)
  }
  return false
}

export interface ValuationInput {
  card: ResolvedCard
  comps: PricedComp[]
  /** ISO date "today" (injected for deterministic tests). */
  today: string
  /** Set release date (ISO) if known, for the "too new" check. */
  releaseDate?: string | null
  extraction?: Extraction
}

export function valueCard(input: ValuationInput, cfg: AppConfig): Valuation {
  const { card, comps, today } = input
  const reasons: string[] = []
  const flags: ValuationFlag[] = []
  const myGrade = gradeKey(card.graded?.company ?? null, card.graded?.grade ?? null)
  const recent = comps.filter((c) => daysBetween(c.soldAt, today) <= cfg.comps.windowDays && daysBetween(c.soldAt, today) >= 0)
  const exact = recent.filter((c) => c.relation === 'exact' && gradeKey(c.gradeCompany, c.grade) === myGrade)
  reasons.push(`${exact.length} exact comp(s) (${myGrade}) in the last ${cfg.comps.windowDays} days, ${comps.length} comp(s) in total`)

  let marketValueCents: number | null = null
  let method: ValuationMethod = 'no_data'
  let indicative: Valuation['indicative'] = null

  if (exact.length >= cfg.comps.minExact) {
    marketValueCents = median(exact.map((c) => c.priceEurCents))
    method = 'median_exact'
  } else if (exact.length > 0) {
    marketValueCents = median(exact.map((c) => c.priceEurCents))
    method = 'thin_exact'
    flags.push('thin_exact')
    reasons.push(`fewer than ${cfg.comps.minExact} exact comps: value shown for a human, no normal proposal`)
  } else if (cfg.comps.useAdjacentForIndicative) {
    indicative = indicativeFromAdjacent(recent, card, myGrade)
    if (indicative) {
      method = 'indicative'
      flags.push('indicative_value')
      marketValueCents = indicative.pointCents
      reasons.push(`INDICATIVE from neighbouring parallels (${indicative.basis}): never offered automatically`)
    }
  }
  if (method === 'no_data') {
    flags.push('no_data')
    reasons.push('no usable comps: always to a human, no price invented')
  }

  if (input.releaseDate && daysBetween(input.releaseDate, today) < cfg.newSetWeeks * 7) {
    flags.push('too_new')
    reasons.push(`set released ${input.releaseDate}: younger than ${cfg.newSetWeeks} weeks, prices not yet reliable`)
  }

  // Zone
  let zone: Zone
  if (marketValueCents === null) zone = method === 'no_data' ? 'no_data' : 'human_review'
  else if (method !== 'median_exact' || flags.includes('too_new')) zone = 'human_review'
  else zone = zoneFor(marketValueCents, cfg.zones)
  if (marketValueCents !== null && marketValueCents < cfg.zones.autoRejectBelowCents && !cfg.zones.autoRejectEnabled) flags.push('auto_reject_disabled')
  if (marketValueCents !== null && marketValueCents < cfg.floorMarketValueCents) {
    flags.push('below_floor')
    reasons.push(`market value below the floor of €${(cfg.floorMarketValueCents / 100).toFixed(0)}`)
  }

  // Offer proposal (the team sees it; sending always needs approval)
  let offerPct: number | null = null
  let offerCents: number | null = null
  if (marketValueCents !== null && zone !== 'auto_reject') {
    offerPct = offerPctFor(marketValueCents, cfg.offerBands)
    offerCents = roundOffer(marketValueCents * offerPct, cfg.rounding)
  }
  const proposalReady = zone === 'normal' || zone === 'closeups_first'

  // Grading candidate (raw cards only)
  let gradingCandidate: Valuation['gradingCandidate'] = null
  if (!card.graded && method === 'median_exact' && marketValueCents) {
    const psa10 = recent.filter((c) => c.relation === 'exact' && gradeKey(c.gradeCompany, c.grade) === 'PSA 10')
    const psa10Cents = psa10.length >= cfg.grading.minPsa10Comps ? median(psa10.map((c) => c.priceEurCents)) : null
    if (psa10Cents) {
      const ratio = psa10Cents / marketValueCents
      const condOk = !cfg.grading.requireGoodCondition || conditionLooksGood(input.extraction, cfg.grading)
      if (ratio >= cfg.grading.psa10ToRawFactor && condOk) {
        gradingCandidate = { psa10Cents, rawCents: marketValueCents, ratio }
        flags.push('grading_candidate')
        reasons.push(`PSA 10 ≈ ${ratio.toFixed(1)}× raw value and condition notes look clean: grading candidate`)
      }
    }
  }

  return { marketValueCents, method, usedComps: method === 'indicative' ? [] : exact, indicative, zone, offerPct, offerCents, proposalReady, gradingCandidate, flags, reasons }
}

/**
 * Neighbouring parallels of the same card: rarer (smaller print run) sell higher, more common sell
 * lower. With one group on each side the point estimate is their geometric mean; with only one side
 * we give a bound, not a point. Always labelled.
 */
function indicativeFromAdjacent(recent: PricedComp[], card: ResolvedCard, myGrade: string): Valuation['indicative'] {
  const adj = recent.filter((c) => c.relation === 'adjacent_parallel' && gradeKey(c.gradeCompany, c.grade) === myGrade)
  if (!adj.length) return null
  const rank = (pr: number | null | undefined) => (pr == null ? Number.POSITIVE_INFINITY : pr) // unnumbered = most common
  const mine = rank(card.printRun)
  const groups = new Map<string, { pr: number; cents: number[] }>()
  for (const c of adj) {
    const key = `${c.parallel ?? '?'}|${c.printRun ?? 'u'}`
    const g = groups.get(key) ?? { pr: rank(c.printRun), cents: [] }
    g.cents.push(c.priceEurCents)
    groups.set(key, g)
  }
  const meds = [...groups.entries()].map(([k, g]) => ({ k, pr: g.pr, m: median(g.cents)! }))
  const rarer = meds.filter((g) => g.pr < mine).sort((a, b) => b.pr - a.pr)[0] // closest rarer
  const commoner = meds.filter((g) => g.pr > mine).sort((a, b) => a.pr - b.pr)[0] // closest more common
  if (rarer && commoner) {
    return {
      lowCents: commoner.m,
      highCents: rarer.m,
      pointCents: Math.round(Math.sqrt(commoner.m * rarer.m)),
      basis: `between ${commoner.k.split('|')[0]} and ${rarer.k.split('|')[0]}`,
    }
  }
  if (rarer) return { lowCents: null, highCents: rarer.m, pointCents: null, basis: `at most ~${rarer.k.split('|')[0]}` }
  if (commoner) return { lowCents: commoner.m, highCents: null, pointCents: null, basis: `at least ~${commoner.k.split('|')[0]}` }
  return null
}
