import { describe, expect, it } from 'vitest'
import { appConfigSchema, defaultConfig } from '../core/config/schema.ts'

describe('config', () => {
  it('default config is valid', () => {
    expect(appConfigSchema.safeParse(defaultConfig).success).toBe(true)
  })
  it('rejects gaps or overlaps in offer bands', () => {
    const bad = { ...defaultConfig, offerBands: [{ fromCents: 0, toCents: 10000, pct: 0.5 }, { fromCents: 12000, toCents: null, pct: 0.6 }] }
    expect(appConfigSchema.safeParse(bad).success).toBe(false)
  })
  it('rejects zone thresholds in the wrong order', () => {
    const bad = { ...defaultConfig, zones: { ...defaultConfig.zones, humanReviewBelowCents: 3000 } }
    expect(appConfigSchema.safeParse(bad).success).toBe(false)
  })
})
