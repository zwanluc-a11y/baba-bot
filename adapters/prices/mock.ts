import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import type { Comp, CompQuery, PriceProvider } from '../../core/ports/prices.ts'

/**
 * Mock price provider backed by fixtures/prices/*.json.
 * THE FIXTURE PRICES ARE SYNTHETIC: made up to exercise every zone and method, NOT market data.
 * `days_ago` keeps fixtures inside the comp window regardless of when tests run.
 */
const fixtureSchema = z.object({
  canonical_name: z.string(),
  note: z.string().optional(),
  comps: z.array(
    z.object({
      relation: z.enum(['exact', 'adjacent_parallel', 'same_player']),
      title: z.string(),
      days_ago: z.number().int().nonnegative(),
      grade_company: z.string().nullable().default(null),
      grade: z.string().nullable().default(null),
      price: z.number().positive(),
      currency: z.enum(['EUR', 'USD', 'GBP']),
      url: z.string().nullable().default(null),
      parallel: z.string().nullable().optional(),
      print_run: z.number().int().positive().nullable().optional(),
    }),
  ),
})

export class MockPriceProvider implements PriceProvider {
  readonly id = 'mock'
  private byName = new Map<string, z.infer<typeof fixtureSchema>>()

  constructor(
    dir: string,
    private today: () => string = () => new Date().toISOString().slice(0, 10),
    /** Simulate an outage (tests): throw this error instead of answering. */
    private failWith?: Error,
  ) {
    if (!existsSync(dir)) return
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
      const fx = fixtureSchema.parse(JSON.parse(readFileSync(path.join(dir, f), 'utf8')))
      this.byName.set(fx.canonical_name, fx)
    }
  }

  async findComps(q: CompQuery) {
    if (this.failWith) throw this.failWith
    const fx = this.byName.get(q.canonicalName)
    const base = Date.parse(this.today())
    const comps: Comp[] = (fx?.comps ?? []).map((c) => ({
      source: 'mock',
      relation: c.relation,
      title: c.title,
      soldAt: new Date(base - c.days_ago * 86_400_000).toISOString().slice(0, 10),
      gradeCompany: c.grade_company,
      grade: c.grade,
      priceMinor: Math.round(c.price * 100),
      currency: c.currency,
      url: c.url,
      ...(c.parallel !== undefined ? { parallel: c.parallel } : {}),
      ...(c.print_run !== undefined ? { printRun: c.print_run } : {}),
    }))
    return { comps, usage: { provider: 'mock', operation: 'find_comps', costUsd: 0, durationMs: 0 } }
  }
}
