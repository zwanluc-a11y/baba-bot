import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { LocalJsonChecklistProvider } from '../adapters/checklist/local-json.ts'

describe('checklist data', () => {
  const provider = new LocalJsonChecklistProvider(path.resolve('data/checklists'))

  it('all checklist files load and validate', () => {
    const sets = provider.load()
    expect(sets.length).toBeGreaterThan(0)
    for (const s of sets) expect(s.subsets.length).toBeGreaterThan(0)
  })

  it('filters by category and manufacturer (accent/case-insensitive)', async () => {
    const topps = await provider.findSets({ category: 'football', manufacturer: 'TOPPS' })
    expect(topps.length).toBeGreaterThan(0)
    expect(topps.every((s) => s.manufacturer === 'Topps')).toBe(true)
    expect(await provider.findSets({ category: 'pokemon' })).toEqual([])
  })
})
