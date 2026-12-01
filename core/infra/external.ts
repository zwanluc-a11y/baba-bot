/**
 * Shared plumbing for external sources: cache, rate limiting and cost recording.
 * Storage and clock are injected so this stays testable and framework-free; a Postgres-backed
 * CacheStore (external_cache table) replaces the in-memory one once the worker runs.
 */
import type { ApiUsage } from '../ports/vision.ts'

export interface CacheStore {
  get(provider: string, key: string): Promise<unknown | undefined>
  set(provider: string, key: string, value: unknown, ttlMs: number): Promise<void>
}

export class MemoryCacheStore implements CacheStore {
  private m = new Map<string, { v: unknown; exp: number }>()
  constructor(private now: () => number = Date.now) {}
  async get(provider: string, key: string) {
    const e = this.m.get(`${provider}\u0000${key}`)
    if (!e) return undefined
    if (e.exp < this.now()) {
      this.m.delete(`${provider}\u0000${key}`)
      return undefined
    }
    return e.v
  }
  async set(provider: string, key: string, value: unknown, ttlMs: number) {
    this.m.set(`${provider}\u0000${key}`, { v: value, exp: this.now() + ttlMs })
  }
}

/** Token bucket: `perMinute` requests on average, bursts up to `burst`. */
export class RateLimiter {
  private tokens: number
  private last: number
  constructor(
    private perMinute: number,
    private burst: number,
    private now: () => number = Date.now,
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    this.tokens = burst
    this.last = now()
  }
  async take(): Promise<void> {
    for (;;) {
      const t = this.now()
      this.tokens = Math.min(this.burst, this.tokens + ((t - this.last) / 60_000) * this.perMinute)
      this.last = t
      if (this.tokens >= 1) {
        this.tokens -= 1
        return
      }
      await this.sleep(Math.ceil(((1 - this.tokens) / this.perMinute) * 60_000))
    }
  }
}

export interface CostSink {
  record(usage: ApiUsage, ctx: { submissionId?: string; cardId?: string }): Promise<void>
}

export class MemoryCostSink implements CostSink {
  readonly rows: (ApiUsage & { submissionId?: string; cardId?: string })[] = []
  async record(usage: ApiUsage, ctx: { submissionId?: string; cardId?: string }) {
    this.rows.push({ ...usage, ...ctx })
  }
}

/** Read-through cache around an external call; only successful results are cached. */
export async function cached<T>(store: CacheStore, provider: string, key: string, ttlMs: number, fn: () => Promise<T>): Promise<{ value: T; hit: boolean }> {
  const hit = (await store.get(provider, key)) as T | undefined
  if (hit !== undefined) return { value: hit, hit: true }
  const value = await fn()
  await store.set(provider, key, value, ttlMs)
  return { value, hit: false }
}
