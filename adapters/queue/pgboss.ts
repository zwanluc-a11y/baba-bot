import { PgBoss } from 'pg-boss'
import { PIPELINE_STEPS, type JobQueue, type PipelineStep, type StepJob } from '../../core/ports/queue.ts'

/**
 * pg-boss job queue (Postgres-backed, no Redis). One queue per pipeline step.
 * Retries with exponential backoff; after the last retry the job lands in the dead-letter queue
 * and the step has already set the card to "waiting_external"/"error" with the reason.
 */
export const QUEUE_OPTIONS = { retryLimit: 6, retryDelay: 30, retryBackoff: true, retryDelayMax: 3600, expireInSeconds: 15 * 60 }

export class PgBossQueue implements JobQueue {
  constructor(private boss: PgBoss) {}

  static async start(connectionString: string): Promise<PgBossQueue> {
    const boss = new PgBoss(connectionString)
    boss.on('error', (e: unknown) => console.error('[pg-boss]', e))
    await boss.start()
    await boss.createQueue('pipeline-dead-letter').catch(() => {})
    for (const step of PIPELINE_STEPS) {
      await boss.createQueue(`pipeline-${step}`, { ...QUEUE_OPTIONS, deadLetter: 'pipeline-dead-letter' }).catch(() => {})
    }
    return new PgBossQueue(boss)
  }

  get raw() {
    return this.boss
  }

  async enqueue(step: PipelineStep, job: StepJob) {
    // singletonKey: one pending job per card per step (no duplicate work on double submits)
    await this.boss.send(`pipeline-${step}`, job, { singletonKey: job.cardId })
  }

  async work(step: PipelineStep, handler: (job: StepJob) => Promise<void>) {
    await this.boss.work<StepJob>(`pipeline-${step}`, async (jobs) => {
      for (const j of jobs) await handler({ ...j.data, attempt: (j as unknown as { retryCount?: number }).retryCount ?? 0 })
    })
  }

  async stop() {
    await this.boss.stop({ graceful: true })
  }
}
