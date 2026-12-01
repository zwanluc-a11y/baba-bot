import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { applyOverride, overrideMatches, overrideSchema, type ChecklistOverride } from '../../core/checklist/overrides.ts'
import { checklistSetSchema, type ChecklistSet } from '../../core/checklist/types.ts'
import { normText } from '../../core/text/normalize.ts'
import type { ChecklistProvider, SetQuery } from '../../core/ports/checklist.ts'

/**
 * Reads data/checklists/<category>/ (recursive) (manual sets and reviewed imports) and applies the
 * overrides in data/checklists/overrides/. Invalid files fail loudly at load time.
 */
export class LocalJsonChecklistProvider implements ChecklistProvider {
  readonly id = 'local-json'
  private sets: ChecklistSet[] | null = null

  constructor(private dir: string) {}

  load(): ChecklistSet[] {
    if (this.sets) return this.sets
    const sets: ChecklistSet[] = []
    const overrides: { file: string; o: ChecklistOverride }[] = []
    const walk = (d: string, isOverride: boolean) => {
      if (!existsSync(d)) return
      for (const f of readdirSync(d)) {
        const p = path.join(d, f)
        if (statSync(p).isDirectory()) walk(p, isOverride || f === 'overrides')
        else if (f.endsWith('.json')) {
          const json = JSON.parse(readFileSync(p, 'utf8'))
          const parsed = isOverride ? overrideSchema.safeParse(json) : checklistSetSchema.safeParse(json)
          if (!parsed.success) throw new Error(`Invalid ${isOverride ? 'override' : 'checklist'} ${p}: ${JSON.stringify(parsed.error.issues[0])}`)
          if (isOverride) overrides.push({ file: p, o: parsed.data as ChecklistOverride })
          else sets.push(parsed.data as ChecklistSet)
        }
      }
    }
    walk(this.dir, false)
    const out = sets.map((s) => {
      const os = overrides.filter(({ o }) => overrideMatches(o, s))
      return os.reduce((acc, { o }) => applyOverride(acc, o), s)
    })
    for (const { file, o } of overrides) {
      if (!sets.some((s) => overrideMatches(o, s))) throw new Error(`Override ${file} matches no checklist set (${o.match.season} ${o.match.name})`)
    }
    this.sets = out
    return out
  }

  async findSets(q: SetQuery): Promise<ChecklistSet[]> {
    const man = q.manufacturer ? normText(q.manufacturer) : null
    return this.load().filter((s) => s.category === q.category && (!man || normText(s.manufacturer) === man))
  }
}
