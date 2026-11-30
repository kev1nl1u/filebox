import {
  EditorView, keymap, lineNumbers, highlightActiveLineGutter, highlightSpecialChars, drawSelection, dropCursor,
  rectangularSelection, crosshairCursor, highlightActiveLine, gutter, gutterLineClass, GutterMarker, ViewPlugin,
} from '@codemirror/view'
import { EditorState, Compartment, StateField, StateEffect, RangeSet, RangeSetBuilder, Text } from '@codemirror/state'
import { history, defaultKeymap, historyKeymap, indentWithTab, undo, redo } from '@codemirror/commands'
import { search, searchKeymap, highlightSelectionMatches, openSearchPanel, gotoLine } from '@codemirror/search'
import { indentOnInput, bracketMatching, foldGutter, foldKeymap, syntaxHighlighting, HighlightStyle } from '@codemirror/language'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { tags as t } from '@lezer/highlight'
import { Chunk, unifiedMergeView } from '@codemirror/merge'
import { loadLanguage } from './languages.js'

const PHRASES = {
  Find: 'Cerca', Replace: 'Sostituisci', next: 'successivo', previous: 'precedente', all: 'tutti',
  'match case': 'maiuscole', 'by word': 'parola intera', regexp: 'regex', replace: 'sostituisci',
  'replace all': 'sostituisci tutti', close: 'chiudi', 'current match': 'risultato corrente',
  'replaced $ matches': 'sostituiti $ risultati', 'replaced match on line $': 'sostituito alla riga $',
  'on line': 'alla riga', 'Go to line': 'Vai alla riga', go: 'vai', 'Folded lines': 'Righe ripiegate',
  'Unfolded lines': 'Righe espanse', to: 'a', 'folded code': 'codice ripiegato', unfold: 'espandi',
  'Fold line': 'Ripiega', 'Unfold line': 'Espandi', 'Control character': 'Carattere di controllo',
  Accept: 'Tieni la mia', Reject: 'Usa il server',
}

const theme = EditorView.theme({
  '&': { color: 'var(--text)', backgroundColor: 'var(--bg)' },
  '.cm-content': { caretColor: 'var(--caret)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--caret)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--selection)',
  },
  '.cm-activeLine': { backgroundColor: 'var(--active-line)' },
  '.cm-gutters': { color: 'var(--gutter-fg)', backgroundColor: 'var(--gutter-bg)', border: 'none' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text)' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--accent-soft)', outline: '1px solid var(--line-2)' },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--hl) 35%, transparent)' },
  '.cm-specialChar': { color: 'var(--danger)' },
})

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword, t.definitionKeyword, t.modifier, t.self], color: 'var(--syn-keyword)', fontWeight: '500' },
  { tag: [t.string, t.special(t.string), t.regexp, t.character, t.escape], color: 'var(--syn-string)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [t.number, t.integer, t.float, t.bool, t.null, t.atom, t.unit, t.color], color: 'var(--syn-number)' },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: 'var(--syn-type)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: 'var(--syn-func)' },
  { tag: [t.propertyName, t.definition(t.propertyName)], color: 'var(--syn-prop)' },
  { tag: [t.tagName, t.angleBracket], color: 'var(--syn-tag)' },
  { tag: [t.attributeName], color: 'var(--syn-attr)' },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: 'var(--syn-op)' },
  { tag: [t.meta, t.processingInstruction, t.annotation, t.labelName, t.documentMeta], color: 'var(--syn-meta)' },
  { tag: [t.heading, t.heading1, t.heading2, t.heading3], color: 'var(--syn-heading)', fontWeight: '700' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.link, t.url], color: 'var(--accent)', textDecoration: 'underline' },
  { tag: t.invalid, color: 'var(--syn-invalid)' },
  { tag: [t.variableName, t.definition(t.variableName)], color: 'var(--text)' },
])

// Lines that differ from the last saved version, from a real line diff.
const setChanged = StateEffect.define()
class PenMarker extends GutterMarker {
  toDOM() {
    const s = document.createElement('span')
    s.className = 'cm-pen'
    s.innerHTML = '<svg viewBox="0 0 10 18" aria-hidden="true"><path class="mark" d="M6.6 1.8 4 16.4"/><path class="tick" d="M1 10.4c1.3.8 2.2 2 2.8 3.4C5 9.6 6.8 6.4 9.6 3.8"/></svg>'
    return s
  }
}
class ChangedLine extends GutterMarker {
  elementClass = 'changed'
}
const pen = new PenMarker()
const changedLine = new ChangedLine()

const changedField = StateField.define({
  create: () => ({ pens: RangeSet.empty, lines: RangeSet.empty }),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setChanged)) return e.value
    return tr.docChanged ? { pens: value.pens.map(tr.changes), lines: value.lines.map(tr.changes) } : value
  },
  provide: (f) => gutterLineClass.from(f, (v) => v.lines),
})

function computeChanged(doc, base) {
  const chunks = Chunk.build(base, doc)
  const pens = new RangeSetBuilder()
  const lines = new RangeSetBuilder()
  let last = 0
  for (const ch of chunks) {
    const from = Math.min(ch.fromB, doc.length)
    const to = Math.min(Math.max(ch.fromB, ch.toB - 1), doc.length)
    const first = doc.lineAt(from).number
    const end = doc.lineAt(to).number
    for (let n = Math.max(first, last + 1); n <= end; n++) {
      const pos = doc.line(n).from
      pens.add(pos, pos, pen)
      lines.add(pos, pos, changedLine)
      last = n
    }
  }
  return { value: { pens: pens.finish(), lines: lines.finish() }, count: chunks.length }
}

export async function createEditor(parent, { path, lang, text, readOnly, wrap, onChange, onCount, onSave }) {
  let base = Text.of(text.split('\n'))
  const language = new Compartment()
  const ro = new Compartment()
  const wrapping = new Compartment()
  const merge = new Compartment()

  const diffPlugin = ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view
      this.timer = 0
      this.schedule(0)
    }
    update(u) {
      if (u.docChanged) {
        this.schedule(220)
        onChange?.()
      }
    }
    schedule(ms) {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.run(), ms)
    }
    run() {
      const { value, count } = computeChanged(this.view.state.doc, base)
      this.view.dispatch({ effects: setChanged.of(value) })
      onCount?.(count)
    }
    destroy() {
      clearTimeout(this.timer)
    }
  })

  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: base,
      extensions: [
        EditorState.phrases.of(PHRASES),
        gutter({ class: 'cm-changes', markers: (v) => v.state.field(changedField).pens, initialSpacer: () => pen }),
        lineNumbers(),
        foldGutter({ markerDOM: (open) => {
          const s = document.createElement('span')
          s.className = 'cm-fold'
          s.innerHTML = `<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" style="transform:rotate(${open ? 90 : 0}deg)"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`
          return s
        } }),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        syntaxHighlighting(highlight),
        bracketMatching(),
        closeBrackets(),
        rectangularSelection(),
        crosshairCursor(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search({ top: true }),
        changedField,
        diffPlugin,
        theme,
        EditorView.contentAttributes.of({ autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': `Contenuto di ${path}` }),
        keymap.of([
          { key: 'Mod-s', preventDefault: true, run: () => (onSave?.(), true) },
          ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, indentWithTab,
        ]),
        language.of([]),
        ro.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
        wrapping.of(wrap ? EditorView.lineWrapping : []),
        merge.of([]),
      ],
    }),
  })

  if (lang) {
    loadLanguage(lang).then((ext) => {
      if (ext) view.dispatch({ effects: language.reconfigure(ext) })
    }).catch(() => { /* plain text is fine */ })
  }

  const api = {
    view,
    getText: () => view.state.doc.toString(),
    getBaseText: () => base.toString(),
    isDirty: () => !view.state.doc.eq(base),
    focus: () => view.focus(),
    undo: () => undo(view),
    redo: () => redo(view),
    search: () => openSearchPanel(view),
    gotoLine: () => gotoLine(view),
    setWrap: (on) => view.dispatch({ effects: wrapping.reconfigure(on ? EditorView.lineWrapping : []) }),
    setReadOnly: (on) => view.dispatch({ effects: ro.reconfigure([EditorState.readOnly.of(on), EditorView.editable.of(!on)]) }),
    // The signature moment: red-pen marks redraw as ticks, then the base moves.
    markSaved(savedText) {
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
      base = Text.of(savedText.split('\n'))
      view.dom.classList.add('saved-anim')
      setTimeout(() => {
        view.dom.classList.remove('saved-anim')
        api.setBase(savedText)
      }, reduce ? 300 : 1000)
    },
    setBase(newText) {
      base = Text.of(newText.split('\n'))
      const { value, count } = computeChanged(view.state.doc, base)
      view.dispatch({ effects: setChanged.of(value) })
      onCount?.(count)
    },
    replaceAll(newText) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: newText } })
    },
    // Conflict review: the server's version is the original, the user's text stays editable.
    startMerge(serverText) {
      view.dispatch({ effects: merge.reconfigure(unifiedMergeView({
        original: serverText, mergeControls: true, highlightChanges: true, gutter: false, syntaxHighlightDeletions: true,
        collapseUnchanged: { margin: 3, minSize: 8 },
      })) })
    },
    endMerge: () => view.dispatch({ effects: merge.reconfigure([]) }),
    destroy: () => view.destroy(),
  }
  return api
}
