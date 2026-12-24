<script lang="ts">
  import { api, type Match } from '../lib/api'
  import { commands, perform, showKeys, usable } from '../lib/commands'
  import { best } from '../lib/fuzzy'
  import { baseName, dirName, join } from '../lib/paths'
  import { activeTab, openFile, project, rel, show } from '../lib/project.svelte'
  import { type Item, message, ui } from '../lib/ui.svelte'

  interface Row extends Item { group: string }
  const { start, items, placeholder } = ui.palette!

  let query = $state(start)
  let at = $state(0)
  let matches = $state<Match[]>([])
  let searched = $state('')
  let problem = $state('')
  let list = $state<HTMLElement>()

  const mode = $derived(items ? 'pick' : query[0] === '>' ? 'commands' : query[0] === '?' ? 'text' : /^:\d*$/.test(query) ? 'line' : 'all')
  const words = $derived(mode === 'commands' || mode === 'text' ? query.slice(1).trim() : query.trim())

  // Text search waits for a pause in typing, and only starts once it can be useful.
  $effect(() => {
    const q = words
    if (!project.folder || !(mode === 'text' ? q.length > 1 : mode === 'all' && q.length > 2)) {
      matches = []
      searched = ''
      return
    }
    const timer = setTimeout(async () => {
      try {
        const found = await api.search(q)
        if (q === words) [matches, searched, problem] = [found, q, '']
      } catch (e) {
        problem = message(e)
      }
    }, 150)
    return () => clearTimeout(timer)
  })

  const rows = $derived.by((): Row[] => {
    if (items) return best(words, items, (i) => i.label, 50).map((i) => ({ ...i, group: '' }))
    if (mode === 'line') {
      const line = +query.slice(1)
      const tab = activeTab()
      return line && tab ? [{ group: '', label: `Go to line ${line}`, detail: tab.name, run: () => show(tab, line) }] : []
    }
    const out: Row[] = []
    if (mode === 'all') {
      const open = project.tabs.filter((t) => t !== activeTab()).map((t) => rel(t.path))
      const files = words ? best(words, project.files, (f) => f, 12) : [...new Set([...open, ...project.files])].slice(0, 12)
      out.push(...files.map((f) => ({ group: 'Files', label: baseName(f), detail: dirName(f), run: () => openFile(join(project.folder!.path, f)) })))
    }
    if (mode === 'commands' || (mode === 'all' && (words || !project.folder))) {
      const found = best(words, usable(), ([, c]) => c.title, mode === 'commands' ? 80 : 5)
      out.push(...found.map(([id, c]) => ({ group: 'Commands', label: c.title, keys: showKeys(commands[id].keys), run: () => perform(id) })))
    }
    if (mode === 'text' || mode === 'all') {
      out.push(...matches.slice(0, mode === 'text' ? 200 : 8).map((m) => ({ group: 'Text', label: m.text, detail: `${m.path}:${m.line}`, run: () => openFile(join(project.folder!.path, m.path), { line: m.line }) })))
    }
    return out
  })
  $effect(() => {
    void query
    at = 0
  })
  $effect(() => list?.querySelector(`#row-${at}`)?.scrollIntoView({ block: 'nearest' }))

  const close = () => {
    ui.palette = null
    activeTab()?.view.focus()
  }
  function choose(row?: Row) {
    if (!row) return
    close()
    void row.run()
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') close()
    else if (e.key === 'Enter' && !e.isComposing) choose(rows[at])
    else if (e.key === 'ArrowDown') at = Math.min(at + 1, rows.length - 1)
    else if (e.key === 'ArrowUp') at = Math.max(at - 1, 0)
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  const hintText = $derived(placeholder ?? (project.folder ? 'A file, a command, or text in any file' : 'A command'))
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="veil" onclick={(e) => e.target === e.currentTarget && close()}>
  <div class="palette" role="dialog" aria-label="Search" onkeydown={key} tabindex="-1">
    <input bind:value={query} {@attach (el) => el.focus()} placeholder={hintText} role="combobox" aria-label={hintText} aria-expanded="true" aria-controls="rows" aria-activedescendant={rows.length ? `row-${at}` : undefined} spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off" />
    <div class="rows" id="rows" role="listbox" aria-label="Results" bind:this={list}>
      {#each rows as r, i (i)}
        {#if r.group && r.group !== rows[i - 1]?.group}<div class="group" role="presentation">{r.group}</div>{/if}
        <div id="row-{i}" class={['row', { text: r.group === 'Text' }]} role="option" tabindex="-1" aria-selected={i === at} onpointermove={() => (at = i)} onclick={() => choose(r)}>
          <span class="label">{r.label}</span>
          {#if r.detail}<span class="detail">{r.detail}</span>{/if}
          {#if r.keys}<kbd>{r.keys}</kbd>{/if}
        </div>
      {:else}
        <p class="empty">
          {#if problem}{problem}
          {:else if mode === 'line'}Type a line number.
          {:else if mode === 'text' && words.length < 2}Type at least two letters to search in all files.
          {:else if mode === 'text' && searched !== words}Searching…
          {:else}Nothing found for "{words}".{/if}
        </p>
      {/each}
    </div>
    {#if !items}
      <footer><span><b>&gt;</b> commands</span><span><b>?</b> text in files</span><span><b>:</b> line number</span></footer>
    {/if}
  </div>
</div>
