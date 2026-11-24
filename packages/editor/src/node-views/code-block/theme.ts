import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { tags } from '@lezer/highlight'

export const nevoCodeMirrorTheme = EditorView.theme({
  '&': {
    backgroundColor: 'transparent',
    color: 'var(--nv-code-fg)',
    fontFamily: 'var(--font-mono)',
    fontSize: '12.8px',
    lineHeight: '1.65',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: 'inherit',
    overflowX: 'auto',
    padding: '12px 0 14px',
  },
  '.cm-content': {
    padding: '0 16px 0 4px',
    caretColor: 'var(--nv-code-caret)',
  },
  '.cm-line': {
    padding: '0 4px 0 8px',
  },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: 'var(--text-muted)',
    border: 'none',
    paddingLeft: '10px',
    userSelect: 'none',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    minWidth: '24px',
    padding: '0 6px 0 0',
    fontSize: '12px',
    textAlign: 'right',
    opacity: '0.7',
  },
  '.cm-foldGutter .cm-gutterElement': {
    width: '14px',
    padding: '0 2px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    opacity: '0.6',
  },
  '.cm-foldGutter .cm-gutterElement:hover': {
    opacity: '1',
    color: 'var(--text-primary)',
  },
  '.cm-activeLine': {
    backgroundColor: 'transparent',
  },
  '&.cm-focused .cm-activeLine': {
    backgroundColor: 'color-mix(in oklab, var(--accent) 8%, transparent)',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'transparent',
    color: 'inherit',
  },
  '&.cm-focused .cm-activeLineGutter': {
    backgroundColor: 'transparent',
    color: 'var(--text-secondary)',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--nv-code-caret)',
    borderLeftWidth: '1.5px',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'color-mix(in oklab, var(--accent) 26%, transparent)',
  },
  '&.cm-focused .cm-matchingBracket': {
    backgroundColor: 'color-mix(in oklab, var(--accent) 20%, transparent)',
    outline: '1px solid color-mix(in oklab, var(--accent) 45%, transparent)',
    borderRadius: '2px',
  },
  '.cm-foldPlaceholder': {
    backgroundColor: 'color-mix(in oklab, var(--surface-canvas) 65%, transparent)',
    border: '1px solid color-mix(in oklab, var(--text-muted) 30%, transparent)',
    color: 'var(--text-muted)',
    borderRadius: '4px',
    padding: '0 5px',
    margin: '0 3px',
  },
})

const nevoHighlightRules = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword, tags.definitionKeyword, tags.moduleKeyword], color: 'var(--nv-code-keyword)' },
  { tag: [tags.string, tags.special(tags.string), tags.character], color: 'var(--nv-code-string)' },
  { tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom], color: 'var(--nv-code-number)' },
  { tag: [tags.function(tags.variableName), tags.definition(tags.function(tags.variableName)), tags.function(tags.propertyName)], color: 'var(--nv-code-title)' },
  { tag: [tags.typeName, tags.className, tags.standard(tags.name), tags.namespace], color: 'var(--nv-code-type)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: 'var(--nv-code-comment)', fontStyle: 'italic' },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--nv-code-attr)' },
  { tag: [tags.tagName, tags.angleBracket], color: 'var(--nv-code-tag)' },
  { tag: [tags.operator, tags.punctuation, tags.separator], color: 'var(--nv-code-operator)' },
  { tag: [tags.meta, tags.processingInstruction, tags.regexp], color: 'var(--nv-code-meta)' },
  { tag: [tags.variableName], color: 'var(--nv-code-fg)' },
])

export const nevoHighlightStyle = syntaxHighlighting(nevoHighlightRules)
