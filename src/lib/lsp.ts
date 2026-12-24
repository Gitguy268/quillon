/** Connects editors to language servers: completion, errors, hover, definitions, rename. */
import { findReferencesKeymap, formatKeymap, hoverTooltips, jumpToDefinition, jumpToDefinitionKeymap, LSPClient, LSPPlugin, serverCompletion, serverDiagnostics, signatureHelp, Workspace, type WorkspaceFile } from '@codemirror/lsp-client'
import { type ChangeSet, type Extension, Prec, Text, type TransactionSpec } from '@codemirror/state'
import { EditorView, keymap, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { type Diagnostic, setDiagnostics } from '@codemirror/lint'
import DOMPurify from 'dompurify'
import { api } from './api'
import { fromUri, toUri } from './paths'
import { whenOpened } from './opened'
import { openFile, project, save } from './project.svelte'
import { helpState } from './help.svelte'
import { status } from './status.svelte'
import { askText, message, note } from './ui.svelte'

/** File ending to server and the language name it expects. */
const kinds: Record<string, [server: string, language: string]> = {
  ts: ['typescript', 'typescript'], mts: ['typescript', 'typescript'], cts: ['typescript', 'typescript'], tsx: ['typescript', 'typescriptreact'],
  js: ['typescript', 'javascript'], mjs: ['typescript', 'javascript'], cjs: ['typescript', 'javascript'], jsx: ['typescript', 'javascriptreact'],
  py: ['python', 'python'], rs: ['rust', 'rust'], go: ['go', 'go'], swift: ['swift', 'swift'],
  c: ['cpp', 'c'], h: ['cpp', 'c'], cpp: ['cpp', 'cpp'], cc: ['cpp', 'cpp'], hpp: ['cpp', 'cpp'], m: ['cpp', 'objective-c'],
  html: ['html', 'html'], css: ['css', 'css'], scss: ['css', 'scss'], less: ['css', 'less'], json: ['json', 'json'], jsonc: ['json', 'jsonc'],
}
export const kindOf = (path: string) => kinds[path.slice(path.lastIndexOf('.') + 1).toLowerCase()]

interface OpenDoc extends WorkspaceFile { view: EditorView | null }

/** The library only knows open files. This one can also open, read and show the others. */
class ProjectFiles extends Workspace {
  files: OpenDoc[] = []
  private versions = new Map<string, number>()
  private next(uri: string) {
    const v = (this.versions.get(uri) ?? -1) + 1
    this.versions.set(uri, v)
    return v
  }
  getFile(uri: string) {
    const path = fromUri(uri)
    return this.files.find((f) => fromUri(f.uri) === path) ?? null
  }
  syncFiles() {
    const out: { file: WorkspaceFile; prevDoc: Text; changes: ChangeSet }[] = []
    for (const file of this.files) {
      const plugin = file.view && LSPPlugin.get(file.view)
      if (!plugin || plugin.unsyncedChanges.empty) continue
      out.push({ file, prevDoc: file.doc, changes: plugin.unsyncedChanges })
      file.doc = file.view!.state.doc
      file.version = this.next(file.uri)
      plugin.clear()
    }
    return out
  }
  openFile(uri: string, languageId: string, view: EditorView) {
    const file: OpenDoc = { uri, languageId, version: this.next(uri), doc: view.state.doc, view, getView: () => view }
    this.files.push(file)
    this.client.didOpen(file)
  }
  closeFile(uri: string) {
    this.files = this.files.filter((f) => f.uri !== uri)
    this.client.didClose(uri)
  }
  async requestFile(uri: string): Promise<WorkspaceFile | null> {
    const open = this.getFile(uri)
    if (open) return open
    const f = await api.readFile(fromUri(uri)).catch(() => null)
    return f && { uri, languageId: '', version: 0, doc: toText(f.text), getView: () => null }
  }
  async displayFile(uri: string) {
    return (await openFile(fromUri(uri)))?.view ?? null
  }
}

const toText = (s: string) => Text.of(s.split(/\r\n?|\n/))

/** Requests a server may make of us. Unanswered, some servers wait or stop working. */
function answer(method: string, params: { items?: unknown[] }) {
  switch (method) {
    case 'workspace/configuration': return params.items?.map(() => null) ?? []
    case 'workspace/workspaceFolders': return [{ uri: toUri(project.folder!.path), name: project.folder!.name }]
    case 'workspace/applyEdit': return { applied: false, failureReason: 'not supported' }
    case 'client/registerCapability': case 'client/unregisterCapability': case 'window/workDoneProgress/create': case 'window/showMessageRequest': return null
  }
  return undefined
}

const running = new Map<string, Promise<LSPClient | null>>()

async function startServer(server: string): Promise<LSPClient | null> {
  const listeners = new Set<(m: string) => void>()
  const folder = project.folder
  let handle = 0
  let client: LSPClient | null = null
  try {
    handle = await api.startProcess('server', server, (m) => {
      if (m.kind === 'exit') {
        const worked = helpState[server]?.state === 'ready'
        client?.disconnect()
        if (project.folder === folder) helpState[server] = { state: worked ? 'stopped' : 'failed', reason: m.reason }
        return
      }
      const parsed = JSON.parse(m.text)
      const reply = 'id' in parsed && 'method' in parsed ? answer(parsed.method, parsed.params ?? {}) : undefined
      if (reply !== undefined) void api.send(handle, JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result: reply })).catch(() => {})
      else for (const l of listeners) l(m.text)
    })
  } catch (e) {
    helpState[server] = message(e) === 'not installed' ? { state: 'missing' } : { state: 'failed', reason: message(e) }
    return null
  }
  // Messages are sent one after another; two at once could arrive in the wrong order.
  let sending = Promise.resolve()
  client = new LSPClient({
    rootUri: toUri(folder!.path),
    timeout: 20000,
    workspace: (c) => new ProjectFiles(c),
    sanitizeHTML: (html) => DOMPurify.sanitize(html),
    extensions: [
      serverCompletion(),
      hoverTooltips(),
      signatureHelp(),
      serverDiagnostics(),
      keymap.of([...formatKeymap, ...jumpToDefinitionKeymap, ...findReferencesKeymap, { key: 'F2', run: (v) => (void renameSymbol(v), true) }]),
      Prec.high(EditorView.domEventHandlers({ mousedown: followClick })),
      askForErrors,
      EditorView.updateListener.of((u) => u.transactions.length && status.count(u.view)),
    ],
  }).connect({
    send: (m) => void (sending = sending.then(() => api.send(handle, m)).catch(() => {})),
    subscribe: (h) => listeners.add(h),
    unsubscribe: (h) => listeners.delete(h),
  })
  helpState[server] = { state: 'starting' }
  client.initializing.then(
    () => (helpState[server] = { state: 'ready' }),
    (e) => (helpState[server] = { state: 'failed', reason: message(e) }),
  )
  return client
}

interface Reported { range: { start: Point; end: Point }; severity?: number; message: string; source?: string }
const severities: Diagnostic['severity'][] = ['error', 'error', 'warning', 'info', 'hint']
/** Servers that claimed to answer this but don't; they send their errors unasked. */
const silent = new WeakSet<LSPClient>()

/** Some servers, TypeScript 7 for one, only report errors when asked. The library doesn't ask. */
const askForErrors = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | undefined
    constructor(view: EditorView) {
      this.later(view, 0)
    }
    update(u: ViewUpdate) {
      // Also on focus: an edit in another file may have fixed or caused errors here.
      if (u.docChanged || (u.focusChanged && u.view.hasFocus)) this.later(u.view, 400)
    }
    later(view: EditorView, wait: number) {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => void this.ask(view), wait)
    }
    async ask(view: EditorView) {
      const plugin = LSPPlugin.get(view)
      if (!plugin) return
      const { client, uri } = plugin
      await client.initializing.catch(() => {})
      if (!client.serverCapabilities?.diagnosticProvider || silent.has(client)) return
      client.sync()
      const { doc } = view.state
      try {
        const r = await client.request<unknown, { items?: Reported[] } | null>('textDocument/diagnostic', { textDocument: { uri } })
        if (!r?.items || view.state.doc !== doc) return
        const found = r.items.map((d) => ({ from: position(doc, d.range.start), to: position(doc, d.range.end), severity: severities[d.severity ?? 1], message: d.message }))
        view.dispatch(setDiagnostics(view.state, found.sort((a, b) => a.from - b.from)))
      } catch (e) {
        if ((e as { code?: number }).code === -32601) silent.add(client)
      }
    }
    destroy() {
      clearTimeout(this.timer)
    }
  },
)

function followClick(e: MouseEvent, view: EditorView) {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.button) return false
  const pos = view.posAtCoords({ x: e.clientX, y: e.clientY })
  if (pos === null) return false
  e.preventDefault()
  view.dispatch({ selection: { anchor: pos } })
  return jumpToDefinition(view)
}

export async function languageHelp(path: string): Promise<Extension | null> {
  const kind = kindOf(path)
  if (!kind || !project.folder?.trusted) return null
  const [server, language] = kind
  if (!running.has(server)) running.set(server, startServer(server))
  const client = await running.get(server)!
  return client && client.plugin(toUri(path), language)
}

/** Forgets a server that stopped or was missing, so the next file starts it again. */
export const forget = (server: string) => {
  running.delete(server)
  delete helpState[server]
}
whenOpened(() => Object.keys(helpState).concat([...running.keys()]).forEach(forget))

interface Edit { range: { start: Point; end: Point }; newText: string }
interface Point { line: number; character: number }
interface WorkspaceEdit { changes?: Record<string, Edit[]>; documentChanges?: { textDocument?: { uri: string }; edits?: Edit[]; kind?: string }[] }

const position = (doc: Text, p: Point) => {
  const line = doc.line(Math.min(p.line + 1, doc.lines))
  return Math.min(line.from + p.character, line.to)
}
export const toChanges = (doc: Text, edits: Edit[]) =>
  edits.map((e) => ({ from: position(doc, e.range.start), to: position(doc, e.range.end), insert: e.newText }))

/** Renames in every file, open or not. The library's own version leaves closed files out. */
export async function renameSymbol(view: EditorView) {
  const plugin = LSPPlugin.get(view)
  const word = view.state.wordAt(view.state.selection.main.head)
  if (!plugin || !word) return note('Put the cursor on a name first. Renaming also needs language help for this file.')
  const old = view.state.sliceDoc(word.from, word.to)
  const name = await askText(`Rename ${old}`, old, 'Rename')
  if (!name || name === old) return view.focus()
  try {
    // Other files must be on disk as shown, or the server would count from another text.
    for (const t of project.tabs) if (t.dirty && !(await save(t))) return note(`Save ${t.name} first.`, true)
    plugin.client.sync()
    const before = new Map(project.tabs.map((t) => [t.path, t.view.state.doc]))
    const edit = await plugin.client.request<unknown, WorkspaceEdit | null>('textDocument/rename', {
      textDocument: { uri: plugin.uri }, position: plugin.toPosition(word.from), newName: name,
    })
    if (edit?.documentChanges?.some((c) => c.kind)) throw new Error('This rename also moves files, which Quillon cannot do yet. Nothing was changed.')
    const all = new Map(Object.entries(edit?.changes ?? {}))
    for (const c of edit?.documentChanges ?? []) all.set(c.textDocument!.uri, c.edits!)
    const open = (path: string) => project.tabs.find((t) => t.path === path)
    if ([...all.keys()].some((u) => open(fromUri(u)) && open(fromUri(u))!.view.state.doc !== before.get(fromUri(u)))) {
      throw new Error('A file changed while renaming. Nothing was changed; try again.')
    }
    const failed: string[] = []
    for (const [uri, edits] of all) {
      const path = fromUri(uri)
      const tab = open(path)
      if (tab) {
        tab.view.dispatch({ changes: toChanges(tab.view.state.doc, edits), userEvent: 'rename' } satisfies TransactionSpec)
        await save(tab)
        continue
      }
      const f = await api.readFile(path)
      const doc = toText(f.text)
      const text = applyEdits(doc, edits)
      const r = await api.writeFile(path, text, f.crlf, f.version)
      if (r.kind === 'conflict') failed.push(path)
    }
    if (failed.length) note(`Not renamed in ${failed.join(', ')}: the file changed at the same moment.`, true)
    else if (all.size) note(`Renamed in ${all.size === 1 ? 'this file' : `${all.size} files`}.`)
    else note('The language server found nothing to rename.')
  } catch (e) {
    note(message(e), true)
  }
  view.focus()
}

export function applyEdits(doc: Text, edits: Edit[]): string {
  // From the end to the start, so earlier positions stay right.
  for (const c of toChanges(doc, edits).sort((a, b) => b.from - a.from)) {
    doc = doc.replace(c.from, c.to, toText(c.insert))
  }
  return doc.toString()
}
