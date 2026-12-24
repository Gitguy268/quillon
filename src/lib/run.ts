/** Works out what the Run button should do for this project and file. */
export type Platform = 'mac' | 'windows' | 'linux'
export const platform: Platform = navigator.userAgent.includes('Mac') ? 'mac' : navigator.userAgent.includes('Windows') ? 'windows' : 'linux'

export interface RunChoice { label: string; command: string }

export const quote = (s: string, on: Platform) => (on === 'windows' ? `'${s.replaceAll("'", "''")}'` : `'${s.replaceAll("'", `'\\''`)}'`)

/** Script names come from the project's package.json, so odd ones are left out. */
const safeName = /^[\w:.@/-]+$/

export function runChoices(files: string[], active: string | null, packageJson: string | null, on: Platform): RunChoice[] {
  const has = (f: string) => files.includes(f)
  const out: RunChoice[] = []
  if (packageJson) {
    let scripts: Record<string, unknown> = {}
    try {
      scripts = JSON.parse(packageJson).scripts ?? {}
    } catch {
      // Half-typed JSON: the scripts come back once it is valid again.
    }
    const tool = has('pnpm-lock.yaml') ? 'pnpm' : has('bun.lock') || has('bun.lockb') ? 'bun' : has('yarn.lock') ? 'yarn' : 'npm'
    const rank = (n: string) => ['dev', 'start'].indexOf(n) >>> 0
    const names = Object.keys(scripts).filter((n) => safeName.test(n)).sort((a, b) => rank(a) - rank(b))
    out.push(...names.map((n) => ({ label: `${tool} run ${n}`, command: `${tool} run ${n}` })))
  }
  if (has('Cargo.toml')) out.push({ label: 'cargo run', command: 'cargo run' }, { label: 'cargo test', command: 'cargo test' })
  if (has('go.mod')) out.push({ label: 'go run', command: 'go run .' }, { label: 'go test', command: 'go test ./...' })
  if (has('Package.swift')) out.push({ label: 'swift run', command: 'swift run' })

  const single = active && forFile(active, files, on)
  // A project has its own way to start, unless the open file clearly isn't part of it.
  if (single) out.push(single)
  if (has('Makefile') || has('makefile')) out.push({ label: 'make', command: 'make' })
  if (!single && has('index.html')) out.push(forFile('index.html', files, on)!)
  if (!single && has('main.py')) out.push(forFile('main.py', files, on)!)
  return out
}

function forFile(path: string, files: string[], on: Platform): RunChoice | null {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const q = quote(path, on)
  const python = on === 'windows' ? 'python' : 'python3'
  const cc = (compiler: string) => (on === 'windows' ? null : `out="\${TMPDIR:-/tmp}/quillon-run-$$"; ${compiler} ${q} -o "$out" && "$out"; code=$?; rm -f "$out"; exit $code`)
  const by: Record<string, string | null> = {
    py: files.includes('uv.lock') ? `uv run ${q}` : `${python} ${q}`,
    js: `node ${q}`, mjs: `node ${q}`, cjs: `node ${q}`,
    ts: `node ${q}`, mts: `node ${q}`,
    html: { mac: `open ${q}`, windows: `start ${q}`, linux: `xdg-open ${q}` }[on],
    go: `go run ${q}`,
    rs: files.includes('Cargo.toml') ? null : cc('rustc'),
    c: cc('cc'), cpp: cc('c++'), cc: cc('c++'),
    swift: files.includes('Package.swift') ? null : `swift ${q}`,
    sh: on === 'windows' ? null : `sh ${q}`,
    rb: `ruby ${q}`, lua: `lua ${q}`, php: `php ${q}`,
  }
  const command = by[name.slice(name.lastIndexOf('.') + 1)]
  return command ? { label: name, command } : null
}
