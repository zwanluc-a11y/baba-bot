import type { MatchResult } from '../checklist/match.ts'
import { normSeason, normText } from '../text/normalize.ts'
import type { Expected } from './score.ts'

/**
 * Scores the identity AFTER checklist matching: does the system end up with the right card,
 * variant and canonical name? (Extraction accuracy is scored separately in score.ts.)
 */
export const IDENTITY_CHECKS = ['matched', 'season', 'player', 'subset', 'parallel', 'autograph', 'canonical_name'] as const
export type IdentityCheck = (typeof IDENTITY_CHECKS)[number]

export interface IdentityScore {
  check: IdentityCheck
  outcome: 'correct' | 'wrong' | 'skipped'
  expected: unknown
  got: unknown
}

const list = (v: string | string[]) => (Array.isArray(v) ? v : [v])

export function scoreIdentity(exp: Expected, match: MatchResult, canonical: string | null): IdentityScore[] {
  const r = match.resolved
  const f = exp.fields
  const row = (check: IdentityCheck, expected: unknown, got: unknown, ok: boolean | null): IdentityScore => ({
    check,
    expected,
    got,
    outcome: ok === null ? 'skipped' : ok ? 'correct' : 'wrong',
  })
  return [
    row('matched', 'matched', match.status, match.status === 'matched'),
    row('season', f.season_or_year, r?.season ?? null, f.season_or_year === undefined ? null : !!r && list(f.season_or_year).some((s) => normSeason(s) === normSeason(r.season))),
    row('player', f.player, r?.player ?? null, f.player === undefined ? null : !!r && list(f.player).some((p) => normText(p) === normText(r.player))),
    row(
      'subset',
      f.insert_name,
      r?.subset ?? null,
      f.insert_name === undefined ? null : f.insert_name === null ? !!r && r.subset === null : !!r && r.subset !== null && list(f.insert_name).some((n) => normText(n) === normText(r.subset!)),
    ),
    row('parallel', f.parallel, r?.parallel ?? null, f.parallel === undefined ? null : !!r && (r.parallel ?? null) === f.parallel),
    row('autograph', f.autograph, r?.autograph ?? null, f.autograph === undefined ? null : !!r && r.autograph === f.autograph),
    row('canonical_name', exp.canonical_name, canonical, exp.canonical_name === undefined ? null : canonical === exp.canonical_name),
  ]
}
