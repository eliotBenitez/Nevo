import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import type { BlockLayoutAnchor } from '../../../tauri/commands'
import type { ProofMark } from '../../../core/proof/types'

interface PageCardItem {
  id: string
  page: number
  pageTop: number
  pageHeight: number
  rawTop: number
  height: number
}

export function fitProofCardsWithinPages(items: PageCardItem[], minGap = 4, inset = 12) {
  const grouped = new Map<number, PageCardItem[]>()
  for (const item of items) grouped.set(item.page, [...(grouped.get(item.page) ?? []), item])

  const positions = new Map<string, number>()
  const maxHeights = new Map<string, number>()
  for (const pageItems of grouped.values()) {
    const pageTop = pageItems[0]!.pageTop
    const sorted = [...pageItems].sort((a, b) => a.rawTop - b.rawTop)
    const pageHeight = Math.min(...pageItems.map(item => item.pageHeight))
    const gap = sorted.length > 1 ? minGap : 0
    const availableHeight = Math.max(0, pageHeight - inset * 2)
    const naturalHeight = sorted.reduce((sum, item) => sum + Math.max(0, item.height), 0)
    const crowded = naturalHeight + gap * (sorted.length - 1) > availableHeight
    const cardHeightCap = crowded
      ? Math.max(0, (availableHeight - gap * (sorted.length - 1)) / sorted.length)
      : Infinity
    let nextTop = 0
    const placed = sorted.map(item => {
      const top = Math.max(nextTop, Math.max(0, item.rawTop))
      const height = Math.min(Math.max(0, item.height), cardHeightCap)
      nextTop = top + height + gap
      return { item, top, height }
    })
    const last = placed.at(-1)
    const overflow = last ? last.top + last.height + inset - pageHeight : 0
    const closeAnchors = sorted.length > 1
      && sorted.at(-1)!.rawTop - sorted[0]!.rawTop <= pageHeight * 0.22
    const clusterShift = closeAnchors ? (nextTop - gap) / 2 : 0
    const requestedShift = Math.max(Math.max(0, overflow), clusterShift)
    const shift = Math.min(requestedShift, Math.max(0, placed[0]?.top ?? 0))
    for (const { item, top, height } of placed) {
      positions.set(item.id, pageTop + Math.max(0, top - shift))
      if (height < item.height) maxHeights.set(item.id, height)
    }
  }
  return { positions, maxHeights }
}

export function useProofCardLayout(
  marks: Ref<ProofMark[]>,
  anchors: Ref<BlockLayoutAnchor[]>,
  sheets: Ref<HTMLElement | null>,
  cards: Ref<HTMLElement | null>,
) {
  const revision = ref(0)
  let observer: ResizeObserver | null = null
  let refreshFrame: number | null = null
  function scheduleRefresh() {
    if (refreshFrame !== null || typeof requestAnimationFrame === 'undefined') return
    refreshFrame = requestAnimationFrame(() => {
      refreshFrame = null
      revision.value += 1
    })
  }
  const layout = computed(() => {
    void revision.value
    const sheetRoot = sheets.value
    const cardRoot = cards.value
    const heights = new Map<string, number>()
    for (const card of cardRoot?.querySelectorAll<HTMLElement>('[data-proof-card]') ?? []) {
      heights.set(card.dataset.proofCard ?? '', card.scrollHeight)
    }
    const pageMetrics = new Map<number, { top: number; width: number; height: number }>()
    const rootRect = sheetRoot?.getBoundingClientRect()
    for (const sheet of sheetRoot?.querySelectorAll<HTMLElement>('[data-proof-page]') ?? []) {
      const rect = sheet.getBoundingClientRect()
      pageMetrics.set(Number(sheet.dataset.proofPage), {
        top: rootRect ? rect.top - rootRect.top : 0,
        width: rect.width,
        height: rect.height,
      })
    }
    const items = marks.value.map(mark => {
      const anchor = anchors.value.find(item => item.blockId === mark.blockId)
      const page = anchor ? pageMetrics.get(anchor.page) : undefined
      const rawTop = anchor && page ? anchor.yPt * page.width / 595.28 : 0
      return {
        id: mark.id,
        page: anchor?.page ?? 1,
        pageTop: page?.top ?? 0,
        pageHeight: page?.height ?? 760,
        rawTop,
        height: heights.get(mark.id) ?? 96,
      }
    })
    return fitProofCardsWithinPages(items)
  })
  const positions = computed(() => layout.value.positions)
  const maxHeights = computed(() => layout.value.maxHeights)
  const contentHeight = computed(() => {
    const ends = marks.value.map(mark => (positions.value.get(mark.id) ?? 0)
      + (cards.value?.querySelector<HTMLElement>(`[data-proof-card="${CSS.escape(mark.id)}"]`)?.offsetHeight ?? 96))
    return Math.max(0, ...ends)
  })
  function observe() {
    observer?.disconnect()
    if (typeof ResizeObserver === 'undefined') return
    observer = new ResizeObserver(scheduleRefresh)
    if (sheets.value) observer.observe(sheets.value)
    if (cards.value) observer.observe(cards.value)
    sheets.value?.querySelectorAll<HTMLElement>('[data-proof-page]').forEach(el => observer?.observe(el))
    cards.value?.querySelectorAll<HTMLElement>('[data-proof-card]').forEach(el => observer?.observe(el))
  }
  onMounted(observe)
  watch([sheets, cards, marks, anchors], observe, { deep: true, flush: 'post' })
  onBeforeUnmount(() => {
    observer?.disconnect()
    if (refreshFrame !== null && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(refreshFrame)
  })
  function cardStyle(id: string) {
    const maxHeight = maxHeights.value.get(id)
    return {
      top: `${positions.value.get(id) ?? 0}px`,
      ...(maxHeight === undefined ? {} : { maxHeight: `${maxHeight}px`, overflowY: 'auto' as const }),
    }
  }
  return { positions, contentHeight, cardStyle, refresh: scheduleRefresh }
}
