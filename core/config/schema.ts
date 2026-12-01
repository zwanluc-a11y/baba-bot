import { z } from 'zod'

/**
 * Business configuration. Stored versioned in `config_versions` (admin can edit it in
 * the dashboard). All money values are euro cents (integers).
 * Nothing in core/ may hardcode these values: always read them from an AppConfig.
 */
const offerBand = z.object({
  fromCents: z.number().int().nonnegative(),
  toCents: z.number().int().positive().nullable(), // null = open-ended
  pct: z.number().gt(0).lt(1),
})

export const appConfigSchema = z.object({
  floorMarketValueCents: z.number().int().nonnegative(),
  zones: z.object({
    autoRejectBelowCents: z.number().int().nonnegative(),
    autoRejectEnabled: z.boolean(),
    humanReviewBelowCents: z.number().int().nonnegative(),
    closeupsAboveCents: z.number().int().nonnegative(),
  }),
  offerBands: z.array(offerBand).min(1),
  rounding: z.object({
    toNearestCents: z.number().int().positive(),
    direction: z.enum(['down', 'nearest']),
  }),
  comps: z.object({
    windowDays: z.number().int().positive(),
    minExact: z.number().int().positive(),
    useAdjacentForIndicative: z.boolean(),
  }),
  newSetWeeks: z.number().int().nonnegative(),
  fx: z.object({
    /** Multiplier on converted foreign prices for the Dutch market (e.g. 0.9 = 10% lower). */
    nlCorrectionFactor: z.number().positive(),
    /** Currencies the correction applies to (EUR comps are already Dutch/European market). */
    correctCurrencies: z.array(z.enum(['USD', 'GBP'])),
  }),
  grading: z.object({
    psa10ToRawFactor: z.number().positive(),
    requireGoodCondition: z.boolean(),
    /** Words in the condition notes that rule out "good condition". */
    conditionRedFlags: z.array(z.string()),
    /** Minimum PSA 10 comps for the ratio. */
    minPsa10Comps: z.number().int().positive(),
  }),
  submission: z.object({ maxCardsForAutoOffer: z.number().int().positive() }),
  intake: z.object({
    minShortEdgePx: z.number().int().positive(),
    /** Variance of the Laplacian on a 1000px-wide grayscale version. Tune on real photos. */
    minSharpness: z.number().nonnegative(),
  }),
  extraction: z.object({
    /** Below this confidence a field is treated as unknown downstream. */
    minFieldConfidence: z.number().min(0).max(1),
    /** Cap for values that only rest on the seller's text, never on the photos. */
    maxConfidenceSellerNoteOnly: z.number().min(0).max(1),
  }),
  checklist: z.object({
    /** Minimum score (0..1) for a set to count as matched. */
    minSetScore: z.number().min(0).max(1),
    /** Player names at least this similar to the checklist spelling are auto-corrected (and flagged). */
    nameAutoCorrectMinSimilarity: z.number().min(0).max(1),
    /** If the best two variants score closer than this, the parallel is ambiguous → photo request. */
    parallelAmbiguityMargin: z.number().min(0).max(1),
  }),
  retention: z.object({ noDealDays: z.number().int().positive() }),
})
  .superRefine((cfg, ctx) => {
    // Offer bands: start at 0, contiguous, ascending, last one open-ended.
    const bands = cfg.offerBands
    if (bands[0]!.fromCents !== 0) ctx.addIssue({ code: 'custom', path: ['offerBands', 0], message: 'first band must start at 0' })
    bands.forEach((b, i) => {
      const next = bands[i + 1]
      if (next && b.toCents !== next.fromCents) {
        ctx.addIssue({ code: 'custom', path: ['offerBands', i], message: 'bands must be contiguous (toCents = next fromCents)' })
      }
      if (b.toCents !== null && b.toCents <= b.fromCents) {
        ctx.addIssue({ code: 'custom', path: ['offerBands', i], message: 'toCents must be greater than fromCents' })
      }
      if (!next && b.toCents !== null) ctx.addIssue({ code: 'custom', path: ['offerBands', i], message: 'last band must be open-ended' })
    })
    const z_ = cfg.zones
    if (!(z_.autoRejectBelowCents <= z_.humanReviewBelowCents && z_.humanReviewBelowCents <= z_.closeupsAboveCents)) {
      ctx.addIssue({ code: 'custom', path: ['zones'], message: 'expected autoReject ≤ humanReview ≤ closeups' })
    }
  })

export type AppConfig = z.infer<typeof appConfigSchema>

export const defaultConfig: AppConfig = appConfigSchema.parse({
  floorMarketValueCents: 5000,
  zones: {
    autoRejectBelowCents: 4000,
    autoRejectEnabled: true,
    humanReviewBelowCents: 6500,
    closeupsAboveCents: 25000,
  },
  offerBands: [
    { fromCents: 0, toCents: 10000, pct: 0.55 },
    { fromCents: 10000, toCents: 25000, pct: 0.6 },
    { fromCents: 25000, toCents: 100000, pct: 0.65 },
    { fromCents: 100000, toCents: null, pct: 0.7 },
  ],
  rounding: { toNearestCents: 500, direction: 'down' },
  comps: { windowDays: 90, minExact: 3, useAdjacentForIndicative: true },
  newSetWeeks: 6,
  fx: { nlCorrectionFactor: 0.9, correctCurrencies: ['USD', 'GBP'] },
  grading: {
    psa10ToRawFactor: 3,
    requireGoodCondition: true,
    conditionRedFlags: ['crease', 'ding', 'dent', 'scratch', 'whitening', 'soft corner', 'rounded', 'chipping', 'off-center', 'off center', 'print line', 'stain', 'bend'],
    minPsa10Comps: 2,
  },
  submission: { maxCardsForAutoOffer: 10 },
  intake: { minShortEdgePx: 600, minSharpness: 60 },
  extraction: { minFieldConfidence: 0.5, maxConfidenceSellerNoteOnly: 0.6 },
  checklist: { minSetScore: 0.55, nameAutoCorrectMinSimilarity: 0.85, parallelAmbiguityMargin: 0.15 },
  retention: { noDealDays: 30 },
})
