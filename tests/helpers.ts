import type { Extraction } from '../core/extraction/schema.ts'

const f = <T>(value: T | null, confidence = 0.95) => ({ value, confidence, evidence: value === null ? null : 'test' })

export function makeExtraction(over: Partial<Extraction> = {}): Extraction {
  return {
    photo_check: { cards_visible_front: 1, cards_visible_back: 1, same_card_front_and_back: true, readable: true, issues: [] },
    scope: { is_sticker: false, is_match_attax_or_similar_game_card: false, looks_like_reprint_or_custom: false, notes: null },
    category: f('football' as const),
    manufacturer: f('Topps'),
    season_or_year: f('2025/26'),
    set_name: f('Chrome UEFA Club Competitions'),
    card_number: f('#64'),
    player: f('Lamine Yamal'),
    team: f('FC Barcelona'),
    insert_name: f<string>(null),
    parallel_observed: f('Gold refractor border'),
    serial_number: f('23 / 50'),
    print_run: f(50),
    autograph: f('none' as const),
    relic: f('none' as const),
    graded: f<Extraction['graded']['value']>(null),
    condition_notes: f({ corners: 'sharp', edges: 'clean', surface: 'no visible scratches', centering: '55/45 LR', summary: 'Looks near mint' }),
    ...over,
  }
}
