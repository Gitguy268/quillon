<script lang="ts">
  import { api, type Entry } from '../lib/api'
  import { newFile } from '../lib/commands'
  import { dirName } from '../lib/paths'
  import { activeTab, createPath, openFile, project, rel, renamePath, trashPath } from '../lib/project.svelte'
  import { git } from '../lib/git.svelte'
  import { ask, askText, attempt, note, pick } from '../lib/ui.svelte'
  import Icon from './Icon.svelte'

  const root = project.folder!.path
  let open = $state<Record<string, boolean>>({ [root]: true })
  let entries = $state<Record<string, Entry[]>>({})
  let focused = $state('')
  let el = $state<HTMLElement>()

  async function read(dir: string) {
    const found = await api.listDir(dir).catch(() => null)
    if (found) entries[dir] = found
    else delete open[dir]
  }
  $effect(() => {
    void project.revision
    for (const dir of Object.keys(open)) void read(dir)
  })
  // The open file is always visible in the tree.
  $effect(() => {
    const path = activeTab()?.path
    if (!path?.startsWith(root + '/')) return
    for (let d = dirName(path); d.length > root.length; d = dirName(d)) open[d] = true
    focused = path
  })

  interface Line extends Entry { depth: number }
  const lines = $derived.by(() => {
    const out: Line[] = []
    const add = (dir: string, depth: number) => {
      for (const e of entries[dir] ?? []) {
        out.push({ ...e, depth })
        if (e.dir && open[e.path]) add(e.path, depth + 1)
      }
    }
    add(root, 0)
    return out
  })
  const marks = $derived(new Map(git.status?.files.map((f) => [`${git.status!.top}/${f.path}`, f.state])))

  function press(e: Line) {
    focused = e.path
    if (!e.dir) return void openFile(e.path)
    if (open[e.path]) delete open[e.path]
    else open[e.path] = true
  }
  async function rename(e: Entry) {
    const to = await askText('Rename or move', rel(e.path), 'Rename')
    if (to && to !== rel(e.path)) await renamePath(e.path, `${root}/${to}`)
  }
  async function remove(e: Entry) {
    const yes = await ask({ title: `Move ${e.name} to the trash?`, choices: [{ label: 'Move to trash', value: 'yes', kind: 'danger' }] })
    if (yes) await trashPath(e.path)
  }
  function menu(e: Entry) {
    const folder = e.dir ? e.path : dirName(e.path)
    pick(e.name, [
      { label: 'Rename or move', run: () => rename(e) },
      { label: 'New file here', run: () => newFile(folder === root ? '' : rel(folder)) },
      { label: 'New folder here', run: async () => {
        const name = await askText('New folder', folder === root ? '' : rel(folder) + '/', 'Create')
        if (name) await createPath(name, true)
      } },
      { label: 'Copy path', run: () => attempt(async () => (await navigator.clipboard.writeText(e.path), note('Path copied.'))) },
      { label: 'Move to trash', run: () => remove(e) },
    ])
  }
  function key(ev: KeyboardEvent) {
    const i = lines.findIndex((l) => l.path === focused)
    const now = lines[i]
    if (ev.key === 'ArrowDown') focused = lines[Math.min(i + 1, lines.length - 1)]?.path
    else if (ev.key === 'ArrowUp') focused = lines[Math.max(i - 1, 0)]?.path
    else if (ev.key === 'ArrowRight' && now?.dir) open[now.path] = true
    else if (ev.key === 'ArrowLeft' && now) {
      if (now.dir && open[now.path]) delete open[now.path]
      else if (dirName(now.path) !== root) focused = dirName(now.path)
    } else if ((ev.key === 'Enter' || ev.key === ' ') && now) press(now)
    else if (ev.key === 'F2' && now) void rename(now)
    else if ((ev.key === 'Delete' || (ev.key === 'Backspace' && ev.metaKey)) && now) void remove(now)
    else if ((ev.key === 'ContextMenu' || (ev.key === 'F10' && ev.shiftKey)) && now) menu(now)
    else return
    ev.preventDefault()
    requestAnimationFrame(() => el?.querySelector<HTMLElement>('[tabindex="0"]')?.focus())
  }
</script>

<div class="panel-head">
  <h2>Files</h2>
  <button class="icon" aria-label="New file" title="New file" onclick={() => newFile()}><Icon name="plus" /></button>
</div>
<div class="tree" role="tree" aria-label="Files" tabindex="-1" bind:this={el} onkeydown={key}>
  {#each lines as l, i (l.path)}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div
      class={['line', { dir: l.dir }]} role="treeitem" aria-level={l.depth + 1} aria-expanded={l.dir ? !!open[l.path] : undefined}
      aria-selected={l.path === activeTab()?.path} tabindex={l.path === focused || (!lines.some((x) => x.path === focused) && i === 0) ? 0 : -1}
      style:padding-left="{10 + l.depth * 14}px" data-state={marks.get(l.path)}
      onclick={() => press(l)} oncontextmenu={(e) => (e.preventDefault(), menu(l))}
    >
      {#if l.dir}<Icon name="open" />{/if}<span>{l.name}</span>
    </div>
  {:else}
    <p class="empty">This folder is empty.</p>
  {/each}
</div>
