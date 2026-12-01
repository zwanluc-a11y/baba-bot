import { describe, expect, it } from 'vitest'
import { extractionSchema, normalizeExtraction } from '../core/extraction/schema.ts'
import { buildSystemPrompt } from '../core/extraction/prompt.ts'
import { makeExtraction } from './helpers.ts'

describe('extraction schema', () => {

  it('accepts a complete extraction', () => {
    expect(extractionSchema.safeParse(makeExtraction()).success).toBe(true)
  })

  it('clamps confidence and zeroes it for null values', () => {
    const e = makeExtraction({
      player: { value: 'Lamine Yamal', confidence: 1.4, evidence: 'x', source: 'photo' },
      team: { value: null, confidence: 0.7, evidence: null, source: 'none' },
    })
    const n = normalizeExtraction(e)
    expect(n.player.confidence).toBe(1)
    expect(n.team.confidence).toBe(0)
  })

  it('derives print_run from a visible serial number', () => {
    const e = makeExtraction({
      serial_number: { value: '07/99', confidence: 0.9, evidence: 'back', source: 'photo' },
      print_run: { value: null, confidence: 0, evidence: null, source: 'none' },
    })
    expect(normalizeExtraction(e).print_run).toMatchObject({ value: 99, confidence: 0.9 })
  })

  it('system prompt includes category guidance and the no-guessing rule', () => {
    const p = buildSystemPrompt()
    expect(p).toContain('Football')
    expect(p).toContain('Never fill in a value from memory')
  })
})
