import type { ModelOutput } from '../core/extraction/model-output.ts'
import type { Extraction } from '../core/extraction/schema.ts'

const f = <T>(value: T | null, confidence = 0.95) => ({
  value,
  confidence,
  evidence: value === null ? null : 'test',
  source: (value === null ? 'none' : 'photo') as 'none' | 'photo',
})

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

/** Wire-format model output equivalent to makeExtraction(). */
export function makeModelOutput(over: Partial<ModelOutput> = {}): ModelOutput {
  const t = (value: string, confidence = 0.95) => ({ value, confidence, evidence: value ? 'test' : '', source: (value ? 'photo' : 'none') as 'photo' | 'none' })
  return {
    photo_check: { cards_visible_front: 1, cards_visible_back: 1, same_card_front_and_back: 'yes', readable: true, issues: [] },
    scope: { is_sticker: false, is_match_attax_or_similar_game_card: false, looks_like_reprint_or_custom: false, notes: '' },
    category: { value: 'football', confidence: 0.95, evidence: 'test', source: 'photo' },
    manufacturer: t('Topps'),
    season_or_year: t('2025/26'),
    set_name: t('Chrome UEFA Club Competitions'),
    card_number: t('#64'),
    player: t('Lamine Yamal'),
    team: t('FC Barcelona'),
    insert_name: t(''),
    parallel_observed: t('Gold refractor border'),
    serial_number: t('23 / 50'),
    print_run: { value: 50, confidence: 0.95, evidence: 'test', source: 'photo' },
    autograph: { value: 'none', confidence: 0.95, evidence: 'test', source: 'photo' },
    relic: { value: 'none', confidence: 0.95, evidence: 'test', source: 'photo' },
    graded: { is_graded: false, company: '', grade: '', cert_number: '', confidence: 0.95, evidence: 'raw card', source: 'photo' },
    condition_notes: { corners: 'sharp', edges: 'clean', surface: 'no visible scratches', centering: '55/45 LR', summary: 'Looks near mint', confidence: 0.95, evidence: 'test', source: 'photo' },
    ...over,
  }
}
