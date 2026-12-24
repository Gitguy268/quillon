<script lang="ts">
  import DOMPurify from 'dompurify'
  import { marked } from 'marked'
  import { api } from '../lib/api'
  import { agent, cancel, chosen, readAgents, send, setOption, setUp, stopAgent } from '../lib/agent.svelte'
  import { activeTab, project, rel, trust } from '../lib/project.svelte'
  import { keep, keepAll, openReview, review, undo, undoAll } from '../lib/review.svelte'
  import { settings } from '../lib/settings.svelte'
  import { attempt } from '../lib/ui.svelte'
  import Icon from './Icon.svelte'

  const me = $derived(chosen())
  const busy = $derived(agent.state === 'working' || agent.state === 'starting')
  const links: Record<string, string> = { claude: 'https://claude.com/claude-code', codex: 'https://developers.openai.com/codex/cli', opencode: 'https://opencode.ai' }

  // What an agent writes may quote anything, so only harmless markup is shown and no pictures load.
  const html = (text: string) => DOMPurify.sanitize(marked.parse(text, { async: false }), { FORBID_TAGS: ['img', 'style', 'form', 'input', 'video', 'audio'], FORBID_ATTR: ['style'] })
  function click(e: MouseEvent) {
    const a = (e.target as Element).closest('a')
    if (!a) return
    e.preventDefault()
    void attempt(() => api.openLink(a.href))
  }

  let log = $state<HTMLElement>()
  let follow = true
  $effect(() => {
    const last = agent.items.at(-1)
    void [agent.items.length, agent.permissions.length, last && 'text' in last && last.text]
    if (follow) log?.scrollTo({ top: log.scrollHeight })
  })
  function change(id: string) {
    stopAgent()
    settings.agent = id
  }
  const lists = $derived(agent.options.filter((o) => o.type === 'select' && (o.category === 'mode' || o.category === 'model')))
  const values = (o: (typeof lists)[number]) => (o.type === 'select' ? o.options.flatMap((v) => ('options' in v ? v.options : [v])) : [])
  const marks: Record<string, string> = { pending: 'waiting', in_progress: 'busy', completed: 'done', failed: 'failed' }
</script>

<div class="panel-head">
  <select aria-label="Agent" value={settings.agent} onchange={(e) => change(e.currentTarget.value)} disabled={busy}>
    {#each agent.list as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
  </select>
  {#each lists as o (o.id)}
    <select aria-label={o.name} title={o.name} value={o.type === 'select' ? o.currentValue : ''} onchange={(e) => setOption(o.id, e.currentTarget.value)}>
      {#each values(o) as v (v.value)}<option value={v.value}>{v.name}</option>{/each}
    </select>
  {/each}
  {#if agent.items.length}<button class="icon" aria-label="New chat" title="New chat" onclick={() => stopAgent()}><Icon name="plus" /></button>{/if}
</div>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="log" bind:this={log} onclick={click} onscroll={() => (follow = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 40)}>
  {#if !project.folder?.trusted}
    <div class="empty"><p>An agent can read and run what is in this folder. Trust it first if you know where it came from.</p><button class="main" onclick={trust}>Trust this folder</button></div>
  {:else if me && !me.installed}
    <div class="empty"><p>{me.name} is not installed on this computer. Install it and sign in, then come back here.</p><button class="main" onclick={() => attempt(() => api.openLink(links[me.id]))}>Get {me.name}</button><button onclick={readAgents}>Check again</button></div>
  {:else if me && !me.ready}
    <div class="empty"><p>Quillon needs a small connector to talk to {me.name}. It is installed once, from npm, in Quillon's own folder. Your {me.name} sign-in is used as it is.</p><button class="main" disabled={agent.state === 'setup'} onclick={setUp}>{agent.state === 'setup' ? 'Setting up…' : `Set up ${me.name}`}</button></div>
  {:else if !agent.items.length}
    <div class="empty"><p>Ask for a change or an explanation. Everything the agent changes is listed here, so you can keep or undo it.</p></div>
  {/if}
  {#each agent.items as item, i (i)}
    {#if item.kind === 'user'}<div class="said">{item.text}</div>
    {:else if item.kind === 'agent'}<div class="answer">{@html html(item.text)}</div>
    {:else if item.kind === 'thought'}<details class="thought"><summary>Thinking</summary><p>{item.text}</p></details>
    {:else if item.kind === 'error'}<div class="banner bad"><p>{item.text}</p></div>
    {:else if item.kind === 'plan'}
      <ol class="plan">{#each item.entries as p, n (n)}<li data-status={p.status}>{p.content}</li>{/each}</ol>
    {:else}
      <div class="step" data-status={item.status}><span>{item.title}{#if item.detail && !item.title.includes(item.detail)}<small>{item.detail}</small>{/if}</span><em>{marks[item.status] ?? ''}</em></div>
    {/if}
  {/each}
  {#each agent.permissions as p (p)}
    <div class="permission" role="alertdialog" aria-label="Permission">
      <p>{p.title}</p>
      {#if p.detail && p.detail !== p.title}<pre>{p.detail}</pre>{/if}
      <div class="choices">
        {#each p.options as o (o.optionId)}<button class={{ main: o.kind === 'allow_once' }} onclick={() => p.answer(o.optionId)}>{o.name}</button>{/each}
      </div>
    </div>
  {/each}
</div>

{#if review.files.length}
  <section class="review" aria-label="Changes to review">
    <header>
      <h3>{review.files.length} {review.files.length === 1 ? 'file' : 'files'} changed</h3>
      <button onclick={undoAll} disabled={busy}>Undo all</button>
      <button class="main" onclick={keepAll}>Keep all</button>
    </header>
    <ul>
      {#each review.files as f (f.path)}
        <li data-state={f.state}>
          <button class="file" onclick={() => openReview(f)} title={f.path}>{f.path}<em>{f.state === 'changed' ? '' : f.state}</em></button>
          <button onclick={() => undo(f)} disabled={busy}>Undo</button>
          <button onclick={() => keep(f)}>Keep</button>
        </li>
      {/each}
    </ul>
  </section>
{/if}

<form class="ask" onsubmit={(e) => (e.preventDefault(), send())}>
  <textarea
    bind:value={agent.draft} rows="3" placeholder="What should change?" aria-label="Message to the agent" disabled={!project.folder?.trusted || !me?.ready}
    onkeydown={(e) => e.key === 'Enter' && !e.shiftKey && !e.isComposing && (e.preventDefault(), send())}></textarea>
  <div>
    {#if activeTab()}
      <label><input type="checkbox" bind:checked={agent.attach} /> Include {rel(activeTab()!.path)}</label>
    {/if}
    {#if busy}<button type="button" class="round" aria-label="Stop" title="Stop" onclick={cancel}><Icon name="stop" /></button>
    {:else}<button class="round main" aria-label="Send" title="Send" disabled={!agent.draft.trim()}><Icon name="send" /></button>{/if}
  </div>
</form>
