import { describe, expect, it } from 'vitest'
import { calibration, normCardNumber, normSeason, normSerial, normText, scoreExtraction, summarize } from '../core/eval/score.ts'
import { makeExtraction } from './helpers.ts'

const expected = {
  fields: {
    category: 'football',
    manufacturer: 'Topps',
    season_or_year: '2025-26',
    set_name: ['Chrome UEFA Club Competitions'],
    card_number: '64',
    player: 'Lamine Yamal',
    team: ['FC Barcelona', 'Barcelona'],
    insert_name: null,
    parallel_observed_keywords: ['gold'],
    serial_number: '23/50',
    print_run: 50,
    autograph: 'none' as const,
    relic: 'none' as const,
    graded: null,
  },
}

describe('normalizers', () => {
  it('normalizes seasons', () => {
    expect(normSeason('2025/26')).toBe('2025-26')
    expect(normSeason('2025-2026')).toBe('2025-26')
    expect(normSeason('2024')).toBe('2024')
  })
  it('normalizes card numbers and serials', () => {
    expect(normCardNumber('#64')).toBe('64')
    expect(normCardNumber('no. bca-ly')).toBe('BCA-LY')
    expect(normSerial('#07 / 099')).toBe('7/99')
  })
  it('normalizes text (case, accents, punctuation)', () => {
    expect(normText('Atlético  Madrid!')).toBe('atletico madrid')
  })
})

describe('scoreExtraction', () => {
  it('scores a fully correct extraction', () => {
    const s = scoreExtraction(expected, makeExtraction())
    expect(s.filter((x) => x.outcome !== 'correct' && x.outcome !== 'skipped')).toEqual([])
  })

  it('distinguishes wrong from abstained', () => {
    const s = scoreExtraction(
      expected,
      makeExtraction({
        player: { value: 'Pedri', confidence: 0.9, evidence: 'x', source: 'photo' },
        card_number: { value: null, confidence: 0, evidence: null, source: 'none' },
      }),
    )
    expect(s.find((x) => x.field === 'player')?.outcome).toBe('wrong')
    expect(s.find((x) => x.field === 'card_number')?.outcome).toBe('abstained')
  })

  it('counts a hallucinated insert as wrong and skips unknown fields', () => {
    const s = scoreExtraction(
      { fields: { insert_name: null } },
      makeExtraction({ insert_name: { value: 'Future Stars', confidence: 0.6, evidence: 'x', source: 'photo' } }),
    )
    expect(s.find((x) => x.field === 'insert_name')?.outcome).toBe('wrong')
    expect(s.find((x) => x.field === 'player')?.outcome).toBe('skipped')
  })

  it('scores parallel_observed by keywords', () => {
    const ok = scoreExtraction({ fields: { parallel_observed_keywords: ['gold', 'refractor'] } }, makeExtraction())
    expect(ok.find((x) => x.field === 'parallel_observed')?.outcome).toBe('correct')
    const bad = scoreExtraction({ fields: { parallel_observed_keywords: ['orange'] } }, makeExtraction())
    expect(bad.find((x) => x.field === 'parallel_observed')?.outcome).toBe('wrong')
  })

  it('compares graded company and grade', () => {
    const e = makeExtraction({ graded: { value: { company: 'PSA', grade: 'GEM MT 10', cert_number: '123' }, confidence: 0.9, evidence: 'x', source: 'photo' } })
    const s = scoreExtraction({ fields: { graded: { company: 'psa', grade: '10' } } }, e)
    expect(s.find((x) => x.field === 'graded')?.outcome).toBe('correct')
  })
})

describe('summary and calibration', () => {
  it('flags confident wrong answers', () => {
    const s = scoreExtraction(expected, makeExtraction({ player: { value: 'Pedri', confidence: 0.9, evidence: 'x', source: 'photo' } }))
    const sum = summarize(s, 0.8)
    expect(sum.find((x) => x.field === 'player')).toMatchObject({ wrong: 1, confidentWrong: 1 })
    const cal = calibration(s)
    expect(cal.reduce((a, b) => a + b.count, 0)).toBe(s.filter((x) => (x.outcome === 'correct' || x.outcome === 'wrong') && x.predicted !== null).length)
    expect(cal[0]!.count).toBe(0) // correct nulls (insert, graded) are excluded
  })
})
