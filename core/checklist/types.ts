import { z } from 'zod'

/**
 * Local checklist format: one JSON file per set in data/checklists/<category>/<slug>.json.
 * Filled by hand, by an official checklist, or by an importer (Collectosk, later).
 *
 * Only put in facts you know. A partial checklist (just the cards we have seen) is fine:
 * the matcher reports "not in checklist" instead of guessing.
 */
const autographType = z.enum(['sticker', 'on_card', 'none'])
const relicType = z.enum(['none', 'jersey', 'patch', 'other'])

export const parallelSchema = z.object({
  /** Name as sold, e.g. "Orange Sapphire", "Winter Camo", "Silver Prizm". null = exists but name unknown. */
  name: z.string().nullable(),
  /** null = unnumbered. */
  print_run: z.number().int().positive().nullable(),
  /** Visual description used to match parallel_observed, e.g. "orange", "camo blue white". */
  finish_hint: z.string().optional(),
  /** Alternative names sellers use. */
  aliases: z.array(z.string()).optional(),
})

export const checklistCardSchema = z.object({
  /** As printed (with prefix), null when the card has no number. */
  number: z.string().nullable(),
  player: z.string(),
  team: z.string().optional(),
  rookie: z.boolean().optional(),
  /** Print run of this card's base version when it differs per card (e.g. one player /10, others /49). */
  print_run: z.number().int().positive().optional(),
  /** Code printed on the card when the checklist numbers it differently (e.g. checklist "39", card "IA-LS"). */
  printed_number: z.string().optional(),
})

export const subsetSchema = z.object({
  /** null = base set. Otherwise insert/subset name, e.g. "Chrome Autographs", "Field Level". */
  name: z.string().nullable(),
  /** Other names for this subset (e.g. the source's name when a display name is used). */
  aliases: z.array(z.string()).optional(),
  kind: z.enum(['base', 'insert']),
  /** Known autograph type for this subset; omit if unknown. */
  autograph: autographType.optional(),
  relic: relicType.optional(),
  /** Does the base (non-parallel) version exist? Default true. */
  has_base_version: z.boolean().optional(),
  /** Print run of the base version of this subset (e.g. Immaculate Autographs /10). */
  base_print_run: z.number().int().positive().nullable().optional(),
  cards: z.array(checklistCardSchema),
  parallels: z.array(parallelSchema).default([]),
})

export const checklistSetSchema = z.object({
  category: z.string(),
  manufacturer: z.string(),
  /** Season as used in the canonical name: "2025-26" or "2021". */
  season: z.string(),
  /** Set name without manufacturer and season, e.g. "Chrome Sapphire UEFA Club Competitions". */
  name: z.string(),
  aliases: z.array(z.string()).default([]),
  release_date: z.string().nullable().optional(),
  /** Where the data came from: "manual", "official-checklist", "collectosk", … */
  source: z.string(),
  /** true when only part of the set is entered. */
  partial: z.boolean().default(false),
  /** Date of the last import (importers only). */
  imported_at: z.string().optional(),
  subsets: z.array(subsetSchema).min(1),
})

export type ChecklistSet = z.infer<typeof checklistSetSchema>
export type ChecklistSubset = z.infer<typeof subsetSchema>
export type ChecklistCard = z.infer<typeof checklistCardSchema>
export type ChecklistParallel = z.infer<typeof parallelSchema>
export type AutographType = z.infer<typeof autographType>

/** A concrete variant a card can be: base version or one parallel, within one subset. */
export interface Variant {
  subset: ChecklistSubset
  card: ChecklistCard
  /** null = base (non-parallel) version of the subset. */
  parallel: ChecklistParallel | null
  printRun: number | null
}
