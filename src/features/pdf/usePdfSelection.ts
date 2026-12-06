import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import {
  findOverlappingAnnotations,
  getRectsBoundingBox,
  hitTestAnnotationsAtPoint,
  mergeHighlightRects,
} from './pdfHighlightGeometry'
import type { PdfAnnotation, PdfHighlightColor, PdfHighlightRect } from '../../types/pdf'

export interface PdfSelectionState {
  visible: boolean
  x: number
  y: number
  page: number
  quote: string
  rects: PdfHighlightRect[]
  overlappingIds: string[]
  editingAnnotationId: string | null
  highlightedColor: PdfHighlightColor | string | null
}

export interface UsePdfSelectionOptions {
  scrollContainerRef: Ref<HTMLElement | null>
  annotationsByPage: ComputedRef<Map<number, PdfAnnotation[]>>
  activeAnnotationId: Ref<string | null>
}

interface ExtractedPageSelection {
  page: number
  pageEl: HTMLElement
  pageRect: DOMRect
  quote: string
  rects: PdfHighlightRect[]
  range: Range
}

function resolvePageElement(node: Node | null): HTMLElement | null {
  if (!node) return null
  const anchorEl = node instanceof Element ? node : node.parentElement
  return anchorEl?.closest<HTMLElement>('[data-pdf-page]') ?? null
}

function computeToolbarCoords(boxLeft: number, boxTop: number, boxWidth: number) {
  return {
    x: Math.max(16, Math.min(window.innerWidth - 360, boxLeft + boxWidth / 2 - 150)),
    y: Math.max(56, boxTop - 48),
  }
}

function projectRectsToToolbarCoords(
  rects: PdfHighlightRect[],
  pageRect: DOMRect,
  fallback: { left: number; top: number; width: number },
) {
  const bbox = getRectsBoundingBox(rects)
  const boxLeft = bbox ? pageRect.left + bbox.x * pageRect.width : fallback.left
  const boxTop = bbox ? pageRect.top + bbox.y * pageRect.height : fallback.top
  const boxWidth = bbox ? bbox.width * pageRect.width : fallback.width
  return computeToolbarCoords(boxLeft, boxTop, boxWidth)
}

export function usePdfSelection(options: UsePdfSelectionOptions) {
  const selectionState = ref<PdfSelectionState>({
    visible: false,
    x: 0,
    y: 0,
    page: 1,
    quote: '',
    rects: [],
    overlappingIds: [],
    editingAnnotationId: null,
    highlightedColor: null,
  })

  const liveSelection = ref<{ page: number; rects: PdfHighlightRect[] } | null>(null)
  let selectionRafId: number | null = null
  let mouseUpTimer: ReturnType<typeof setTimeout> | null = null

  function clearSelectionToolbar() {
    selectionState.value.visible = false
    selectionState.value.overlappingIds = []
    selectionState.value.editingAnnotationId = null
    selectionState.value.highlightedColor = null
    liveSelection.value = null
  }

  function extractSelectionOnPage(): ExtractedPageSelection | null {
    const sel = window.getSelection()
    const container = options.scrollContainerRef.value
    if (!sel || sel.isCollapsed || !container || sel.rangeCount === 0) return null

    const quote = sel.toString().trim()
    if (!quote) return null

    const range = sel.getRangeAt(0)
    const pageEl = resolvePageElement(range.commonAncestorContainer)
    if (!pageEl || !container.contains(pageEl)) return null

    const page = Number.parseInt(pageEl.dataset.pdfPage ?? '1', 10) || 1
    const pageRect = pageEl.getBoundingClientRect()
    if (pageRect.width <= 0 || pageRect.height <= 0) return null

    const allRects = Array.from(range.getClientRects()).filter(r => r.width > 1 && r.height > 1)
    const lineRects = allRects.filter(r => r.height < pageRect.height * 0.5)
    const clientRects = lineRects.length > 0 ? lineRects : allRects
    const rawRects: PdfHighlightRect[] = clientRects.map(r => ({
      x: Math.max(0, Math.min(1, (r.left - pageRect.left) / pageRect.width)),
      y: Math.max(0, Math.min(1, (r.top - pageRect.top) / pageRect.height)),
      width: Math.max(0.002, Math.min(1, r.width / pageRect.width)),
      height: Math.max(0.002, Math.min(1, r.height / pageRect.height)),
    }))
    const rects = mergeHighlightRects(rawRects)
    if (rects.length === 0) return null

    return { page, pageEl, pageRect, quote, rects, range }
  }

  function captureTextSelection() {
    const extracted = extractSelectionOnPage()
    if (!extracted) {
      clearSelectionToolbar()
      return
    }

    const { page: pageNumber, pageRect, quote: text, rects, range } = extracted
    liveSelection.value = { page: pageNumber, rects }

    const overlaps = findOverlappingAnnotations(options.annotationsByPage.value.get(pageNumber) ?? [], rects)
    const overlappingIds = overlaps.map(o => o.annotation.id)
    const highlightedColor =
      overlaps.length > 0 && overlaps.every(o => o.annotation.color === overlaps[0].annotation.color)
        ? overlaps[0].annotation.color
        : null

    const rangeBox = range.getBoundingClientRect()
    const { x, y } = projectRectsToToolbarCoords(rects, pageRect, {
      left: rangeBox.left,
      top: rangeBox.top,
      width: rangeBox.width,
    })

    selectionState.value = {
      visible: true,
      x,
      y,
      page: pageNumber,
      quote: text,
      rects,
      overlappingIds,
      editingAnnotationId: null,
      highlightedColor,
    }
  }

  function onDocumentMouseUp(event: MouseEvent) {
    if (
      event.target instanceof Element
      && (event.target.closest('.pdf-selection-toolbar') || event.target.closest('.nv-select__menu'))
    ) {
      return
    }
    const targetEl = event.target instanceof Element ? event.target : null
    const clientX = event.clientX
    const clientY = event.clientY
    if (mouseUpTimer !== null) {
      clearTimeout(mouseUpTimer)
    }
    mouseUpTimer = setTimeout(() => {
      mouseUpTimer = null
      const sel = window.getSelection()
      const container = options.scrollContainerRef.value
      if (sel && !sel.isCollapsed && sel.rangeCount > 0 && sel.toString().trim()) {
        const range = sel.getRangeAt(0)
        const selPageEl = resolvePageElement(range.commonAncestorContainer)
        if (container && selPageEl && container.contains(selPageEl)) {
          captureTextSelection()
          return
        }
      }

      const pageEl = targetEl?.closest<HTMLElement>('[data-pdf-page]') ?? null
      if (container && pageEl && container.contains(pageEl)) {
        const pageNumber = Number.parseInt(pageEl.dataset.pdfPage ?? '1', 10) || 1
        const pageRect = pageEl.getBoundingClientRect()
        if (pageRect.width > 0 && pageRect.height > 0) {
          const relX = (clientX - pageRect.left) / pageRect.width
          const relY = (clientY - pageRect.top) / pageRect.height
          const hits = hitTestAnnotationsAtPoint(options.annotationsByPage.value.get(pageNumber) ?? [], relX, relY)
          if (hits.length > 0) {
            const primary = hits[0]
            options.activeAnnotationId.value = primary.id
            const { x, y } = projectRectsToToolbarCoords(primary.rects, pageRect, {
              left: clientX,
              top: clientY,
              width: 0,
            })
            selectionState.value = {
              visible: true,
              x,
              y,
              page: primary.page,
              quote: primary.quote,
              rects: primary.rects,
              overlappingIds: hits.map(h => h.id),
              editingAnnotationId: primary.id,
              highlightedColor: primary.color,
            }
            return
          }
        }
        options.activeAnnotationId.value = null
        clearSelectionToolbar()
        return
      }

      if (container && targetEl && container.contains(targetEl)) {
        options.activeAnnotationId.value = null
      }
      clearSelectionToolbar()
    }, 0)
  }

  function syncLiveSelection() {
    selectionRafId = null
    const extracted = extractSelectionOnPage()
    if (extracted) {
      liveSelection.value = { page: extracted.page, rects: extracted.rects }
      return
    }
    if (!selectionState.value.visible) {
      liveSelection.value = null
    }
  }

  function onDocumentSelectionChange() {
    if (selectionRafId !== null) return
    selectionRafId = requestAnimationFrame(syncLiveSelection)
  }

  onMounted(() => {
    document.addEventListener('mouseup', onDocumentMouseUp)
    document.addEventListener('selectionchange', onDocumentSelectionChange)
  })

  onBeforeUnmount(() => {
    if (mouseUpTimer !== null) {
      clearTimeout(mouseUpTimer)
      mouseUpTimer = null
    }
    if (selectionRafId !== null) {
      cancelAnimationFrame(selectionRafId)
      selectionRafId = null
    }
    document.removeEventListener('mouseup', onDocumentMouseUp)
    document.removeEventListener('selectionchange', onDocumentSelectionChange)
  })

  return {
    selectionState,
    liveSelection,
    clearSelectionToolbar,
  }
}
