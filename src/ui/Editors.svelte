<script lang="ts">
  import { styles } from '../lib/layouts'
  import { closeTab, isSplit, keepMine, project, rel, show, stopComparing, type Tab, takeTheirs } from '../lib/project.svelte'
  import { settings } from '../lib/settings.svelte'
  import { perform, showKeys } from '../lib/commands'
  import Icon from './Icon.svelte'

  const groups = $derived(isSplit() ? [0, 1] : [0])
  const strip = $derived(styles[settings.style].tabs === 'always' ? project.tabs.length > 0 : project.tabs.length > 1)
  /** Tabs with the same name also show their folder. */
  const twin = (t: Tab) => project.tabs.some((o) => o !== t && o.name === t.name)
  const put = (t: Tab) => (el: HTMLElement) => {
    el.append(t.view.dom)
    return () => t.view.dom.remove()
  }
</script>

<div class="editors">
  {#each groups as g (g)}
    <section class={['group', { focused: isSplit() && project.focused === g }]} aria-label={g ? 'Right side' : 'Editor'} onfocusin={() => (project.focused = g)}>
      {#if strip}
        <div class="tabs" role="tablist">
          {#each project.tabs.filter((t) => t.group === g) as t (t)}
            <div class={['tab', { active: project.active[g] === t, dirty: t.dirty }]}>
              <button role="tab" aria-selected={project.active[g] === t} title={t.path} onclick={() => show(t)} onauxclick={(e) => e.button === 1 && closeTab(t)}>
                {t.name}{#if twin(t)}<span>{rel(t.path).split('/').at(-2) ?? ''}</span>{/if}
              </button>
              <button class="icon" aria-label="Close {t.name}{t.dirty ? ', not saved yet' : ''}" title="Close  {showKeys('Mod-w')}" onclick={() => closeTab(t)}><Icon name="close" /></button>
            </div>
          {/each}
        </div>
      {/if}
      {#each project.tabs.filter((t) => t.group === g) as t (t)}
        <div class="page" hidden={project.active[g] !== t}>
          {#if t.conflict}
            <div class="banner bad" role="alert">
              <p>{t.conflict === 'deleted' ? `${t.name} no longer exists on disk.` : `${t.name} was also changed by another program.`}</p>
              <button onclick={() => takeTheirs(t)}>{t.conflict === 'deleted' ? 'Close it' : 'Use the version on disk'}</button>
              <button onclick={() => keepMine(t)}>{t.conflict === 'deleted' ? 'Save it again' : 'Keep mine'}</button>
            </div>
          {:else if t.outside}
            <div class="banner"><p>This file is outside the open folder, so it can only be read.</p></div>
          {/if}
          {#if t.compare === 'git'}
            <div class="banner"><p>Compared with the last commit.</p><button onclick={() => stopComparing(t)}>Hide changes</button></div>
          {/if}
          <div class="code" {@attach put(t)}></div>
        </div>
      {/each}
      {#if !project.active[g]}
        <div class="blank">
          <button onclick={() => perform('search')}>Find a file <kbd>{showKeys('Mod-p')}</kbd></button>
          <button onclick={() => perform('newFile')}>New file <kbd>{showKeys('Mod-n')}</kbd></button>
          <button onclick={() => perform('files')}>Show all files <kbd>{showKeys('Mod-b')}</kbd></button>
          <button onclick={() => perform('agent')}>Ask an agent <kbd>{showKeys('Mod-j')}</kbd></button>
        </div>
      {/if}
    </section>
  {/each}
</div>
