/**
 * Pipeline worker: pulls step jobs from pg-boss and runs them.
 *   pnpm worker
 * Retries with backoff are handled by pg-boss (adapters/queue/pgboss.ts); each step records its
 * status and reason on the card, so the dashboard always shows where a card is and why.
 */
import 'dotenv/config'
import { PgBossQueue } from '../adapters/queue/pgboss.ts'
import { runStep } from '../core/pipeline/steps.ts'
import { PIPELINE_STEPS } from '../core/ports/queue.ts'
import { createDb } from '../db/client.ts'
import type { AnyDb } from '../db/pipeline-repo.ts'
import { depsFromEnv } from './deps.ts'

const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set')
const { db, close } = createDb(url)
const queue = await PgBossQueue.start(url)
const deps = depsFromEnv(db as unknown as AnyDb, queue)

for (const step of PIPELINE_STEPS) {
  await queue.work(step, async (job) => {
    const t = Date.now()
    try {
      await runStep(step, job, deps)
      console.log(`✓ ${step} ${job.cardId} (${Date.now() - t} ms)`)
    } catch (e) {
      console.log(`✗ ${step} ${job.cardId}: ${(e as Error).message}`)
      throw e // let pg-boss retry / dead-letter
    }
  })
}
console.log(`worker running: ${PIPELINE_STEPS.join(' → ')} | vision=${deps.vision.id} prices=${deps.prices.map((p) => p.id).join(',')} fx=${deps.fx.id}`)

const shutdown = async () => {
  await queue.stop()
  await close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
