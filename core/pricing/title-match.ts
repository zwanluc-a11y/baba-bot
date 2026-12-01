import type { ResolvedCard } from '../checklist/match.ts'
import type { CompRelation } from '../ports/prices.ts'
import { normCardNumber, normText } from '../text/normalize.ts'

/**
 * Classify a marketplace listing title against a resolved card.
 *
 * Marketplace titles are free text ("2024-25 Topps Chrome Sapphire Reijnders Black /10 PSA 10 🔥").
 * We only count a sale as "exact" when the title supports every identifying part we can check:
 * player, card number (if the card has one), print run, parallel words and grade. Anything that
 * looks like a lot, reprint, custom or digital card is rejected. When in doubt: not exact.
 */
export interface ListingClass {
  relation: CompRelation | null
  gradeCompany: string | null
  grade: string | null
  /** Print run seen in the title (e.g. 25 from "/25" or "07/25"), 1 for "1/1". */
  printRun: number | null
  reasons: string[]
}

const REJECT = /\b(lot|lots|bundle|reprint|rp|custom|digital|facsimile|proxy|replica|break|case break|pick your|you pick|choose|complete set|team set|sealed|box|pack)\b/
const GRADERS = ['PSA', 'BGS', 'SGC', 'CGC', 'TAG', 'HGA', 'CSG']

export function parseGrade(title: string): { company: string | null; grade: string | null } {
  const t = title.toUpperCase()
  for (const g of GRADERS) {
    const m = new RegExp(`\\b${g}\\s*(?:GEM\\s*(?:MT|MINT)\\s*|MINT\\s*|PRISTINE\\s*|BLACK LABEL\\s*)?(10|9\\.5|9|8\\.5|8|7\\.5|7|6|5|4|3|2|1)\\b`).exec(t)
    if (m) return { company: g, grade: m[1]! }
  }
  return { company: null, grade: null }
}

export function parsePrintRun(title: string): number | null {
  if (/\b1\s*\/\s*1\b|\bone of one\b|\bsuperfractor\b/i.test(title)) return 1
  const m = /(?:^|[\s#(])(?:\d{1,4}\s*)?\/\s*(\d{1,4})\b/.exec(title)
  return m ? Number(m[1]) : null
}

function words(s: string): string[] {
  return normText(s).split(' ').filter(Boolean)
}

/** Parallel words that distinguish this card from other versions (colour/finish), ignoring generic words. */
const GENERIC = new Set(['refractor', 'prizm', 'parallel', 'the', 'and', 'of'])
function distinctiveWords(parallel: string | null): string[] {
  return parallel ? words(parallel).filter((w) => !GENERIC.has(w)) : []
}

export function classifyListing(title: string, card: ResolvedCard): ListingClass {
  const reasons: string[] = []
  const t = normText(title)
  const tw = new Set(t.split(' '))
  const { company, grade } = parseGrade(title)
  const printRun = parsePrintRun(title)
  const none = (why: string): ListingClass => ({ relation: null, gradeCompany: company, grade, printRun, reasons: [...reasons, why] })

  if (REJECT.test(t)) return none('lot/reprint/custom/sealed product')

  // Player: last name must appear; full name preferred.
  const nameWords = words(card.player)
  const last = nameWords[nameWords.length - 1] ?? ''
  if (!last || !tw.has(last)) return none(`player "${card.player}" not in title`)

  // Card number: if the title has a "#..." token it must match ours.
  const numTokens = [...title.matchAll(/#\s*([A-Z0-9]+(?:-[A-Z0-9]+)*)/gi)].map((m) => normCardNumber(m[1]!))
  if (card.number && numTokens.length && !numTokens.includes(normCardNumber(card.number))) return none(`card number ${numTokens.join(',')} ≠ ${card.number}`)

  // Season: one of the years must appear when the title mentions a year at all.
  const years = card.season.match(/\d{2,4}/g) ?? []
  const titleYears = title.match(/\b(19|20)\d{2}\b/g) ?? []
  if (titleYears.length && !years.some((y) => title.includes(y.length === 2 ? `-${y}` : y))) return none(`season ${titleYears.join(',')} ≠ ${card.season}`)

  // Same product line: the distinctive set words (e.g. "sapphire", "select", "immaculate") must appear.
  const setWords = words(card.setName).filter((w) => w.length > 3 && !['uefa', 'club', 'competitions', 'edition', 'collection', 'soccer', 'cards'].includes(w))
  if (setWords.length && !setWords.some((w) => tw.has(w))) return none(`set words (${setWords.join(', ')}) not in title`)

  // Subset (insert) when the card belongs to one, e.g. "Field Level", "Silky Skills"
  if (card.subset) {
    const sw = words(card.subset).filter((w) => !['base', 'cards', 'set'].includes(w))
    if (sw.length && !sw.some((w) => tw.has(w))) reasons.push(`subset "${card.subset}" not in title`)
  }

  // Version: print run + parallel words decide exact vs neighbouring parallel.
  const myWords = distinctiveWords(card.parallel)
  const parallelOk = myWords.every((w) => tw.has(w))
  const printOk = card.printRun === null ? printRun === null : printRun === card.printRun
  const subsetOk = !reasons.some((r) => r.startsWith('subset'))
  if (printOk && parallelOk && subsetOk) return { relation: 'exact', gradeCompany: company, grade, printRun, reasons: [...reasons, 'title matches player, set, version'] }
  if (subsetOk && (printRun !== null || !parallelOk)) {
    return { relation: 'adjacent_parallel', gradeCompany: company, grade, printRun, reasons: [...reasons, `other version (print run ${printRun ?? 'none'}, parallel words ${parallelOk ? 'ok' : 'differ'})`] }
  }
  return { relation: 'same_player', gradeCompany: company, grade, printRun, reasons: [...reasons, 'same player, different card'] }
}

/** Search query for a marketplace: identifying words only, no grader for raw cards. */
export function listingQuery(card: ResolvedCard): string {
  const parts = [card.season, card.manufacturer, card.setName.replace(/\b(UEFA Club Competitions|Edition|Collection)\b/g, ''), card.player]
  if (card.number && !/^\d+$/.test(card.number)) parts.push(card.number)
  else if (card.number) parts.push(`#${card.number}`)
  if (card.subset) parts.push(card.subset)
  if (card.parallel) parts.push(card.parallel)
  if (card.printRun) parts.push(card.printRun === 1 ? '1/1' : `/${card.printRun}`)
  if (card.graded) parts.push(`${card.graded.company} ${card.graded.grade}`)
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}
