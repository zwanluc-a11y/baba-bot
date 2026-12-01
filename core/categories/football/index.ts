import type { CategoryPlugin } from '../types.ts'
import { formatFootballName } from './name.ts'

export const football: CategoryPlugin = {
  id: 'football',
  label: 'Voetbalkaarten',
  enabled: true,
  formatCanonicalName: formatFootballName,
  extractionHints: `Football (soccer) trading cards: Topps (Chrome, Finest, Merlin, Museum Collection, UEFA Club Competitions, Stadium Club…), Panini (Prizm, Select, Donruss, Obsidian, Immaculate…), Futera and similar.
- season_or_year: use the season as printed, e.g. "2025-26" or a single year "2024". Look at the copyright line on the back.
- set_name: the product name without manufacturer and year, e.g. "Chrome UEFA Club Competitions". Only what is printed or unambiguously identifiable from the design; otherwise lower confidence.
- card_number: as printed on the back, including any prefix (e.g. "64", "BCA-LY", "RS-12").
- insert_name: named insert/subset (e.g. "Future Stars", "Kaboom!") printed on the card; null for base cards. Do not put the parallel colour here.
- parallel_observed: describe colour/finish/pattern exactly as seen (e.g. "gold refractor border", "wave pattern", "plain chrome, no colour"). Refractor sheen is often invisible in a flat photo: say so in evidence and keep confidence low.
- serial_number: only if a stamped/printed serial like "23/99" is visible. Read digits carefully.
- Stickers (Panini album stickers) and game cards (Match Attax, Adrenalyn XL) are out of scope: flag them in scope.`,
}
