/**
 * Scores how well the letters of `query` appear in order in `text`; -1 if they don't.
 * Starts of words, runs of letters and the file name count for more.
 */
export function score(query: string, text: string): number {
  if (!query) return 0
  const q = query.toLowerCase().replace(/\s+/g, '')
  const t = text.toLowerCase()
  const name = t.lastIndexOf('/') + 1
  const whole = t.indexOf(q, name)
  if (whole >= 0) return 1000 - (whole - name) - t.length / 100 + (whole === name ? 200 : 0)
  let at = -1
  let total = 0
  for (const c of q) {
    const i = t.indexOf(c, at + 1)
    if (i < 0) return -1
    const wordStart = i === 0 || /[/\-_. ]/.test(t[i - 1]) || (text[i] !== t[i] && text[i - 1] === t[i - 1])
    total += (i === at + 1 ? 8 : 0) + (wordStart ? 10 : 0) + (i >= name ? 3 : 0) + 1
    at = i
  }
  return total - t.length / 100
}

export function best<T>(query: string, all: readonly T[], text: (t: T) => string, limit: number): T[] {
  const found: { item: T; n: number }[] = []
  for (const item of all) {
    const n = score(query, text(item))
    if (n >= 0) found.push({ item, n })
  }
  return found.sort((a, b) => b.n - a.n).slice(0, limit).map((f) => f.item)
}
