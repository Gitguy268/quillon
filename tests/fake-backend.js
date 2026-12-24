// Stands in for the Rust side when the interface is tested in a browser. Files live in memory,
// and the agent is a short script that asks permission and then edits a file.
;(() => {
  const root = '/demo/orchard'
  const files = (window.fakeFiles = new Map(Object.entries(window.demoFiles)))
  const committed = new Map(files)
  const callbacks = new Map()
  const listeners = {}
  const snapshots = new Map()
  const processes = new Map()
  let nextId = 1
  let answered = null
  const isTrusted = () => answered ?? window.demoTrusted ?? true
  const full = (p) => `${root}/${p}`
  const short = (p) => p.slice(root.length + 1)
  const version = (t) => String([...t].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7))
  const emit = (event, payload) => listeners[event]?.forEach((id) => callbacks.get(id)?.({ event, id, payload }))
  const order = new Map()
  function to(channel, message) {
    const id = +String(channel.toJSON?.() ?? channel).replace('__CHANNEL__:', '')
    const index = order.get(id) ?? 0
    order.set(id, index + 1)
    callbacks.get(id)?.({ index, message })
  }
  /** Writes as another program would. */
  window.outside = (p, text) => {
    text === null ? files.delete(p) : files.set(p, text)
    setTimeout(() => emit('files-changed', { paths: [full(p)], git: false }), 30)
  }
  const diff = (a, b) => [...new Set([...a.keys(), ...b.keys()])].sort().filter((p) => a.get(p) !== b.get(p)).map((p) => ({ path: p, state: !a.has(p) ? 'new' : !b.has(p) ? 'deleted' : 'changed' }))

  function agent(channel, m) {
    const say = (o) => to(channel, { kind: 'message', text: JSON.stringify({ jsonrpc: '2.0', ...o }) })
    const update = (u) => say({ method: 'session/update', params: { sessionId: 's1', update: u } })
    if (m.method === 'initialize') return say({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } })
    if (m.method === 'session/new') return say({ id: m.id, result: { sessionId: 's1', configOptions: [{ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'ask', options: [{ value: 'ask', name: 'Ask first' }, { value: 'auto', name: 'Edit freely' }] }] } })
    if (m.method === 'session/prompt') {
      window.lastPrompt = m.params.prompt
      agent.prompt = m.id
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: "I'll make `ripeness` " } })
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'return **0** for an empty basket, and add a test.<img src=x onerror="window.hacked=1">' } })
      update({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Edit src/basket.ts', kind: 'edit', status: 'pending', locations: [{ path: full('src/basket.ts') }] })
      return say({ id: 900, method: 'session/request_permission', params: { sessionId: 's1', toolCall: { toolCallId: 't1', title: 'Edit src/basket.ts' }, options: [{ optionId: 'yes', name: 'Allow once', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] } })
    }
    if (m.id === 900) {
      const ok = m.result?.outcome?.optionId === 'yes'
      if (ok) {
        files.set('src/basket.ts', window.demoEdited)
        files.set('src/basket.test.ts', window.demoTest)
        emit('files-changed', { paths: [full('src/basket.ts'), full('src/basket.test.ts')], git: false })
      }
      update({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: ok ? 'completed' : 'failed' })
      if (ok) update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done. An empty basket now gives 0 instead of dividing by zero.' } })
      say({ id: agent.prompt, result: { stopReason: 'end_turn' } })
    }
  }

  const run = {
    start_folder: () => root,
    open_folder: () => ({ path: root, name: 'orchard', trusted: isTrusted(), watching: true }),
    trust_folder: () => void (answered = true),
    list_files: () => [...files.keys()].sort(),
    list_dir: ({ path }) => {
      const at = path === root ? '' : short(path) + '/'
      const names = new Map()
      for (const f of files.keys()) if (f.startsWith(at)) { const [n, ...rest] = f.slice(at.length).split('/'); names.set(n, rest.length > 0) }
      return [...names].map(([name, dir]) => ({ name, dir, path: `${path}/${name}` })).sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name))
    },
    read_file: ({ path }) => {
      const text = files.get(short(path))
      if (text === undefined) throw `${path} no longer exists.`
      return { path, text, crlf: false, version: version(text) }
    },
    write_file: ({ path, text, expected }) => {
      const now = files.get(short(path))
      if ((now === undefined ? null : version(now)) !== expected) return { kind: 'conflict' }
      files.set(short(path), text)
      setTimeout(() => emit('files-changed', { paths: [path], git: false }), 150)
      return { kind: 'saved', version: version(text) }
    },
    create_entry: ({ path }) => window.outside(short(path), ''),
    rename_entry: ({ from, to }) => { files.set(short(to), files.get(short(from))); files.delete(short(from)) },
    trash_entry: ({ path }) => void files.delete(short(path)),
    search_text: ({ query }) => [...files].flatMap(([path, text]) => text.split('\n').flatMap((l, i) => (l.toLowerCase().includes(query.toLowerCase()) ? [{ path, line: i + 1, text: l.trim() }] : []))),
    git_status: () => ({ repo: true, top: root, branch: 'main', upstream: true, ahead: 1, behind: 0, files: diff(committed, files).map((c) => ({ ...c, staged: false, unstaged: true })) }),
    git_original: ({ path }) => committed.get(path) ?? '',
    git_stage: () => {}, git_branches: () => ['main', 'winter'], git_switch: () => {}, git_sync: () => {},
    git_commit: () => { committed.clear(); for (const [k, v] of files) committed.set(k, v) },
    snapshot_take: () => { const id = String(nextId++).padStart(40, '0'); snapshots.set(id, new Map(files)); return id },
    snapshot_changes: ({ base }) => diff(snapshots.get(base), files),
    snapshot_original: ({ base, path }) => snapshots.get(base).get(path) ?? '',
    snapshot_restore: ({ base, path }) => window.outside(path, snapshots.get(base).get(path) ?? null),
    agent_list: () => [{ id: 'claude', name: 'Claude Code', installed: true, ready: true }, { id: 'codex', name: 'Codex', installed: true, ready: false }, { id: 'opencode', name: 'opencode', installed: false, ready: true }],
    process_start: ({ kind, channel }) => {
      if (kind === 'server') throw 'not installed'
      processes.set(nextId, channel)
      return nextId++
    },
    process_send: ({ handle, message }) => void setTimeout(() => agent(processes.get(handle), JSON.parse(message)), 5),
    process_stop: () => {},
    terminal_open: ({ command, data, exit }) => {
      const out = command ? window.demoOutput : '\x1b[1morchard\x1b[0m \x1b[34mmain\x1b[0m $ '
      setTimeout(() => to(data, new TextEncoder().encode(out).buffer), 20)
      if (command) setTimeout(() => to(exit, window.demoExit ?? 0), 80)
      return nextId++
    },
    complete_status: () => ({ running: true, model: true, name: 'qwen2.5-coder:1.5b-base' }),
    complete: () => window.demoSuggestion ?? '',
  }
  window.calls = []
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
    transformCallback: (f) => { const id = nextId++; callbacks.set(id, f); return id },
    unregisterCallback: (id) => callbacks.delete(id),
    invoke: async (cmd, args) => {
      window.calls.push([cmd, args])
      if (cmd === 'plugin:event|listen') { (listeners[args.event] ??= []).push(args.handler); return args.handler }
      if (cmd.startsWith('plugin:')) return null
      await new Promise((r) => setTimeout(r, 2))
      const result = run[cmd]?.(args) ?? null
      // A slow answer describes the moment it was made, as it would for real.
      if (window.slow?.[cmd]) await new Promise((r) => setTimeout(r, window.slow[cmd]))
      return result
    },
  }
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} }
})()
