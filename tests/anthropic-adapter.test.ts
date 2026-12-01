import { describe, expect, it } from 'vitest'
import { AnthropicVisionProvider } from '../adapters/vision/anthropic.ts'
import { VisionError } from '../core/ports/vision.ts'
import { makeModelOutput } from './helpers.ts'

/** Fake fetch: records the request body and returns a canned Messages API response. No network. */
function fakeFetch(response: Record<string, unknown>) {
  const calls: { url: string; body: any; headers: Headers }[] = []
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) })
    return new Response(JSON.stringify(response), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return { fn, calls }
}

const baseResponse = {
  id: 'msg_test',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  stop_sequence: null,
  usage: { input_tokens: 4000, output_tokens: 1500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
}

const img = { side: 'front' as const, mediaType: 'image/jpeg' as const, data: Buffer.from('fake') }

describe('AnthropicVisionProvider (mocked HTTP)', () => {
  it('sends images + structured output format + fallbacks and parses the result', async () => {
    const { fn, calls } = fakeFetch({
      ...baseResponse,
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify(makeModelOutput()) }],
    })
    const p = new AnthropicVisionProvider({ model: 'claude-opus-5-5', effort: 'high', fallbacks: true, apiKey: 'test', fetch: fn })
    const r = await p.extract({ images: [img, { ...img, side: 'back' }] })

    const body = calls[0]!.body
    expect(body.model).toBe('claude-opus-5-5')
    expect(body.output_config.effort).toBe('high')
    expect(body.output_config.format.type).toBe('json_schema')
    expect(body.fallbacks).toBe('default')
    expect(body.thinking).toBeUndefined() // adaptive by default; never budget_tokens
    expect(body.temperature).toBeUndefined()
    expect(calls[0]!.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01')
    expect(body.messages[0].content.filter((b: any) => b.type === 'image')).toHaveLength(2)

    expect(r.extraction.player.value).toBe('Lamine Yamal')
    expect(r.usage.costUsd).toBeCloseTo((4000 * 4 + 1500 * 20) / 1e6)
    expect(r.servedByFallback).toBe(false)
  })

  it('turns a refusal into a non-retryable VisionError', async () => {
    const { fn } = fakeFetch({
      ...baseResponse,
      stop_reason: 'refusal',
      stop_details: { type: 'refusal', category: null, explanation: 'declined' },
      content: [],
    })
    const p = new AnthropicVisionProvider({ model: 'claude-opus-5-5', effort: 'high', fallbacks: false, apiKey: 'test', fetch: fn })
    const err = await p.extract({ images: [img] }).catch((e) => e)
    expect(err).toBeInstanceOf(VisionError)
    expect(err).toMatchObject({ kind: 'refusal', retryable: false })
  })

  it('always calls api.anthropic.com, even when ANTHROPIC_BASE_URL points elsewhere', async () => {
    const saved = process.env.ANTHROPIC_BASE_URL
    process.env.ANTHROPIC_BASE_URL = 'https://proxy.example.invalid'
    const { fn, calls } = fakeFetch({ ...baseResponse, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(makeModelOutput()) }] })
    const p = new AnthropicVisionProvider({ model: 'claude-opus-5-5', effort: 'high', fallbacks: false, apiKey: 'test', fetch: fn })
    await p.extract({ images: [img] })
    expect(new URL(calls[0]!.url).host).toBe('api.anthropic.com')
    if (saved === undefined) delete process.env.ANTHROPIC_BASE_URL
    else process.env.ANTHROPIC_BASE_URL = saved
  })

  it('requires an API key', () => {
    const saved = process.env.ANTHROPIC_API_KEY
    delete process.env.ANTHROPIC_API_KEY
    expect(() => new AnthropicVisionProvider({ model: 'claude-opus-5-5', effort: 'high', fallbacks: true })).toThrow(VisionError)
    if (saved) process.env.ANTHROPIC_API_KEY = saved
  })
})

describe('AnthropicVisionProvider error mapping', () => {
  it('maps a 400 (e.g. schema rejected) to a non-retryable invalid_request', async () => {
    const fn = (async () =>
      new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Schemas contains too many parameters with union types' } }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch
    const p = new AnthropicVisionProvider({ model: 'claude-opus-5-5', effort: 'high', fallbacks: true, apiKey: 'test', fetch: fn })
    const err = await p.extract({ images: [img] }).catch((e) => e)
    expect(err).toMatchObject({ kind: 'invalid_request', retryable: false })
  })
})
