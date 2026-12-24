import { api, type GitFile, type GitStatus } from './api'
import { compareWith } from './editor'
import { join } from './paths'
import { whenOpened } from './opened'
import { openFile, project, saveAll } from './project.svelte'
import { askText, attempt, note, pick } from './ui.svelte'

export const git = $state({ status: null as GitStatus | null, message: '', busy: false })

let asked = 0
export async function readStatus() {
  if (!project.folder?.trusted) return void (git.status = null)
  const mine = ++asked
  const s = await api.gitStatus().catch(() => null)
  if (mine === asked) git.status = s
}
whenOpened(() => {
  git.status = null
  git.message = ''
})
$effect.root(() => {
  let timer: ReturnType<typeof setTimeout> | undefined
  $effect(() => {
    void project.gitRevision
    void project.folder?.trusted
    clearTimeout(timer)
    timer = setTimeout(() => void readStatus(), 200)
  })
})

export async function stage(files: GitFile[], on: boolean) {
  await attempt(() => api.gitStage(files.map((f) => f.path), on))
  await readStatus()
}

export async function commit() {
  const s = git.status
  if (!s || !git.message.trim() || git.busy) return
  git.busy = true
  await attempt(async () => {
    if (!(await saveAll())) throw new Error('Some files could not be saved, so nothing was committed.')
    if (!s.files.some((f) => f.staged)) await api.gitStage(s.files.map((f) => f.path), true)
    await api.gitCommit(git.message)
    git.message = ''
    note('Committed.')
  })
  git.busy = false
  await readStatus()
}

export async function sync(action: 'init' | 'pull' | 'push', done: string) {
  git.busy = true
  await attempt(async () => {
    await api.gitSync(action)
    note(done)
  })
  git.busy = false
  await readStatus()
}

export async function showDiff(file: GitFile) {
  if (file.state === 'deleted') return note(`${file.path} was deleted. It is still in the last commit.`)
  const tab = await openFile(join(git.status!.top, file.path))
  const original = await attempt(() => api.gitOriginal(file.path))
  if (!tab || original === undefined || tab.compare === 'agent') return
  tab.compare = 'git'
  compareWith(tab.view, original)
}

export async function pickBranch() {
  const names = await attempt(() => api.gitBranches())
  if (!names) return
  const go = (name: string, create: boolean) => async () => {
    if (!(await saveAll())) return
    await attempt(() => api.gitSwitch(name, create))
    await readStatus()
  }
  pick('Switch to a branch', [
    ...names.filter((n) => n !== git.status?.branch).map((n) => ({ label: n, run: go(n, false) })),
    { label: 'New branch', run: async () => {
      const name = await askText('New branch', '', 'Create')
      if (name) await go(name.trim().replace(/\s+/g, '-'), true)()
    } },
  ])
}
