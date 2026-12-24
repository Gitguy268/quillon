/** The open folder and its files: tabs, saving, and changes made by other programs. */
import { EditorView } from '@codemirror/view'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { api, type Folder } from './api'
import { compareWith, createView, replaceText } from './editor'
import { openedHooks } from './opened'
import { baseName, isInside, join, relativeTo } from './paths'
import { settings, store, stored } from './settings.svelte'
import { ask, attempt, message, note } from './ui.svelte'

export class Tab {
  path = $state('')
  group = $state(0)
  dirty = $state(false)
  /** Set when the file on disk is no longer the one this tab was read from. */
  conflict = $state<null | 'changed' | 'deleted'>(null)
  compare = $state<null | 'agent' | 'git'>(null)
  readonly outside: boolean
  crlf: boolean
  version: string
  view!: EditorView
  /** Reads and writes of one file happen one after another. */
  queue: Promise<unknown> = Promise.resolve()

  constructor(path: string, group: number, crlf: boolean, version: string, outside: boolean) {
    Object.assign(this, { path, group })
    this.crlf = crlf
    this.version = version
    this.outside = outside
  }
  get name() {
    return baseName(this.path)
  }
  text() {
    return this.view.state.doc.toString()
  }
}

export const project = $state({
  folder: null as Folder | null,
  files: [] as string[],
  tabs: [] as Tab[],
  /** The open tab in each half of the editor. */
  active: [null, null] as (Tab | null)[],
  focused: 0,
  /** Goes up when files appear or disappear, so the tree reads them again. */
  revision: 0,
  /** Goes up when git may have something new to say. */
  gitRevision: 0,
})

export const activeTab = () => project.active[project.focused]
export const rel = (path: string) => relativeTo(project.folder?.path ?? '', path)
export const isSplit = () => project.tabs.some((t) => t.group === 1)

interface Session { tabs: { path: string; group: number }[]; active: (string | null)[]; focused: number }

export async function openFolder(path: string) {
  if (!(await saveBeforeLeaving())) return
  await attempt(async () => {
    const folder = await api.openFolder(path)
    for (const t of project.tabs) t.view.destroy()
    Object.assign(project, { folder: null, files: [], tabs: [], active: [null, null], focused: 0 })
    project.folder = folder
    store('recent', [folder.path, ...recent().filter((r) => r !== folder.path)].slice(0, 12))
    if (!folder.watching) note('This system cannot watch the folder. Changes made by other programs show up when you reopen a file.', true)
    void getCurrentWindow().setTitle(folder.name)
    for (const h of openedHooks) h()
    const session = stored<Session | null>('session:' + folder.path, null)
    for (const t of session?.tabs ?? []) await openFile(t.path, { group: t.group, quiet: true })
    const find = (p: string | null | undefined) => project.tabs.find((t) => t.path === p) ?? null
    if (session) {
      project.active = [0, 1].map((g) => find(session.active[g]) ?? project.tabs.find((t) => t.group === g) ?? null)
      project.focused = project.active[session.focused] ? session.focused : 0
      activeTab()?.view.focus()
    }
    await listFiles()
  })
}
export const recent = () => stored<string[]>('recent', [])

$effect.root(() => {
  $effect(() => {
    if (!project.folder) return
    const session: Session = {
      tabs: project.tabs.filter((t) => !t.outside).map((t) => ({ path: t.path, group: t.group })),
      active: project.active.map((t) => t?.path ?? null),
      focused: project.focused,
    }
    store('session:' + project.folder.path, session)
  })
})

async function listFiles() {
  project.files = await api.listFiles()
}

export async function trust() {
  await attempt(async () => {
    await api.trustFolder()
    project.folder!.trusted = true
    project.gitRevision++
    for (const h of openedHooks) h()
  })
}

interface OpenOptions { line?: number; group?: number; quiet?: boolean }
const opening = new Map<string, Promise<Tab | null>>()

export async function openFile(path: string, { line, group = project.focused, quiet = false }: OpenOptions = {}): Promise<Tab | null> {
  // Two quick clicks must not open the same file twice.
  let work = opening.get(path)
  if (!work) {
    work = load(path, group, quiet).finally(() => opening.delete(path))
    opening.set(path, work)
  }
  const tab = await work
  if (tab && !quiet) show(tab, line)
  return tab
}

async function load(path: string, group: number, quiet: boolean): Promise<Tab | null> {
  const same = () => project.tabs.find((t) => t.path === path)
  if (same()) return same()!
  try {
    const file = await api.readFile(path)
    path = file.path
    if (same()) return same()!
    const tab = new Tab(path, group, file.crlf, file.version, !isInside(project.folder!.path, path))
    tab.view = createView(tab, file.text)
    const at = project.tabs.findLastIndex((t) => t.group === group)
    project.tabs.splice(at < 0 ? project.tabs.length : at + 1, 0, tab)
    return tab
  } catch (e) {
    if (!quiet) note(message(e), true)
    return null
  }
}

export function show(tab: Tab, line?: number) {
  project.active[tab.group] = tab
  project.focused = tab.group
  // The editor has no size until it is on screen.
  requestAnimationFrame(() => {
    if (line) {
      const { doc } = tab.view.state
      const at = doc.line(Math.min(Math.max(line, 1), doc.lines)).from
      tab.view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) })
    }
    tab.view.focus()
  })
}

export async function closeTab(tab: Tab) {
  if (tab.dirty && !(await settle(tab))) return
  const group = project.tabs.filter((t) => t.group === tab.group)
  const i = group.indexOf(tab)
  project.tabs = project.tabs.filter((t) => t !== tab)
  if (project.active[tab.group] === tab) project.active[tab.group] = group[i + 1] ?? group[i - 1] ?? null
  // An empty right half closes; an emptied left half takes over what was on the right.
  if (!project.tabs.some((t) => t.group === 0) && isSplit()) {
    for (const t of project.tabs) t.group = 0
    project.active = [project.active[1], null]
  }
  if (!project.active[project.focused]) project.focused = 0
  tab.view.destroy()
  activeTab()?.view.focus()
}

export function moveToOtherSide(tab = activeTab()) {
  if (!tab) return
  if (project.tabs.filter((t) => t.group === tab.group).length < 2 && !isSplit()) {
    return note('Open a second file first, then split to see both.')
  }
  const from = tab.group
  tab.group = 1 - from
  project.active[from] = project.tabs.findLast((t) => t.group === from) ?? null
  if (!project.active[0]) {
    for (const t of project.tabs) t.group = 0
    project.active[1] = null
  }
  show(tab)
}

export function cycle(step: number) {
  const all = project.tabs.filter((t) => t.group === project.focused)
  const now = all.indexOf(activeTab()!)
  if (all.length) show(all[(now + step + all.length) % all.length])
}

/** Called by the editor after every change to the text. */
const timers = new WeakMap<Tab, ReturnType<typeof setTimeout>>()
export function edited(tab: Tab) {
  tab.dirty = true
  clearTimeout(timers.get(tab))
  if (settings.autosave && !tab.conflict) timers.set(tab, setTimeout(() => void save(tab), 800))
}

/** True if the text is now on disk. */
export function save(tab: Tab): Promise<boolean> {
  clearTimeout(timers.get(tab))
  const work = tab.queue.then(async () => {
    if (!tab.dirty) return true
    if (tab.conflict || tab.outside) return false
    const { doc } = tab.view.state
    try {
      const r = await api.writeFile(tab.path, doc.toString(), tab.crlf, tab.version)
      if (r.kind === 'conflict') {
        tab.conflict = 'changed'
        return false
      }
      tab.version = r.version
      if (tab.view.state.doc === doc) tab.dirty = false
      return true
    } catch (e) {
      note(`${tab.name} was not saved. ${message(e)}`, true)
      return false
    }
  })
  tab.queue = work
  return work
}

export const saveAll = async () => (await Promise.all(project.tabs.filter((t) => t.dirty).map(save))).every(Boolean)

/** Saves or asks. False means: stay here. */
async function settle(tab: Tab): Promise<boolean> {
  if (settings.autosave && (await save(tab))) return true
  show(tab)
  const answer = await ask({
    title: `Save ${tab.name}?`,
    body: tab.conflict ? 'It also changed on disk. Saving replaces that version with yours.' : 'Your changes are lost if you close it without saving.',
    choices: [{ label: "Don't save", value: 'drop', kind: 'danger' }, { label: 'Save', value: 'save', kind: 'main' }],
  })
  if (answer === 'save') return tab.conflict ? keepMine(tab) : save(tab)
  return answer === 'drop'
}

export async function saveBeforeLeaving() {
  for (const t of project.tabs) if (t.dirty && !(await settle(t))) return false
  return true
}

export function keepMine(tab: Tab): Promise<boolean> {
  const work = tab.queue.then(async () => {
    tab.version = await api.readFile(tab.path).then((f) => f.version, () => '')
    const { doc } = tab.view.state
    const r = await api.writeFile(tab.path, doc.toString(), tab.crlf, tab.version || null)
    if (r.kind === 'conflict') return false
    Object.assign(tab, { version: r.version, conflict: null, dirty: tab.view.state.doc !== doc })
    return true
  })
  tab.queue = work.catch(() => false)
  return attempt(() => work).then(Boolean)
}

export async function takeTheirs(tab: Tab) {
  if (tab.conflict === 'deleted') {
    tab.dirty = false
    return closeTab(tab)
  }
  await attempt(async () => {
    const f = await api.readFile(tab.path)
    replaceText(tab.view, f.text)
    Object.assign(tab, { version: f.version, crlf: f.crlf, conflict: null, dirty: false })
  })
}

/** Looks at the disk again after another program, or an agent, wrote to a file. */
export function refresh(tab: Tab): Promise<unknown> {
  tab.queue = tab.queue.then(async () => {
    const f = await api.readFile(tab.path).catch(() => null)
    if (!f) {
      tab.conflict = 'deleted'
    } else if (f.version === tab.version) {
      if (tab.conflict === 'deleted') tab.conflict = null
    } else if (tab.dirty) {
      tab.conflict = 'changed'
    } else {
      replaceText(tab.view, f.text)
      Object.assign(tab, { version: f.version, crlf: f.crlf, conflict: null, dirty: false })
    }
  })
  return tab.queue
}

let listing: ReturnType<typeof setTimeout> | undefined
export function start() {
  void listen<{ paths: string[]; git: boolean }>('files-changed', ({ payload }) => {
    const changed = new Set(payload.paths)
    for (const t of project.tabs) if (changed.has(t.path)) void refresh(t)
    project.gitRevision++
    if (!payload.paths.length) return
    project.revision++
    clearTimeout(listing)
    listing = setTimeout(() => void listFiles().catch(() => {}), 500)
  })
  // Another program, such as a compiler, may be about to read the files.
  window.addEventListener('blur', () => settings.autosave && void saveAll())
  void getCurrentWindow().onCloseRequested(async (e) => {
    if (!project.tabs.some((t) => t.dirty)) return
    e.preventDefault()
    if (await saveBeforeLeaving()) await getCurrentWindow().destroy()
  })
}

export async function renamePath(from: string, to: string) {
  await saveAll()
  await attempt(async () => {
    await api.rename(from, to)
    for (const t of project.tabs) {
      if (isInside(from, t.path)) {
        const { group } = t
        const wasActive = project.active[group] === t
        const line = t.view.state.doc.lineAt(t.view.state.selection.main.head).number
        t.dirty = false
        await closeTab(t)
        // Opened again rather than renamed: the language and its server may be different now.
        const again = await openFile(to + t.path.slice(from.length), { group, quiet: true })
        if (again && wasActive) show(again, line)
      }
    }
    project.revision++
  })
}

export async function trashPath(path: string) {
  await attempt(async () => {
    await api.trash(path)
    for (const t of project.tabs.filter((t) => isInside(path, t.path))) {
      t.dirty = false
      await closeTab(t)
    }
    project.revision++
  })
}

export async function createPath(relative: string, dir: boolean) {
  const path = join(project.folder!.path, relative)
  await attempt(async () => {
    await api.create(path, dir)
    project.revision++
    if (!dir) await openFile(path)
  })
}

export function stopComparing(tab: Tab) {
  tab.compare = null
  compareWith(tab.view, null)
}
