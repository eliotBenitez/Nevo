import hljs from 'highlight.js/lib/common'
// Base theme for `.hljs-*` token classes; Nevo's own light/dark rules in
// prose-code.css have higher selector specificity and always win over it, so
// load order doesn't matter. Kept next to the `hljs` import (not in
// main.ts's eager CSS list) so it — and the ~30 bundled languages in
// highlight.js/lib/common — only load with the editor, not at app startup.
import 'highlight.js/styles/github-dark.css'
import type { Node as PMNode } from 'prosemirror-model'
import { NodeSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import type { NoteQueryRequest, NoteRow } from '../../types/note-query'
import type { BlockRefResolution, BlockRefTarget } from '../../core/blockRef/resolveBlockRef'
import type { AudioTranscriptSegment } from '../../core/media/audioTranscript'
import type { TranscriptionLanguage } from '../../core/media/transcriptionLanguage'
import { isElementWithinViewportMargin } from './viewportVisibility'
import type { EditorMenuItem, EditorPopupMenuProps, EditorUiHost, MountedWidget } from './uiHost'

export type NodeViewPosition = (() => number | undefined) | boolean

export interface CodeHighlightResult {
  language: string | null
  html: string
}

export interface CoreNodeViewOptions {
  /** App-provided widgets (icons, selects, menus); node views skip them when absent. */
  ui?: EditorUiHost
  onRequestCalloutIconPick?: (ctx: {
    view: EditorView
    position: number
    node: PMNode
    anchorRect: DOMRect
  }) => void
  onRequestImageAsset?: (ctx: { view: EditorView; position: number; attrs: Record<string, unknown> }) => void
  resolveAssetSrc?: (relativeSrc: string) => string
  /** Resolve a relative asset src to a streaming HTTP URL (for <video>); null until ready. */
  resolveMediaSrc?: (relativeSrc: string) => string | null
  onRequestImageContextMenu?: (ctx: {
    view: EditorView
    position: number
    attrs: Record<string, unknown>
    anchorRect: DOMRect
    anchorPoint?: { top: number; left: number }
    focusCaption: () => void
  }) => void
  onRequestFileAsset?: (ctx: { view: EditorView; position: number; attrs: Record<string, unknown> }) => void
  onOpenFileAsset?: (ctx: { view: EditorView; position: number; attrs: Record<string, unknown>; src: string }) => void
  onRequestMathEdit?: (ctx: {
    view: EditorView
    position: number
    node: PMNode
    isInline: boolean
    anchorRect: DOMRect
  }) => void
  onRequestDateMentionEdit?: (ctx: { view: EditorView; position: number; node: PMNode; anchorRect: DOMRect }) => void
  onRequestFormulaEdit?: (ctx: { view: EditorView; cellPos: number; formula: string; anchorRect: DOMRect }) => void
  onRequestMermaidEdit?: (ctx: { view: EditorView; position: number; node: PMNode; anchorRect: DOMRect }) => void
  onRequestQueryEdit?: (ctx: { view: EditorView; position: number; node: PMNode; anchorRect: DOMRect }) => void
  /** Runs a cross-note query for the query_block; undefined when no workspace
   *  backend is available (e.g. no app context in a test/preview render). */
  onQueryNotes?: (request: NoteQueryRequest) => Promise<NoteRow[]>
  onRequestMarkmapEdit?: (ctx: { view: EditorView; position: number; node: PMNode; anchorRect: DOMRect }) => void
  onRequestVegaEdit?: (ctx: { view: EditorView; position: number; node: PMNode; anchorRect: DOMRect }) => void
  onRequestDrawOpen?: (ctx: { view: EditorView; position: number; node: PMNode }) => void
  onRequestNoteEmbedPick?: (ctx: { view: EditorView; position: number; anchorRect: DOMRect }) => void
  onNoteEmbedOpen?: (noteId: string) => void
  onNoteEmbedContentLoad?: (ctx: {
    noteId: string
    setHtml: (html: string) => void
    setLoading: (v: boolean) => void
  }) => void
  onRequestMediaAsset?: (ctx: { view: EditorView; position: number; kind: 'audio' | 'video'; attrs: Record<string, unknown> }) => void
  /** App-side native IPC; editor-core stays independent of Tauri and workspaces. */
  /** Opens a URL in the system browser; embed cards are inert without it. */
  onOpenExternalUrl?: (url: string) => void
  /** Warms the local media proxy that YouTube embeds play through; skipped when absent. */
  prepareEmbedProxy?: () => Promise<unknown>
  /** Proxy URL for a YouTube video id, or null while the proxy is unavailable. */
  youTubeEmbedUrl?: (videoId: string) => string | null
  onTranscribeAudio?: (src: string, language: TranscriptionLanguage) => Promise<AudioTranscriptSegment[]>
  onRequestEmbedUrl?: (ctx: { view: EditorView; position: number; anchorRect: DOMRect }) => void
  /** Resolves a `block_embed`'s target against the workspace backend. Absent
   *  (e.g. no app context in a test/preview render) renders the fallback. */
  onResolveBlockRef?: (target: BlockRefTarget) => Promise<BlockRefResolution>
  /** Navigates to the note a `block_embed` points at. */
  onOpenBlockRefSource?: (noteId: string) => void
  /** Best-effort live re-resolve: subscribes to "note `noteId` was just saved"
   *  and returns an unsubscribe function. Only fires for whichever note is
   *  currently open in this editor (see `useWorkspaceEditorCore.ts`), so in
   *  practice it only benefits a `block_embed` referencing a block earlier in
   *  the SAME note. Cross-note staleness is resolved by the mount-time
   *  resolve that runs whenever the editor is torn down/rebuilt on note
   *  switch. Undefined when the host doesn't wire a save signal — the node
   *  view still resolves once on mount either way. */
  onSubscribeNoteSaved?: (noteId: string, callback: () => void) => () => void
  codeLanguages?: string[]
  t?: (key: string, params?: Record<string, unknown>) => string
}

export function resolveNodePosition(getPos: NodeViewPosition): number | undefined {
  if (typeof getPos !== 'function') return undefined
  return getPos()
}

export function escapeHtml(input: string): string {
  return input.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function getStringAttr(node: PMNode, key: string, fallback = ''): string {
  const value = node.attrs[key]
  return typeof value === 'string' ? value : fallback
}

export function getCodeHighlight(text: string, language: string | null): CodeHighlightResult {
  const normalized = language?.trim() ? language.trim() : null
  if (normalized && hljs.getLanguage(normalized)) {
    try {
      return { language: normalized, html: hljs.highlight(text, { language: normalized, ignoreIllegals: true }).value }
    } catch {
      return { language: normalized, html: escapeHtml(text) }
    }
  }
  if (normalized) {
    return { language: normalized, html: escapeHtml(text) }
  }
  try {
    const highlighted = hljs.highlightAuto(text)
    return { language: highlighted.language ?? null, html: highlighted.value }
  } catch {
    return { language: null, html: escapeHtml(text) }
  }
}

export function formatLanguageLabel(language: string | null): string {
  if (!language) return 'Auto'
  const normalized = language.trim().toLowerCase()
  if (!normalized) return 'Auto'
  if (normalized === 'typescript') return 'TypeScript'
  if (normalized === 'javascript') return 'JavaScript'
  if (normalized === 'markdown') return 'Markdown'
  return normalized.charAt(0).toUpperCase() + normalized.slice(1)
}

export function inferCodeFilename(language: string | null): string {
  const normalized = language?.trim().toLowerCase() ?? ''
  switch (normalized) {
    case 'typescript': return 'schema.ts'
    case 'javascript': return 'schema.js'
    case 'rust': return 'schema.rs'
    case 'python': return 'schema.py'
    case 'go': return 'schema.go'
    case 'json': return 'schema.json'
    case 'css': return 'schema.css'
    case 'html': return 'schema.html'
    case 'sql': return 'schema.sql'
    case 'markdown': return 'notes.md'
    default: return 'snippet.txt'
  }
}

export function renderHighlightedCodeLines(highlightedHtml: string, activeLineIndex: number | null): string {
  const lines = highlightedHtml.split('\n')
  return lines
    .map((line, index) => {
      const activeClass = activeLineIndex === index ? ' is-active' : ''
      const safeLine = line.length > 0 ? line : '&nbsp;'
      return `<div class="nv-code-line${activeClass}"><span class="nv-code-line-no">${index + 1}</span><span class="nv-code-line-content">${safeLine}</span></div>`
    })
    .join('')
}

export function createUpdateAttrs(
  view: EditorView,
  getPos: NodeViewPosition,
): (nextAttrs: Record<string, unknown>) => void {
  return (nextAttrs: Record<string, unknown>): void => {
    const position = resolveNodePosition(getPos)
    if (typeof position !== 'number') return
    view.dispatch(view.state.tr.setNodeMarkup(position, undefined, nextAttrs))
  }
}

export function createLazyRenderObserver(
  dom: HTMLElement,
  onVisible: () => void,
): { isInitiallyVisible: boolean; disconnect: () => void } {
  if (typeof IntersectionObserver === 'undefined') {
    return { isInitiallyVisible: true, disconnect: () => {} }
  }
  const rootMargin = '200px'
  let observer: IntersectionObserver | null = new IntersectionObserver((entries) => {
    if (!entries[0]?.isIntersecting) return
    observer?.disconnect()
    observer = null
    onVisible()
  }, { rootMargin })
  observer.observe(dom)
  queueMicrotask(() => {
    if (!observer) return
    if (!isElementWithinViewportMargin(dom, null, rootMargin)) return
    observer.disconnect()
    observer = null
    onVisible()
  })
  return {
    isInitiallyVisible: false,
    disconnect: () => {
      observer?.disconnect()
      observer = null
    },
  }
}

export function selectNodeAt(view: EditorView, position: number): void {
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, position)))
}

/**
 * Renders (or re-renders) a "three dots" overflow menu button into `container`.
 * Pass the previous widget back in to update it in place; returns the live
 * widget (null without a UI host) so the caller can destroy it.
 */
export function renderNodeOverflowMenu(
  ui: EditorUiHost | undefined,
  widget: MountedWidget<EditorPopupMenuProps> | null,
  container: HTMLElement,
  items: EditorMenuItem[],
  triggerClassName: string,
): MountedWidget<EditorPopupMenuProps> | null {
  if (!ui) return null
  const props: EditorPopupMenuProps = { items, placement: 'bottom-end', triggerClassName }
  if (widget) {
    widget.update(props)
    return widget
  }
  return ui.popupMenu(container, props)
}

export function addClickHandler(
  el: HTMLElement,
  onClick: (e: MouseEvent) => void,
): () => void {
  const onMouseDown = (e: MouseEvent) => e.preventDefault()
  el.addEventListener('mousedown', onMouseDown)
  el.addEventListener('click', onClick)
  return () => {
    el.removeEventListener('mousedown', onMouseDown)
    el.removeEventListener('click', onClick)
  }
}
