import { readdirSync, readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { describe, expect, it } from 'vitest'
import { expectedSchema } from '../core/eval/score.ts'
import { countUnionParams, fromModelOutput, modelOutputSchema } from '../core/extraction/model-output.ts'
import { extractionSchema } from '../core/extraction/schema.ts'
import { makeModelOutput } from './helpers.ts'

describe('model output (wire) schema', () => {
  it('stays within the API limit for union/nullable parameters (≤ 16)', () => {
    // The live API rejected v1 with 38 union parameters. Guard against regressions.
    const fmt = betaZodOutputFormat(modelOutputSchema)
    expect(fmt.type).toBe('json_schema')
    expect(countUnionParams(fmt.schema)).toBeLessThanOrEqual(16)
  })

  it('counts unions correctly (sanity check on the old nullable schema)', () => {
    expect(countUnionParams(betaZodOutputFormat(extractionSchema).schema)).toBeGreaterThan(16)
  })

  it('converts sentinels to nulls', () => {
    const e = fromModelOutput(
      makeModelOutput({
        card_number: { value: '', confidence: 0.9, evidence: 'no number printed', source: 'photo' },
        print_run: { value: 0, confidence: 0, evidence: '', source: 'none' },
        serial_number: { value: '', confidence: 0, evidence: '', source: 'none' },
        autograph: { value: 'unknown', confidence: 0.2, evidence: '', source: 'none' },
      }),
    )
    expect(e.card_number.value).toBeNull()
    expect(e.card_number.evidence).toBe('no number printed')
    expect(e.print_run.value).toBeNull()
    expect(e.autograph.value).toBeNull()
    expect(e.insert_name.value).toBeNull()
    expect(e.graded.value).toBeNull()
    expect(e.photo_check.same_card_front_and_back).toBe(true)
    expect(extractionSchema.safeParse(e).success).toBe(true)
  })

  it('maps a graded slab', () => {
    const e = fromModelOutput(
      makeModelOutput({ graded: { is_graded: true, company: 'PSA', grade: '10', cert_number: '138733963', confidence: 0.97, evidence: 'label', source: 'photo' } }),
    )
    expect(e.graded.value).toEqual({ company: 'PSA', grade: '10', cert_number: '138733963' })
  })
})

describe('fixtures', () => {
  const dir = path.resolve('fixtures/cards')
  const slugs = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  it.each(slugs)('%s has a valid expected.json', (slug) => {
    const file = path.join(dir, slug, 'expected.json')
    expect(existsSync(file)).toBe(true)
    const r = expectedSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues)).toBe(true)
  })
})
