/** Grey suggestions from the local model. Tab takes one, Escape or typing on dismisses it. */
import { completionStatus } from '@codemirror/autocomplete'
import { type Extension, Prec, StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, keymap, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view'
import { api } from './api'
import { settings } from './settings.svelte'

interface Ghost { pos: number; text: string }
const setGhost = StateEffect.define<Ghost | null>()

class GhostWidget extends WidgetType {
  constructor(readonly text: string) {
    super()
  }
  eq(o: GhostWidget) {
    return o.text === this.text
  }
  toDOM() {
    const span = document.createElement('span')
    span.className = 'ghost'
    span.textContent = this.text
    return span
  }
}

export const ghost = StateField.define<Ghost | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setGhost)) return e.value
    if (!value || (!tr.docChanged && !tr.selection)) return value
    // Typing what it suggests keeps the rest of it in place.
    let typed: string | null = ''
    tr.changes.iterChanges((from, to, _f, _t, text) => (typed = typed === '' && from === to && from === value.pos ? text.toString() : null))
    const head = tr.state.selection.main.head
    if (typed && value.text.startsWith(typed) && value.text !== typed && head === value.pos + (typed as string).length) {
      return { pos: head, text: value.text.slice((typed as string).length) }
    }
    return null
  },
  provide: (f) => EditorView.decorations.from(f, (g) => (g ? Decoration.set(Decoration.widget({ widget: new GhostWidget(g.text), side: 1 }).range(g.pos)) : Decoration.none)),
})

/** Drops the part of a suggestion that is already there after the cursor. */
export function trim(text: string, after: string): string {
  const line = after.split('\n', 1)[0]
  for (let n = Math.min(line.length, text.length); n > 0; n--) if (text.endsWith(line.slice(0, n)) && line.slice(0, n).trim()) return text.slice(0, -n)
  return text.trimEnd()
}

const asker = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | undefined
    waiting = false
    again = false
    update(u: ViewUpdate) {
      if (!settings.suggestions || !u.docChanged) return
      const typed = u.transactions.some((t) => t.isUserEvent('input') || t.isUserEvent('delete'))
      if (typed && !u.state.field(ghost)) this.later(u.view)
    }
    later(view: EditorView) {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => void this.request(view), 300)
    }
    async request(view: EditorView) {
      // One question at a time: the model answers slowly and old questions are useless.
      if (this.waiting) return void (this.again = true)
      const { state } = view
      const { head, empty } = state.selection.main
      if (!empty || state.readOnly || !state.doc.lineAt(head).text.trim()) return
      this.waiting = true
      const after = state.sliceDoc(head, head + 1500)
      const text = await api.complete(state.sliceDoc(Math.max(0, head - 5000), head), after).catch(() => '')
      this.waiting = false
      if (this.again) {
        this.again = false
        return this.later(view)
      }
      const rest = trim(text, after)
      if (rest.trim() && view.state.doc === state.doc && view.state.selection.main.head === head && !completionStatus(view.state)) {
        view.dispatch({ effects: setGhost.of({ pos: head, text: rest }) })
      }
    }
    destroy() {
      clearTimeout(this.timer)
    }
  },
)

const accept = (view: EditorView) => {
  const g = view.state.field(ghost)
  if (!g || completionStatus(view.state) === 'active') return false
  view.dispatch({ changes: { from: g.pos, insert: g.text }, selection: { anchor: g.pos + g.text.length }, userEvent: 'input.complete' })
  return true
}
const drop = (view: EditorView) => !!view.state.field(ghost) && (view.dispatch({ effects: setGhost.of(null) }), true)

export const ghostText = (): Extension => [ghost, asker, Prec.highest(keymap.of([{ key: 'Tab', run: accept }, { key: 'Escape', run: drop }]))]
