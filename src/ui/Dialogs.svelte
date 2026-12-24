<script lang="ts">
  import { dismiss, ui } from '../lib/ui.svelte'
  import Icon from './Icon.svelte'

  let value = $state('')
  let box = $state<HTMLDialogElement>()
  $effect(() => {
    if (!ui.question || !box) return
    const start = ui.question.input ?? ''
    value = start
    box.showModal()
    const field = box.querySelector('input')
    field?.focus()
    // For a file name, only the part before the ending is what people usually change.
    field?.setSelectionRange(0, /[^/]\.\w+$/.test(start) ? start.lastIndexOf('.') : start.length)
  })
  const answer = (v: string | null) => ui.question?.answer(v)
</script>

{#if ui.question}
  {#key ui.question}
    <dialog bind:this={box} oncancel={(e) => (e.preventDefault(), answer(null))} aria-labelledby="question">
      <form onsubmit={(e) => (e.preventDefault(), ui.question?.input !== undefined && value.trim() && answer(value.trim()))}>
        <h2 id="question">{ui.question.title}</h2>
        {#if ui.question.body}<p>{ui.question.body}</p>{/if}
        {#if ui.question.input !== undefined}<input bind:value aria-label={ui.question.title} spellcheck="false" autocomplete="off" />{/if}
        <div class="choices">
          <button type="button" onclick={() => answer(null)}>Cancel</button>
          {#each ui.question.choices as c (c.label)}
            {#if ui.question.input !== undefined}
              <button class="main" disabled={!value.trim()}>{c.label}</button>
            {:else}
              <button type="button" class={c.kind} onclick={() => answer(c.value)}>{c.label}</button>
            {/if}
          {/each}
        </div>
      </form>
    </dialog>
  {/key}
{/if}

<div class="notes" aria-live="polite">
  {#each ui.notes as n (n.id)}
    <div class={['note', { bad: n.bad }]}>
      <p>{n.text}</p>
      {#if n.action}<button onclick={() => (n.action!.run(), dismiss(n.id))}>{n.action.label}</button>{/if}
      <button class="icon" aria-label="Dismiss" onclick={() => dismiss(n.id)}><Icon name="close" /></button>
    </div>
  {/each}
</div>
