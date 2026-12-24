/** Questions, short messages and the search box: things any part of the app can call up. */
export interface Choice { label: string; value: string; kind?: 'main' | 'danger' }
export interface Question { title: string; body?: string; input?: string; choices: Choice[] }
export interface Item { label: string; detail?: string; keys?: string; run: () => unknown }

export const ui = $state({
  question: null as (Question & { answer: (value: string | null) => void }) | null,
  notes: [] as { id: number; text: string; bad: boolean; action?: Item }[],
  palette: null as { start: string; items?: Item[]; placeholder?: string } | null,
  settings: false,
  busy: 0,
})

/** The chosen value, or the typed text if the question has a field. `null` means cancelled. */
export function ask(q: Question): Promise<string | null> {
  ui.question?.answer(null)
  return new Promise((resolve) => {
    ui.question = { ...q, answer: (v) => ((ui.question = null), resolve(v)) }
  })
}

export const askText = (title: string, input: string, label: string, body?: string) =>
  ask({ title, body, input, choices: [{ label, value: '', kind: 'main' }] })

export const confirm = async (title: string, body: string, label: string) =>
  (await ask({ title, body, choices: [{ label, value: 'yes', kind: 'danger' }] })) === 'yes'

let next = 0
export function note(text: string, bad = false, action?: Item) {
  const id = next++
  ui.notes = [...ui.notes.filter((n) => n.text !== text).slice(-2), { id, text, bad, action }]
  setTimeout(() => dismiss(id), bad || action ? 12000 : 4000)
}
export const dismiss = (id: number) => (ui.notes = ui.notes.filter((n) => n.id !== id))

export const message = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'string' ? e : (e as { message?: string })?.message ?? JSON.stringify(e))

/** Runs something that may fail and says so in the window instead of losing it. */
export async function attempt<T>(work: () => Promise<T>): Promise<T | undefined> {
  ui.busy++
  try {
    return await work()
  } catch (e) {
    note(message(e), true)
  } finally {
    ui.busy--
  }
}

export const pick = (placeholder: string, items: Item[]) => (ui.palette = { start: '', placeholder, items })
