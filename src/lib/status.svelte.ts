import { forEachDiagnostic } from '@codemirror/lint'
import type { EditorView } from '@codemirror/view'

/** What the line at the bottom of the window says about the editor in use. */
class Status {
  line = $state(1)
  column = $state(1)
  selected = $state(0)
  errors = $state(0)
  warnings = $state(0)

  look(view: EditorView) {
    if (!view.hasFocus && !view.dom.isConnected) return
    const { doc, selection } = view.state
    const at = doc.lineAt(selection.main.head)
    this.line = at.number
    this.column = selection.main.head - at.from + 1
    this.selected = selection.ranges.reduce((n, r) => n + r.to - r.from, 0)
    this.count(view)
  }
  count(view: EditorView) {
    let errors = 0
    let warnings = 0
    forEachDiagnostic(view.state, (d) => (d.severity === 'error' ? errors++ : d.severity === 'warning' && warnings++))
    this.errors = errors
    this.warnings = warnings
  }
}
export const status = new Status()
