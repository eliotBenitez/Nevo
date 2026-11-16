import { nextTick, onBeforeUnmount, onMounted, reactive } from 'vue'
import { NodeSelection } from 'prosemirror-state'
import type { Node as PMNode } from 'prosemirror-model'
import { acceptDateSuggestion, getDateSuggestState, normalizeDateSuggestIndex } from '../../../editor-core'
import type { DateMentionSuggestion } from '../../../editor-core/utils/dateMention'
import type { EditorCore } from './useEditorCore'
import type { OverlayPosition } from './useEditorOverlays'
import { getEditorOverlayBoundaryRect, placeEditorPopoverNearAnchor, type ClampOverlayPosition } from './editorPopoverPosition'

export interface DateSuggestOverlayState {
  open: boolean
  activeIndex: number
  suggestions: DateMentionSuggestion[]
  position: OverlayPosition
}

export interface DatePopoverState {
  open: boolean
  nodePos: number | null
  date: string | null
  position: OverlayPosition
}

const DATE_NODE = 'date_mention'

/** Owns the `@` suggestion list and the chip calendar popover; edits go through live EditorView transactions. */
export function useDateMentionEditor(
  core: EditorCore,
  refs: { getSuggestEl: () => HTMLElement | null; getPopoverEl: () => HTMLElement | null },
  clampOverlayPosition: ClampOverlayPosition,
) {
  const suggest = reactive<DateSuggestOverlayState>({
    open: false,
    activeIndex: 0,
    suggestions: [],
    position: { top: 0, left: 0 },
  })

  const popover = reactive<DatePopoverState>({
    open: false,
    nodePos: null,
    date: null,
    position: { top: 0, left: 0 },
  })
  // The chip the popover edits; an edit that replaces or moves it invalidates nodePos.
  let popoverNode: PMNode | null = null

  function popoverChipIsCurrent(): boolean {
    const pos = popover.nodePos
    return typeof pos === 'number' && !!popoverNode && core.editorView?.state.doc.nodeAt(pos) === popoverNode
  }

  function updateSuggest() {
    if (popover.open && !popoverChipIsCurrent()) closePopover()
    const view = core.editorView
    const state = view ? getDateSuggestState(view.state) : null
    if (!view || !state?.open || !state.range) {
      suggest.open = false
      return
    }

    const anchor = view.coordsAtPos(state.range.from)
    suggest.open = true
    suggest.suggestions = state.suggestions
    suggest.activeIndex = normalizeDateSuggestIndex(state.activeIndex, state.suggestions.length)
    suggest.position = { top: anchor.bottom + 10, left: anchor.left }

    nextTick(() => {
      const el = refs.getSuggestEl()
      if (!suggest.open || !el) return
      const next = clampOverlayPosition(suggest.position, el)
      if (next.top !== suggest.position.top || next.left !== suggest.position.left) suggest.position = next
    })
  }

  function pickSuggestion(index: number) {
    const view = core.editorView
    if (!view) return
    acceptDateSuggestion(view, index)
    view.focus()
    updateSuggest()
  }

  function getNodeRect(pos: number): DOMRect | null {
    const view = core.editorView
    if (!view) return null
    const dom = view.nodeDOM(pos)
    if (dom instanceof HTMLElement) return dom.getBoundingClientRect()
    const coords = view.coordsAtPos(pos)
    return new DOMRect(coords.left, coords.top, Math.max(coords.right - coords.left, 1), Math.max(coords.bottom - coords.top, 1))
  }

  function repositionPopover(anchorRect?: DOMRect) {
    if (!popover.open || typeof popover.nodePos !== 'number') return
    const el = refs.getPopoverEl()
    const rect = anchorRect ?? getNodeRect(popover.nodePos)
    if (!el || !rect) return
    popover.position = placeEditorPopoverNearAnchor(el, rect, clampOverlayPosition, getEditorOverlayBoundaryRect(core))
  }

  function openPopoverForNode(pos: number, anchorRect?: DOMRect) {
    const node = core.editorView?.state.doc.nodeAt(pos)
    if (!node || node.type.name !== DATE_NODE) return
    const rect = anchorRect ?? getNodeRect(pos)
    if (!rect) return

    popover.open = true
    popover.nodePos = pos
    popoverNode = node
    popover.date = typeof node.attrs.date === 'string' ? node.attrs.date : null
    popover.position = { top: rect.bottom + 12, left: rect.left + rect.width / 2 }
    nextTick(() => repositionPopover(rect))
  }

  function openSelectedPopover(): boolean {
    const selection = core.editorView?.state.selection
    if (!(selection instanceof NodeSelection) || selection.node.type.name !== DATE_NODE) return false
    openPopoverForNode(selection.from)
    return true
  }

  function closePopover() {
    popover.open = false
    popover.nodePos = null
    popoverNode = null
  }

  function dismissPopover() {
    closePopover()
    core.editorView?.focus()
  }

  function applyDate(iso: string) {
    const view = core.editorView
    const pos = popover.nodePos
    if (!view || typeof pos !== 'number' || !core.coreCommands) return
    if (!popoverChipIsCurrent()) return dismissPopover()
    if (view.state.doc.nodeAt(pos)?.attrs.date !== iso) {
      core.coreCommands.updateDateMention(pos, iso)(view.state, view.dispatch.bind(view))
    }
    dismissPopover()
  }

  function removeDate() {
    const view = core.editorView
    const pos = popover.nodePos
    if (!view || typeof pos !== 'number' || !core.coreCommands) return
    if (!popoverChipIsCurrent()) return dismissPopover()
    core.coreCommands.removeDateMention(pos)(view.state, view.dispatch.bind(view))
    dismissPopover()
  }

  function closeAll() {
    suggest.open = false
    closePopover()
  }

  function onDocumentPointerDown(event: PointerEvent) {
    if (!popover.open) return
    const target = event.target
    if (!(target instanceof Element)) return
    if (refs.getPopoverEl()?.contains(target) || target.closest('.nv-date-chip')) return
    closePopover()
  }

  onMounted(() => document.addEventListener('pointerdown', onDocumentPointerDown, true))
  onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocumentPointerDown, true))

  return {
    suggest,
    popover,
    updateSuggest,
    pickSuggestion,
    openPopoverForNode,
    openSelectedPopover,
    closePopover,
    dismissPopover,
    applyDate,
    removeDate,
    repositionPopover,
    closeAll,
  }
}
