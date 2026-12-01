import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { checklistSetSchema, type ChecklistSet } from '../../core/checklist/types.ts'
import { normText } from '../../core/text/normalize.ts'
import type { ChecklistProvider, SetQuery } from '../../core/ports/checklist.ts'

/** Reads data/checklists/<category>/*.json. Invalid files fail loudly at load time. */
export class LocalJsonChecklistProvider implements ChecklistProvider {
  readonly id = 'local-json'
  private sets: ChecklistSet[] | null = null

  constructor(private dir: string) {}

  load(): ChecklistSet[] {
    if (this.sets) return this.sets
    const out: ChecklistSet[] = []
    const walk = (d: string) => {
      if (!existsSync(d)) return
      for (const f of readdirSync(d)) {
        const p = path.join(d, f)
        if (statSync(p).isDirectory()) walk(p)
        else if (f.endsWith('.json')) {
          const parsed = checklistSetSchema.safeParse(JSON.parse(readFileSync(p, 'utf8')))
          if (!parsed.success) throw new Error(`Invalid checklist ${p}: ${JSON.stringify(parsed.error.issues[0])}`)
          out.push(parsed.data)
        }
      }
    }
    walk(this.dir)
    this.sets = out
    return out
  }

  async findSets(q: SetQuery): Promise<ChecklistSet[]> {
    const man = q.manufacturer ? normText(q.manufacturer) : null
    return this.load().filter((s) => s.category === q.category && (!man || normText(s.manufacturer) === man))
  }
}
