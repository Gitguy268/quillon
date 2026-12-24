/** Everything the page can ask of the Rust side. */
import { Channel, invoke } from '@tauri-apps/api/core'

export interface Folder { path: string; name: string; trusted: boolean; watching: boolean }
export interface Entry { name: string; path: string; dir: boolean }
export interface Loaded { path: string; text: string; crlf: boolean; version: string }
export type Saved = { kind: 'saved'; version: string } | { kind: 'conflict' }
export interface Match { path: string; line: number; text: string }
export type FromProcess = { kind: 'message'; text: string } | { kind: 'exit'; reason: string }
export interface AgentInfo { id: string; name: string; installed: boolean; ready: boolean }
export type FileKind = 'new' | 'changed' | 'deleted' | 'conflict'
export interface GitFile { path: string; staged: boolean; unstaged: boolean; state: FileKind }
export interface GitStatus { repo: boolean; top: string; branch: string; upstream: boolean; ahead: number; behind: number; files: GitFile[] }
export interface Change { path: string; state: FileKind }

export const api = {
  startFolder: () => invoke<string | null>('start_folder'),
  openFolder: (path: string) => invoke<Folder>('open_folder', { path }),
  trustFolder: () => invoke<void>('trust_folder'),
  createFolder: (parent: string, name: string) => invoke<string>('create_folder', { parent, name }),
  newWindow: () => invoke<void>('new_window'),
  openLink: (url: string) => invoke<void>('open_link', { url }),

  listDir: (path: string) => invoke<Entry[]>('list_dir', { path }),
  listFiles: () => invoke<string[]>('list_files'),
  readFile: (path: string) => invoke<Loaded>('read_file', { path }),
  writeFile: (path: string, text: string, crlf: boolean, expected: string | null) =>
    invoke<Saved>('write_file', { path, text, crlf, expected }),
  create: (path: string, dir: boolean) => invoke<void>('create_entry', { path, dir }),
  rename: (from: string, to: string) => invoke<void>('rename_entry', { from, to }),
  trash: (path: string) => invoke<void>('trash_entry', { path }),
  search: (query: string) => invoke<Match[]>('search_text', { query }),

  async startProcess(kind: 'server' | 'agent', id: string, on: (m: FromProcess) => void) {
    const channel = new Channel<FromProcess>()
    channel.onmessage = on
    return invoke<number>('process_start', { kind, id, channel })
  },
  send: (handle: number, message: string) => invoke<void>('process_send', { handle, message }),
  stopProcess: (handle: number) => invoke<void>('process_stop', { handle }),
  agents: () => invoke<AgentInfo[]>('agent_list'),
  setupAgent: (id: string) => invoke<void>('agent_setup', { id }),

  async openTerminal(command: string | null, cols: number, rows: number, onData: (b: Uint8Array) => void, onExit: (code: number | null) => void) {
    const data = new Channel<ArrayBuffer>()
    data.onmessage = (b) => onData(new Uint8Array(b))
    const exit = new Channel<number | null>()
    exit.onmessage = onExit
    return invoke<number>('terminal_open', { command, cols, rows, data, exit })
  },
  terminalWrite: (id: number, data: string) => invoke<void>('terminal_write', { id, data }),
  terminalDrawn: (id: number, bytes: number) => invoke<void>('terminal_drawn', { id, bytes }),
  terminalResize: (id: number, cols: number, rows: number) => invoke<void>('terminal_resize', { id, cols, rows }),
  terminalClose: (id: number) => invoke<void>('terminal_close', { id }),

  gitStatus: () => invoke<GitStatus>('git_status'),
  gitOriginal: (path: string) => invoke<string>('git_original', { path }),
  gitStage: (paths: string[], on: boolean) => invoke<void>('git_stage', { paths, on }),
  gitCommit: (message: string) => invoke<void>('git_commit', { message }),
  gitBranches: () => invoke<string[]>('git_branches'),
  gitSwitch: (name: string, create: boolean) => invoke<void>('git_switch', { name, create }),
  gitSync: (action: 'init' | 'pull' | 'push') => invoke<void>('git_sync', { action }),

  takeSnapshot: () => invoke<string>('snapshot_take'),
  snapshotChanges: (base: string) => invoke<Change[]>('snapshot_changes', { base }),
  snapshotOriginal: (base: string, path: string) => invoke<string>('snapshot_original', { base, path }),
  snapshotRestore: (base: string, path: string) => invoke<void>('snapshot_restore', { base, path }),

  completeStatus: () => invoke<{ running: boolean; model: boolean; name: string }>('complete_status'),
  complete: (before: string, after: string) => invoke<string>('complete', { before, after }),
}
