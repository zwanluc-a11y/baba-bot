import type { AppConfig } from '../config/schema.ts'

export interface ImageMetrics {
  width: number
  height: number
  sharpness: number
}

export interface PhotoInput {
  name: string
  side: 'front' | 'back' | 'angle' | 'closeup' | 'unknown'
  metrics: ImageMetrics
}

export type IntakeIssueCode =
  | 'missing_front'
  | 'missing_back'
  | 'too_small'
  | 'too_blurry'
  | 'too_many_cards_in_photo'
  | 'front_back_mismatch'
  | 'unreadable'

export interface IntakeIssue {
  code: IntakeIssueCode
  photo?: string
  detail?: string
}

/**
 * Local validation of one card's photo set, before any paid API call.
 * Checks presence of front + back, resolution and sharpness.
 * "One card per photo" is checked later from the vision result (see validateVisionPhotoCheck).
 */
export function validateCardPhotos(photos: PhotoInput[], cfg: AppConfig['intake']): IntakeIssue[] {
  const issues: IntakeIssue[] = []
  if (!photos.some((p) => p.side === 'front')) issues.push({ code: 'missing_front' })
  if (!photos.some((p) => p.side === 'back')) issues.push({ code: 'missing_back' })
  for (const p of photos) {
    const shortEdge = Math.min(p.metrics.width, p.metrics.height)
    if (shortEdge < cfg.minShortEdgePx) {
      issues.push({ code: 'too_small', photo: p.name, detail: `${shortEdge}px < ${cfg.minShortEdgePx}px` })
    }
    if (p.metrics.sharpness < cfg.minSharpness) {
      issues.push({
        code: 'too_blurry',
        photo: p.name,
        detail: `sharpness ${p.metrics.sharpness.toFixed(1)} < ${cfg.minSharpness}`,
      })
    }
  }
  return issues
}

/**
 * Checks that need the vision model. `readable` covers what the local sharpness metric misses
 * (e.g. a blurry back behind sharp slab edges).
 */
export function validateVisionPhotoCheck(check: {
  cards_visible_front: number
  cards_visible_back: number
  same_card_front_and_back: boolean | null
  readable?: boolean
  issues?: string[]
}): IntakeIssue[] {
  const issues: IntakeIssue[] = []
  if (check.cards_visible_front > 1 || check.cards_visible_back > 1) {
    issues.push({
      code: 'too_many_cards_in_photo',
      detail: `front ${check.cards_visible_front}, back ${check.cards_visible_back}`,
    })
  }
  if (check.same_card_front_and_back === false) issues.push({ code: 'front_back_mismatch' })
  if (check.readable === false) issues.push({ code: 'unreadable', detail: check.issues?.join('; ') })
  return issues
}

/** Assign sides from file names: *front* / *voor* → front, *back* / *achter* → back. */
export function sideFromFilename(name: string): PhotoInput['side'] {
  const n = name.toLowerCase()
  if (/(front|voor)/.test(n)) return 'front'
  if (/(back|achter)/.test(n)) return 'back'
  if (/(angle|hoek|tilt)/.test(n)) return 'angle'
  if (/(closeup|close-up|detail|corner)/.test(n)) return 'closeup'
  return 'unknown'
}
