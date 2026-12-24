<script lang="ts">
  import { type StyleId, styles } from '../lib/layouts'
  import { useStyle } from '../lib/settings.svelte'
  let { chosen }: { chosen: StyleId } = $props()
</script>

<div class="styles" role="radiogroup" aria-label="Style">
  {#each Object.entries(styles) as [id, s] (id)}
    <label class="style">
      <input type="radio" name="style" value={id} checked={id === chosen} onchange={() => useStyle(id as StyleId)} />
      <!-- A small drawing of the window, made from the same facts as the window itself. -->
      <span class="mini" aria-hidden="true">
        <i class={['m-bar', { run: s.bigRun }]}></i>
        <span class="m-body">
          {#if s.side}<i class="m-side"></i>{/if}
          {#if s.agentMain}<i class="m-chat"></i>{/if}
          <span class="m-code">
            {#if s.tabs === 'always'}<i class="m-tabs"></i>{/if}
            <i class="m-lines"></i>
            {#if s.terminal}<i class="m-term"></i>{/if}
          </span>
        </span>
      </span>
      <b>{s.name}</b>
      <span>{s.about}</span>
    </label>
  {/each}
</div>
