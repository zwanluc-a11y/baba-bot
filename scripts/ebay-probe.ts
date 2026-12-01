/**
 * Checks eBay Marketplace Insights access and shows, per fixture card, what eBay returns and the
 * resulting valuation. Free (eBay API), but needs EBAY_CLIENT_ID / EBAY_CLIENT_SECRET.
 *   pnpm ebay:probe [--only <slug>] [--marketplaces EBAY_US,EBAY_GB]
 * Prints a summary only; eBay data is not written to the repository.
 */
import 'dotenv/config'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { LocalJsonChecklistProvider } from '../adapters/checklist/local-json.ts'
import { MockFxProvider } from '../adapters/fx/mock.ts'
import { EbaySoldProvider } from '../adapters/prices/ebay.ts'
import { ReplayVisionProvider } from '../adapters/vision/replay.ts'
import { matchChecklist } from '../core/checklist/match.ts'
import { defaultConfig } from '../core/config/schema.ts'
import { canonicalName } from '../core/naming/canonical.ts'
import { priceCard } from '../core/pricing/price-card.ts'
import { classifyListing, listingQuery } from '../core/pricing/title-match.ts'
import { valueCard } from '../core/valuation/value.ts'

const { values: args } = parseArgs({ options: { only: { type: 'string' }, marketplaces: { type: 'string', default: 'EBAY_US' } } })
const CARDS = path.resolve('fixtures/cards')
const cfg = defaultConfig
const today = new Date().toISOString().slice(0, 10)
const ebay = new EbaySoldProvider({
  clientId: process.env.EBAY_CLIENT_ID ?? '',
  clientSecret: process.env.EBAY_CLIENT_SECRET ?? '',
  marketplaces: args.marketplaces!.split(','),
})
const vision = new ReplayVisionProvider(CARDS, 'claude-opus-5-5')
const checklist = new LocalJsonChecklistProvider(path.resolve('data/checklists'))
const eur = (c: number | null) => (c === null ? '–' : `€${(c / 100).toFixed(0)}`)

const slugs = readdirSync(CARDS).filter((d) => !d.startsWith('_') && existsSync(path.join(CARDS, d, 'expected.json'))).filter((s) => !args.only || s === args.only).sort()
let ok = true
for (const slug of slugs) {
  const { extraction } = await vision.extract({ images: [], replayKey: slug })
  const sets = await checklist.findSets({ category: 'football', manufacturer: extraction.manufacturer.value })
  const m = matchChecklist(extraction, sets, cfg.checklist)
  if (!m.resolved) continue
  const name = canonicalName(m.resolved)
  const q = listingQuery(m.resolved)
  console.log(`\n■ ${name}\n  query: "${q}"`)
  try {
    for (const mp of args.marketplaces!.split(',')) {
      const raw = await ebay.searchSold(q, mp)
      const classes = raw.map((s) => classifyListing(s.title ?? '', m.resolved!).relation ?? 'dropped')
      const count = (k: string) => classes.filter((c) => c === k).length
      console.log(`  ${mp}: ${raw.length} sold | exact ${count('exact')} | other parallel ${count('adjacent_parallel')} | same player ${count('same_player')} | dropped ${count('dropped')}`)
      for (const [i, s] of raw.slice(0, 4).entries()) console.log(`    ${classes[i]!.padEnd(17)} ${s.lastSoldPrice?.value} ${s.lastSoldPrice?.currency} ${s.lastSoldDate?.slice(0, 10)}  ${s.title?.slice(0, 90)}`)
    }
    const pr = await priceCard({ card: m.resolved, canonicalName: name, providers: [ebay], fx: new MockFxProvider() }, cfg)
    const v = valueCard({ card: m.resolved, comps: pr.comps, today, extraction }, cfg)
    console.log(`  → value ${eur(v.marketValueCents)} [${v.method}] zone ${v.zone} offer ${eur(v.offerCents)}`)
  } catch (e) {
    ok = false
    console.log(`  ✗ ${(e as Error).message}`)
    if (/rejected|denied/.test((e as Error).message)) break // same answer for every card
  }
}
console.log('\n(FX: fixed mock rate 1 USD = €0.92 until the ECB source is enabled.)')
process.exitCode = ok ? 0 : 1
