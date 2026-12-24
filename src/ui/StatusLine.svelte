<script lang="ts">
  import { connectHelp } from '../lib/editor'
  import { helpState, installCommand, serverNames } from '../lib/help.svelte'
  import { forget, kindOf } from '../lib/lsp'
  import { activeTab, project, rel, trust } from '../lib/project.svelte'
  import { status } from '../lib/status.svelte'
  import { runOnce } from '../lib/terminal.svelte'
  import { ask, note } from '../lib/ui.svelte'
  import { perform } from '../lib/commands'
  import { settings } from '../lib/settings.svelte'

  const tab = $derived(activeTab())
  const server = $derived(tab && kindOf(tab.path)?.[0])
  const help = $derived(server ? helpState[server] : undefined)

  $effect(() => {
    if (tab) status.look(tab.view)
  })
  async function retry() {
    const s = server!
    forget(s)
    for (const t of project.tabs) if (kindOf(t.path)?.[0] === s) await connectHelp(t)
  }
  async function install(reason = '') {
    const s = server!
    const command = installCommand[s]
    if (!command) return note(`There is no simple installer for ${serverNames[s]} help on this system. ${reason}`)
    const answer = await ask({
      title: `Install ${serverNames[s]} help?`,
      body: `${reason && `It could not start:\n${reason}\n\n`}Installing runs this in a terminal here:\n${command}`,
      choices: [...(reason ? [{ label: 'Try again', value: 'retry' }] : []), { label: 'Install', value: 'yes', kind: 'main' as const }],
    })
    if (answer === 'retry') return retry()
    if (!answer) return
    if ((await runOnce(command, `Install ${serverNames[s]} help`)) === 0) await retry()
  }
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
</script>

<footer class="status">
  {#if project.folder && !project.folder.trusted}
    <button class="distrust" onclick={trust} title="Terminals, language help, git and agents can run code from a folder. They stay off until you trust it.">Reading only. Trust this folder to run things</button>
  {/if}
  {#if tab}
    <span class="path">{rel(tab.path)}</span>
    {#if tab.dirty}<span>{settings.autosave ? 'Saving' : 'Not saved'}</span>{/if}
    <span class="gap"></span>
    {#if status.errors || status.warnings}
      <button onclick={() => perform('problem')} title="Go to the next problem"><span class="errors">{status.errors ? count(status.errors, 'error') : ''}</span> {status.warnings ? count(status.warnings, 'warning') : ''}</button>
    {/if}
    {#if server && help}
      {#if help.state === 'missing'}<button onclick={() => install()}>Install {serverNames[server]} help</button>
      {:else if help.state === 'failed'}<button onclick={() => install(help.reason || 'It gave no reason.')}>{serverNames[server]} help did not start</button>
      {:else if help.state === 'stopped'}<button onclick={retry} title={help.reason}>{serverNames[server]} help stopped. Restart</button>
      {:else if help.state === 'starting'}<span>Starting {serverNames[server]} help</span>{/if}
    {/if}
    <span class="numbers">{status.selected ? `${status.selected} selected` : `Line ${status.line}, column ${status.column}`}</span>
  {/if}
</footer>
