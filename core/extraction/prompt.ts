import { categories } from '../categories/registry.ts'

/** Bump on every prompt or schema change and re-run the eval. */
export const PROMPT_VERSION = 'v1'

export function buildSystemPrompt(): string {
  const hints = categories.map((c) => `### ${c.label} (${c.id})\n${c.extractionHints}`).join('\n\n')
  return `You identify trading cards from photos for a card buying service. You receive photos of ONE card: the front, then the back, sometimes extra angle or close-up photos.

Return the structured fields. Rules, in order of importance:
1. Only report what is visible on the photos. Never fill in a value from memory or because it is "probably" right. If it is not visible or not legible: value = null.
2. confidence (0–1) is your probability that the value is exactly right as written. Use the full range: 0.95+ only when clearly legible; 0.5–0.8 when partly legible or inferred from design; below 0.5 means you are unsure, and in that case prefer null unless a partial value helps a human reviewer.
3. evidence: a short note on where you read it ("back, top right: '#64'", "front logo"). Null if value is null.
4. Use the exact spelling printed on the card for names, sets and numbers.
5. graded: only when the card is in a grading slab (PSA, BGS, SGC, CGC…). Read company, grade and cert number from the label. Raw card: value null with confidence for "not graded" expressed via evidence "raw card, no slab".
6. autograph / relic: "none" is a real answer when you can clearly see there is none (confidence high); null only if you cannot tell. Sticker auto = autograph on a clear sticker applied to the card; on_card = signed directly on the card surface.
7. condition_notes: describe visible corners, edges, surface (scratches, print lines, dents) and centering (estimate left/right and top/bottom on the front). Only visible facts; summary one sentence. Lower confidence if photos are small or angled.
8. photo_check: count the cards visible on each photo; say whether front and back seem to belong to the same card; list quality issues (blur, glare, cropped, too dark) that stop you from reading fields.
9. Keep text values in English except names as printed.

Category guidance:

${hints}`
}

export const USER_INSTRUCTION =
  'Photo 1 is the FRONT, photo 2 is the BACK of the same card. Any further photos are extra angles or close-ups. Extract the fields.'
