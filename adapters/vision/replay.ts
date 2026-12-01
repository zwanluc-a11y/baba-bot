import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { defaultConfig } from '../../core/config/schema.ts'
import { fromModelOutput, modelOutputSchema } from '../../core/extraction/model-output.ts'
import { PROMPT_VERSION } from '../../core/extraction/prompt.ts'
import {
  VisionError,
  type ExtractInput,
  type ExtractionResult,
  type VisionProvider,
} from '../../core/ports/vision.ts'

/**
 * Recording format: fixtures/cards/<slug>/recordings/<model>__<promptVersion>.json
 * Stored after a live run so tests and evals can replay results without API costs.
 */
export interface Recording {
  model: string
  promptVersion: string
  recordedAt: string
  raw: unknown
  usage: ExtractionResult['usage']
  servedByFallback: boolean
}

export function recordingPath(cardsDir: string, slug: string, model: string, promptVersion: string): string {
  return path.join(cardsDir, slug, 'recordings', `${model}__${promptVersion}.json`)
}

export function saveRecording(cardsDir: string, slug: string, result: ExtractionResult): string {
  const file = recordingPath(cardsDir, slug, result.model, result.promptVersion)
  mkdirSync(path.dirname(file), { recursive: true })
  const rec: Recording = {
    model: result.model,
    promptVersion: result.promptVersion,
    recordedAt: new Date().toISOString(),
    raw: result.raw,
    usage: result.usage,
    servedByFallback: result.servedByFallback,
  }
  writeFileSync(file, JSON.stringify(rec, null, 2) + '\n')
  return file
}

/** Replays recordings for the configured model + current prompt version. Costs nothing. */
export class ReplayVisionProvider implements VisionProvider {
  readonly id = 'replay'

  constructor(
    private cardsDir: string,
    private model: string,
    private promptVersion: string = PROMPT_VERSION,
  ) {}

  /** Recordings available for a card, for helpful error messages. */
  available(slug: string): string[] {
    const dir = path.join(this.cardsDir, slug, 'recordings')
    return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : []
  }

  async extract(input: ExtractInput): Promise<ExtractionResult> {
    if (!input.replayKey) throw new VisionError('Replay needs a replayKey (fixture slug)', 'config', false)
    const file = recordingPath(this.cardsDir, input.replayKey, this.model, this.promptVersion)
    if (!existsSync(file)) {
      throw new VisionError(
        `No recording for ${input.replayKey} (${this.model}, ${this.promptVersion}). Available: ${this.available(input.replayKey).join(', ') || 'none'}`,
        'no_recording',
        false,
      )
    }
    const rec = JSON.parse(readFileSync(file, 'utf8')) as Recording
    const parsed = modelOutputSchema.safeParse(rec.raw)
    if (!parsed.success) {
      throw new VisionError(`Recording ${file} does not match the current schema`, 'invalid_output', false)
    }
    return {
      extraction: fromModelOutput(parsed.data, { maxConfidenceSellerNoteOnly: defaultConfig.extraction.maxConfidenceSellerNoteOnly }),
      promptVersion: rec.promptVersion,
      model: rec.model,
      raw: rec.raw,
      usage: { ...rec.usage, durationMs: 0 },
      servedByFallback: rec.servedByFallback,
    }
  }
}
