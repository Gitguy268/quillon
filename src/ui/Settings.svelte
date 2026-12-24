<script lang="ts">
  import { complete as model } from '../lib/model.svelte'
  import { type StyleId } from '../lib/layouts'
  import { settings } from '../lib/settings.svelte'
  import { toggleWrap } from '../lib/commands'
  import { ui } from '../lib/ui.svelte'
  import StylePicker from './StylePicker.svelte'

  let box = $state<HTMLDialogElement>()
  $effect(() => box?.showModal())
  $effect(() => void model.look())
  const close = () => (ui.settings = false)
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog class="settings" bind:this={box} onclose={close} onclick={(e) => e.target === box && close()} aria-labelledby="settings">
  <h2 id="settings">Settings</h2>
  <h3>Style</h3>
  <StylePicker chosen={settings.style as StyleId} />
  <div class="fields">
    <label for="theme">Theme</label>
    <select id="theme" bind:value={settings.theme}>
      <option value="system">Same as the system</option>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
    <label for="size">Code size</label>
    <input id="size" type="number" min="10" max="28" value={settings.fontSize} onchange={(e) => (settings.fontSize = Math.min(28, Math.max(10, e.currentTarget.valueAsNumber || 14)))} />
    <label for="autosave">Save by itself</label>
    <input id="autosave" type="checkbox" bind:checked={settings.autosave} />
    <label for="wrap">Wrap long lines</label>
    <input id="wrap" type="checkbox" checked={settings.wrap} onchange={toggleWrap} />
    <label for="suggest">Suggest code while typing</label>
    <input id="suggest" type="checkbox" bind:checked={settings.suggestions} />
  </div>
  <p class="about">
    {#if !settings.suggestions}
      Suggestions come from a small model on this computer. Nothing you type leaves it.
    {:else if !model.running}
      Suggestions need Ollama, and it isn't running. Install it from ollama.com or start it, then <button class="link" onclick={() => model.look()}>check again</button>.
    {:else if !model.found}
      The model {model.name} is not here yet. It is a download of about 1 GB.
      <button class="link" onclick={() => (close(), model.download())}>Download it</button>
    {:else}
      Suggestions are on. Press Tab to take one, Escape to dismiss it.
    {/if}
  </p>
  <div class="choices"><button class="main" onclick={close}>Done</button></div>
</dialog>
