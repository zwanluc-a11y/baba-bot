import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * Polite Collectosk HTTP client: one request at a time, a minimum pause between requests,
 * a disk cache (default 7 days) so re-imports do not hit the site, and robots.txt respected
 * for the paths we use. Generic User-Agent without personal details.
 */
export interface CollectoskClientOptions {
  cacheDir: string
  minIntervalMs?: number
  cacheTtlMs?: number
  userAgent?: string
  fetch?: typeof fetch
}

const DISALLOWED = [/\/wp-admin\//, /\/[^/]+\/view\//, /\/feed\//, /\/comments\//, /[?&](feed|replytocom|share|sac_ref)=?/]

export class CollectoskClient {
  private last = 0
  readonly requests: string[] = []
  constructor(private o: CollectoskClientOptions) {
    mkdirSync(o.cacheDir, { recursive: true })
  }

  private cacheFile(url: string): string {
    const slug = url.replace(/^https?:\/\/(www\.)?collectosk\.com\//, '').replace(/[^a-z0-9._-]+/gi, '_') || 'index'
    return path.join(this.o.cacheDir, `${slug}.html`)
  }

  async get(url: string): Promise<{ html: string; fromCache: boolean }> {
    const u = new URL(url)
    if (!/^(www\.)?collectosk\.com$/.test(u.hostname)) throw new Error(`Not a Collectosk URL: ${url}`)
    if (DISALLOWED.some((r) => r.test(u.pathname + u.search))) throw new Error(`Disallowed by robots.txt: ${url}`)
    const file = this.cacheFile(url)
    const ttl = this.o.cacheTtlMs ?? 7 * 24 * 3600 * 1000
    if (existsSync(file) && Date.now() - statSync(file).mtimeMs < ttl) return { html: readFileSync(file, 'utf8'), fromCache: true }

    const wait = this.last + (this.o.minIntervalMs ?? 3000) - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    this.last = Date.now()
    this.requests.push(url)
    const res = await (this.o.fetch ?? fetch)(url, { headers: { 'user-agent': this.o.userAgent ?? 'BabaBot-checklist-import/0.1' }, redirect: 'follow' })
    if (res.status === 429 || res.status === 403) throw new Error(`Collectosk refused (${res.status}) for ${url}: stopping, do not retry automatically`)
    if (!res.ok) throw new Error(`Collectosk ${res.status} for ${url}`)
    const html = await res.text()
    writeFileSync(file, html)
    return { html, fromCache: false }
  }
}
