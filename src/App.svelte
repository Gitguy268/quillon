<script lang="ts">
  import { api } from './lib/api'
  import { onKey } from './lib/commands'
  import { connectHelp } from './lib/editor'
  import { styles } from './lib/layouts'
  import { whenOpened } from './lib/opened'
  import { openFolder, project, recent, start } from './lib/project.svelte'
  import { panels, settings } from './lib/settings.svelte'
  import { ui } from './lib/ui.svelte'
  import Agent from './ui/Agent.svelte'
  import Bar from './ui/Bar.svelte'
  import Changes from './ui/Changes.svelte'
  import Dialogs from './ui/Dialogs.svelte'
  import Editors from './ui/Editors.svelte'
  import Handle from './ui/Handle.svelte'
  import Palette from './ui/Palette.svelte'
  import Settings from './ui/Settings.svelte'
  import StatusLine from './ui/StatusLine.svelte'
  import Terminals from './ui/Terminals.svelte'
  import Tree from './ui/Tree.svelte'
  import Welcome from './ui/Welcome.svelte'

  start()
  // After "Trust this folder" the files that are already open get their language help.
  whenOpened(() => project.tabs.forEach((t) => void connectHelp(t)))
  void api.startFolder().then((path) => {
    const last = path ?? recent()[0]
    if (last) void openFolder(last)
  })
  const main = $derived(styles[settings.style].agentMain && panels.agent)

  /** The web view's own menu offers "Reload", which would throw away unsaved text. */
  function menu(e: MouseEvent) {
    if (!(e.target as Element).closest('input, textarea, .cm-content, .log, .xterm')) e.preventDefault()
  }
  const noReload = (e: KeyboardEvent) => e.key === 'F5' && e.preventDefault()
</script>

<svelte:window onkeydowncapture={(e) => (noReload(e), onKey(e))} oncontextmenu={menu} />

<Bar />
{#if project.folder}
  {#key project.folder.path}
    <main class={{ 'agent-main': main }}>
      {#if panels.side}
        <aside class="side" style:width="{settings.sideWidth}px">
          {#if panels.side === 'files'}<Tree />{:else}<Changes />{/if}
        </aside>
        <Handle bind:size={settings.sideWidth} min={160} max={520} side="right" label="Width of the side panel" />
      {/if}
      <div class="middle">
        <Editors />
        {#if panels.terminal}
          <Handle bind:size={settings.terminalHeight} min={90} max={700} side="top" label="Height of the terminal" />
          <div class="bottom" style:height="{settings.terminalHeight}px"><Terminals /></div>
        {/if}
      </div>
      {#if panels.agent}
        {#if !main}<Handle bind:size={settings.agentWidth} min={300} max={800} side="left" label="Width of the agent panel" />{/if}
        <aside class="agent" style:width={main ? undefined : `${settings.agentWidth}px`}><Agent /></aside>
      {/if}
    </main>
  {/key}
  <StatusLine />
{:else}
  <Welcome />
{/if}
{#if ui.palette}{#key ui.palette}<Palette />{/key}{/if}
{#if ui.settings}<Settings />{/if}
<Dialogs />
