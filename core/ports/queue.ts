export const PIPELINE_STEPS = ['extract', 'match', 'price', 'value'] as const
export type PipelineStep = (typeof PIPELINE_STEPS)[number]

export interface StepJob {
  cardId: string
  /** Number of earlier attempts of this step (from the queue), for status reporting. */
  attempt?: number
}

export interface JobQueue {
  enqueue(step: PipelineStep, job: StepJob): Promise<void>
}

/** Thrown by a step that should be retried later by the queue (external outage). */
export class RetryLaterError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RetryLaterError'
  }
}
