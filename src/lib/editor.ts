/** Builds the CodeMirror editor for a tab. Colours are CSS variables, see app.css. */
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, indentUnit, LanguageDescription, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { lintKeymap } from '@codemirror/lint'
import { unifiedMergeView } from '@codemirror/merge'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, type Extension, Text } from '@codemirror/state'
import { crosshairCursor, drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { ghostText } from './ghost'
import { languageHelp } from './lsp'
import { edited, project, type Tab } from './project.svelte'
import { reviewed } from './review.svelte'
import { settings } from './settings.svelte'
import { status } from './status.svelte'

const colours = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.self], color: 'var(--peacock)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--bronze)' },
  { tag: [t.number, t.bool, t.null, t.atom, t.constant(t.name)], color: 'var(--straw)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.function(t.definition(t.variableName)), t.macroName, t.heading], color: 'var(--blue)' },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: 'var(--slate)' },
  { tag: [t.attributeName, t.propertyName], color: 'var(--ink-soft)' },
  { tag: [t.comment, t.meta], color: 'var(--mute)', fontStyle: 'italic' },
  { tag: [t.heading, t.strong], fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: [t.link, t.url], color: 'var(--blue)', textDecoration: 'underline' },
  { tag: t.invalid, color: 'var(--red)' },
])

const language = new Compartment()
const help = new Compartment()
const compare = new Compartment()
const wrap = new Compartment()

export function createView(tab: Tab, text: string): EditorView {
  const extensions: Extension[] = [
    // Order matters: a suggestion takes Tab before the indent command does.
    ghostText(),
    lineNumbers(),
    foldGutter({ openText: '⌄', closedText: '›' }),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    indentation(text),
    syntaxHighlighting(colours),
    bracketMatching(),
    closeBrackets(),
    autocompletion({ icons: false }),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    highlightSelectionMatches(),
    search({ top: true }),
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, ...lintKeymap, indentWithTab]),
    EditorView.contentAttributes.of({ 'aria-label': tab.name, spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && !u.transactions.some((tr) => tr.isUserEvent('reload'))) edited(tab)
      if (u.docChanged || u.selectionSet || u.focusChanged) status.look(u.view)
      if (tab.compare === 'agent') reviewed(tab, u)
    }),
    language.of([]),
    help.of([]),
    compare.of([]),
    wrap.of(settings.wrap ? EditorView.lineWrapping : []),
  ]
  if (tab.outside) extensions.push(EditorState.readOnly.of(true))
  const view = new EditorView({ doc: text, extensions })
  void setLanguage(tab, view)
  return view
}

/** Follows the file: tabs if its lines start with tabs, else its smallest indent. */
function indentation(text: string): Extension {
  let unit = '  '
  const indents = text.slice(0, 20000).match(/^[ \t]+(?=\S)/gm) ?? []
  if (indents.filter((i) => i[0] === '\t').length * 2 > indents.length) unit = '\t'
  else {
    const widths = indents.map((i) => i.length).filter((n) => n >= 2)
    if (widths.length) unit = ' '.repeat(Math.min(...widths, 8))
  }
  return [indentUnit.of(unit), EditorState.tabSize.of(4)]
}

async function setLanguage(tab: Tab, view: EditorView) {
  const known = LanguageDescription.matchFilename(languages, tab.name)
  const support = await known?.load().catch(() => null)
  if (support) view.dispatch({ effects: language.reconfigure(support) })
  await connectHelp(tab, view)
}

/** Also called again after the folder is trusted or a server was installed. */
export async function connectHelp(tab: Tab, view = tab.view) {
  const extension = await languageHelp(tab.path)
  // The tab may have been closed while the server was starting.
  if (extension && project.tabs.includes(tab)) view.dispatch({ effects: help.reconfigure(extension) })
}

export const setWrap = (view: EditorView, on: boolean) => view.dispatch({ effects: wrap.reconfigure(on ? EditorView.lineWrapping : []) })

/** Swaps the text but leaves everything that stayed the same alone, so the cursor stays put. */
export function replaceText(view: EditorView, text: string) {
  const before = view.state.doc.toString()
  const after = Text.of(text.split(/\r\n?|\n/)).toString()
  if (before === after) return
  let from = 0
  while (from < before.length && before[from] === after[from]) from++
  let end = 0
  while (end < before.length - from && end < after.length - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  view.dispatch({ changes: { from, to: before.length - end, insert: after.slice(from, after.length - end) }, userEvent: 'reload' })
}

/** Shows what changed since `original`; `null` goes back to the plain editor. */
export function compareWith(view: EditorView, original: string | null, controls = false) {
  view.dispatch({
    effects: compare.reconfigure(
      original === null ? [] : unifiedMergeView({ original, mergeControls: controls ? mergeButton : false, gutter: true, collapseUnchanged: { margin: 4, minSize: 8 } }),
    ),
  })
}

function mergeButton(type: 'accept' | 'reject', action: (e: MouseEvent) => void) {
  const b = document.createElement('button')
  b.className = 'chunk ' + type
  b.textContent = type === 'accept' ? 'Keep' : 'Undo'
  b.onmousedown = action
  // Reached with the keyboard, there is no mouse press.
  b.onkeydown = (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), action(new MouseEvent('mousedown')))
  return b
}
