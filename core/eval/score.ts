import { z } from 'zod'
import type { Extraction, ExtractionField } from '../extraction/schema.ts'

/**
 * Ground truth for one fixture card: fixtures/cards/<slug>/expected.json
 * - A field that is absent is not scored (unknown).
 * - A field that is null means "not present on the card" (e.g. no insert, not graded).
 * - Strings may be an array of accepted spellings.
 */
const accepted = z.union([z.string(), z.array(z.string()).min(1)])
export const expectedSchema = z.object({
  description: z.string().optional(),
  fields: z
    .object({
      category: z.string(),
      manufacturer: accepted,
      season_or_year: accepted,
      set_name: accepted,
      /** null = the card has no number printed (e.g. some inserts). */
      card_number: accepted.nullable(),
      player: accepted,
      team: accepted,
      insert_name: accepted.nullable(),
      /** Exact parallel name as it appears in the checklist (scored from phase 2). */
      parallel: z.string().nullable(),
      /** Words that must appear in parallel_observed (free text), e.g. ["gold", "refractor"]. */
      parallel_observed_keywords: z.array(z.string()),
      serial_number: z.string().nullable(),
      print_run: z.number().int().nullable(),
      autograph: z.enum(['none', 'sticker', 'on_card']),
      relic: z.enum(['none', 'jersey', 'patch', 'other']),
      graded: z
        .object({ company: z.string(), grade: z.string(), cert_number: z.string().nullable().optional() })
        .nullable(),
    })
    .partial(),
  canonical_name: z.string().optional(),
  notes: z.string().optional(),
})
export type Expected = z.infer<typeof expectedSchema>

export type Outcome = 'correct' | 'wrong' | 'abstained' | 'skipped'

export interface FieldScore {
  field: ExtractionField
  outcome: Outcome
  expected: unknown
  predicted: unknown
  confidence: number
}

export const SCORED_FIELDS: ExtractionField[] = [
  'category',
  'manufacturer',
  'season_or_year',
  'set_name',
  'card_number',
  'player',
  'team',
  'insert_name',
  'parallel_observed',
  'serial_number',
  'print_run',
  'autograph',
  'relic',
  'graded',
]

export function normText(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9/]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

/** "2025/26", "2025-2026", "2025 – 26" → "2025-26"; "2024" stays "2024". */
export function normSeason(s: string): string {
  const m = /(\d{4})\s*[-/–]\s*(\d{2,4})/.exec(s)
  if (m) return `${m[1]}-${m[2]!.slice(-2)}`
  const y = /(\d{4})/.exec(s)
  return y ? y[1]! : normText(s)
}

export function normCardNumber(s: string): string {
  return s.replace(/^\s*(no\.?|#)\s*/i, '').replace(/\s+/g, '').toUpperCase()
}

/** "23 / 99", "#23/99" → "23/99" */
export function normSerial(s: string): string {
  const m = /(\d+)\s*\/\s*(\d+)/.exec(s)
  return m ? `${Number(m[1])}/${Number(m[2])}` : normText(s)
}

function anyMatch(expected: string | string[], predicted: string, norm: (s: string) => string): boolean {
  const list = Array.isArray(expected) ? expected : [expected]
  const p = norm(predicted)
  return list.some((e) => norm(e) === p)
}

function scoreOne(field: ExtractionField, exp: Expected['fields'], ext: Extraction): FieldScore {
  const f = ext[field] as { value: unknown; confidence: number }
  const predicted = f.value
  const confidence = f.confidence
  const base = { field, predicted, confidence }

  // Map extraction field → expected key
  const expected: unknown =
    field === 'parallel_observed' ? exp.parallel_observed_keywords : (exp as Record<string, unknown>)[field]
  if (expected === undefined) return { ...base, expected, outcome: 'skipped' }

  // Expected "not present"
  if (expected === null || (Array.isArray(expected) && expected.length === 0 && field === 'parallel_observed')) {
    if (field === 'parallel_observed') {
      // Base card: no colour expected. Any description is fine as long as no keywords required.
      return { ...base, expected, outcome: 'correct' }
    }
    return { ...base, expected, outcome: predicted === null ? 'correct' : 'wrong' }
  }
  if (predicted === null) return { ...base, expected, outcome: 'abstained' }

  let ok: boolean
  switch (field) {
    case 'season_or_year':
      ok = anyMatch(expected as string | string[], String(predicted), normSeason)
      break
    case 'card_number':
      ok = anyMatch(expected as string | string[], String(predicted), normCardNumber)
      break
    case 'serial_number':
      ok = normSerial(String(expected)) === normSerial(String(predicted))
      break
    case 'print_run':
      ok = Number(expected) === Number(predicted)
      break
    case 'parallel_observed': {
      const text = normText(String(predicted))
      ok = (expected as string[]).every((k) => text.includes(normText(k)))
      break
    }
    case 'graded': {
      const e = expected as { company: string; grade: string; cert_number?: string | null }
      const p = predicted as { company: string; grade: string; cert_number: string | null }
      ok =
        normText(e.company) === normText(p.company) &&
        normText(e.grade).replace(/[^0-9.]/g, '') === normText(p.grade).replace(/[^0-9.]/g, '') &&
        (e.cert_number == null || (p.cert_number ?? '').replace(/\D/g, '') === e.cert_number.replace(/\D/g, ''))
      break
    }
    default:
      ok = anyMatch(expected as string | string[], String(predicted), normText)
  }
  return { ...base, expected, outcome: ok ? 'correct' : 'wrong' }
}

export function scoreExtraction(expected: Expected, ext: Extraction): FieldScore[] {
  return SCORED_FIELDS.map((f) => scoreOne(f, expected.fields, ext))
}

export interface FieldSummary {
  field: ExtractionField
  scored: number
  correct: number
  wrong: number
  abstained: number
  /** correct / scored */
  accuracy: number
  /** wrong answers given with confidence ≥ threshold: the dangerous ones. */
  confidentWrong: number
}

export function summarize(all: FieldScore[], confidentThreshold: number): FieldSummary[] {
  return SCORED_FIELDS.map((field) => {
    const rows = all.filter((r) => r.field === field && r.outcome !== 'skipped')
    const correct = rows.filter((r) => r.outcome === 'correct').length
    const wrong = rows.filter((r) => r.outcome === 'wrong').length
    const abstained = rows.filter((r) => r.outcome === 'abstained').length
    return {
      field,
      scored: rows.length,
      correct,
      wrong,
      abstained,
      accuracy: rows.length ? correct / rows.length : NaN,
      confidentWrong: rows.filter((r) => r.outcome === 'wrong' && r.confidence >= confidentThreshold).length,
    }
  })
}

export interface CalibrationBucket {
  range: [number, number]
  count: number
  accuracy: number
}

/**
 * Is a high confidence actually right more often? Only non-null predictions count:
 * a correct null ("no insert") has confidence 0 by construction and would distort the buckets.
 */
export function calibration(all: FieldScore[], edges = [0, 0.5, 0.8, 0.95, 1.0001]): CalibrationBucket[] {
  const answered = all.filter((r) => (r.outcome === 'correct' || r.outcome === 'wrong') && r.predicted !== null)
  const buckets: CalibrationBucket[] = []
  for (let i = 0; i < edges.length - 1; i++) {
    const lo = edges[i]!
    const hi = edges[i + 1]!
    const rows = answered.filter((r) => r.confidence >= lo && r.confidence < hi)
    buckets.push({
      range: [lo, Math.min(hi, 1)],
      count: rows.length,
      accuracy: rows.length ? rows.filter((r) => r.outcome === 'correct').length / rows.length : NaN,
    })
  }
  return buckets
}
