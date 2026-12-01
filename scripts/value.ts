/**
 * End-to-end (without queue/DB) on the fixture cards: replayed extraction → checklist match →
 * canonical name → comps (mock) → EUR → valuation. No paid API calls.
 *
 *   pnpm value                # all fixture cards
 *   pnpm value --only <slug>
 */
import 'dotenv/config'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { LocalJsonChecklistProvider } from '../adapters/checklist/local-json.ts'
import { MockFxProvider } from '../adapters/fx/mock.ts'
import { MockPriceProvider } from '../adapters/prices/mock.ts'
import { ReplayVisionProvider } from '../adapters/vision/replay.ts'
import { matchChecklist } from '../core/checklist/match.ts'
import { defaultConfig } from '../core/config/schema.ts'
import { canonicalName } from '../core/naming/canonical.ts'
import { priceCard } from '../core/pricing/price-card.ts'
import { valueCard } from '../core/valuation/value.ts'

const { values: args } = parseArgs({ options: { only: { type: 'string' } } })
const CARDS = path.resolve('fixtures/cards')
const cfg = defaultConfig
const today = new Date().toISOString().slice(0, 10)
const vision = new ReplayVisionProvider(CARDS, process.env.VISION_MODEL ?? 'claude-opus-5-5')
const checklist = new LocalJsonChecklistProvider(path.resolve('data/checklists'))
const prices = new MockPriceProvider(path.resolve('fixtures/prices'))
const fx = new MockFxProvider()
const eur = (c: number | null) => (c === null ? '–' : `€${(c / 100).toFixed(2)}`)

for (const slug of readdirSync(CARDS).filter((d) => !d.startsWith('_') && existsSync(path.join(CARDS, d, 'expected.json'))).filter((s) => !args.only || s === args.only).sort()) {
  const { extraction } = await vision.extract({ images: [], replayKey: slug })
  const sets = await checklist.findSets({ category: extraction.category.value ?? 'football', manufacturer: extraction.manufacturer.value })
  const match = matchChecklist(extraction, sets, cfg.checklist)
  console.log(`\n■ ${slug}`)
  if (!match.resolved) {
    console.log(`  identity: ${match.status} [${match.flags.join(', ')}] → human`)
    continue
  }
  const name = canonicalName(match.resolved)
  const set = sets.find((s) => s.name === match.resolved!.setName && s.season === match.resolved!.season)
  const pricing = await priceCard({ card: match.resolved, canonicalName: name, providers: [prices], fx }, cfg)
  const v = valueCard({ card: match.resolved, comps: pricing.comps, today, releaseDate: set?.release_date ?? null, extraction }, cfg)
  console.log(`  ${name}${match.status !== 'matched' ? `  (${match.status})` : ''}`)
  console.log(`  value ${eur(v.marketValueCents)} [${v.method}] → zone ${v.zone} | offer ${eur(v.offerCents)}${v.offerPct ? ` (${Math.round(v.offerPct * 100)}%)` : ''}${v.proposalReady ? ' ✓ proposal' : ''}`)
  if (v.indicative) console.log(`  indicative: low ${eur(v.indicative.lowCents)} high ${eur(v.indicative.highCents)} point ${eur(v.indicative.pointCents)} (${v.indicative.basis})`)
  if (v.flags.length || match.flags.length) console.log(`  flags: ${[...match.flags, ...v.flags].join(', ')}`)
  for (const r of v.reasons) console.log(`   · ${r}`)
}
console.log('\n(Prices come from SYNTHETIC fixtures in fixtures/prices: not market data.)')
