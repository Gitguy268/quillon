<script lang="ts">
  import { commands, perform, showKeys } from '../lib/commands'
  import { git } from '../lib/git.svelte'
  import { styles } from '../lib/layouts'
  import { baseName } from '../lib/paths'
  import { openFolder, project, recent } from '../lib/project.svelte'
  import { agent } from '../lib/agent.svelte'
  import { platform } from '../lib/run'
  import { review } from '../lib/review.svelte'
  import { panels, settings } from '../lib/settings.svelte'
  import { chooseRun, currentRun, findRuns, run, running } from '../lib/terminal.svelte'
  import { pick, ui } from '../lib/ui.svelte'
  import Icon, { type IconName } from './Icon.svelte'

  const busy = $derived(!!running() || agent.state === 'working' || agent.state === 'starting' || agent.state === 'setup' || git.busy)
  const big = $derived(styles[settings.style].bigRun)
  const tip = (id: string) => `${commands[id].title}${commands[id].keys ? `  ${showKeys(commands[id].keys)}` : ''}`

  $effect(() => {
    void project.active[project.focused]?.path
    if (project.folder && project.files) void findRuns()
  })

  function switchFolder() {
    const others = recent().filter((r) => r !== project.folder?.path)
    pick('Switch to a folder', [
      ...others.map((r) => ({ label: baseName(r), detail: r, run: () => openFolder(r) })),
      { label: 'Open another folder', run: () => perform('openFolder') },
    ])
  }
  const chooseWhat = () => pick('What should Run do?', run.choices.map((c) => ({ label: c.label, detail: c.command, run: () => (chooseRun(c), perform('run')) })))
</script>

{#snippet toggle(id: string, icon: IconName, on: boolean, count = 0)}
  <button class="icon" aria-pressed={on} aria-label={commands[id].title} title={tip(id)} onclick={() => perform(id)}>
    <Icon name={icon} />
    {#if count}<span class="count">{count > 99 ? '99' : count}</span>{/if}
  </button>
{/snippet}

<header class={['bar', { mac: platform === 'mac' }]} data-tauri-drag-region>
  <div class="left" data-tauri-drag-region>
    {#if project.folder}
      {@render toggle('files', 'files', panels.side === 'files')}
      <button class="where" onclick={switchFolder} title={project.folder.path}>{project.folder.name}</button>
      {#if git.status?.repo}
        <button class="branch" onclick={() => perform('branch')} title="Switch branch">{git.status.branch}</button>
      {/if}
    {/if}
  </div>
  <button class="search" onclick={() => perform('search')}>
    <Icon name="search" />
    <span>{project.folder ? 'Search files, commands and text' : 'Search commands'}</span>
    <kbd>{showKeys('Mod-p')}</kbd>
  </button>
  <div class="right" data-tauri-drag-region>
    {#if project.folder}
      {#if run.choices.length || running()}
        <div class={['run', { big }]}>
          <button class="go" onclick={() => perform('run')} title={running() ? 'Stop' : `Run ${currentRun()?.label}  ${showKeys('Mod-r')}`}>
            <Icon name={running() ? 'stop' : 'run'} />
            <span>{running() ? 'Stop' : 'Run'}</span>
          </button>
          {#if run.choices.length > 1 && !running()}
            <button class="more" aria-label="Choose what to run" title="Choose what to run" onclick={chooseWhat}><Icon name="down" /></button>
          {/if}
        </div>
      {/if}
      {@render toggle('terminal', 'terminal', panels.terminal)}
      {@render toggle('changes', 'changes', panels.side === 'changes', git.status?.files.length)}
      {@render toggle('agent', 'agent', panels.agent, review.files.length)}
    {/if}
    <button class="icon" aria-label="Settings" title={tip('settings')} onclick={() => (ui.settings = true)}><Icon name="settings" /></button>
  </div>
  <!-- The one flourish: steel runs through these colours when it is heated. -->
  <div class={['temper', { busy }]} role="status" aria-label={busy ? 'Busy' : undefined}></div>
</header>
