/**
 * Import Collectosk checklists into local JSON (permission confirmed by BabaYan, 2026-12-01).
 *
 *   pnpm checklist:import                     # all URLs in data/checklists/football/collectosk/sets.txt
 *   pnpm checklist:import --url <set page>    # one page
 *
 * Writes data/checklists/football/collectosk/<slug>.json (overwritten on re-import: never edit by hand,
 * put corrections in data/checklists/overrides/). Polite: ≥ 3 s between requests, 7-day cache.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { CollectoskClient } from '../adapters/checklist/collectosk/client.ts'
import { parseCollectoskPage } from '../adapters/checklist/collectosk/parse.ts'
import { checklistSetSchema } from '../core/checklist/types.ts'

const OUT = path.resolve('data/checklists/football/collectosk')
const { values: args } = parseArgs({ options: { url: { type: 'string' } } })

const urls = args.url
  ? [args.url]
  : readFileSync(path.join(OUT, 'sets.txt'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))

const client = new CollectoskClient({ cacheDir: path.resolve('storage/cache/collectosk') })
let failed = 0
for (const url of urls) {
  try {
    const { html, fromCache } = await client.get(url)
    const { set, warnings } = parseCollectoskPage(html, url)
    const valid = checklistSetSchema.parse({ ...set, imported_at: undefined })
    const slug = new URL(url).pathname.replace(/^\/|\/$/g, '').replace(/-soccer-cards$/, '')
    const file = path.join(OUT, `${slug}.json`)
    const existed = existsSync(file)
    writeFileSync(file, JSON.stringify({ ...valid, imported_at: new Date().toISOString().slice(0, 10) }, null, 2) + '\n')
    const cards = valid.subsets.reduce((a, s) => a + s.cards.length, 0)
    console.log(`✓ ${valid.season} ${valid.manufacturer} ${valid.name}: ${valid.subsets.length} subsets, ${cards} cards${fromCache ? ' (cache)' : ''}${existed ? ' [updated]' : ''}`)
    for (const w of warnings) console.log(`   ! ${w}`)
  } catch (err) {
    failed++
    console.log(`✗ ${url}: ${(err as Error).message}`)
    if (/refused/.test((err as Error).message)) break
  }
}
console.log(`\n${urls.length - failed}/${urls.length} imported, ${client.requests.length} live request(s).`)
process.exitCode = failed ? 1 : 0
