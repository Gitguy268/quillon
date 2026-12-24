<script lang="ts">
  import { baseName, dirName } from '../lib/paths'
  import { commit, git, showDiff, stage, sync } from '../lib/git.svelte'
  import { project, trust } from '../lib/project.svelte'

  const s = $derived(git.status)
  const staged = $derived(s?.files.filter((f) => f.staged).length ?? 0)
  const letters = { new: 'new', changed: '', deleted: 'deleted', conflict: 'conflict' }
</script>

<div class="panel-head"><h2>Changes</h2></div>
{#if !project.folder?.trusted}
  <div class="empty"><p>Git settings inside a folder can start programs, so changes show once you trust it.</p><button class="main" onclick={trust}>Trust this folder</button></div>
{:else if !s}
  <p class="empty">Reading changes…</p>
{:else if !s.repo}
  <div class="empty"><p>This folder has no history yet. With git you can go back to any version you commit.</p><button class="main" onclick={() => sync('init', 'History started.')}>Start history</button></div>
{:else}
  <form class="commit" onsubmit={(e) => (e.preventDefault(), commit())}>
    <textarea bind:value={git.message} rows="2" placeholder="What changed?" aria-label="Commit message" onkeydown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && commit()}></textarea>
    <button class="main" disabled={!git.message.trim() || !s.files.length || git.busy}>{staged ? `Commit ${staged} ${staged === 1 ? 'file' : 'files'}` : 'Commit all'}</button>
  </form>
  <div class="sync">
    {#if s.behind}<button disabled={git.busy} onclick={() => sync('pull', 'Pulled.')}>Pull {s.behind}</button>{/if}
    {#if s.ahead || !s.upstream}<button disabled={git.busy} onclick={() => sync('push', 'Pushed.')}>{s.upstream ? `Push ${s.ahead}` : 'Push branch'}</button>{/if}
  </div>
  <ul class="changed">
    {#each s.files as f (f.path)}
      <li data-state={f.state}>
        <input type="checkbox" checked={f.staged} indeterminate={f.staged && f.unstaged} aria-label="Include {f.path}" onchange={(e) => stage([f], e.currentTarget.checked)} />
        <button onclick={() => showDiff(f)} title={f.path}><b>{baseName(f.path)}</b><span>{dirName(f.path)}</span><em>{letters[f.state]}</em></button>
      </li>
    {:else}
      <li class="empty">Everything is committed.</li>
    {/each}
  </ul>
{/if}
