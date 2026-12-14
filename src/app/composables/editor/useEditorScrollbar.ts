import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import type { CSSProperties, Ref } from 'vue'
import { computeScrollbarMetrics, mapThumbDragToScrollTop, mapTrackClickToScrollTop } from '../../components/editor/scrollbarMetrics'

interface ScrollbarRefs {
  editorScrollEl: Ref<HTMLElement | null>
  scrollbarTrackEl: Ref<HTMLDivElement | null>
  scrollbarRootEl?: Ref<HTMLDivElement | null>
  scrollbarThumbEl?: Ref<HTMLDivElement | null>
  editorWrapEl: Ref<HTMLDivElement | null>
  supportsHover: Ref<boolean>
  getCover: () => string | null | undefined
}

// Pushes scrollbar below the cover image when it's visible in the viewport.
// Cover occupies doc-body padding-top (20px) + cover height (200px) = 220px from scroll origin.
const COVER_BOTTOM_IN_DOC = 220

export function useEditorScrollbar(refs: ScrollbarRefs) {
  const scrollbarVisible = ref(false)
  const scrollbarScrollable = ref(false)
  const scrollbarDragging = ref(false)
  // Keep geometry non-reactive so 60-120fps scroll frames only mutate DOM styles
  // directly on the thumb/root elements without re-rendering WorkspaceEditorPane.
  let thumbHeight = 0
  let thumbOffset = 0
  let lastThumbHeightCss = ''
  let lastThumbTransformCss = ''
  let lastRootTopCss = ''

  let hideScrollbarTimer: number | null = null
  let dragStartClientY = 0
  let dragStartThumbOffset = 0

  function syncScrollbarDomStyles(scrollTop: number) {
    const thumbEl = refs.scrollbarThumbEl?.value
    if (thumbEl) {
      const nextHeightCss = `${thumbHeight}px`
      if (nextHeightCss !== lastThumbHeightCss) {
        lastThumbHeightCss = nextHeightCss
        thumbEl.style.height = nextHeightCss
      }
      const nextTransformCss = `translateY(${thumbOffset}px)`
      if (nextTransformCss !== lastThumbTransformCss) {
        lastThumbTransformCss = nextTransformCss
        thumbEl.style.transform = nextTransformCss
      }
    }
    const rootEl = refs.scrollbarRootEl?.value
    if (rootEl) {
      let nextTopCss = ''
      if (refs.getCover()) {
        const coverBottomInViewport = COVER_BOTTOM_IN_DOC - scrollTop
        if (coverBottomInViewport > 8) {
          nextTopCss = `${coverBottomInViewport}px`
        }
      }
      if (nextTopCss !== lastRootTopCss) {
        lastRootTopCss = nextTopCss
        rootEl.style.top = nextTopCss
      }
    }
  }

  function clearScrollbarHideTimer() {
    if (hideScrollbarTimer === null) return
    window.clearTimeout(hideScrollbarTimer)
    hideScrollbarTimer = null
  }

  function getScrollbarTrackHeight(scrollEl: HTMLElement): number {
    const trackHeight = refs.scrollbarTrackEl.value?.clientHeight ?? 0
    return trackHeight > 0 ? trackHeight : Math.max(0, scrollEl.clientHeight - 28)
  }

  function updateScrollbarMetrics() {
    const scrollEl = refs.editorScrollEl.value
    if (!scrollEl) {
      scrollbarScrollable.value = false
      thumbHeight = 0
      thumbOffset = 0
      syncScrollbarDomStyles(0)
      return
    }
    const metrics = computeScrollbarMetrics({ scrollTop: scrollEl.scrollTop, scrollHeight: scrollEl.scrollHeight, clientHeight: scrollEl.clientHeight, trackHeight: getScrollbarTrackHeight(scrollEl) })
    scrollbarScrollable.value = metrics.isScrollable
    thumbHeight = metrics.thumbHeight
    thumbOffset = metrics.thumbOffset
    syncScrollbarDomStyles(scrollEl.scrollTop)
    if (!metrics.isScrollable) { scrollbarVisible.value = false; scrollbarDragging.value = false; clearScrollbarHideTimer() }
  }

  function shouldKeepScrollbarVisible() {
    if (!refs.supportsHover.value) return false
    if (scrollbarDragging.value) return true
    return refs.editorWrapEl.value?.matches(':hover') ?? false
  }

  function showScrollbar() {
    if (!refs.supportsHover.value || !scrollbarScrollable.value) return
    clearScrollbarHideTimer()
    scrollbarVisible.value = true
  }

  function scheduleScrollbarHide() {
    clearScrollbarHideTimer()
    if (!scrollbarScrollable.value || scrollbarDragging.value) return
    hideScrollbarTimer = window.setTimeout(() => {
      hideScrollbarTimer = null
      if (shouldKeepScrollbarVisible()) return
      scrollbarVisible.value = false
    }, 700)
  }

  async function refreshScrollbarMetrics() {
    await nextTick()
    updateScrollbarMetrics()
  }

  function onEditorMouseEnter() { if (!refs.supportsHover.value) return; updateScrollbarMetrics(); showScrollbar() }
  function onEditorMouseLeave() { if (!refs.supportsHover.value || scrollbarDragging.value) return; clearScrollbarHideTimer(); scrollbarVisible.value = false }
  function onEditorScroll() { updateScrollbarMetrics(); showScrollbar(); scheduleScrollbarHide() }

  function onScrollbarTrackMouseDown(event: MouseEvent) {
    if (event.button !== 0) return
    const scrollEl = refs.editorScrollEl.value; if (!scrollEl) return
    event.preventDefault(); updateScrollbarMetrics()
    const trackRect = refs.scrollbarTrackEl.value?.getBoundingClientRect()
    const clickOffsetY = trackRect ? event.clientY - trackRect.top : event.offsetY
    scrollEl.scrollTop = mapTrackClickToScrollTop({ clickOffsetY, trackHeight: getScrollbarTrackHeight(scrollEl), scrollHeight: scrollEl.scrollHeight, clientHeight: scrollEl.clientHeight })
    updateScrollbarMetrics(); showScrollbar(); scheduleScrollbarHide()
  }

  function onScrollbarThumbMouseDown(event: MouseEvent) {
    if (event.button !== 0) return
    event.preventDefault(); event.stopPropagation()
    updateScrollbarMetrics(); showScrollbar(); clearScrollbarHideTimer()
    scrollbarDragging.value = true; dragStartClientY = event.clientY; dragStartThumbOffset = thumbOffset
  }

  function onDocumentMouseMove(event: MouseEvent) {
    if (!scrollbarDragging.value) return
    const scrollEl = refs.editorScrollEl.value; if (!scrollEl) return
    scrollEl.scrollTop = mapThumbDragToScrollTop({ pointerDeltaY: event.clientY - dragStartClientY, startThumbOffset: dragStartThumbOffset, trackHeight: getScrollbarTrackHeight(scrollEl), thumbHeight, scrollHeight: scrollEl.scrollHeight, clientHeight: scrollEl.clientHeight })
    updateScrollbarMetrics(); scrollbarVisible.value = true
  }

  function onDocumentMouseUp() {
    if (!scrollbarDragging.value) return
    scrollbarDragging.value = false; updateScrollbarMetrics()
    if (shouldKeepScrollbarVisible()) { showScrollbar(); return }
    scheduleScrollbarHide()
  }

  onMounted(() => {
    document.addEventListener('mousemove', onDocumentMouseMove)
    document.addEventListener('mouseup', onDocumentMouseUp)
    window.addEventListener('resize', updateScrollbarMetrics)
    void refreshScrollbarMetrics()
  })

  onBeforeUnmount(() => {
    document.removeEventListener('mousemove', onDocumentMouseMove)
    document.removeEventListener('mouseup', onDocumentMouseUp)
    window.removeEventListener('resize', updateScrollbarMetrics)
    clearScrollbarHideTimer()
  })

  const scrollbarInteractivityStyle = computed<CSSProperties>(() => ({
    pointerEvents: scrollbarVisible.value || scrollbarDragging.value ? 'auto' : 'none',
  }))

  return {
    scrollbarVisible, scrollbarScrollable, scrollbarDragging,
    scrollbarInteractivityStyle,
    updateScrollbarMetrics, refreshScrollbarMetrics,
    onEditorMouseEnter, onEditorMouseLeave, onEditorScroll,
    onScrollbarTrackMouseDown, onScrollbarThumbMouseDown,
  }
}
