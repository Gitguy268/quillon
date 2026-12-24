/** Every action, once: the search box, the shortcuts and the buttons all come here. */
import { gotoLine, openSearchPanel } from '@codemirror/search'
import { nextDiagnostic } from '@codemirror/lint'
import { formatDocument } from '@codemirror/lsp-client'
import { open } from '@tauri-apps/plugin-dialog'
import { stopAgent } from './agent.svelte'
import { api } from './api'
import { setWrap } from './editor'
import { pickBranch, sync } from './git.svelte'
import { type StyleId, styles } from './layouts'
import { renameSymbol } from './lsp'
import { activeTab, closeTab, createPath, cycle, moveToOtherSide, openFile, openFolder, project, saveAll, trust } from './project.svelte'
import { platform } from './run'
import { panels, settings, useStyle } from './settings.svelte'
import { templates } from './templates'
import { join } from './paths'
import { openTerminal, running, startRun, stopRun, toggleTerminal } from './terminal.svelte'
import { askText, attempt, message, note, pick, ui } from './ui.svelte'

export interface Command { title: string; keys?: string; needsFolder?: boolean; run: () => unknown }

export async function chooseFolder() {
  const path = await open({ directory: true, title: 'Open folder' })
  if (path) await openFolder(path)
}

export const newProject = () =>
  pick('Start a new project', templates.map((t) => ({
    label: t.name,
    detail: t.about,
    run: async () => {
      const parent = await open({ directory: true, title: 'Where should the project folder go?' })
      if (!parent) return
      const name = await askText('Name of the project', 'my-project', 'Create', `It becomes a new folder in ${parent}.`)
      if (!name) return
      await attempt(async () => {
        const dir = await api.createFolder(parent, name)
        await openFolder(dir)
        // Quillon wrote everything in it, so there is nothing to distrust.
        await trust()
        for (const [file, text] of Object.entries(t.files)) await api.writeFile(join(project.folder!.path, file), text, false, null)
        await openFile(join(project.folder!.path, t.open))
      })
    },
  })))

export const newFile = async (folder = '') => {
  const name = await askText('New file', folder && folder + '/', 'Create', 'Folders in the name are made too, such as src/main.py.')
  if (name && !name.endsWith('/')) await createPath(name, false)
}

const withEditor = (f: (view: NonNullable<ReturnType<typeof activeTab>>['view']) => unknown) => () => {
  const tab = activeTab()
  return tab ? f(tab.view) : note('Open a file first.')
}
const toggleSide = (side: 'files' | 'changes') => () => (panels.side = panels.side === side ? null : side)
const zoom = (by: number) => () => (settings.fontSize = Math.min(28, Math.max(10, settings.fontSize + by)))

export const commands: Record<string, Command> = {
  search: { title: 'Search files, commands and text', keys: 'Mod-p', run: () => (ui.palette = { start: '' }) },
  commands: { title: 'Show all commands', keys: 'Mod-Shift-p', run: () => (ui.palette = { start: '>' }) },
  searchText: { title: 'Search text in all files', keys: 'Mod-Shift-f', needsFolder: true, run: () => (ui.palette = { start: '?' }) },
  openFolder: { title: 'Open folder', keys: 'Mod-o', run: chooseFolder },
  newProject: { title: 'New project from a starter', run: newProject },
  newWindow: { title: 'New window', keys: 'Mod-Shift-n', run: () => attempt(() => api.newWindow()) },
  newFile: { title: 'New file', keys: 'Mod-n', needsFolder: true, run: () => newFile() },
  save: { title: 'Save all files', keys: 'Mod-s', needsFolder: true, run: saveAll },
  closeTab: { title: 'Close file', keys: 'Mod-w', run: () => activeTab() && closeTab(activeTab()!) },
  nextTab: { title: 'Next file', keys: 'Ctrl-Tab', run: () => cycle(1) },
  previousTab: { title: 'Previous file', keys: 'Ctrl-Shift-Tab', run: () => cycle(-1) },
  split: { title: 'Move file to the other side', keys: 'Mod-\\', run: () => moveToOtherSide() },
  find: { title: 'Find and replace in this file', run: withEditor(openSearchPanel) },
  line: { title: 'Go to line', keys: 'Ctrl-g', run: withEditor(gotoLine) },
  format: { title: 'Format this file', run: withEditor(formatDocument) },
  rename: { title: 'Rename symbol everywhere', run: withEditor(renameSymbol) },
  problem: { title: 'Go to the next problem', run: withEditor((v) => (v.focus(), nextDiagnostic(v))) },
  run: { title: 'Run', keys: 'Mod-r', needsFolder: true, run: () => (running() ? stopRun() : startRun()) },
  terminal: { title: 'Show or hide the terminal', keys: 'Ctrl-`', needsFolder: true, run: toggleTerminal },
  newTerminal: { title: 'New terminal', keys: 'Ctrl-Shift-`', needsFolder: true, run: () => openTerminal() },
  files: { title: 'Show or hide files', keys: 'Mod-b', needsFolder: true, run: toggleSide('files') },
  changes: { title: 'Show or hide changes', keys: 'Mod-Shift-g', needsFolder: true, run: toggleSide('changes') },
  agent: { title: 'Show or hide the agent', keys: 'Mod-j', needsFolder: true, run: () => (panels.agent = !panels.agent) },
  newChat: { title: 'New chat with the agent', needsFolder: true, run: () => (stopAgent(), (panels.agent = true)) },
  branch: { title: 'Switch branch', needsFolder: true, run: pickBranch },
  pull: { title: 'Pull', needsFolder: true, run: () => sync('pull', 'Pulled.') },
  push: { title: 'Push', needsFolder: true, run: () => sync('push', 'Pushed.') },
  larger: { title: 'Larger text', keys: 'Mod-=', run: zoom(1) },
  smaller: { title: 'Smaller text', keys: 'Mod--', run: zoom(-1) },
  settings: { title: 'Settings', keys: 'Mod-,', run: () => (ui.settings = true) },
  ...Object.fromEntries((Object.keys(styles) as StyleId[]).map((id) => ['style-' + id, { title: `Style: ${styles[id].name}`, run: () => useStyle(id) }])),
  light: { title: 'Theme: Light', run: () => (settings.theme = 'light') },
  dark: { title: 'Theme: Dark', run: () => (settings.theme = 'dark') },
  system: { title: 'Theme: Same as the system', run: () => (settings.theme = 'system') },
  wrap: { title: 'Wrap long lines on or off', run: () => toggleWrap() },
}

export function toggleWrap() {
  settings.wrap = !settings.wrap
  for (const t of project.tabs) setWrap(t.view, settings.wrap)
}

export const usable = () => Object.entries(commands).filter(([id, c]) => id !== 'search' && id !== 'commands' && (!c.needsFolder || project.folder))

export async function perform(id: string) {
  const c = commands[id]
  if (c.needsFolder && !project.folder) return note('Open a folder first.')
  try {
    await c.run()
  } catch (e) {
    note(message(e), true)
  }
}

export const showKeys = (keys = '') =>
  platform === 'mac'
    ? keys.replace('Mod-', '⌘').replace('Ctrl-', '⌃').replace('Shift-', '⇧').replace('Tab', '⇥').replace(/[a-z]$/, (c) => c.toUpperCase())
    : keys.replace('Mod-', 'Ctrl+').replace('Ctrl-', 'Ctrl+').replace('Shift-', 'Shift+').replace(/[a-z]$/, (c) => c.toUpperCase())

const codes: Record<string, string> = { Backquote: '`', Equal: '=', Minus: '-', Comma: ',', Backslash: '\\', Tab: 'Tab' }
function pressed(e: KeyboardEvent) {
  const key = codes[e.code] ?? e.key.toLowerCase()
  const mod = platform === 'mac' ? e.metaKey : e.ctrlKey
  return (mod ? 'Mod-' : e.ctrlKey ? 'Ctrl-' : '') + (e.shiftKey ? 'Shift-' : '') + key
}

export function onKey(e: KeyboardEvent) {
  if (e.altKey || !(e.metaKey || e.ctrlKey) || ui.question) return
  const keys = pressed(e)
  // On Windows and Linux Ctrl is both "Mod" and itself.
  const id = Object.keys(commands).find((id) => commands[id].keys && (commands[id].keys === keys || (platform !== 'mac' && commands[id].keys!.replace('Ctrl-', 'Mod-') === keys)))
  if (!id) return
  // There a shell needs its own Ctrl keys: Ctrl+R, Ctrl+P and the like stay in the terminal.
  const inTerminal = (e.target as Element).closest?.('.xterm')
  if (inTerminal && platform !== 'mac' && !e.shiftKey && e.code !== 'Backquote') return
  e.preventDefault()
  e.stopPropagation()
  void perform(id)
}
