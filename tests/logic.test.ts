import { expect, test, vi } from 'vitest'
vi.stubGlobal('navigator', { userAgent: 'Macintosh' })
const { runChoices, quote } = await import('../src/lib/run.ts')
const { best, score } = await import('../src/lib/fuzzy.ts')
const { hint } = await import('../src/lib/hints.ts')
const { fromUri, isInside, relativeTo, toUri } = await import('../src/lib/paths.ts')

const labels = (...a: Parameters<typeof runChoices>) => runChoices(...a).map((c) => c.label)

test('run: the project comes before the open file', () => {
  const pkg = JSON.stringify({ scripts: { build: 'x', start: 'x', dev: 'x', 'bad; rm': 'x' } })
  expect(labels(['package.json', 'pnpm-lock.yaml', 'a.js'], 'a.js', pkg, 'mac')).toEqual(['pnpm run dev', 'pnpm run start', 'pnpm run build', 'a.js'])
  expect(labels(['package.json'], null, '{ "scripts": ', 'mac')).toEqual([])
  expect(labels(['Cargo.toml', 'src/main.rs'], 'src/main.rs', null, 'mac')).toEqual(['cargo run', 'cargo test'])
  expect(labels(['notes.md'], 'notes.md', null, 'mac')).toEqual([])
  expect(labels(['index.html', 'style.css'], 'style.css', null, 'linux')).toEqual(['index.html'])
})

test('run: file names cannot break out of the command', () => {
  expect(quote("it's; rm", 'mac')).toBe(`'it'\\''s; rm'`)
  expect(quote("it's", 'windows')).toBe(`'it''s'`)
  expect(runChoices([], "a'$(x).py", null, 'linux')[0].command).toBe(`python3 'a'\\''$(x).py'`)
})

test('search prefers the file name and the starts of words', () => {
  const files = ['src/lib/application.ts', 'src/App.svelte', 'docs/map.md', 'src/git-status.ts']
  expect(best('app', files, (f) => f, 5)[0]).toBe('src/App.svelte')
  expect(best('gs', files, (f) => f, 5)[0]).toBe('src/git-status.ts')
  expect(score('zzz', 'src/App.svelte')).toBe(-1)
})

test('hints explain common errors and stay quiet otherwise', () => {
  expect(hint("\x1b[31mModuleNotFoundError: No module named 'numpy.x'\x1b[0m")).toContain('pip install numpy')
  expect(hint("ReferenceError: foo is not defined")).toContain('foo')
  expect(hint('zsh: command not found: gopls')).toContain('gopls')
  expect(hint('sh: 1: cargo: not found')).toContain('cargo')
  expect(hint("Error: Cannot find module './x.js'")).toContain('./x.js')
  expect(hint('All good: done')).toBeNull()
})

test('paths and addresses convert both ways', () => {
  for (const p of ['/a/b c/é#1.ts', 'C:/x/y.ts']) expect(fromUri(toUri(p))).toBe(p)
  expect(fromUri('file:///c%3A/x/y.ts')).toBe('C:/x/y.ts')
  expect(isInside('/a/b', '/a/bc')).toBe(false)
  expect(relativeTo('/a/b', '/a/b/c/d')).toBe('c/d')
})
