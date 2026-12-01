import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { tokenCostUsd } from '../../core/costs/model-prices.ts'
import { fromModelOutput, modelOutputSchema } from '../../core/extraction/model-output.ts'
import { defaultConfig } from '../../core/config/schema.ts'
import { buildSystemPrompt, PROMPT_VERSION, sellerNoteBlock, USER_INSTRUCTION } from '../../core/extraction/prompt.ts'
import {
  VisionError,
  type ExtractInput,
  type ExtractionResult,
  type VisionProvider,
} from '../../core/ports/vision.ts'

export const DEFAULT_BASE_URL = 'https://api.anthropic.com'

export interface AnthropicVisionOptions {
  model: string
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** Server-side fallback when the primary model declines (refusal). */
  fallbacks: boolean
  apiKey?: string
  /**
   * API endpoint. Pinned explicitly so an environment-wide ANTHROPIC_BASE_URL (set by some
   * hosting/sandbox environments) never redirects our key and photos elsewhere.
   */
  baseURL?: string
  /** Confidence cap for seller-note-only values; defaults to the config default. */
  maxConfidenceSellerNoteOnly?: number
  /** Injected in tests to capture requests; defaults to global fetch. */
  fetch?: typeof fetch
}

/**
 * Claude vision extraction with structured outputs (JSON schema from Zod).
 * Uses the beta Messages endpoint for the server-side `fallbacks` parameter.
 * Adaptive thinking is on by default on current models; depth is set with `effort`.
 */
export class AnthropicVisionProvider implements VisionProvider {
  readonly id = 'anthropic'
  private client: Anthropic
  private system = buildSystemPrompt()

  constructor(private opts: AnthropicVisionOptions) {
    if (!opts.apiKey && !process.env.ANTHROPIC_API_KEY) {
      throw new VisionError('ANTHROPIC_API_KEY is not set', 'config', false)
    }
    this.client = new Anthropic({
      apiKey: opts.apiKey,
      baseURL: opts.baseURL ?? DEFAULT_BASE_URL,
      maxRetries: 2,
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    })
  }

  async extract(input: ExtractInput): Promise<ExtractionResult> {
    const started = Date.now()
    const content: Anthropic.Beta.BetaContentBlockParam[] = []
    input.images.forEach((img, i) => {
      content.push({ type: 'text', text: `Photo ${i + 1}: ${img.side}` })
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: img.mediaType, data: img.data.toString('base64') },
      })
    })
    if (input.sellerNote?.trim()) content.push({ type: 'text', text: sellerNoteBlock(input.sellerNote.trim()) })
    content.push({ type: 'text', text: USER_INSTRUCTION })

    let response
    try {
      response = await this.client.beta.messages.parse({
        model: this.opts.model,
        max_tokens: 16000,
        // Stable system prompt first so it can be cached across cards.
        system: [{ type: 'text', text: this.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content }],
        output_config: { effort: this.opts.effort, format: betaZodOutputFormat(modelOutputSchema) },
        ...(this.opts.fallbacks
          ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
          : {}),
      })
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError) {
        throw new VisionError(`Claude API temporarily unavailable: ${err.message}`, 'unavailable', true)
      }
      if (err instanceof Anthropic.APIConnectionError) {
        throw new VisionError(`Cannot reach Claude API: ${err.message}`, 'unavailable', true)
      }
      if (err instanceof Anthropic.BadRequestError || err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
        // Our request or key is wrong: retrying will not help and every next card fails the same way.
        throw new VisionError(`Claude API rejected the request (${err.status}): ${err.message}`, 'invalid_request', false)
      }
      if (err instanceof Anthropic.APIError) {
        throw new VisionError(`Claude API error ${err.status}: ${err.message}`, 'unavailable', (err.status ?? 0) >= 500)
      }
      throw err
    }

    const usage = response.usage
    const model = response.model
    const apiUsage = {
      provider: 'anthropic',
      operation: 'extract',
      model,
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      cacheReadTokens: usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
      costUsd: tokenCostUsd(model, {
        inputTokens: usage.input_tokens,
        outputTokens: usage.output_tokens,
        cacheReadTokens: usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
      }),
      durationMs: Date.now() - started,
    }

    if (response.stop_reason === 'refusal') {
      throw new VisionError(
        `Model declined (${response.stop_details?.category ?? 'unknown'}): ${response.stop_details?.explanation ?? ''}`,
        'refusal',
        false,
      )
    }
    if (response.stop_reason === 'max_tokens' || !response.parsed_output) {
      throw new VisionError(`No valid structured output (stop_reason=${response.stop_reason})`, 'invalid_output', true)
    }

    const servedByFallback = (usage.iterations ?? []).some((it) => it.type === 'fallback_message')
    return {
      extraction: fromModelOutput(response.parsed_output, {
        maxConfidenceSellerNoteOnly: this.opts.maxConfidenceSellerNoteOnly ?? defaultConfig.extraction.maxConfidenceSellerNoteOnly,
      }),
      promptVersion: PROMPT_VERSION,
      model,
      raw: response.parsed_output,
      usage: apiUsage,
      servedByFallback,
    }
  }
}
