import type { AppConfig } from '../config/schema.ts'
import type { Extraction } from '../extraction/schema.ts'
import { normCardNumber, normSeason, normText, similarity, tokenCoverage } from '../text/normalize.ts'
import type { AutographType, ChecklistCard, ChecklistParallel, ChecklistSet, ChecklistSubset } from './types.ts'

/**
 * Match an extraction against checklist data.
 *
 * Principle: the model describes what it SEES; the checklist decides what EXISTS. The result
 * only ever names sets, cards and parallels that are in the checklist. When the evidence does
 * not single out one variant, the result says so (flag + photo request) instead of guessing.
 */

export type MatchFlag =
  | 'checklist_set_not_found'
  | 'checklist_card_not_found'
  | 'checklist_partial'
  | 'player_name_corrected'
  | 'player_name_mismatch'
  | 'parallel_ambiguous'
  | 'parallel_not_in_checklist'
  | 'print_run_mismatch'
  | 'autograph_from_checklist'
  | 'autograph_conflict'
  | 'season_from_checklist'
  | 'card_number_differs'

export interface VariantCandidate {
  label: string
  parallel: string | null
  printRun: number | null
  score: number
  reasons: string[]
}

export interface ResolvedCard {
  category: string
  manufacturer: string
  season: string
  setName: string
  number: string | null
  player: string
  team: string | null
  rookie: boolean
  /** Subset/insert name, null for base set. */
  subset: string | null
  /** Parallel name, null for the base version. */
  parallel: string | null
  printRun: number | null
  /** Serial as read from the card (e.g. "07/25"), if visible. */
  serial: string | null
  autograph: AutographType | null
  relic: string | null
  graded: { company: string; grade: string; cert_number: string | null } | null
}

export interface MatchResult {
  status: 'matched' | 'ambiguous' | 'not_found'
  resolved: ResolvedCard | null
  /** Ranked variants within the matched card (best first). */
  candidates: VariantCandidate[]
  corrections: { field: string; from: string | null; to: string }[]
  flags: MatchFlag[]
  /** Customer-facing photo requests (codes; text lives in messaging templates). */
  photoRequests: ('angle_for_parallel' | 'closeup_signature' | 'back_with_number')[]
  /** 0..1 overall confidence in the identity. */
  confidence: number
  setScore: number
  source: string | null
}

type Cfg = AppConfig['checklist']

function seasonScore(extracted: string | null, set: string): number {
  if (!extracted) return 0.5
  const e = normSeason(extracted)
  const s = normSeason(set)
  if (e === s) return 1
  // "2024" vs "2024-25", or "2021" vs "2020-21": the printed year is one of the season's years
  const years = (x: string) => {
    const m = /(\d{4})(?:-(\d{2}))?/.exec(x)
    if (!m) return []
    const y = Number(m[1])
    return m[2] ? [y, y + 1] : [y]
  }
  const a = years(e)
  const b = years(s)
  if (a.some((y) => b.includes(y))) return 0.8
  // Copyright year on the card is often one year off the product year (e.g. © 2024, released 2025).
  return a.some((y) => b.some((z) => Math.abs(y - z) === 1)) ? 0.4 : 0
}

function nameScore(extracted: string | null, set: ChecklistSet): number {
  if (!extracted) return 0.3
  const names = [set.name, ...set.aliases, `${set.manufacturer} ${set.name}`]
  return Math.max(
    ...names.map((n) => Math.max(similarity(extracted, n), (tokenCoverage(n, extracted) + tokenCoverage(extracted, n)) / 2)),
  )
}

interface CardHit {
  subset: ChecklistSubset
  card: ChecklistCard
  how: 'number' | 'player'
  playerSim: number
}

function findCards(set: ChecklistSet, ext: Extraction): CardHit[] {
  const num = ext.card_number.value ? normCardNumber(ext.card_number.value) : null
  const player = ext.player.value
  const byNumber: CardHit[] = []
  const byPlayer: CardHit[] = []
  for (const subset of set.subsets) {
    for (const card of subset.cards) {
      const playerSim = player ? similarity(player, card.player) : 0
      const numbers = [card.number, card.printed_number].filter((x): x is string => !!x).map(normCardNumber)
      if (num && numbers.includes(num)) byNumber.push({ subset, card, how: 'number', playerSim })
      else if (playerSim >= 0.8) byPlayer.push({ subset, card, how: 'player', playerSim })
    }
  }
  // Number first. Without a number match, fall back to the player (some checklists number
  // inserts differently from what is printed on the card, e.g. "7" vs "AM-KM"). A fallback hit
  // must fit what the photo shows: an autographed or relic card cannot be a plain base card.
  const hits = byNumber.length ? byNumber : byPlayer.filter((h) => fitsFeatures(h.subset, ext))
  const insert = ext.insert_name.value
  const subsetSim = (sub: ChecklistSubset) =>
    insert ? Math.max(0, ...[sub.name, ...(sub.aliases ?? [])].filter((x): x is string => !!x).map((n) => similarity(insert, n))) : 0
  const prefix = (sub: ChecklistSubset) => Math.max(0, ...[sub.name, ...(sub.aliases ?? [])].map((n) => prefixFit(num, n)))
  const rank = (h: CardHit) => h.playerSim + 1.5 * subsetSim(h.subset) + prefix(h.subset)
  return hits.sort((a, b) => rank(b) - rank(a))
}

function printedNumber(hit: CardHit, ext: Extraction): string | null {
  if (hit.card.printed_number) return hit.card.printed_number
  if (hit.how === 'player' && ext.card_number.value && ext.card_number.confidence >= 0.5) return normCardNumber(ext.card_number.value)
  return hit.card.number
}

const COLOURS = ['gold', 'orange', 'red', 'blue', 'green', 'purple', 'pink', 'black', 'silver', 'yellow', 'white', 'bronze', 'platinum', 'ruby', 'sapphire', 'emerald', 'teal', 'aqua']

function colours(text: string): string[] {
  const words = new Set(normText(text).split(' '))
  return COLOURS.filter((c) => words.has(c))
}

const SIGNED = /signature|signed|autograph|ink/i

/** Could this subset be the card on the photo, given visible autograph/relic? */
function fitsFeatures(subset: ChecklistSubset, ext: Extraction): boolean {
  const showsAuto = ext.autograph.value === 'sticker' || ext.autograph.value === 'on_card' || (ext.autograph.value === null && SIGNED.test(ext.autograph.evidence ?? ''))
  const showsRelic = ext.relic.value !== null && ext.relic.value !== 'none'
  const noAuto = ext.autograph.value === 'none' && ext.autograph.confidence >= 0.8
  const noRelic = ext.relic.value === 'none' && ext.relic.confidence >= 0.8
  if (showsAuto && subset.autograph === 'none') return false
  if (showsRelic && subset.relic === 'none') return false
  if (noAuto && subset.autograph && subset.autograph !== 'none') return false
  if (noRelic && subset.relic && subset.relic !== 'none') return false
  return true
}

/** "AM-KM" fits "Autographed Memorabilia" (initials), "FSA-LY" fits "Future Stars Autographs". */
function prefixFit(num: string | null, subsetName: string | null): number {
  const prefix = num && /^([A-Z]{1,5})-/.exec(num)?.[1]
  if (!prefix || !subsetName) return 0
  const initials = normText(subsetName).split(' ').map((w) => w[0]).join('').toUpperCase()
  return initials === prefix ? 1 : initials.startsWith(prefix) || prefix.startsWith(initials) ? 0.5 : 0
}

/** Printed number on the card (from serial "07/25" or print_run). */
function observedPrintRun(ext: Extraction): number | null {
  return ext.print_run.value ?? null
}

function scoreVariants(subset: ChecklistSubset, card: ChecklistCard, ext: Extraction): VariantCandidate[] {
  const text = [ext.parallel_observed.value, ext.parallel_observed.evidence].filter(Boolean).join(' ')
  const pr = observedPrintRun(ext)
  const prConf = ext.print_run.confidence
  const variants: { parallel: ChecklistParallel | null; printRun: number | null }[] = []
  if (subset.has_base_version !== false) variants.push({ parallel: null, printRun: card.print_run ?? subset.base_print_run ?? null })
  for (const p of subset.parallels) variants.push({ parallel: p, printRun: p.print_run })

  return variants
    .map(({ parallel, printRun }) => {
      const reasons: string[] = []
      let score = 0
      // 1. Print run: the strongest objective signal.
      if (pr !== null) {
        if (printRun === pr) {
          score += 0.55
          reasons.push(`print run /${pr} matches`)
        } else {
          score -= 0.6 * Math.max(0.5, prConf)
          reasons.push(`print run /${pr} ≠ ${printRun === null ? 'unnumbered' : `/${printRun}`}`)
        }
      } else if (printRun === null) {
        score += 0.15
        reasons.push('unnumbered, no serial seen')
      } else {
        score -= 0.1
        reasons.push(`numbered /${printRun} but no serial seen`)
      }
      // 2. Colour / finish words.
      if (parallel) {
        const words = [parallel.name ?? '', parallel.finish_hint ?? '', ...(parallel.aliases ?? [])].filter(Boolean)
        const cov = text ? Math.max(...words.map((w) => tokenCoverage(w, text))) : 0
        score += 0.4 * cov
        if (cov > 0) reasons.push(`finish words match ${(cov * 100).toFixed(0)}%`)
        // A clearly seen colour that differs from the parallel's colour counts against it.
        const own = colours(words.join(' '))
        const seen = colours(text)
        if (own.length && seen.length && !own.some((c) => seen.includes(c))) {
          score -= 0.2
          reasons.push(`seen ${seen.join('/')} ≠ ${own.join('/')}`)
        }
      } else {
        // Base version: no colour words expected.
        const colourish = /\b(gold|orange|red|blue|green|purple|pink|black|silver|camo|zebra|refractor|prizm|sapphire|wave|shimmer)\b/.test(
          normText(text),
        )
        score += colourish ? 0 : 0.25
        reasons.push(colourish ? 'colour/finish seen, base less likely' : 'no colour seen')
      }
      const label = parallel ? (parallel.name ?? `Unnamed parallel${printRun ? ` /${printRun}` : ''}`) : 'Base'
      return { label, parallel: parallel?.name ?? null, printRun, score: Math.max(0, Math.min(1, score)), reasons }
    })
    .sort((a, b) => b.score - a.score)
}

export function matchChecklist(ext: Extraction, sets: ChecklistSet[], cfg: Cfg): MatchResult {
  const empty: MatchResult = {
    status: 'not_found',
    resolved: null,
    candidates: [],
    corrections: [],
    flags: [],
    photoRequests: [],
    confidence: 0,
    setScore: 0,
    source: null,
  }

  // 1. Rank sets.
  const ranked = sets
    .map((set) => {
      const hits = findCards(set, ext)
      const cardBonus = hits.length ? (hits[0]!.how === 'number' ? 1 : 0.7) : 0
      const score =
        0.4 * nameScore(ext.set_name.value, set) + 0.25 * seasonScore(ext.season_or_year.value, set.season) + 0.35 * cardBonus
      return { set, hits, score }
    })
    .sort((a, b) => b.score - a.score)

  const best = ranked[0]
  if (!best || best.score < cfg.minSetScore) return { ...empty, flags: ['checklist_set_not_found'], setScore: best?.score ?? 0 }
  const { set } = best
  const flags: MatchFlag[] = set.partial ? ['checklist_partial'] : []
  const hit = best.hits[0]
  if (!hit) {
    return {
      ...empty,
      flags: [...flags, 'checklist_card_not_found'],
      photoRequests: ext.card_number.value ? [] : ['back_with_number'],
      setScore: best.score,
      source: set.source,
    }
  }

  // 2. Player name: checklist spelling wins on small differences, large differences are flagged.
  const corrections: MatchResult['corrections'] = []
  if (ext.player.value && normText(ext.player.value) !== normText(hit.card.player)) {
    if (hit.playerSim >= cfg.nameAutoCorrectMinSimilarity) {
      corrections.push({ field: 'player', from: ext.player.value, to: hit.card.player })
      flags.push('player_name_corrected')
    } else {
      flags.push('player_name_mismatch')
    }
  }

  // 3. Variant.
  const candidates = scoreVariants(hit.subset, hit.card, ext)
  const top = candidates[0]
  const second = candidates[1]
  let status: MatchResult['status'] = 'matched'
  const photoRequests: MatchResult['photoRequests'] = []
  if (!top || top.score <= 0) {
    flags.push('parallel_not_in_checklist')
    status = 'ambiguous'
  } else if (second && top.score - second.score < cfg.parallelAmbiguityMargin) {
    flags.push('parallel_ambiguous')
    photoRequests.push('angle_for_parallel')
    status = 'ambiguous'
  }
  const pr = observedPrintRun(ext)
  if (top && pr !== null && top.printRun !== pr) flags.push('print_run_mismatch')

  // 4. Autograph type: checklist knowledge beats an uncertain photo.
  let autograph: AutographType | null = ext.autograph.value
  const known = hit.subset.autograph
  if (known) {
    if (autograph === null) {
      autograph = known
      flags.push('autograph_from_checklist')
    } else if (autograph !== known) {
      flags.push('autograph_conflict')
      photoRequests.push('closeup_signature')
      autograph = known
    }
  } else if (autograph === null && ext.autograph.evidence && /signature|autograph|ink/i.test(ext.autograph.evidence)) {
    photoRequests.push('closeup_signature')
  }

  if (ext.season_or_year.value && normSeason(ext.season_or_year.value) !== normSeason(set.season)) flags.push('season_from_checklist')
  if (hit.how === 'player' && ext.card_number.value) flags.push('card_number_differs')

  const resolved: ResolvedCard = {
    category: set.category,
    manufacturer: set.manufacturer,
    season: set.season,
    setName: set.name,
    // The code printed on the card is what buyers search for (choice confirmed by BabaYan).
    number: printedNumber(hit, ext),
    player: hit.card.player,
    team: hit.card.team ?? ext.team.value,
    rookie: hit.card.rookie ?? false,
    subset: hit.subset.name,
    parallel: top?.parallel ?? null,
    printRun: top?.printRun ?? null,
    serial: ext.serial_number.value,
    autograph,
    relic: hit.subset.relic ?? ext.relic.value,
    graded: ext.graded.value,
  }

  const margin = top && second ? top.score - second.score : (top?.score ?? 0)
  const confidence = Math.max(0, Math.min(1, 0.5 * best.score + 0.3 * (top?.score ?? 0) + 0.2 * Math.min(1, margin * 3)))
  return {
    status,
    resolved,
    candidates,
    corrections,
    flags,
    photoRequests: [...new Set(photoRequests)],
    confidence,
    setScore: best.score,
    source: set.source,
  }
}
