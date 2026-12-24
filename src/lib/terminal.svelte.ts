/** Terminals and runs. The screens are kept here so hiding the panel does not end them. */
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { type ILink, Terminal } from '@xterm/xterm'
import { api } from './api'
import { hint } from './hints'
import { styles } from './layouts'
import { join } from './paths'
import { whenOpened } from './opened'
import { openFile, project, rel, saveAll } from './project.svelte'
import { platform, type RunChoice, runChoices } from './run'
import { panels, settings, store, stored } from './settings.svelte'
import { attempt, note } from './ui.svelte'

export class Term {
  title = $state('')
  /** undefined while it runs. */
  exit = $state<number | null | undefined>(undefined)
  hint = $state<string | null>(null)
  id = 0
  closed = false
  readonly screen = new Terminal({ fontFamily: "'Commit Mono', monospace", fontSize: 13, lineHeight: 1.25, scrollback: 10000, cursorBlink: false, theme: theme(), macOptionIsMeta: false })
  readonly fit = new FitAddon()
  readonly isRun: boolean
  readonly command: string | null

  constructor(title: string, command: string | null, isRun: boolean) {
    this.title = title
    this.command = command
    this.isRun = isRun
    this.screen.loadAddon(this.fit)
    this.screen.loadAddon(new WebLinksAddon((_e, url) => void attempt(() => api.openLink(url))))
    this.screen.registerLinkProvider({ provideLinks: (y, done) => done(fileLinks(this.screen, y)) })
    this.screen.attachCustomKeyEventHandler((e) => {
      if (platform !== 'mac' && e.ctrlKey && e.shiftKey && e.code === 'KeyC') {
        if (e.type === 'keydown') void navigator.clipboard.writeText(this.screen.getSelection())
        return false
      }
      return true
    })
    this.screen.onData((d) => void api.terminalWrite(this.id, d))
    this.screen.onResize(({ cols, rows }) => this.id && void api.terminalResize(this.id, cols, rows))
  }

  output() {
    const b = this.screen.buffer.active
    const lines: string[] = []
    for (let i = Math.max(0, b.length - 200); i < b.length; i++) {
      const line = b.getLine(i)!
      const text = line.translateToString(true)
      if (line.isWrapped && lines.length) lines[lines.length - 1] += text
      else lines.push(text)
    }
    return lines.join('\n').trimEnd()
  }
}

export const terminals = $state({ all: [] as Term[], active: null as Term | null })

function theme() {
  const v = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim()
  return {
    background: v('--sheet'), foreground: v('--ink'), cursor: v('--ink'), cursorAccent: v('--sheet'), selectionBackground: v('--select'),
    black: v('--term-black'), brightBlack: v('--mute'), white: v('--term-white'), brightWhite: v('--ink'),
    red: v('--red'), brightRed: v('--red'), green: v('--green'), brightGreen: v('--green'), yellow: v('--straw'), brightYellow: v('--straw'),
    blue: v('--blue'), brightBlue: v('--blue'), magenta: v('--peacock'), brightMagenta: v('--peacock'), cyan: v('--slate'), brightCyan: v('--slate'),
  }
}
new MutationObserver(() => {
  for (const t of terminals.all) t.screen.options.theme = theme()
}).observe(document.documentElement, { attributeFilter: ['data-theme'] })

/** `src/a.ts:12:5` and Python's `File "a.py", line 3` open the file at that line. */
export function findPlaces(text: string) {
  const out: { path: string; line: number; from: number; to: number }[] = []
  for (const m of text.matchAll(/File "([^"]+)", line (\d+)|((?:[A-Za-z]:)?[\w@.\-/\\]+\.\w+):(\d+)(?::\d+)?/g)) {
    out.push({ path: (m[1] ?? m[3]).replaceAll('\\', '/'), line: +(m[2] ?? m[4]), from: m.index, to: m.index + m[0].length })
  }
  return out
}

function fileLinks(screen: Terminal, y: number): ILink[] {
  const text = screen.buffer.active.getLine(y - 1)?.translateToString(true) ?? ''
  const root = project.folder!.path
  return findPlaces(text)
    .map((p) => ({ ...p, full: /^(\/|[A-Za-z]:)/.test(p.path) ? p.path : join(root, p.path.replace(/^\.\//, '')) }))
    .filter((p) => project.files.includes(rel(p.full)))
    .map((p) => ({ text: text.slice(p.from, p.to), range: { start: { x: p.from + 1, y }, end: { x: p.to, y } }, activate: () => void openFile(p.full, { line: p.line }) }))
}

export async function openTerminal(command: string | null = null, title = 'Terminal', isRun = false): Promise<Term | null> {
  if (!project.folder?.trusted) {
    note('Trust this folder first. Terminals and runs can execute what is in it.', true)
    return null
  }
  const old = isRun ? terminals.all.find((t) => t.isRun) : undefined
  if (old) closeTerminal(old, false)
  const term = new Term(title, command, isRun)
  terminals.all = isRun ? [term, ...terminals.all] : [...terminals.all, term]
  terminals.active = term
  panels.terminal = true
  // Wait until the panel shows it, so the program starts with the right width.
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  if (term.closed) return null
  const id = await attempt(() =>
    api.openTerminal(command, term.screen.cols, term.screen.rows,
      (bytes) => term.screen.write(bytes, () => void api.terminalDrawn(term.id, bytes.length)),
      (code) => term.screen.write('', () => ended(term, code))),
  )
  if (id === undefined || term.closed) {
    if (id !== undefined) void api.terminalClose(id)
    if (!term.closed) closeTerminal(term)
    return null
  }
  term.id = id
  void api.terminalResize(id, term.screen.cols, term.screen.rows)
  term.screen.focus()
  return term
}

const waiting = new WeakMap<Term, (code: number | null) => void>()
function ended(term: Term, code: number | null) {
  waiting.get(term)?.(code)
  if (term.closed) return
  if (term.command === null) return closeTerminal(term)
  term.exit = code
  term.screen.options.disableStdin = true
  term.screen.write('\x1b[?25l')
  if (code && styles[settings.style].hints) term.hint = hint(term.output())
}
/** Opens a terminal for one command and waits for how it ended. */
export async function runOnce(command: string, title: string): Promise<number | null> {
  const term = await openTerminal(command, title)
  return term && new Promise((r) => (term.exit === undefined ? waiting.set(term, r) : r(term.exit)))
}

export function closeTerminal(term: Term, hide = true) {
  term.closed = true
  if (term.id) void api.terminalClose(term.id)
  const i = terminals.all.indexOf(term)
  terminals.all = terminals.all.filter((t) => t !== term)
  if (terminals.active === term) terminals.active = terminals.all[Math.max(0, i - 1)] ?? null
  if (hide && !terminals.all.length) panels.terminal = false
  term.screen.dispose()
}

export async function toggleTerminal() {
  if (panels.terminal) panels.terminal = false
  else if (terminals.active) {
    panels.terminal = true
    requestAnimationFrame(() => terminals.active?.screen.focus())
  } else await openTerminal()
}

export const run = $state({ choices: [] as RunChoice[], chosen: '' })
const runKey = () => 'run:' + project.folder?.path

export async function findRuns() {
  const pkg = project.files.includes('package.json') ? await api.readFile(join(project.folder!.path, 'package.json')).then((f) => f.text, () => null) : null
  const tab = project.active[project.focused]
  run.choices = runChoices(project.files, tab && !tab.outside ? rel(tab.path) : null, pkg, platform)
}
export const currentRun = () => run.choices.find((c) => c.label === run.chosen) ?? run.choices[0]
export const running = () => terminals.all.find((t) => t.isRun && t.exit === undefined)

export function chooseRun(c: RunChoice) {
  run.chosen = c.label
  store(runKey(), c.label)
}

export async function startRun() {
  const choice = currentRun()
  if (!choice) return note('Open a file that can run, such as a script or web page.')
  if (!(await saveAll())) return note('Some files could not be saved, so nothing was started.', true)
  await openTerminal(choice.command, choice.label, true)
}
export function stopRun() {
  const t = running()
  if (!t) return
  // First as Ctrl+C, so the program can tidy up; if it stays, closing the terminal ends it.
  void api.terminalWrite(t.id, '\x03')
  setTimeout(() => t.exit === undefined && !t.closed && void api.terminalClose(t.id), 2000)
}

whenOpened(() => {
  for (const t of [...terminals.all]) closeTerminal(t, false)
  run.chosen = stored(runKey(), '')
  if (panels.terminal && project.folder?.trusted) void openTerminal()
  else panels.terminal = false
})
