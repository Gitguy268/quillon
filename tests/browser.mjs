/** Serves the built interface with the app's own security policy and opens it in WebKit. */
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { webkit } from 'playwright'
import * as demo from './demo.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const dist = join(here, '../dist')
const { app } = JSON.parse(await readFile(join(here, '../src-tauri/tauri.conf.json'), 'utf8'))
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff' }

export async function start() {
  const server = createServer(async (req, res) => {
    const path = req.url === '/' ? '/index.html' : req.url.split('?')[0]
    try {
      const body = await readFile(join(dist, path))
      res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream', 'content-security-policy': app.security.csp })
      res.end(body)
    } catch {
      res.writeHead(404).end()
    }
  })
  // WebKit reuses idle connections that Node is just closing.
  server.keepAliveTimeout = 60000
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const browser = await webkit.launch()
  const url = `http://127.0.0.1:${server.address().port}/`
  return {
    /** A fresh window. `set` becomes global variables for the fake backend. */
    async open({ settings = {}, theme = 'light', size = { width: 1280, height: 800 }, set = {}, scale = 1, storage = {} } = {}) {
      const context = await browser.newContext({ viewport: size, colorScheme: theme, deviceScaleFactor: scale, reducedMotion: 'reduce', userAgent: 'Mozilla/5.0 (Macintosh) test' })
      const page = await context.newPage()
      page.setDefaultTimeout(5000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.stack ?? String(e)))
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
      const globals = { demoFiles: demo.files, demoEdited: demo.edited, demoTest: demo.test, demoOutput: demo.output, ...set }
      await page.addInitScript(([g, s, extra]) => {
        Object.assign(window, g)
        if (!localStorage.getItem('settings')) localStorage.setItem('settings', JSON.stringify(s))
        for (const [k, v] of Object.entries(extra)) if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(v))
      }, [globals, settings, storage])
      await page.addInitScript({ path: join(here, 'fake-backend.js') })
      await page.goto(url)
      return { page, errors, context }
    },
    stop: async () => (await browser.close(), server.close(), server.closeAllConnections()),
  }
}
