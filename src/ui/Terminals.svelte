<script lang="ts">
  import { agent, send } from '../lib/agent.svelte'
  import { closeTerminal, openTerminal, type Term, terminals } from '../lib/terminal.svelte'
  import { panels } from '../lib/settings.svelte'
  import Icon from './Icon.svelte'

  const put = (t: Term) => (el: HTMLElement) => {
    // `open` only works once; after that the screen just moves back in.
    if (t.screen.element) el.append(t.screen.element)
    else t.screen.open(el)
    const size = () => el.clientWidth && el.clientHeight && t.fit.fit()
    const watch = new ResizeObserver(size)
    watch.observe(el)
    size()
    return () => watch.disconnect()
  }
  const about = (t: Term) => (t.exit === undefined ? '' : t.exit === 0 ? 'Done' : t.exit === null ? 'Stopped' : `Stopped with code ${t.exit}`)
  function askAgent(t: Term) {
    panels.agent = true
    const text = `Running "${t.command}" failed. Find out why and fix it. This is the end of the output:\n\`\`\`\n${t.output().slice(-3000)}\n\`\`\``
    agent.draft = text
    void send()
  }
</script>

<div class="terminals">
  <div class="tabs" role="tablist" aria-label="Terminals">
    {#each terminals.all as t (t)}
      <div class={['tab', { active: terminals.active === t }]}>
        <button role="tab" aria-selected={terminals.active === t} onclick={() => ((terminals.active = t), t.screen.focus())}>{t.title}{#if about(t)}<span class={{ bad: t.exit !== 0 }}>{about(t)}</span>{/if}</button>
        <button class="icon" aria-label="Close {t.title}" onclick={() => closeTerminal(t)}><Icon name="close" /></button>
      </div>
    {/each}
    <button class="icon" aria-label="New terminal" title="New terminal" onclick={() => openTerminal()}><Icon name="plus" /></button>
  </div>
  {#each terminals.all as t (t)}
    <div class="screen" hidden={terminals.active !== t}>
      {#if t.exit && t.isRun}
        <div class={['banner', { hint: t.hint }]}>
          <p>{t.hint ?? 'The program stopped because of an error.'}</p>
          <button onclick={() => askAgent(t)}>Ask the agent to fix it</button>
        </div>
      {/if}
      <div class="xterm-host" {@attach put(t)}></div>
    </div>
  {/each}
</div>
