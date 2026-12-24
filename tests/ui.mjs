/** Drives the built interface in WebKit against tests/fake-backend.js. Needs `npm run build`. */
import assert from 'node:assert/strict'
import { start } from './browser.mjs'

const browser = await start()
const only = process.argv[2]
const file = (page, name) => page.evaluate((n) => window.fakeFiles.get(n), name)
const until = async (check, what) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 40))
  }
  assert.fail('Never happened: ' + what)
}
const open = async (page, name) => {
  await page.locator('.bar .where').waitFor()
  await until(() => page.evaluate(() => window.calls.some(([c]) => c === 'list_files')), 'files listed')
  await page.keyboard.press('Meta+p')
  await page.getByRole('combobox').fill(name)
  await page.getByRole('option').first().click()
  await page.locator('.page:not([hidden]) .cm-content').waitFor()
  await page.waitForFunction((n) => document.querySelector('.status .path')?.textContent.endsWith(n), name)
}
const askAgent = async (page) => {
  await page.locator('.ask textarea').fill('Fix it')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Allow once' }).click()
  await page.locator('.review').waitFor()
}

const tests = {
  async 'typing saves by itself, also after using the search box'({ page }) {
    await open(page, 'README.md')
    await page.keyboard.press('Meta+p')
    await page.keyboard.type('main')
    assert.equal(await page.getByRole('combobox').inputValue(), 'main')
    await page.keyboard.press('Escape')
    await page.keyboard.type('Hi ')
    await until(async () => (await file(page, 'README.md')).startsWith('Hi # Orchard'), 'saved')
    await until(async () => (await page.locator('.status').textContent()).includes('Saving') === false, 'no longer saving')
  },
  async 'an outside change shows up, and never replaces unsaved text'({ page }) {
    await open(page, 'README.md')
    await page.evaluate(() => window.outside('README.md', 'Theirs\n'))
    await page.getByText('Theirs').waitFor()
    await page.keyboard.type('Mine ')
    await page.evaluate(() => window.outside('README.md', 'Theirs again\n'))
    await page.getByRole('alert').waitFor()
    assert.equal(await file(page, 'README.md'), 'Theirs again\n')
    await page.getByRole('button', { name: 'Keep mine' }).click()
    await until(async () => (await file(page, 'README.md')) === 'Mine Theirs\n', 'mine saved')
    assert.equal(await page.getByRole('alert').count(), 0)
  },
  async 'closing asks when saving by itself is off'({ page }) {
    await page.evaluate(() => localStorage.setItem('settings', JSON.stringify({ autosave: false })))
    await page.reload()
    await open(page, 'README.md')
    await page.keyboard.type('X')
    await page.keyboard.press('Meta+w')
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await page.locator('.status .path').textContent(), 'README.md')
    await page.keyboard.press('Meta+w')
    await page.getByRole('button', { name: "Don't save" }).click()
    await page.locator('.blank').waitFor()
    assert.ok((await file(page, 'README.md')).startsWith('# Orchard'))
  },
  async 'search finds text and goes to the line'({ page }) {
    await open(page, 'README.md')
    await page.keyboard.press('Meta+Shift+f')
    await page.keyboard.type('goudreinet: 30')
    await page.getByRole('option').first().click()
    await until(async () => (await page.locator('.status').textContent()).includes('Line 6'), 'line 6')
    await page.keyboard.press('Meta+p')
    await page.keyboard.type(':2')
    await page.keyboard.press('Enter')
    await until(async () => (await page.locator('.status').textContent()).includes('Line 2'), 'line 2')
  },
  async 'an agent asks first, and each change can be kept or undone'({ page }) {
    const before = await file(page, 'src/basket.ts')
    await open(page, 'basket.ts')
    await page.keyboard.press('Meta+j')
    await askAgent(page)
    assert.equal(await page.evaluate(() => window.hacked), undefined)
    assert.equal(await page.locator('.answer img').count(), 0)
    assert.deepEqual(await page.evaluate(() => window.lastPrompt.map((b) => b.type)), ['text', 'resource_link'])
    const undo = page.locator('.page:not([hidden]) button.chunk.reject')
    await until(async () => (await undo.count()) === 2, 'two changes')
    await page.setViewportSize({ width: 900, height: 800 })
    const editor = await page.locator('.page:not([hidden]) .cm-scroller').boundingBox()
    for (const b of await undo.all()) {
      const at = await b.boundingBox()
      assert.ok(at.x + at.width <= editor.x + editor.width, 'buttons are in view beside a long line')
    }
    const [a, b] = [await undo.nth(0).boundingBox(), await undo.nth(1).boundingBox()]
    assert.ok(b.y - a.y > 100, 'buttons sit beside their own change')
    await undo.nth(0).click()
    await page.locator('.page:not([hidden]) button.chunk.accept').click()
    await until(async () => (await page.locator('.review li').count()) === 1, 'basket.ts reviewed')
    const now = await file(page, 'src/basket.ts')
    assert.ok(now.includes('newest last') && !now.includes('the newest last') && now.includes('return 0'))
    await page.locator('.review li').getByRole('button', { name: 'Undo' }).click()
    await until(async () => (await file(page, 'src/basket.test.ts')) === undefined, 'new file gone')
    await until(async () => (await page.locator('.review').count()) === 0, 'review done')
    assert.notEqual(now, before)
  },
  async 'undo all puts every file back'({ page }) {
    const before = await file(page, 'src/basket.ts')
    await open(page, 'basket.ts')
    await page.keyboard.press('Meta+j')
    await askAgent(page)
    await page.getByRole('button', { name: 'Undo all' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Undo all' }).click()
    await until(async () => (await file(page, 'src/basket.ts')) === before && (await file(page, 'src/basket.test.ts')) === undefined, 'all back')
    await until(async () => !(await page.locator('.page:not([hidden]) .cm-content').textContent()).includes('return 0'), 'editor follows')
  },
  async 'a slow check does not bring back a file that was undone'({ page }) {
    await open(page, 'basket.ts')
    await page.keyboard.press('Meta+j')
    await askAgent(page)
    await page.evaluate(() => {
      window.slow = { snapshot_changes: 600 }
      window.outside('README.md', 'agent was here')
    })
    await page.locator('.review li').filter({ hasText: 'basket.test.ts' }).getByRole('button', { name: 'Undo' }).click()
    await page.locator('.review li').filter({ hasText: 'basket.ts' }).getByRole('button', { name: 'Undo' }).click()
    await until(async () => (await page.locator('.review li').allTextContents()).join().startsWith('README.md') && (await page.locator('.review li').count()) === 1, 'only the README is left')
  },
  async 'keeping everything starts the next question from there'({ page }) {
    await open(page, 'basket.ts')
    await page.keyboard.press('Meta+j')
    await askAgent(page)
    await page.getByRole('button', { name: 'Keep all' }).click()
    await until(async () => (await page.locator('.review').count()) === 0, 'review done')
    assert.ok((await file(page, 'src/basket.ts')).includes('return 0'))
    await page.locator('.ask textarea').fill('Again')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Reject' }).click()
    await until(() => page.evaluate(() => window.calls.filter(([c]) => c === 'snapshot_take').length === 2), 'second copy')
    assert.equal(await page.locator('.review').count(), 0)
  },
  async 'run shows the output, and Beginner explains the error'({ page }) {
    await page.evaluate(() => localStorage.setItem('settings', JSON.stringify({ style: 'beginner' })))
    await page.addInitScript(() => Object.assign(window, { demoOutput: "ReferenceError: baskt is not defined\r\n", demoExit: 1 }))
    await page.reload()
    await page.getByRole('button', { name: 'Run', exact: true }).click()
    await page.locator('.banner.hint').getByText("The name baskt isn't known here").waitFor()
    assert.equal((await page.evaluate(() => window.calls.find(([c]) => c === 'terminal_open')))[1].command, 'npm run start')
  },
  async 'nothing runs until the folder is trusted'({ page }) {
    await page.addInitScript(() => (window.demoTrusted ??= false))
    await page.reload()
    await open(page, 'main.ts')
    await page.keyboard.press('Meta+r')
    await page.keyboard.press('Control+`')
    await page.getByText('Trust this folder first').waitFor()
    const calls = await page.evaluate(() => window.calls.map(([c]) => c))
    for (const c of ['terminal_open', 'process_start', 'git_status']) assert.ok(!calls.includes(c), c)
    await page.locator('.distrust').click()
    await until(() => page.evaluate(() => ['process_start', 'git_status'].every((n) => window.calls.some(([c]) => c === n))), 'started after trust')
  },
  async 'two files side by side, and back to one'({ page }) {
    await open(page, 'main.ts')
    await open(page, 'apple.ts')
    await page.keyboard.press('Meta+\\')
    await until(async () => (await page.locator('.group').count()) === 2, 'split')
    assert.equal(await page.locator('.page:not([hidden])').count(), 2)
    await page.keyboard.press('Meta+w')
    await until(async () => (await page.locator('.group').count()) === 1, 'one again')
    assert.equal(await page.locator('.status .path').textContent(), 'src/main.ts')
  },
  async 'Tab takes a local suggestion'({ page }) {
    await page.evaluate(() => localStorage.setItem('settings', JSON.stringify({ suggestions: true })))
    await page.addInitScript(() => (window.demoSuggestion = 'ples are ripe'))
    await page.reload()
    await open(page, 'README.md')
    await page.keyboard.type('ap')
    await page.locator('.ghost').waitFor()
    await page.keyboard.type('p')
    assert.equal(await page.locator('.ghost').textContent(), 'les are ripe')
    await page.keyboard.press('Tab')
    await until(async () => (await file(page, 'README.md')).startsWith('apples are ripe# Orchard'), 'taken')
  },
  async 'open files come back after a restart'({ page }) {
    await open(page, 'main.ts')
    await open(page, 'apple.ts')
    await page.reload()
    await page.waitForFunction(() => document.querySelectorAll('.tab').length === 2)
    assert.equal(await page.locator('.status .path').textContent(), 'src/apple.ts')
  },
  async 'new file and rename take the typed name'({ page }) {
    await open(page, 'README.md')
    await page.keyboard.press('Meta+n')
    await page.keyboard.type('notes/todo.md')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('.status .path')?.textContent === 'notes/todo.md')
    await page.keyboard.press('Meta+b')
    await page.getByRole('treeitem', { name: 'todo.md' }).click({ button: 'right' })
    await page.getByRole('option', { name: 'Rename or move' }).click()
    await page.keyboard.type('notes/done')
    await page.keyboard.press('Enter')
    await until(async () => (await file(page, 'notes/done.md')) === '', 'renamed, ending kept')
    await page.waitForFunction(() => document.querySelector('.status .path')?.textContent === 'notes/done.md')
  },
  async 'changes: compare, write a message, commit'({ page }) {
    await open(page, 'README.md')
    await page.keyboard.type('New ')
    await page.keyboard.press('Meta+Shift+g')
    await page.locator('.changed button').getByText('README.md').click()
    await page.locator('.cm-deletedChunk').waitFor()
    await page.getByLabel('Commit message').fill('Say new')
    await page.getByRole('button', { name: 'Commit all' }).click()
    await page.getByText('Everything is committed.').waitFor()
  },
}

const results = await Promise.all(
  Object.entries(tests).filter(([name]) => !only || name.includes(only)).map(async ([name, test]) => {
    const window = await browser.open({ settings: { style: 'calm' } })
    try {
      await test(window)
      assert.deepEqual(window.errors, [])
      console.log('ok    ', name)
      return true
    } catch (e) {
      console.log('FAILED', name, '\n', String(e.message).slice(0, 900), e.stack.match(/ui\.mjs:\d+/g)?.join(' '), window.errors)
      return false
    } finally {
      await window.context.close()
    }
  }),
)
await browser.stop()
process.exit(results.every(Boolean) ? 0 : 1)
