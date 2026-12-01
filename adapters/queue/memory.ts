import type { JobQueue, PipelineStep, StepJob } from '../../core/ports/queue.ts'

/** In-process queue for tests and the CLI: runs jobs one by one until empty. */
export class MemoryQueue implements JobQueue {
  readonly jobs: { step: PipelineStep; job: StepJob }[] = []
  readonly log: { step: PipelineStep; cardId: string; ok: boolean; error?: string }[] = []
  async enqueue(step: PipelineStep, job: StepJob) {
    this.jobs.push({ step, job })
  }
  async drain(run: (step: PipelineStep, job: StepJob) => Promise<void>) {
    while (this.jobs.length) {
      const { step, job } = this.jobs.shift()!
      try {
        await run(step, job)
        this.log.push({ step, cardId: job.cardId, ok: true })
      } catch (e) {
        this.log.push({ step, cardId: job.cardId, ok: false, error: (e as Error).message })
      }
    }
  }
}
