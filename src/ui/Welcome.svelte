<script lang="ts">
  import { perform, showKeys } from '../lib/commands'
  import { type StyleId } from '../lib/layouts'
  import { baseName } from '../lib/paths'
  import { openFolder, recent } from '../lib/project.svelte'
  import { isFirstStart, settings } from '../lib/settings.svelte'
  import StylePicker from './StylePicker.svelte'
  const folders = recent().slice(0, 6)
</script>

<div class="welcome">
  <div class="column">
    <h1>Quillon</h1>
    <div class="start">
      <button class="main" onclick={() => perform('openFolder')}>Open folder <kbd>{showKeys('Mod-o')}</kbd></button>
      <button onclick={() => perform('newProject')}>New project</button>
    </div>
    {#if folders.length}
      <h2>Recent</h2>
      <ul>
        {#each folders as f (f)}
          <li><button onclick={() => openFolder(f)}><b>{baseName(f)}</b><span>{f}</span></button></li>
        {/each}
      </ul>
    {/if}
    {#if isFirstStart || !folders.length}
      <h2>How do you like to work?</h2>
      <StylePicker chosen={settings.style as StyleId} />
      <p class="about">You can change this at any time in Settings.</p>
    {/if}
  </div>
</div>
