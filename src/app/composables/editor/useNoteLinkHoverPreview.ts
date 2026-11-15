import { reactive } from 'vue'
import { sanitizeEmbedHtml } from '../../../editor-core/node-views/note-embed'

export type NoteLinkPreviewStatus = 'loading' | 'ready' | 'empty' | 'error'

export interface NoteLinkPreviewState {
  open: boolean
  noteId: string | null
  title: string
  icon: string
  html: string
  status: NoteLinkPreviewStatus
  /** Fixed-position anchor; `bottom` is used instead of `top` when the card flips above the link. */
  position: { left: number; top?: number; bottom?: number }
}

export interface NoteLinkHoverPreviewOptions {
  /** Title/icon for a known note id; null for ids that no longer exist (no card is shown).
   *  `updatedAt` keys the preview cache, so a saved edit is never shown stale. */
  getNoteMeta: (noteId: string) => { title: string; icon: string; updatedAt?: string } | null
  loadHtml: (noteId: string) => Promise<string>
  onOpenNote: (noteId: string) => void
  /** Defaults to `(hover: hover)`; touch-only pointers never see the card. */
  canHover?: () => boolean
}

export const NOTE_LINK_PREVIEW_OPEN_DELAY_MS = 400
export const NOTE_LINK_PREVIEW_CLOSE_DELAY_MS = 150
export const NOTE_LINK_PREVIEW_CARD_WIDTH = 320
const CARD_MAX_HEIGHT = 300
const VIEWPORT_MARGIN = 12
const ANCHOR_GAP = 8

function closestInternalNoteLink(target: EventTarget | null): HTMLAnchorElement | null {
  if (!(target instanceof Node)) return null
  const element = target instanceof Element ? target : target.parentElement
  return element?.closest('a[data-note-id]') ?? null
}

function hasVisibleContent(html: string): boolean {
  const template = document.createElement('template')
  template.innerHTML = html
  return template.content.textContent?.trim() !== '' || template.content.querySelector('img, video, audio, svg, table, hr') !== null
}

function defaultCanHover(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover)').matches
}

export function useNoteLinkHoverPreview(options: NoteLinkHoverPreviewOptions) {
  const state = reactive<NoteLinkPreviewState>({
    open: false,
    noteId: null,
    title: '',
    icon: '',
    html: '',
    status: 'loading',
    position: { left: 0, top: 0 },
  })

  const cache = new Map<string, { html: string; updatedAt: string | undefined }>()
  let rootEl: HTMLElement | null = null
  let openTimer: ReturnType<typeof setTimeout> | null = null
  let closeTimer: ReturnType<typeof setTimeout> | null = null
  let hoveredLink: HTMLAnchorElement | null = null
  let requestToken = 0

  function clearOpenTimer() {
    if (openTimer) clearTimeout(openTimer)
    openTimer = null
  }

  function cancelClose() {
    if (closeTimer) clearTimeout(closeTimer)
    closeTimer = null
  }

  function close() {
    clearOpenTimer()
    cancelClose()
    hoveredLink = null
    // Invalidates any in-flight load so a late response cannot reopen or overwrite the card.
    requestToken += 1
    state.open = false
    state.noteId = null
  }

  function scheduleClose() {
    clearOpenTimer()
    cancelClose()
    closeTimer = setTimeout(close, NOTE_LINK_PREVIEW_CLOSE_DELAY_MS)
  }

  function applyHtml(html: string) {
    const clean = sanitizeEmbedHtml(html)
    state.html = clean
    state.status = hasVisibleContent(clean) ? 'ready' : 'empty'
  }

  function positionFor(link: HTMLElement): NoteLinkPreviewState['position'] {
    const rect = link.getBoundingClientRect()
    const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.left, window.innerWidth - NOTE_LINK_PREVIEW_CARD_WIDTH - VIEWPORT_MARGIN))
    if (rect.bottom + ANCHOR_GAP + CARD_MAX_HEIGHT > window.innerHeight && rect.top > CARD_MAX_HEIGHT) {
      return { left, bottom: window.innerHeight - rect.top + ANCHOR_GAP }
    }
    return { left, top: rect.bottom + ANCHOR_GAP }
  }

  function show(link: HTMLAnchorElement, noteId: string) {
    const meta = options.getNoteMeta(noteId)
    if (!meta) return

    const token = ++requestToken
    state.open = true
    state.noteId = noteId
    state.title = meta.title
    state.icon = meta.icon
    state.position = positionFor(link)

    const cached = cache.get(noteId)
    if (cached && meta.updatedAt !== undefined && cached.updatedAt === meta.updatedAt) {
      applyHtml(cached.html)
      return
    }

    state.html = ''
    state.status = 'loading'
    options.loadHtml(noteId).then((html) => {
      if (token !== requestToken) return
      cache.set(noteId, { html, updatedAt: meta.updatedAt })
      applyHtml(html)
    }).catch(() => {
      if (token !== requestToken) return
      state.html = ''
      state.status = 'error'
    })
  }

  function onMouseOver(event: MouseEvent) {
    const link = closestInternalNoteLink(event.target)
    if (!link) return
    const noteId = link.getAttribute('data-note-id')?.trim()
    if (!noteId || !(options.canHover ?? defaultCanHover)()) return

    cancelClose()
    if (link === hoveredLink) return
    hoveredLink = link
    clearOpenTimer()
    // An already-open card for another link is swapped after the usual delay, not instantly.
    openTimer = setTimeout(() => {
      openTimer = null
      show(link, noteId)
    }, NOTE_LINK_PREVIEW_OPEN_DELAY_MS)
  }

  function onMouseOut(event: MouseEvent) {
    const link = closestInternalNoteLink(event.target)
    if (!link) return
    const related = event.relatedTarget
    if (related instanceof Node && link.contains(related)) return
    hoveredLink = null
    scheduleClose()
  }

  function onDocumentKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && (state.open || openTimer)) close()
  }

  function onScroll(event: Event) {
    if (!state.open && !openTimer) return
    if (event.target instanceof Element && event.target.closest('.note-link-hover-card')) return
    close()
  }

  function mount(element: HTMLElement | null) {
    if (rootEl === element) return
    unmount()
    if (!element) return
    rootEl = element
    rootEl.addEventListener('mouseover', onMouseOver)
    rootEl.addEventListener('mouseout', onMouseOut)
    rootEl.addEventListener('mousedown', close)
    document.addEventListener('keydown', onDocumentKeyDown, true)
    window.addEventListener('scroll', onScroll, true)
  }

  function unmount() {
    if (!rootEl) return
    rootEl.removeEventListener('mouseover', onMouseOver)
    rootEl.removeEventListener('mouseout', onMouseOut)
    rootEl.removeEventListener('mousedown', close)
    document.removeEventListener('keydown', onDocumentKeyDown, true)
    window.removeEventListener('scroll', onScroll, true)
    rootEl = null
    close()
    cache.clear()
  }

  function openNote() {
    const noteId = state.noteId
    close()
    if (noteId) options.onOpenNote(noteId)
  }

  return { state, mount, unmount, close, cancelClose, scheduleClose, openNote }
}
