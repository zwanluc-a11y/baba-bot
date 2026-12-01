/** Shared text normalization for matching and scoring. */
export function normText(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9/]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

/** "2025/26", "2025-2026", "2025 – 26" → "2025-26"; "2024" stays "2024". */
export function normSeason(s: string): string {
  const m = /(\d{4})\s*[-/–]\s*(\d{2,4})/.exec(s)
  if (m) return `${m[1]}-${m[2]!.slice(-2)}`
  const y = /(\d{4})/.exec(s)
  return y ? y[1]! : normText(s)
}

export function normCardNumber(s: string): string {
  return s.replace(/^\s*(no\.?|#)\s*/i, '').replace(/\s+/g, '').toUpperCase()
}

/** Levenshtein distance (small strings only). */
export function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!
    dp[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = tmp
    }
  }
  return dp[b.length]!
}

/** 0..1 similarity on normalized text. */
export function similarity(a: string, b: string): number {
  const x = normText(a)
  const y = normText(b)
  if (!x && !y) return 1
  return 1 - editDistance(x, y) / Math.max(x.length, y.length)
}

/** Share of tokens of `needle` that occur in `hay` (normalized). */
export function tokenCoverage(needle: string, hay: string): number {
  const n = normText(needle).split(' ').filter(Boolean)
  if (!n.length) return 0
  const h = new Set(normText(hay).split(' '))
  return n.filter((t) => h.has(t)).length / n.length
}
