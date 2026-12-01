import { z } from 'zod'
import { AUTOGRAPH, CATEGORIES, RELIC, SOURCES, normalizeExtraction, type Extraction, type NormalizeOptions } from './schema.ts'

/**
 * Wire schema: what the model returns via structured outputs.
 *
 * The API limits how many nullable/union-typed parameters a schema may have (16), so this
 * schema has NO nullable fields. "Not visible / not applicable" is expressed with sentinels:
 *   - text values and evidence: empty string ""
 *   - print_run: 0
 *   - enums: "unknown"
 *   - graded: is_graded = false
 * `fromModelOutput` converts sentinels back to null for the internal `Extraction` type, so the
 * rest of the system (and the no-guessing rule) keeps working with explicit nulls.
 */
const source = z.enum(SOURCES)
const textField = z.object({ value: z.string(), confidence: z.number(), evidence: z.string(), source })
const intField = z.object({ value: z.number().int(), confidence: z.number(), evidence: z.string(), source })
const enumField = <T extends readonly [string, ...string[]]>(values: T) =>
  z.object({ value: z.enum(values), confidence: z.number(), evidence: z.string(), source })

export const modelOutputSchema = z.object({
  photo_check: z.object({
    cards_visible_front: z.number().int(),
    cards_visible_back: z.number().int(),
    same_card_front_and_back: z.enum(['yes', 'no', 'unclear']),
    readable: z.boolean(),
    issues: z.array(z.string()),
  }),
  scope: z.object({
    is_sticker: z.boolean(),
    is_match_attax_or_similar_game_card: z.boolean(),
    looks_like_reprint_or_custom: z.boolean(),
    notes: z.string(),
  }),
  category: enumField(CATEGORIES),
  manufacturer: textField,
  season_or_year: textField,
  set_name: textField,
  card_number: textField,
  player: textField,
  team: textField,
  insert_name: textField,
  parallel_observed: textField,
  serial_number: textField,
  print_run: intField,
  autograph: enumField([...AUTOGRAPH, 'unknown'] as const),
  relic: enumField([...RELIC, 'unknown'] as const),
  graded: z.object({
    is_graded: z.boolean(),
    company: z.string(),
    grade: z.string(),
    cert_number: z.string(),
    confidence: z.number(),
    evidence: z.string(),
    source,
  }),
  condition_notes: z.object({
    corners: z.string(),
    edges: z.string(),
    surface: z.string(),
    centering: z.string(),
    summary: z.string(),
    confidence: z.number(),
    evidence: z.string(),
    source,
  }),
})

export type ModelOutput = z.infer<typeof modelOutputSchema>

const str = (s: string): string | null => (s.trim() === '' ? null : s.trim())

function text(f: { value: string; confidence: number; evidence: string; source: Src }) {
  return { value: str(f.value), confidence: f.confidence, evidence: str(f.evidence), source: f.source }
}
type Src = (typeof SOURCES)[number]

export function fromModelOutput(m: ModelOutput, opts: NormalizeOptions = {}): Extraction {
  const g = m.graded
  const c = m.condition_notes
  const condition = {
    corners: str(c.corners),
    edges: str(c.edges),
    surface: str(c.surface),
    centering: str(c.centering),
    summary: str(c.summary),
  }
  const hasCondition = Object.values(condition).some((v) => v !== null)
  return normalizeExtraction({
    photo_check: {
      cards_visible_front: m.photo_check.cards_visible_front,
      cards_visible_back: m.photo_check.cards_visible_back,
      same_card_front_and_back:
        m.photo_check.same_card_front_and_back === 'unclear' ? null : m.photo_check.same_card_front_and_back === 'yes',
      readable: m.photo_check.readable,
      issues: m.photo_check.issues,
    },
    scope: { ...m.scope, notes: str(m.scope.notes) },
    category: { value: m.category.value, confidence: m.category.confidence, evidence: str(m.category.evidence), source: m.category.source },
    manufacturer: text(m.manufacturer),
    season_or_year: text(m.season_or_year),
    set_name: text(m.set_name),
    card_number: text(m.card_number),
    player: text(m.player),
    team: text(m.team),
    insert_name: text(m.insert_name),
    parallel_observed: text(m.parallel_observed),
    serial_number: text(m.serial_number),
    print_run: {
      value: m.print_run.value > 0 ? m.print_run.value : null,
      confidence: m.print_run.confidence,
      evidence: str(m.print_run.evidence),
      source: m.print_run.source,
    },
    autograph: {
      value: m.autograph.value === 'unknown' ? null : m.autograph.value,
      confidence: m.autograph.confidence,
      evidence: str(m.autograph.evidence),
      source: m.autograph.source,
    },
    relic: {
      value: m.relic.value === 'unknown' ? null : m.relic.value,
      confidence: m.relic.confidence,
      evidence: str(m.relic.evidence),
      source: m.relic.source,
    },
    // Not graded is a real, confident answer ("raw card") → value null with the model's confidence kept in evidence.
    graded: {
      value: g.is_graded ? { company: g.company.trim(), grade: g.grade.trim(), cert_number: str(g.cert_number) } : null,
      confidence: g.confidence,
      evidence: str(g.evidence),
      source: g.source,
    },
    condition_notes: { value: hasCondition ? condition : null, confidence: c.confidence, evidence: str(c.evidence), source: c.source },
  }, opts)
}

/** Count nullable/union parameters the way the API limit does (anyOf or type arrays). */
export function countUnionParams(schema: unknown): number {
  let n = 0
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    const o = node as Record<string, unknown>
    if (Array.isArray(o.anyOf) || Array.isArray(o.oneOf) || Array.isArray(o.type)) n++
    for (const v of Object.values(o)) {
      if (Array.isArray(v)) v.forEach(walk)
      else walk(v)
    }
  }
  walk(schema)
  return n
}
