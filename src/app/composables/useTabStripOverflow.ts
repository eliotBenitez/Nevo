import { onBeforeUnmount, ref, watch, type Ref } from 'vue'

export function useTabStripOverflow(stripRef: Ref<HTMLElement | null>) {
  const hasOverflow = ref(false)
  const canScrollLeft = ref(false)
  const canScrollRight = ref(false)

  function updateOverflow() {
    const el = stripRef.value
    if (!el) {
      hasOverflow.value = false
      canScrollLeft.value = false
      canScrollRight.value = false
      return
    }
    const { scrollLeft, scrollWidth, clientWidth } = el
    hasOverflow.value = scrollWidth > clientWidth + 1
    canScrollLeft.value = scrollLeft > 1
    canScrollRight.value = scrollLeft + clientWidth < scrollWidth - 1
  }

  function onStripWheel(event: WheelEvent) {
    const el = stripRef.value
    if (!el || !hasOverflow.value || event.ctrlKey) return
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
    event.preventDefault()
    el.scrollLeft += event.deltaY
    updateOverflow()
  }

  function scrollTabIntoView(tabId: string | null) {
    const el = stripRef.value
    if (!el || !tabId) return
    const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(tabId)
      : tabId.replace(/["\\]/g, '\\$&')
    const target = el.querySelector<HTMLElement>(`[data-tab-id="${escaped}"]`)
    if (!target) return
    const reducedMotion =
      (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
      || Boolean(el.closest('.workspace-root--reduced-motion'))
    target.scrollIntoView?.({
      block: 'nearest',
      inline: 'nearest',
      behavior: reducedMotion ? 'auto' : 'smooth',
    })
  }

  let resizeObserver: ResizeObserver | null = null

  function cleanup(el: HTMLElement | null) {
    el?.removeEventListener('scroll', updateOverflow)
    resizeObserver?.disconnect()
    resizeObserver = null
  }

  watch(stripRef, (el, prevEl) => {
    cleanup(prevEl ?? null)
    if (!el) {
      updateOverflow()
      return
    }
    el.addEventListener('scroll', updateOverflow, { passive: true })
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => updateOverflow())
      resizeObserver.observe(el)
    }
    updateOverflow()
  }, { immediate: true })

  onBeforeUnmount(() => {
    cleanup(stripRef.value)
  })

  return {
    hasOverflow,
    canScrollLeft,
    canScrollRight,
    updateOverflow,
    onStripWheel,
    scrollTabIntoView,
  }
}
