import { describe, expect, it } from 'vitest'
import { matchChecklist } from '../core/checklist/match.ts'
import { checklistSetSchema, type ChecklistSet } from '../core/checklist/types.ts'
import { defaultConfig } from '../core/config/schema.ts'
import type { Extraction } from '../core/extraction/schema.ts'
import { makeExtraction } from './helpers.ts'

/**
 * SYNTHETIC test set (not real checklist data): built to contain look-alike parallels so the
 * hard paths of the matcher are exercised.
 */
const testSet: ChecklistSet = checklistSetSchema.parse({
  category: 'football',
  manufacturer: 'Topps',
  season: '2025-26',
  name: 'Chrome UEFA Club Competitions',
  aliases: ['Topps Chrome UCC'],
  source: 'synthetic-test',
  subsets: [
    {
      name: null,
      kind: 'base',
      autograph: 'none',
      cards: [
        { number: '64', player: 'Lamine Yamal', team: 'FC Barcelona' },
        { number: '65', player: 'Pedri', team: 'FC Barcelona' },
      ],
      parallels: [
        { name: 'Refractor', print_run: null, finish_hint: 'refractor rainbow' },
        { name: 'Gold Refractor', print_run: 50, finish_hint: 'gold refractor' },
        { name: 'Gold Wave', print_run: 50, finish_hint: 'gold wave pattern' },
        { name: 'Orange Refractor', print_run: 25, finish_hint: 'orange refractor' },
        { name: 'Superfractor', print_run: 1, finish_hint: 'gold superfractor swirl' },
      ],
    },
    {
      name: 'Future Stars Autographs',
      kind: 'insert',
      autograph: 'on_card',
      cards: [{ number: 'FSA-LY', player: 'Lamine Yamal', team: 'FC Barcelona' }],
      parallels: [{ name: 'Gold Refractor', print_run: 50, finish_hint: 'gold refractor' }],
    },
  ],
})
const otherSet: ChecklistSet = checklistSetSchema.parse({
  category: 'football',
  manufacturer: 'Topps',
  season: '2024-25',
  name: 'Chrome UEFA Club Competitions',
  source: 'synthetic-test',
  subsets: [{ name: null, kind: 'base', cards: [{ number: '64', player: 'Jude Bellingham' }], parallels: [] }],
})

const cfg = defaultConfig.checklist
const t = (value: string | null, confidence = 0.95) => ({ value, confidence, evidence: value ? 'x' : null, source: (value ? 'photo' : 'none') as 'photo' | 'none' })
const n = (value: number | null, confidence = 0.95) => ({ value, confidence, evidence: value ? 'x' : null, source: (value ? 'photo' : 'none') as 'photo' | 'none' })
const ext = (over: Partial<Extraction> = {}) =>
  makeExtraction({
    season_or_year: t('2025/26'),
    set_name: t('Chrome UEFA Club Competitions'),
    card_number: t('64'),
    player: t('Lamine Yamal'),
    parallel_observed: t('gold refractor border'),
    serial_number: t('23/50'),
    print_run: n(50),
    ...over,
  })

describe('matchChecklist', () => {
  it('picks the right set by season when the same set name exists in two seasons', () => {
    const r = matchChecklist(ext(), [otherSet, testSet], cfg)
    expect(r.resolved?.season).toBe('2025-26')
    expect(r.resolved?.player).toBe('Lamine Yamal')
  })

  it('picks Gold Refractor over Gold Wave from the finish words', () => {
    const r = matchChecklist(ext(), [testSet], cfg)
    expect(r.status).toBe('matched')
    expect(r.resolved?.parallel).toBe('Gold Refractor')
    expect(r.resolved?.printRun).toBe(50)
  })

  it('flags ambiguity and asks for an angled photo when only "gold /50" is seen', () => {
    const r = matchChecklist(ext({ parallel_observed: t('gold border') }), [testSet], cfg)
    expect(r.status).toBe('ambiguous')
    expect(r.flags).toContain('parallel_ambiguous')
    expect(r.photoRequests).toContain('angle_for_parallel')
    expect(r.candidates.slice(0, 2).map((c) => c.parallel).sort()).toEqual(['Gold Refractor', 'Gold Wave'])
  })

  it('uses the print run to separate Orange /25 from Gold /50', () => {
    const r = matchChecklist(ext({ parallel_observed: t('refractor'), serial_number: t('07/25'), print_run: n(25) }), [testSet], cfg)
    expect(r.resolved?.parallel).toBe('Orange Refractor')
  })

  it('picks the base version when no colour and no serial are seen', () => {
    const r = matchChecklist(
      ext({ parallel_observed: t('plain white border'), serial_number: t(null), print_run: n(null) }),
      [testSet],
      cfg,
    )
    expect(r.resolved?.parallel).toBeNull()
    expect(r.resolved?.printRun).toBeNull()
  })

  it('never invents a parallel: an unknown print run is flagged, not named', () => {
    const r = matchChecklist(ext({ parallel_observed: t('purple'), serial_number: t('12/75'), print_run: n(75) }), [testSet], cfg)
    expect(r.flags).toContain('print_run_mismatch')
    expect(r.resolved?.parallel === null || ['Refractor', 'Gold Refractor', 'Gold Wave', 'Orange Refractor', 'Superfractor'].includes(r.resolved!.parallel!)).toBe(true)
  })

  it('corrects a near-miss player spelling to the checklist and flags it', () => {
    const r = matchChecklist(ext({ player: t('Lamine Jamal') }), [testSet], cfg)
    expect(r.resolved?.player).toBe('Lamine Yamal')
    expect(r.flags).toContain('player_name_corrected')
    expect(r.corrections).toEqual([{ field: 'player', from: 'Lamine Jamal', to: 'Lamine Yamal' }])
  })

  it('flags (does not correct) a player that does not match the card number', () => {
    const r = matchChecklist(ext({ player: t('Robert Lewandowski') }), [testSet], cfg)
    expect(r.flags).toContain('player_name_mismatch')
    expect(r.corrections).toEqual([])
  })

  it('takes the autograph type from the checklist and flags a conflict with the photo', () => {
    const base = { card_number: t('FSA-LY'), insert_name: t('Future Stars Autographs') }
    const fromChecklist = matchChecklist(ext({ ...base, autograph: { value: null, confidence: 0, evidence: 'signature, unclear', source: 'none' } }), [testSet], cfg)
    expect(fromChecklist.resolved?.autograph).toBe('on_card')
    expect(fromChecklist.flags).toContain('autograph_from_checklist')

    const conflict = matchChecklist(ext({ ...base, autograph: { value: 'sticker', confidence: 0.7, evidence: 'x', source: 'photo' } }), [testSet], cfg)
    expect(conflict.flags).toContain('autograph_conflict')
    expect(conflict.photoRequests).toContain('closeup_signature')
  })

  it('reports a card that is not in the checklist instead of guessing', () => {
    const r = matchChecklist(ext({ card_number: t('999'), player: t('Unknown Player') }), [testSet], cfg)
    expect(r.status).toBe('not_found')
    expect(r.resolved).toBeNull()
  })

  it('reports no set when nothing fits', () => {
    const r = matchChecklist(
      ext({ set_name: t('Merlin Heritage'), season_or_year: t('1998'), card_number: t('12'), player: t('Someone') }),
      [testSet],
      cfg,
    )
    expect(r.flags).toContain('checklist_set_not_found')
  })

  it('finds a card without a number by player within the set', () => {
    const decades = checklistSetSchema.parse({
      category: 'football', manufacturer: 'Topps', season: '2024-25', name: 'Decades', source: 'synthetic-test',
      subsets: [{ name: 'Silky Skills', kind: 'insert', cards: [{ number: null, player: 'Ryan Giggs' }], parallels: [{ name: null, print_run: 1, finish_hint: 'gold' }] }],
    })
    const r = matchChecklist(
      ext({ set_name: t('Topps Decades'), season_or_year: t('2024'), card_number: t(null), player: t('Ryan Giggs'), insert_name: t('Silky Skills'), parallel_observed: t('gold'), serial_number: t('1/1'), print_run: n(1) }),
      [decades],
      cfg,
    )
    expect(r.status).toBe('matched')
    expect(r.resolved).toMatchObject({ number: null, subset: 'Silky Skills', printRun: 1, season: '2024-25' })
    expect(r.flags).toContain('season_from_checklist')
  })
})

describe('matchChecklist: checklist numbers differ from the printed code', () => {
  // SYNTHETIC: mimics a checklist that numbers inserts 1..N instead of the printed "AM-KM".
  const select = checklistSetSchema.parse({
    category: 'football', manufacturer: 'Panini', season: '2025-26', name: 'Select Road to FIFA World Cup 2026', source: 'synthetic-test',
    subsets: [
      { name: 'Terrace', kind: 'base', autograph: 'none', relic: 'none', cards: [{ number: '80', player: 'Kylian Mbappé', team: 'France' }], parallels: [{ name: 'Silver', print_run: null }] },
      { name: 'Signatures', kind: 'insert', relic: 'none', cards: [{ number: '3', player: 'Kylian Mbappé', team: 'France' }], parallels: [] },
      { name: 'Autographed Memorabilia', kind: 'insert', cards: [{ number: '7', player: 'Kylian Mbappé', team: 'France' }], parallels: [{ name: 'Gold', print_run: 10 }] },
    ],
  })
  const autoRelic = ext({
    set_name: t('Select Road to FIFA World Cup 2026'), card_number: t('AM-KM'), player: t('Kylian Mbappé'), insert_name: t(null),
    parallel_observed: t('silver prizm'), serial_number: t(null), print_run: n(null),
    autograph: { value: null, confidence: 0.5, evidence: 'blue ink signature, sticker vs on-card unclear', source: 'photo' },
    relic: { value: 'jersey', confidence: 0.9, evidence: 'jersey swatch', source: 'photo' },
  })

  it('does not fall back to a base card when the photo shows an autograph and a relic', () => {
    const r = matchChecklist(autoRelic, [select], cfg)
    expect(r.resolved?.subset).toBe('Autographed Memorabilia')
    expect(r.resolved?.number).toBe('AM-KM') // printed code wins over the checklist's sequence number
    expect(r.flags).toContain('card_number_differs')
  })

  it('uses the printed prefix initials to choose between autograph subsets', () => {
    const r = matchChecklist({ ...autoRelic, relic: { value: null, confidence: 0, evidence: null, source: 'none' } }, [select], cfg)
    expect(r.resolved?.subset).toBe('Autographed Memorabilia')
  })
})

describe('matchChecklist: colour contradiction', () => {
  it('does not pick "Gold /10" when the photo shows blue and the base version is also /10', () => {
    const imm = checklistSetSchema.parse({
      category: 'football', manufacturer: 'Panini', season: '2024-25', name: 'Immaculate Collection', source: 'synthetic-test',
      subsets: [{ name: 'Immaculate Autographs', kind: 'insert', cards: [{ number: '39', player: 'Luis Suárez', print_run: 10 }], parallels: [{ name: 'Gold', print_run: 10 }, { name: 'Sapphire', print_run: 25 }] }],
    })
    const r = matchChecklist(
      ext({ set_name: t('Immaculate Collection'), season_or_year: t('2024-25'), card_number: t('IA-LS'), player: t('Luis Suárez'), insert_name: t('Immaculate Autographs'),
        parallel_observed: t('blue foil accents on white design'), serial_number: t('10/10'), print_run: n(10) }),
      [imm], cfg,
    )
    expect(r.resolved?.parallel).toBeNull()
    expect(r.resolved?.printRun).toBe(10)
  })
})

describe('overrides: parallel suffix', () => {
  it('appends the suffix to every named parallel except the listed ones, keeping the old name as alias', async () => {
    const { applyOverride, overrideSchema } = await import('../core/checklist/overrides.ts')
    const set = checklistSetSchema.parse({
      category: 'football', manufacturer: 'Topps', season: '2025-26', name: 'Chrome Sapphire Edition', source: 'synthetic-test',
      subsets: [{ name: null, kind: 'base', cards: [{ number: '1', player: 'A' }], parallels: [{ name: 'Gold', print_run: 50 }, { name: 'Padparadscha', print_run: 1 }, { name: 'Orange Sapphire', print_run: 25 }] }],
    })
    const o = overrideSchema.parse({ match: { manufacturer: 'Topps', season: '2025-26', name: 'Chrome Sapphire Edition' }, parallel_suffix: { suffix: ' Sapphire', except: ['Padparadscha'] } })
    const out = applyOverride(set, o)
    expect(out.subsets[0]!.parallels.map((p) => p.name)).toEqual(['Gold Sapphire', 'Padparadscha', 'Orange Sapphire'])
    expect(out.subsets[0]!.parallels[0]!.aliases).toEqual(['Gold'])
  })
})
