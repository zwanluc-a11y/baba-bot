import { z } from 'zod'

/**
 * Structured extraction result for one card (front + back photo).
 *
 * Every field carries its own confidence (0–1) and a short `evidence` note saying where
 * on the photos the value was read. The model must leave `value` null when the
 * information is not visible. It must never guess.
 *
 * Note: structured outputs do not support numeric min/max in the JSON schema, so
 * confidence bounds are enforced in `normalizeExtraction` instead.
 */
/**
 * Where a value comes from. The seller's own text is an unverified claim: a reviewer must be
 * able to see which values are proven by the photos and which only rest on what the seller said.
 */
export const SOURCES = ['photo', 'seller_note', 'photo_and_seller_note', 'none'] as const
export type FieldSource = (typeof SOURCES)[number]

function field<T extends z.ZodType>(value: T) {
  return z.object({
    value: value.nullable(),
    confidence: z.number(),
    evidence: z.string().nullable(),
    source: z.enum(SOURCES),
  })
}

export const CATEGORIES = ['football', 'pokemon', 'other_tcg', 'other_sport', 'unknown'] as const
export const AUTOGRAPH = ['none', 'sticker', 'on_card'] as const
export const RELIC = ['none', 'jersey', 'patch', 'other'] as const

export const gradedSchema = z.object({
  company: z.string(),
  grade: z.string(),
  cert_number: z.string().nullable(),
})

export const conditionSchema = z.object({
  corners: z.string().nullable(),
  edges: z.string().nullable(),
  surface: z.string().nullable(),
  centering: z.string().nullable(),
  summary: z.string().nullable(),
})

export const extractionSchema = z.object({
  /** Intake checks that need vision. */
  photo_check: z.object({
    cards_visible_front: z.number().int(),
    cards_visible_back: z.number().int(),
    same_card_front_and_back: z.boolean().nullable(),
    readable: z.boolean(),
    /** e.g. "glare over card number", "back is blurry". Empty if fine. */
    issues: z.array(z.string()),
  }),
  /** Out-of-scope detection: stickers, Match Attax, reprints/custom cards. */
  scope: z.object({
    is_sticker: z.boolean(),
    is_match_attax_or_similar_game_card: z.boolean(),
    looks_like_reprint_or_custom: z.boolean(),
    notes: z.string().nullable(),
  }),

  category: field(z.enum(CATEGORIES)),
  manufacturer: field(z.string()),
  season_or_year: field(z.string()),
  set_name: field(z.string()),
  card_number: field(z.string()),
  player: field(z.string()),
  team: field(z.string()),
  insert_name: field(z.string()),
  parallel_observed: field(z.string()),
  serial_number: field(z.string()),
  print_run: field(z.number().int()),
  autograph: field(z.enum(AUTOGRAPH)),
  relic: field(z.enum(RELIC)),
  graded: field(gradedSchema),
  condition_notes: field(conditionSchema),
})

export type Extraction = z.infer<typeof extractionSchema>
export type ExtractionField = Exclude<keyof Extraction, 'photo_check' | 'scope'>

export const EXTRACTION_FIELDS: ExtractionField[] = [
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
  'condition_notes',
]

export interface NormalizeOptions {
  /** Max confidence for a value that only rests on the seller's text (from AppConfig.extraction). */
  maxConfidenceSellerNoteOnly?: number
}

/**
 * Post-processing that does not change meaning: clamp confidences to [0,1], force
 * confidence 0 for null values, cap values that only rest on the seller's text, and derive
 * print_run from serial_number when the serial is visible (e.g. "23/99" → 99) but the model
 * left print_run empty.
 */
export function normalizeExtraction(input: Extraction, opts: NormalizeOptions = {}): Extraction {
  const out = structuredClone(input)
  for (const key of EXTRACTION_FIELDS) {
    const f = out[key] as { value: unknown; confidence: number; source: FieldSource }
    f.confidence = Number.isFinite(f.confidence) ? Math.min(1, Math.max(0, f.confidence)) : 0
    if (f.value === null) {
      f.confidence = 0
      f.source = 'none'
    } else if (f.source === 'none') {
      f.source = 'photo' // a value without a stated source was read from the photos
    }
    if (f.source === 'seller_note' && opts.maxConfidenceSellerNoteOnly !== undefined) {
      f.confidence = Math.min(f.confidence, opts.maxConfidenceSellerNoteOnly)
    }
  }
  const serial = out.serial_number.value
  if (serial && out.print_run.value === null) {
    const m = /\/\s*(\d{1,5})\s*$/.exec(serial)
    if (m) {
      out.print_run = {
        value: Number(m[1]),
        confidence: out.serial_number.confidence,
        evidence: 'derived from serial_number',
        source: out.serial_number.source,
      }
    }
  }
  return out
}
