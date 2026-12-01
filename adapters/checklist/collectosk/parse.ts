import { decode } from './html.ts'
import type { ChecklistSet, ChecklistSubset } from '../../../core/checklist/types.ts'

/**
 * Parser for a Collectosk set page (permission for use confirmed by BabaYan, 2026-12-01).
 *
 * Page structure (as of 2026-12):
 *   <h1>2024-25 TOPPS Chrome Sapphire Edition UEFA Club Competitions Soccer Cards</h1>
 *   facts: release date, manufacturer logo (alt="Topps")
 *   #checklist → tabs <div class="sac-checklist-tab-content" data-tab="base|inserts|auto|rel|ar">
 *     <div class="sac-checklist-set"><h3>Subset</h3>   (sub-blocks use <h4>, e.g. Select tiers, Decades themes)
 *       <span class="sac-parallel-item">•<strong>Black – /10</strong></span>   (or "Zebra", "Padparadscha – 1/1")
 *       <span class="sac-card-entry">139 Tijjani Reijnders (AC Milan)<img alt=" RC"></span>
 *   An <h3> block without cards (e.g. "Base Set" header) only carries parallels; its <h4> sub-blocks
 *   (Terrace/Mezzanine/Field Level, Silky Skills, …) inherit those parallels unless they list their own.
 *
 * Pure function: no network. Unknown structure → throws, so a site change is noticed.
 */

const TAB_KIND: Record<string, 'base' | 'insert'> = { base: 'base', inserts: 'insert', auto: 'insert', rel: 'insert', ar: 'insert' }
const TAB_AUTOGRAPH = new Set(['auto', 'ar'])
const TAB_RELIC = new Set(['rel', 'ar'])

export interface ParsedCollectoskPage {
  set: ChecklistSet
  /** Subset names per tab, for reporting. */
  tabs: Record<string, string[]>
  warnings: string[]
}

const MANUFACTURERS: Record<string, string> = { topps: 'Topps', panini: 'Panini', futera: 'Futera', 'upper deck': 'Upper Deck', leaf: 'Leaf' }

export function parseTitle(title: string): { season: string; manufacturer: string; name: string } {
  const t = decode(title).replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim()
  const m = /^(\d{4}(?:-\d{2})?)\s+(.*)$/.exec(t)
  const season = m ? m[1]! : ''
  let rest = (m ? m[2]! : t).replace(/\s+(Soccer|Football)\s+(Cards|Trading Cards)(\s+and\s+Stickers)?$/i, '')
  let manufacturer = ''
  for (const [k, v] of Object.entries(MANUFACTURERS)) {
    if (rest.toLowerCase().startsWith(k + ' ')) {
      manufacturer = v
      rest = rest.slice(k.length + 1)
      break
    }
  }
  return { season, manufacturer, name: rest.trim() }
}

const ENTRY = /^(?:(?<num>(?=[A-Z0-9-]*\d)[A-Z0-9]+(?:-[A-Z0-9]+)*|[A-Z]{1,5}-[A-Z0-9]+)\s+)?(?<player>.+?)(?:\s+\((?<team>[^()]*)\))?(?:\s+[–-]\s+(?<tag>[A-Z]{1,4}))?(?:\s+[–-]\s+(?<pr>\d+\/\d+|\/\d+))?\s*$/

export function parseCardEntry(raw: string): { number: string | null; player: string; team?: string; rookie: boolean; printRun: number | null } | null {
  const rookie = /alt="\s*RC\s*"/i.test(raw)
  const text = decode(raw.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
  if (!text) return null
  const m = ENTRY.exec(text)
  if (!m?.groups) return null
  const g = m.groups
  const pr = g.pr ? Number(g.pr.split('/').pop()) : null
  return { number: g.num ?? null, player: g.player!.trim(), ...(g.team ? { team: g.team.trim() } : {}), rookie: rookie || g.tag === 'RC', printRun: pr }
}

export function parseParallel(raw: string): { name: string; print_run: number | null } | null {
  const text = decode(raw.replace(/<[^>]+>/g, ' ')).replace(/^[\s•]+/, '').replace(/\s+/g, ' ').trim()
  if (!text) return null
  const m = /^(.*?)\s+[–-]\s+(?:(\d+)\/(\d+)|\/(\d+))$/.exec(text)
  if (!m) return { name: text, print_run: null }
  return { name: m[1]!.trim(), print_run: Number(m[3] ?? m[4]) }
}

function parseReleaseDate(html: string): string | null {
  const m = /sac-collection-fact__date-main">([^<]+)<\/strong><span class="sac-collection-fact__date-year">(\d{4})/.exec(html)
  if (!m) return null
  const d = new Date(`${m[1]} ${m[2]} UTC`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10)
}

export function parseCollectoskPage(html: string, url: string, category = 'football'): ParsedCollectoskPage {
  const warnings: string[] = []
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)
  if (!h1) throw new Error(`Collectosk: no <h1> on ${url}`)
  const { season, manufacturer: fromTitle, name } = parseTitle(h1[1]!.replace(/<[^>]+>/g, ''))
  const logo = /sac-collection-fact--manufacturer[\s\S]*?alt="([^"]+)"/.exec(html)
  const manufacturer = logo ? decode(logo[1]!) : fromTitle
  if (!season) warnings.push('no season in title')

  const start = html.indexOf('id="checklist"')
  if (start < 0) {
    const legacy = parseLegacyChecklist(html)
    if (legacy) return { set: { category, manufacturer, season, name, aliases: [], release_date: parseReleaseDate(html), source: `collectosk ${url}`, partial: false, subsets: legacy.subsets }, tabs: legacy.tabs, warnings: [...warnings, 'legacy page layout'] }
    throw new Error(`Collectosk: no checklist section on ${url}`)
  }
  const end = html.indexOf('id="latest', start)
  const checklist = html.slice(start, end > 0 ? end : undefined)

  // Split into tabs, then into subset blocks.
  const tabParts = checklist.split(/<div class="sac-checklist-tab-content"[^>]*data-tab="([a-z]+)"[^>]*>/)
  const subsets: ChecklistSubset[] = []
  const tabs: Record<string, string[]> = {}
  for (let i = 1; i < tabParts.length; i += 2) {
    const tab = tabParts[i]!
    const body = tabParts[i + 1] ?? ''
    tabs[tab] = []
    let parentParallels: { name: string; print_run: number | null }[] = []
    let parentTitle: string | null = null
    for (const block of body.split('<div class="sac-checklist-set"').slice(1)) {
      const head = /<h([34])[^>]*>([\s\S]*?)<\/h\1>/.exec(block)
      if (!head) continue
      const level = head[1] === '3' ? 3 : 4
      const title = decode(head[2]!.replace(/<[^>]+>/g, '')).trim()
      tabs[tab]!.push(level === 3 ? title : `${parentTitle ?? '?'} › ${title}`)
      const parallels = [...block.matchAll(/<span class="sac-parallel-item"[^>]*>([\s\S]*?)<\/span>/g)]
        .map((m) => parseParallel(m[1]!))
        .filter((p): p is NonNullable<typeof p> => !!p)
      const entries = [...block.matchAll(/<span class="sac-card-entry"[^>]*>([\s\S]*?)<\/span>/g)].map((m) => m[1]!)
      const cards = entries.map((e) => parseCardEntry(e)).filter((c): c is NonNullable<typeof c> => !!c)
      if (cards.length < entries.length) warnings.push(`${title}: ${entries.length - cards.length} entries not parsed`)

      if (level === 3) {
        parentParallels = parallels
        parentTitle = title
        if (cards.length === 0) continue // header block: parallels only, cards are in <h4> sub-blocks
      }
      const ownParallels = parallels.length ? parallels : level === 4 ? parentParallels : []
      const printRuns = [...new Set(cards.map((c) => c.printRun))]
      const isBaseSet = tab === 'base' && level === 3 && /^base( set)?$/i.test(title)
      subsets.push({
        name: isBaseSet ? null : title,
        kind: TAB_KIND[tab] ?? 'insert',
        ...(TAB_AUTOGRAPH.has(tab) ? {} : { autograph: 'none' as const }),
        ...(TAB_RELIC.has(tab) ? {} : { relic: 'none' as const }),
        // A shared print run on all cards (" – /49") is the base version's print run.
        ...(printRuns.length === 1 && printRuns[0] ? { base_print_run: printRuns[0] } : {}),
        cards: cards.map((c) => ({
          number: c.number,
          player: c.player,
          ...(c.team ? { team: c.team } : {}),
          ...(c.rookie ? { rookie: true } : {}),
          ...(c.printRun && !(printRuns.length === 1) ? { print_run: c.printRun } : {}),
        })),
        parallels: ownParallels.map((p) => ({ name: p.name, print_run: p.print_run })),
      })
    }
  }
  if (!subsets.length) throw new Error(`Collectosk: no subsets parsed on ${url} (page structure changed?)`)

  return {
    set: {
      category,
      manufacturer,
      season,
      name,
      aliases: [],
      release_date: parseReleaseDate(html),
      source: `collectosk ${url}`,
      partial: false,
      subsets,
    },
    tabs,
    warnings,
  }
}

/**
 * Older Collectosk pages (≈ up to 2021-22): Kadence tabs (Base / Inserts / Autographs /
 * Memorabilia / Teams), <h3> per subset, parallels as <li><strong>Name – /N</strong>, cards as
 * paragraph lines "18 Diogo Jota (Portugal)". The "Teams" tab repeats the same cards and is skipped.
 */
const LEGACY_TAB_KIND: Record<string, { kind: 'base' | 'insert'; auto: boolean; relic: boolean } | null> = {
  base: { kind: 'base', auto: false, relic: false },
  inserts: { kind: 'insert', auto: false, relic: false },
  autographs: { kind: 'insert', auto: true, relic: false },
  memorabilia: { kind: 'insert', auto: false, relic: true },
  'autographs & memorabilia': { kind: 'insert', auto: true, relic: true },
  teams: null,
}

function parseLegacyChecklist(html: string): { subsets: ChecklistSubset[]; tabs: Record<string, string[]> } | null {
  const at = html.search(/<h2[^>]*>\s*Checkliste?\s*<\/h2>/i)
  if (at < 0) return null
  const seg = html.slice(at)
  const titles = [...seg.matchAll(/<span class="kt-title-text"[^>]*>([\s\S]*?)<\/span>/g)].map((m) => decode(m[1]!.replace(/<[^>]+>/g, '')).trim())
  let panels = seg.split(/<div class="wp-block-kadence-tab kt-tab-inner-content kt-inner-tab-(\d+)[^"]*"[^>]*>/)
  // Oldest pages: no tabs, one list of <h3> subsets under the heading.
  if (panels.length < 3) {
    const after = seg.slice(seg.indexOf('</h2>') + 5)
    const end = after.search(/<h2[^>]*>/)
    panels = ['', '1', end >= 0 ? after.slice(0, end) : after]
    titles.splice(0, titles.length, '(no tabs)')
  }
  const subsets: ChecklistSubset[] = []
  const tabs: Record<string, string[]> = {}
  for (let i = 1; i < panels.length; i += 2) {
    const title = titles[Number(panels[i]) - 1] ?? `tab ${panels[i]}`
    const kind = LEGACY_TAB_KIND[title.toLowerCase()]
    if (kind === null) continue // Teams view: duplicates
    const tabMeta = kind ?? null
    tabs[title] = []
    let body = panels[i + 1] ?? ''
    const stop = body.search(/<h2[^>]*>/)
    if (stop >= 0) body = body.slice(0, stop)
    for (const block of body.split(/<h3[^>]*>/).slice(1)) {
      const name = decode(block.slice(0, block.indexOf('</h3>')).replace(/<[^>]+>/g, '')).trim()
      if (!name) continue
      tabs[title]!.push(name)
      // Without tabs, infer from the subset title.
      const meta = tabMeta ?? {
        kind: /^base( set)?$/i.test(name) ? ('base' as const) : ('insert' as const),
        auto: /autograph|signature|signed/i.test(name),
        relic: /memorabilia|relic|swatch|patch|kit/i.test(name),
      }
      const parallels = [...block.matchAll(/<li[^>]*>\s*<strong>([\s\S]*?)<\/strong>/g)]
        .map((m) => parseParallel(m[1]!))
        .filter((p): p is NonNullable<typeof p> => !!p)
      const lines = [...block.matchAll(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/g)]
        .flatMap((m) => m[1]!.split(/<br\s*\/?>/i))
        .map((l) => l.trim())
        .filter((l) => l && !/^<strong>/i.test(l))
      const cards = lines
        .map((l) => parseCardEntry(l))
        .filter((c): c is NonNullable<typeof c> => !!c && (c.number !== null || c.team !== undefined))
      if (!cards.length) continue
      const printRuns = [...new Set(cards.map((c) => c.printRun))]
      const isBase = meta.kind === 'base' && /^base( set)?$/i.test(name)
      subsets.push({
        name: isBase ? null : name,
        kind: meta.kind,
        ...(meta.auto ? {} : { autograph: 'none' as const }),
        ...(meta.relic ? {} : { relic: 'none' as const }),
        ...(printRuns.length === 1 && printRuns[0] ? { base_print_run: printRuns[0] } : {}),
        cards: cards.map((c) => ({
          number: c.number,
          player: c.player,
          ...(c.team ? { team: c.team } : {}),
          ...(c.rookie || /\bRC\b/.test(c.player) ? { rookie: true } : {}),
          ...(c.printRun && printRuns.length > 1 ? { print_run: c.printRun } : {}),
        })),
        parallels: parallels.map((p) => ({ name: p.name, print_run: p.print_run })),
      })
    }
  }
  return subsets.length ? { subsets, tabs } : null
}
