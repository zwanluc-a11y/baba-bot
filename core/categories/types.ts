import type { ResolvedCard } from '../checklist/match.ts'
import type { Extraction } from '../extraction/schema.ts'

/**
 * A card category (football, pokemon, …) as a plugin. Adding a category means adding a
 * folder under core/categories/ and registering it in registry.ts. No pipeline changes.
 * Later phases add: comp rules.
 */
export interface CategoryPlugin {
  id: Extraction['category']['value'] & string
  label: string
  /** Extra extraction guidance appended to the shared system prompt. */
  extractionHints: string
  /** Is this category accepted for buying right now? */
  enabled: boolean
  /** The exact name a card is sold under; key for all price lookups. */
  formatCanonicalName(card: ResolvedCard): string
}
