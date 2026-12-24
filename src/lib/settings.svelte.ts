import { type StyleId, styles } from './layouts'

const defaults = {
  style: 'calm' as StyleId,
  theme: 'system' as 'system' | 'light' | 'dark',
  fontSize: 14,
  wrap: false,
  autosave: true,
  suggestions: false,
  agent: 'claude',
  sideWidth: 240,
  terminalHeight: 240,
  agentWidth: 400,
}

/** Stored in the window's own storage. A damaged entry counts as none. */
export function stored<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
export const store = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value))

export const isFirstStart = localStorage.getItem('settings') === null
export const settings = $state({ ...defaults, ...stored('settings', {}) })
if (!(settings.style in styles)) settings.style = 'calm'

export const panels = $state({ side: styles[settings.style].side, terminal: styles[settings.style].terminal, agent: styles[settings.style].agent })

export function useStyle(id: StyleId) {
  settings.style = id
  const { side, terminal, agent } = styles[id]
  Object.assign(panels, { side, terminal, agent })
}

$effect.root(() => {
  $effect(() => store('settings', settings))
  const dark = matchMedia('(prefers-color-scheme: dark)')
  let system = $state(dark.matches)
  dark.addEventListener('change', (e) => (system = e.matches))
  $effect(() => {
    document.documentElement.dataset.theme = settings.theme === 'system' ? (system ? 'dark' : 'light') : settings.theme
    document.documentElement.style.setProperty('--code-size', settings.fontSize + 'px')
  })
})
