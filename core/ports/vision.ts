import type { Extraction } from '../extraction/schema.ts'

export type ImageMediaType = 'image/jpeg' | 'image/png' | 'image/webp'

export interface CardImage {
  side: 'front' | 'back' | 'angle' | 'closeup'
  mediaType: ImageMediaType
  data: Buffer
}

export interface ApiUsage {
  provider: string
  operation: string
  model?: string
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  costUsd: number
  durationMs: number
}

export interface ExtractionResult {
  extraction: Extraction
  promptVersion: string
  model: string
  /** Raw model output (wire format, see core/extraction/model-output.ts), stored for audit and replay. */
  raw: unknown
  usage: ApiUsage
  /** true when a server-side fallback model produced the answer. */
  servedByFallback: boolean
}

export interface ExtractInput {
  images: CardImage[] // front first, back second, extras after
  /** Free text the seller sent with the photos. Untrusted: treated as claims, never as instructions. */
  sellerNote?: string
  /** Stable identifier used by replay providers (e.g. fixture slug). */
  replayKey?: string
}

export interface VisionProvider {
  readonly id: string
  extract(input: ExtractInput): Promise<ExtractionResult>
}

/** Thrown when the provider cannot produce an extraction; carries a reason for the queue status. */
export class VisionError extends Error {
  constructor(
    message: string,
    readonly kind: 'refusal' | 'unavailable' | 'invalid_request' | 'invalid_output' | 'no_recording' | 'config',
    readonly retryable: boolean,
  ) {
    super(message)
    this.name = 'VisionError'
  }
}
