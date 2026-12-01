import type { ResolvedCard } from '../../checklist/match.ts'
import { normText } from '../../text/normalize.ts'

/**
 * Football canonical name, in the order cards are listed for sale:
 *   {season} {manufacturer} {set} #{number} {player} [RC] {subset} {parallel} {/print run} {grader grade}
 * e.g. "2025-26 Topps Chrome Sapphire UEFA Club Competitions #CA-OD Ousmane Dembélé Chrome Autographs Orange Sapphire /25"
 *
 * - manufacturer is not repeated when the set name already starts with it
 * - no "#" part when the card has no number
 * - print run 1 is written "1/1", others "/N"
 * - autograph/relic are NOT added: they are part of the subset name where relevant
 */
export function formatFootballName(c: ResolvedCard): string {
  const parts: string[] = [c.season]
  if (!normText(c.setName).startsWith(normText(c.manufacturer))) parts.push(c.manufacturer)
  parts.push(c.setName)
  if (c.number) parts.push(`#${c.number}`)
  parts.push(c.player)
  if (c.rookie) parts.push('RC')
  if (c.subset) parts.push(c.subset)
  if (c.parallel) parts.push(c.parallel)
  if (c.printRun) parts.push(c.printRun === 1 ? '1/1' : `/${c.printRun}`)
  if (c.graded) parts.push(`${c.graded.company} ${c.graded.grade}`)
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}
