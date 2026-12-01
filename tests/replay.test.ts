import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ReplayVisionProvider, saveRecording } from '../adapters/vision/replay.ts'
import { PROMPT_VERSION } from '../core/extraction/prompt.ts'
import { VisionError } from '../core/ports/vision.ts'
import { makeExtraction, makeModelOutput } from './helpers.ts'

describe('ReplayVisionProvider', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'baba-replay-'))
  const usage = { provider: 'anthropic', operation: 'extract', model: 'claude-opus-5-5', costUsd: 0.05, durationMs: 1234 }

  it('replays a saved recording without API calls', async () => {
    saveRecording(dir, 'card-a', {
      extraction: makeExtraction(),
      raw: makeModelOutput(),
      model: 'claude-opus-5-5',
      promptVersion: PROMPT_VERSION,
      usage,
      servedByFallback: false,
    })
    const p = new ReplayVisionProvider(dir, 'claude-opus-5-5')
    const r = await p.extract({ images: [], replayKey: 'card-a' })
    expect(r.extraction.player.value).toBe('Lamine Yamal')
    expect(r.usage.durationMs).toBe(0)
  })

  it('fails loudly when there is no recording', async () => {
    const p = new ReplayVisionProvider(dir, 'claude-sonnet-5-5')
    await expect(p.extract({ images: [], replayKey: 'card-a' })).rejects.toMatchObject({ kind: 'no_recording' })
    await expect(p.extract({ images: [], replayKey: 'card-a' })).rejects.toBeInstanceOf(VisionError)
  })
})
