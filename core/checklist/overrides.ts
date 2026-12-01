import { z } from 'zod'
import { normSeason, normText } from '../text/normalize.ts'
import { parallelSchema, type ChecklistSet } from './types.ts'

/**
 * Curation layer on top of imported checklists (data/checklists/overrides/<category>/*.json).
 * Imports are replaced on every re-import; overrides are ours and survive. They hold:
 *  - display names (how cards are sold/searched), keeping the source name as alias
 *  - facts the source does not have (autograph type, relic)
 *  - corrections where the source is wrong or incomplete (with a note why)
 */
const subsetOverride = z.object({
  /** Source subset name to apply to (null = base set). */
  subset: z.string().nullable(),
  display_name: z.string().nullable().optional(),
  autograph: z.enum(['sticker', 'on_card', 'none']).optional(),
  relic: z.enum(['none', 'jersey', 'patch', 'other']).optional(),
  /** Rename parallels: source name → display name. */
  rename_parallels: z.record(z.string(), z.string()).optional(),
  add_parallels: z.array(parallelSchema).optional(),
  cards: z
    .array(
      z.object({
        player: z.string(),
        printed_number: z.string().optional(),
        print_run: z.number().int().positive().optional(),
      }),
    )
    .optional(),
  note: z.string().optional(),
})

export const overrideSchema = z.object({
  match: z.object({ manufacturer: z.string(), season: z.string(), name: z.string() }),
  display_name: z.string().optional(),
  aliases: z.array(z.string()).optional(),
  /** Append a word to every named parallel in the set (e.g. " Sapphire"), except the listed names. */
  parallel_suffix: z.object({ suffix: z.string(), except: z.array(z.string()).default([]) }).optional(),
  subsets: z.array(subsetOverride).default([]),
  note: z.string().optional(),
})
export type ChecklistOverride = z.infer<typeof overrideSchema>

export function overrideMatches(o: ChecklistOverride, s: ChecklistSet): boolean {
  return (
    normText(o.match.manufacturer) === normText(s.manufacturer) &&
    normSeason(o.match.season) === normSeason(s.season) &&
    normText(o.match.name) === normText(s.name)
  )
}

/** Returns a new set with the override applied. Unknown subsets/cards in the override throw (typos must not pass silently). */
export function applyOverride(set: ChecklistSet, o: ChecklistOverride): ChecklistSet {
  const out: ChecklistSet = structuredClone(set)
  if (o.display_name && o.display_name !== out.name) {
    out.aliases = [...new Set([...out.aliases, out.name, ...(o.aliases ?? [])])]
    out.name = o.display_name
  } else if (o.aliases) out.aliases = [...new Set([...out.aliases, ...o.aliases])]

  if (o.parallel_suffix) {
    const { suffix, except } = o.parallel_suffix
    const skip = new Set(except.map(normText))
    for (const sub of out.subsets) {
      for (const p of sub.parallels) {
        if (!p.name || skip.has(normText(p.name)) || normText(p.name).endsWith(normText(suffix))) continue
        p.aliases = [...new Set([...(p.aliases ?? []), p.name])]
        p.name = `${p.name}${suffix}`
      }
    }
  }

  for (const so of o.subsets) {
    const sub = out.subsets.find((x) => (x.name === null && so.subset === null) || (x.name && so.subset && normText(x.name) === normText(so.subset)))
    if (!sub) throw new Error(`Override for ${set.season} ${set.name}: subset "${so.subset}" not found`)
    if (so.display_name !== undefined && so.display_name !== sub.name) {
      if (sub.name) sub.aliases = [...new Set([...(sub.aliases ?? []), sub.name])]
      sub.name = so.display_name
    }
    if (so.autograph) sub.autograph = so.autograph
    if (so.relic) sub.relic = so.relic
    for (const [from, to] of Object.entries(so.rename_parallels ?? {})) {
      const p = sub.parallels.find((x) => x.name && normText(x.name) === normText(from))
      if (!p) throw new Error(`Override for ${set.name} / ${so.subset}: parallel "${from}" not found`)
      p.aliases = [...new Set([...(p.aliases ?? []), from])]
      p.name = to
    }
    for (const add of so.add_parallels ?? []) sub.parallels.push(add)
    for (const co of so.cards ?? []) {
      const card = sub.cards.find((c) => normText(c.player) === normText(co.player))
      if (!card) throw new Error(`Override for ${set.name} / ${so.subset}: card "${co.player}" not found`)
      if (co.printed_number) card.printed_number = co.printed_number
      if (co.print_run) card.print_run = co.print_run
    }
  }
  return out
}
