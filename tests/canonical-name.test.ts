import { describe, expect, it } from 'vitest'
import type { ResolvedCard } from '../core/checklist/match.ts'
import { canonicalName } from '../core/naming/canonical.ts'

const base: ResolvedCard = {
  category: 'football', manufacturer: 'Topps', season: '2025-26', setName: 'Chrome UEFA Club Competitions', number: '64',
  player: 'Lamine Yamal', team: 'FC Barcelona', rookie: false, subset: null, parallel: null, printRun: null, serial: null,
  autograph: 'none', relic: 'none', graded: null,
}

describe('canonical name (football)', () => {
  // Names confirmed by BabaYan for the evaluation set.
  it.each<[string, Partial<ResolvedCard>, string]>([
    ['auto insert with numbered parallel', { setName: 'Chrome Sapphire UEFA Club Competitions', number: 'CA-OD', player: 'Ousmane Dembélé', subset: 'Chrome Autographs', parallel: 'Orange Sapphire', printRun: 25 }, '2025-26 Topps Chrome Sapphire UEFA Club Competitions #CA-OD Ousmane Dembélé Chrome Autographs Orange Sapphire /25'],
    ['unnumbered parallel', { manufacturer: 'Panini', setName: 'Select Road to FIFA World Cup', number: 'AM-KM', player: 'Kylian Mbappé', subset: 'Autograph Memorabilia', parallel: 'Silver Prizm' }, '2025-26 Panini Select Road to FIFA World Cup #AM-KM Kylian Mbappé Autograph Memorabilia Silver Prizm'],
    ['graded base parallel', { season: '2024-25', setName: 'Chrome Sapphire UEFA Club Competitions', number: '139', player: 'Tijjani Reijnders', parallel: 'Black', printRun: 10, graded: { company: 'PSA', grade: '10', cert_number: '138733963' } }, '2024-25 Topps Chrome Sapphire UEFA Club Competitions #139 Tijjani Reijnders Black /10 PSA 10'],
    ['rookie, graded, no parallel', { season: '2021', setName: 'Living UEFA Champions League', number: '266', player: 'Ryan Gravenberch', rookie: true, graded: { company: 'PSA', grade: '10', cert_number: null } }, '2021 Topps Living UEFA Champions League #266 Ryan Gravenberch RC PSA 10'],
    ['no card number, 1/1, unknown parallel name', { season: '2024-25', setName: 'Decades', number: null, player: 'Ryan Giggs', subset: 'Silky Skills', printRun: 1 }, '2024-25 Topps Decades Ryan Giggs Silky Skills 1/1'],
    ['numbered base version of an insert', { season: '2024-25', manufacturer: 'Panini', setName: 'Immaculate Collection', number: 'IA-LS', player: 'Luis Suárez', subset: 'Immaculate Autographs', printRun: 10 }, '2024-25 Panini Immaculate Collection #IA-LS Luis Suárez Immaculate Autographs /10'],
    ['tier subset + numbered parallel', { season: '2024-25', manufacturer: 'Panini', setName: 'Select FIFA', number: '221', subset: 'Field Level', parallel: 'Winter Camo', printRun: 30 }, '2024-25 Panini Select FIFA #221 Lamine Yamal Field Level Winter Camo /30'],
    ['set name already starts with manufacturer', { setName: 'Topps Chrome UEFA Club Competitions' }, '2025-26 Topps Chrome UEFA Club Competitions #64 Lamine Yamal'],
  ])('%s', (_label, over, expected) => {
    expect(canonicalName({ ...base, ...over })).toBe(expected)
  })

  it('fails loudly for an unknown category', () => {
    expect(() => canonicalName({ ...base, category: 'pokemon' })).toThrow(/No category plugin/)
  })
})
