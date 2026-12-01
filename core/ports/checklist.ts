import type { ChecklistSet } from '../checklist/types.ts'

export interface SetQuery {
  category: string
  manufacturer?: string | null
  season?: string | null
}

/**
 * Source of checklist data. Implementations: local JSON files (now), Collectosk import (later).
 * The matcher only needs the candidate sets; scoring happens in core/checklist/match.ts.
 */
export interface ChecklistProvider {
  readonly id: string
  /** Sets that could match. Loose: filtering on manufacturer/season is a hint, not a hard rule. */
  findSets(q: SetQuery): Promise<ChecklistSet[]>
}
