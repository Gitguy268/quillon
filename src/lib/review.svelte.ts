/**
 * Everything that changed since the first question that has not been reviewed yet. The folder
 * was copied then (see snapshot.rs), so nothing an agent did can go unseen.
 */
import { getChunks, getOriginalDoc } from '@codemirror/merge'
import type { ViewUpdate } from '@codemirror/view'
import { api, type Change } from './api'
import { compareWith } from './editor'
import { join } from './paths'
import { whenOpened } from './opened'
import { openFile, project, refresh, rel, save, saveAll, stopComparing, type Tab } from './project.svelte'
import { attempt, confirm, message, note } from './ui.svelte'

export const review = $state({ base: null as string | null, files: [] as Change[], working: false })
/** Files kept (partly): the text agreed to so far, which later changes are compared with.
 *  `null` is a deletion that was kept. */
const agreed = new Map<string, string | null>()

whenOpened(() => {
  Object.assign(review, { base: null, files: [] })
  agreed.clear()
})

/** Before an agent starts. False if nothing could be saved, so the user can decide. */
export async function remember(): Promise<boolean> {
  if (review.base) return true
  try {
    review.base = await api.takeSnapshot()
    return true
  } catch (e) {
    note(`Changes cannot be reviewed this time: ${message(e)}`, true)
    return false
  }
}

let looking: Promise<void> | null = null
let lookAgain = false
export function look(): Promise<void> {
  if (looking) {
    lookAgain = true
    return looking
  }
  looking = (async () => {
    do {
      lookAgain = false
      const base = review.base
      if (!base) return
      const found = await api.snapshotChanges(base).catch(() => null)
      if (!found || review.base !== base) return
      const open: Change[] = []
      for (const f of found) {
        if (agreed.has(f.path) && agreed.get(f.path) === (await textNow(f.path))) continue
        open.push(f)
      }
      review.files = open
      // Files on screen show their changes at once.
      for (const t of project.tabs) {
        const f = open.find((f) => f.path === rel(t.path))
        if (f && f.state !== 'deleted' && t.compare !== 'agent') await compare(t, f.path)
      }
    } while (lookAgain)
  })().finally(() => (looking = null))
  return looking
}

const plain = (s: string) => s.replace(/\r\n?/g, '\n')
const textNow = (path: string) => api.readFile(join(project.folder!.path, path)).then((f) => plain(f.text), () => null)
const original = async (path: string) => agreed.get(path) ?? plain(await api.snapshotOriginal(review.base!, path))

async function compare(tab: Tab, path: string) {
  await refresh(tab)
  compareWith(tab.view, await original(path), true)
  tab.compare = 'agent'
}

export async function openReview(file: Change) {
  if (file.state === 'deleted') return note(`${file.path} was deleted. Undo brings it back.`)
  const tab = await openFile(join(project.folder!.path, file.path))
  if (tab && tab.compare !== 'agent') await attempt(() => compare(tab, file.path))
}

function settled(path: string) {
  review.files = review.files.filter((f) => f.path !== path)
  const tab = project.tabs.find((t) => rel(t.path) === path)
  if (tab?.compare === 'agent') stopComparing(tab)
}

/** Everything is decided, so the next question starts from a new copy. Not while an agent is
 *  still busy: what it does next has to be compared with something. */
export function finish() {
  if (review.files.length || review.working) return
  review.base = null
  agreed.clear()
}

/** Looks once more: a check that was already under way may have listed the file again. */
async function decided() {
  await look()
  finish()
}

/** Called by the editor: a Keep or Undo beside a change, or an edit by hand. */
export function reviewed(tab: Tab, u: ViewUpdate) {
  const kept = getOriginalDoc(u.state)
  if (!u.docChanged && kept === getOriginalDoc(u.startState)) return
  const path = rel(tab.path)
  agreed.set(path, kept.toString())
  if (getChunks(u.state)?.chunks.length) return
  // The editor cannot be changed from inside its own update.
  queueMicrotask(async () => {
    settled(path)
    if (await save(tab)) await decided()
  })
}

export async function keep(...files: Change[]) {
  for (const f of files) await agree(f)
  await decided()
}
async function agree(file: Change) {
  const tab = project.tabs.find((t) => rel(t.path) === file.path)
  if (tab?.dirty) await save(tab)
  const now = await textNow(file.path)
  agreed.set(file.path, now)
  settled(file.path)
}

export async function undo(file: Change) {
  await attempt(async () => {
    const path = join(project.folder!.path, file.path)
    const tab = project.tabs.find((t) => t.path === path)
    if (tab) await tab.queue
    const partly = agreed.get(file.path)
    if (typeof partly === 'string' && file.state !== 'deleted') {
      const f = await api.readFile(path)
      const r = await api.writeFile(path, partly, f.crlf, f.version)
      if (r.kind === 'conflict') throw new Error(`${file.path} changed at the same moment. Try again.`)
    } else {
      await api.snapshotRestore(review.base!, file.path)
      agreed.delete(file.path)
    }
    settled(file.path)
    if (tab) {
      tab.dirty = false
      await refresh(tab)
    }
  })
  await decided()
}

export const keepAll = () => keep(...review.files)

export async function undoAll() {
  const n = review.files.length
  if (!(await confirm(`Undo ${n === 1 ? 'the change' : `all changes in ${n} files`}?`, 'The files go back to how they were before you asked. New files go to the trash.', 'Undo all'))) return
  await saveAll()
  for (const f of [...review.files]) await undo(f)
}
