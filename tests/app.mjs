/**
 * Drives the real app: its own window, disk, terminal, git and language server.
 *   npx tauri build --debug --no-bundle --features e2e
 *   node tests/app.mjs <path to the quillon program> [--server]
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { files } from './demo.mjs'

const [program, flag] = process.argv.slice(2)
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'quillon-app-')))
const project = join(temp, 'orchard')
for (const [name, text] of Object.entries(files)) {
  mkdirSync(join(project, name, '..'), { recursive: true })
  writeFileSync(join(project, name), text)
}
writeFileSync(join(project, 'main.js'), "console.log('ran', 6 * 7)\n")
writeFileSync(join(project, 'package.json'), '{ "type": "module" }\n')
writeFileSync(join(project, 'src/broken.ts'), "export const n: number = 'text'\n")
const git = (...a) => execFileSync('git', ['-C', project, ...a], { encoding: 'utf8' })
git('init', '-q', '-b', 'main')
for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git('config', k, v)
git('add', '-A')
git('commit', '-q', '-m', 'Start')

/** Runs inside the window. */
async function inside(withServer) {
  const invoke = window.__TAURI_INTERNALS__.invoke
  const steps = {}
  const errors = []
  window.addEventListener('error', (e) => errors.push(e.error?.stack ?? e.message))
  window.addEventListener('unhandledrejection', (e) => errors.push(e.reason?.stack ?? String(e.reason)))
  let last = performance.now()
  const done = (name) => {
    steps[name] = Math.round(performance.now() - last)
    last = performance.now()
  }
  const until = async (what, check, limit = 20000) => {
    const end = performance.now() + limit
    while (performance.now() < end) {
      const v = await check()
      if (v) return v
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error('Never happened: ' + what + '. Notes: ' + [...document.querySelectorAll('.note p')].map((n) => n.textContent).join(' | ') + '\nErrors: ' + errors.join('\n') + '\nOn screen: ' + document.body.innerText.slice(0, 1500))
  }
  const $ = (s) => document.querySelector(s)
  const mac = navigator.userAgent.includes('Mac')
  const key = (k, code, extra = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true, ...extra }))
  const button = (text, within = document) => [...within.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(text) && !b.disabled)
  const fill = (el, v) => {
    el.value = v
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const root = await invoke('start_folder')
  const open = async (name) => {
    key('p', 'KeyP')
    fill(await until('search box', () => $('.palette input')), name)
    // The list redraws a moment after typing.
    await new Promise((r) => setTimeout(r, 50))
    ;(await until(name + ' found', () => [...document.querySelectorAll('.row')].find((r) => r.textContent.includes(name.split('/').at(-1))))).click()
    await until(name + ' open', () => $('.status .path')?.textContent.endsWith(name) && $('.page:not([hidden]) .cm-content'))
  }
  try {
    await until('folder open', () => $('.where')?.textContent === 'orchard')
    done('folder')
    let refused = ''
    await invoke('git_status').catch((e) => (refused = e))
    if (!refused.includes('Trust')) throw new Error('git ran in an untrusted folder')
    ;(await until('trust button', () => $('.distrust'))).click()
    await until('branch shown', () => $('.branch')?.textContent === 'main')
    done('trust')

    await until('files listed', async () => (await invoke('list_files')).length > 5)
    await open('README.md')
    $('.page:not([hidden]) .cm-content').focus()
    document.execCommand('insertText', false, 'Typed here. ')
    await until('saved', async () => (await invoke('read_file', { path: root + '/README.md' })).text.startsWith('Typed here. # Orchard'))
    done('edit and save')

    const found = await invoke('search_text', { query: 'goudreinet: 30' })
    if (found.length !== 1 || found[0].path !== 'src/apple.ts') throw new Error('search: ' + JSON.stringify(found))
    done('search')

    await open('main.js')
    await until('run found', () => $('.go')?.title.includes('main.js'))
    $('.go').click()
    await until('run output', () => $('.xterm-rows')?.textContent.includes('ran 42'))
    await until('run ended', () => $('.terminals .tab')?.textContent.includes('Done'))
    done('run')

    $('[aria-label="New terminal"]').click()
    await until('second terminal', () => document.querySelectorAll('.terminals .tab').length === 2)
    done('shell')

    const base = await invoke('snapshot_take')
    await invoke('write_file', { path: root + '/made by agent.txt', text: 'x', crlf: false, expected: null })
    const changes = await invoke('snapshot_changes', { base })
    if (JSON.stringify(changes) !== '[{"path":"made by agent.txt","state":"new"}]') throw new Error('snapshot: ' + JSON.stringify(changes))
    done('snapshot')

    $('[aria-label="Show or hide changes"]').click()
    await until('both files listed', () => document.querySelectorAll('.changed li').length === 2)
    fill(await until('message field', () => $('.commit textarea')), 'From the window')
    ;(await until('commit button', () => button('Commit all'))).click()
    await until('all committed', () => $('.changed')?.textContent.includes('Everything is committed'))
    done('commit')

    if (withServer) {
      await open('src/broken.ts')
      await until('error shown', () => $('.status .errors')?.textContent.includes('1 error'), 40000)
      done('language server')
    }
    // Typed right before quitting, too late for saving by itself.
    await open('README.md')
    $('.page:not([hidden]) .cm-content').focus()
    document.execCommand('insertText', false, 'Last words. ')
    if (errors.length) throw new Error(errors.join('\n'))
    await invoke('e2e_done', { result: JSON.stringify({ ok: true, steps }) })
  } catch (e) {
    await invoke('e2e_done', { result: JSON.stringify({ ok: false, error: String(e?.message ?? e), steps }) })
  }
}

const out = join(temp, 'result.json')
const script = join(temp, 'script.js')
writeFileSync(script, `(${inside})(${flag === '--server'})`)
const home = join(temp, 'home')
mkdirSync(home)
// Its own home folder, so the test never touches the settings of a real Quillon.
const env = {
  ...process.env, QUILLON_E2E_SCRIPT: script, QUILLON_E2E_OUT: out, HOME: home, CFFIXED_USER_HOME: home, APPDATA: join(home, 'Roaming'), LOCALAPPDATA: join(home, 'Local'), SHELL: process.env.SHELL ?? '/bin/sh',
  CARGO_HOME: process.env.CARGO_HOME ?? join(homedir(), '.cargo'), RUSTUP_HOME: process.env.RUSTUP_HOME ?? join(homedir(), '.rustup'),
  // Quillon's own copy of TypeScript, for the language server step.
  PATH: fileURLToPath(new URL('../node_modules/.bin', import.meta.url)) + delimiter + process.env.PATH,
}
for (const k of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME']) delete env[k]
const child = spawn(program, [project], { env, stdio: ['ignore', 'inherit', 'inherit'] })
const code = await new Promise((r) => {
  const timer = setTimeout(() => (child.kill(), r('took longer than 90 seconds')), 90000)
  child.on('exit', (c) => (clearTimeout(timer), r(c)))
})
const result = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : { ok: false, error: `no result, exit: ${code}` }
console.log(result)
if (result.ok) {
  assert.equal(git('log', '-1', '--format=%s').trim(), 'From the window')
  assert.equal(git('status', '--short').trim(), 'M README.md')
  assert.match(readFileSync(join(project, 'README.md'), 'utf8'), /Last words\. /)
}
rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
process.exit(result.ok ? 0 : 1)
