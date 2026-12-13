import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { layoutMarginCards } from '../../../core/proof/diff'
import type { BlockLayoutAnchor } from '../../../tauri/commands'
import type { ProofMark } from '../../../core/proof/types'

export function useProofCardLayout(
  marks: Ref<ProofMark[]>,
  anchors: Ref<BlockLayoutAnchor[]>,
  sheets: Ref<HTMLElement | null>,
  cards: Ref<HTMLElement | null>,
) {
  const revision = ref(0)
  let observer: ResizeObserver | null = null
  const positions = computed(() => {
    void revision.value
    const sheetRoot = sheets.value
    const cardRoot = cards.value
    const heights = new Map<string, number>()
    for (const card of cardRoot?.querySelectorAll<HTMLElement>('[data-proof-card]') ?? []) {
      heights.set(card.dataset.proofCard ?? '', card.offsetHeight)
    }
    const pageMetrics = new Map<number, { top: number; width: number }>()
    const rootRect = sheetRoot?.getBoundingClientRect()
    for (const sheet of sheetRoot?.querySelectorAll<HTMLElement>('[data-proof-page]') ?? []) {
      const rect = sheet.getBoundingClientRect()
      pageMetrics.set(Number(sheet.dataset.proofPage), { top: rootRect ? rect.top - rootRect.top : 0, width: rect.width })
    }
    const items = marks.value.map(mark => {
      const anchor = anchors.value.find(item => item.blockId === mark.blockId)
      const page = anchor ? pageMetrics.get(anchor.page) : undefined
      const rawTop = anchor && page
        ? page.top + anchor.yPt * page.width / 595.28
        : 0
      return { id: mark.id, rawTop, height: heights.get(mark.id) ?? 96 }
    })
    return layoutMarginCards(items, 8)
  })
  const contentHeight = computed(() => {
    const ends = marks.value.map(mark => (positions.value.get(mark.id) ?? 0)
      + (cards.value?.querySelector<HTMLElement>(`[data-proof-card="${CSS.escape(mark.id)}"]`)?.offsetHeight ?? 96))
    return Math.max(0, ...ends)
  })
  function observe() {
    observer?.disconnect()
    if (typeof ResizeObserver === 'undefined') return
    observer = new ResizeObserver(() => { revision.value += 1 })
    if (sheets.value) observer.observe(sheets.value)
    if (cards.value) observer.observe(cards.value)
    sheets.value?.querySelectorAll<HTMLElement>('[data-proof-page]').forEach(el => observer?.observe(el))
    cards.value?.querySelectorAll<HTMLElement>('[data-proof-card]').forEach(el => observer?.observe(el))
  }
  onMounted(observe)
  watch([sheets, cards, marks, anchors], observe, { deep: true, flush: 'post' })
  onBeforeUnmount(() => observer?.disconnect())
  return { positions, contentHeight, refresh: () => { revision.value += 1 } }
}
