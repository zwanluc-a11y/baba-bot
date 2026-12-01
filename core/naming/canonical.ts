import { getCategory } from '../categories/registry.ts'
import type { ResolvedCard } from '../checklist/match.ts'

/** Canonical (sale) name of a resolved card; formatting is owned by the category plugin. */
export function canonicalName(card: ResolvedCard): string {
  const plugin = getCategory(card.category)
  if (!plugin) throw new Error(`No category plugin for "${card.category}"`)
  return plugin.formatCanonicalName(card)
}
