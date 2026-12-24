/** The chat with an agent, over the Agent Client Protocol, version 1. */
import { type AnyMessage, client, type ClientConnection, type ContentBlock, methods, type PermissionOption, type PlanEntry, type SessionConfigOption, type SessionUpdate, type ToolCallUpdate } from '@agentclientprotocol/sdk'
import { api, type AgentInfo } from './api'
import { toUri } from './paths'
import { whenOpened } from './opened'
import { activeTab, project, rel, saveAll } from './project.svelte'
import { finish, look, remember, review } from './review.svelte'
import { settings } from './settings.svelte'
import { message, note } from './ui.svelte'

export type ChatItem =
  | { kind: 'user'; text: string }
  | { kind: 'agent'; text: string }
  | { kind: 'thought'; text: string }
  | { kind: 'error'; text: string }
  | { kind: 'tool'; id: string; title: string; tool: string; status: string; detail: string }
  | { kind: 'plan'; entries: PlanEntry[] }

export interface Permission { title: string; detail: string; options: PermissionOption[]; answer: (option: string | null) => void }

export const agent = $state({
  list: [] as AgentInfo[],
  state: 'off' as 'off' | 'setup' | 'starting' | 'ready' | 'working',
  items: [] as ChatItem[],
  permissions: [] as Permission[],
  options: [] as SessionConfigOption[],
  attach: true,
  draft: '',
})

export const chosen = () => agent.list.find((a) => a.id === settings.agent)
export const readAgents = async () => void (agent.list = await api.agents().catch(() => []))

let handle = 0
let connection: ClientConnection | null = null
let session = ''
/** Goes up at every stop, so late messages of an earlier agent are ignored. */
let generation = 0

export function stopAgent(clear = true) {
  generation++
  for (const p of agent.permissions) p.answer(null)
  connection?.close()
  if (handle) void api.stopProcess(handle)
  handle = 0
  connection = null
  session = ''
  Object.assign(agent, { state: 'off', permissions: [], options: [] })
  if (clear) agent.items = []
}
whenOpened(() => {
  stopAgent()
  if (project.folder) void readAgents()
})

export async function setUp() {
  const { id } = chosen()!
  agent.state = 'setup'
  try {
    await api.setupAgent(id)
  } catch (e) {
    note(message(e), true)
  }
  agent.state = 'off'
  await readAgents()
}

async function connect() {
  const mine = ++generation
  const { id, name } = chosen()!
  agent.state = 'starting'
  let push!: ReadableStreamDefaultController<AnyMessage>
  const readable = new ReadableStream<AnyMessage>({ start: (c) => void (push = c) })
  handle = await api.startProcess('agent', id, (m) => {
    if (mine !== generation) return
    if (m.kind === 'message') {
      try {
        push.enqueue(JSON.parse(m.text))
      } catch {
        // Not JSON after all: a stray line that happens to start with a brace.
      }
      return
    }
    say({ kind: 'error', text: `${name} stopped.${m.reason ? `\n${m.reason}` : ''}` })
    handle = 0
    stopAgent(false)
  })
  const writable = new WritableStream<AnyMessage>({ write: (m) => api.send(handle, JSON.stringify(m)) })
  connection = client({ name: 'quillon' })
    .onRequest(methods.client.session.requestPermission, ({ params }) => permission(params.toolCall, params.options))
    .onNotification(methods.client.session.update, ({ params }) => {
      if (mine === generation && params.sessionId === session) update(params.update)
    })
    .connect({ readable, writable })
  await connection.agent.request(methods.agent.initialize, {
    protocolVersion: 1,
    clientInfo: { name: 'quillon', title: 'Quillon', version: '0.1.0' },
    // Agents read and write files themselves; the copy made beforehand is what makes it safe.
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
  })
  const s = await connection.agent.request(methods.agent.session.new, { cwd: project.folder!.path, mcpServers: [] })
  session = s.sessionId
  agent.options = s.configOptions ?? []
}

const say = (item: ChatItem) => void agent.items.push(item)

function permission(call: ToolCallUpdate, options: PermissionOption[]) {
  return new Promise<{ outcome: { outcome: 'cancelled' } | { outcome: 'selected'; optionId: string } }>((resolve) => {
    const known = agent.items.find((i) => i.kind === 'tool' && i.id === call.toolCallId)
    const entry: Permission = {
      title: call.title ?? (known?.kind === 'tool' ? known.title : 'Go ahead?'),
      detail: detail(call) || (known?.kind === 'tool' ? known.detail : ''),
      options,
      answer: (optionId) => {
        agent.permissions = agent.permissions.filter((p) => p.answer !== entry.answer)
        resolve({ outcome: optionId === null ? { outcome: 'cancelled' } : { outcome: 'selected', optionId } })
      },
    }
    agent.permissions.push(entry)
  })
}

/** The command or files a step is about, in full: this is what the user agrees to. */
function detail(call: ToolCallUpdate): string {
  const input = call.rawInput as { command?: unknown } | null | undefined
  const command = Array.isArray(input?.command) ? input.command.join(' ') : input?.command
  if (typeof command === 'string') return command
  const paths = [...(call.locations ?? []).map((l) => l.path), ...(call.content ?? []).flatMap((c) => (c.type === 'diff' ? [c.path] : []))]
  return [...new Set(paths.map((p) => rel(p.replaceAll('\\', '/'))))].join('\n')
}

function update(u: SessionUpdate) {
  const last = agent.items.at(-1)
  switch (u.sessionUpdate) {
    case 'agent_message_chunk':
    case 'agent_thought_chunk': {
      if (u.content.type !== 'text') return
      const kind = u.sessionUpdate === 'agent_message_chunk' ? 'agent' : 'thought'
      if (last?.kind === kind) last.text += u.content.text
      else say({ kind, text: u.content.text })
      return
    }
    case 'tool_call':
    case 'tool_call_update': {
      const known = agent.items.find((i) => i.kind === 'tool' && i.id === u.toolCallId)
      if (known?.kind === 'tool') {
        known.title = u.title ?? known.title
        known.status = u.status ?? known.status
        known.tool = u.kind ?? known.tool
        known.detail = detail(u) || known.detail
      } else {
        say({ kind: 'tool', id: u.toolCallId, title: u.title ?? 'Working', tool: u.kind ?? 'other', status: u.status ?? 'pending', detail: detail(u) })
      }
      if (u.status === 'completed') void look()
      return
    }
    case 'plan': {
      const plan = agent.items.findLast((i) => i.kind === 'plan')
      if (plan?.kind === 'plan') plan.entries = u.entries
      else say({ kind: 'plan', entries: u.entries })
      return
    }
    case 'config_option_update':
      agent.options = u.configOptions
  }
}

/** What goes along with the question: the open file and, if any, the selected lines. */
function context(): ContentBlock[] {
  const tab = activeTab()
  if (!agent.attach || !tab) return []
  const { doc, selection } = tab.view.state
  const { from, to, empty } = selection.main
  const link: ContentBlock = { type: 'resource_link', name: rel(tab.path), uri: toUri(tab.path) }
  if (empty) return [link]
  const [a, b] = [doc.lineAt(from).number, doc.lineAt(to).number]
  return [link, { type: 'text', text: `Selected in ${rel(tab.path)}, lines ${a} to ${b}:\n\`\`\`\n${doc.sliceString(from, to)}\n\`\`\`` }]
}

export async function send(text = agent.draft) {
  text = text.trim()
  if (!text || !(agent.state === 'off' || agent.state === 'ready') || !chosen()?.ready || !project.folder?.trusted) return
  agent.draft = ''
  const more = context()
  say({ kind: 'user', text })
  let mine = generation
  try {
    if (!(await saveAll())) throw new Error('Some files could not be saved. Save or close them first.')
    if (!session) {
      const connected = connect()
      mine = generation
      await connected
    }
    agent.state = 'working'
    review.working = true
    await remember()
    const r = await connection!.agent.request(methods.agent.session.prompt, { sessionId: session, prompt: [{ type: 'text', text }, ...more] })
    if (mine !== generation) return
    if (r.stopReason === 'refusal') say({ kind: 'error', text: 'The agent declined this request.' })
    if (r.stopReason === 'max_tokens' || r.stopReason === 'max_turn_requests') say({ kind: 'error', text: 'The agent reached its limit before it was done. Ask it to continue.' })
    agent.state = 'ready'
  } catch (e) {
    // Stopped meanwhile, which has already been said.
    if (mine !== generation) return
    const signIn = (e as { code?: number }).code === -32000 || /auth|log ?in|sign ?in/i.test(message(e))
    say({ kind: 'error', text: signIn ? `${chosen()?.name} is not signed in. Open a terminal, run ${chosen()?.id} and sign in there. (${message(e)})` : message(e) })
    if (session) agent.state = 'ready'
    else stopAgent(false)
  } finally {
    review.working = false
    await look()
    finish()
  }
}

export function cancel() {
  for (const p of [...agent.permissions]) p.answer(null)
  if (session) void connection?.agent.notify(methods.agent.session.cancel, { sessionId: session })
}

export async function setOption(configId: string, value: string) {
  try {
    const r = await connection!.agent.request(methods.agent.session.setConfigOption, { sessionId: session, configId, value })
    agent.options = r.configOptions
  } catch (e) {
    note(message(e), true)
  }
}
