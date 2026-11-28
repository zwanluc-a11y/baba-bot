import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { describe, expect, it } from 'vitest'
import { extractionSchema, normalizeExtraction } from '../core/extraction/schema.ts'
import { buildSystemPrompt } from '../core/extraction/prompt.ts'
import { makeExtraction } from './helpers.ts'

describe('extraction schema', () => {
  it('converts to a structured-output JSON schema without errors', () => {
    const fmt = betaZodOutputFormat(extractionSchema)
    expect(fmt.type).toBe('json_schema')
    expect(JSON.stringify(fmt.schema)).toContain('parallel_observed')
  })

  it('accepts a complete extraction', () => {
    expect(extractionSchema.safeParse(makeExtraction()).success).toBe(true)
  })

  it('clamps confidence and zeroes it for null values', () => {
    const e = makeExtraction({
      player: { value: 'Lamine Yamal', confidence: 1.4, evidence: 'x' },
      team: { value: null, confidence: 0.7, evidence: null },
    })
    const n = normalizeExtraction(e)
    expect(n.player.confidence).toBe(1)
    expect(n.team.confidence).toBe(0)
  })

  it('derives print_run from a visible serial number', () => {
    const e = makeExtraction({
      serial_number: { value: '07/99', confidence: 0.9, evidence: 'back' },
      print_run: { value: null, confidence: 0, evidence: null },
    })
    expect(normalizeExtraction(e).print_run).toMatchObject({ value: 99, confidence: 0.9 })
  })

  it('system prompt includes category guidance and the no-guessing rule', () => {
    const p = buildSystemPrompt()
    expect(p).toContain('Football')
    expect(p).toContain('Never fill in a value from memory')
  })
})
