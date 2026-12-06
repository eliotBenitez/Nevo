import { computed, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { loadPdfDocument } from './pdfjsLoader'
import { extractPageSearchText, findSearchMatchesInText, type PdfSearchMatch } from './pdfSearch'

export interface UsePdfDocumentOptions {
  mediaUrl: Readonly<Ref<string | null>>
  initialPage: Readonly<Ref<number>>
  initialZoom?: number
  onPageChange?: (page: number) => void
}

export function usePdfDocument(options: UsePdfDocumentOptions) {
  const defaultZoom = options.initialZoom ?? 1.15
  const pdfDoc = shallowRef<PDFDocumentProxy | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const pageCount = ref(0)
  const currentPage = ref(Math.max(1, options.initialPage.value || 1))
  const zoom = ref(defaultZoom)
  const searchQuery = ref('')
  const appliedSearchQuery = ref('')
  const searchMatches = ref<PdfSearchMatch[]>([])
  const searchLoading = ref(false)
  const searchActiveIdx = ref(-1)

  const activeSearchMatch = computed<PdfSearchMatch | null>(() =>
    searchActiveIdx.value >= 0 ? (searchMatches.value[searchActiveIdx.value] ?? null) : null,
  )
  const searchMatchPageSet = computed<ReadonlySet<number>>(
    () => new Set(searchMatches.value.map(m => m.page)),
  )
  const searchMatchPages = computed<number[]>(() => Array.from(searchMatchPageSet.value))

  const pageTextCache = new Map<number, string>()
  let loadSeq = 0
  let searchSeq = 0
  let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null

  function cancelSearchDebounce() {
    if (searchDebounceTimer !== null) {
      clearTimeout(searchDebounceTimer)
      searchDebounceTimer = null
    }
  }

  function setCurrentPage(page: number) {
    const clamped = pageCount.value > 0
      ? Math.max(1, Math.min(pageCount.value, Math.floor(page)))
      : Math.max(1, Math.floor(page))
    if (clamped !== currentPage.value) {
      currentPage.value = clamped
      options.onPageChange?.(clamped)
    }
  }

  function zoomIn() {
    zoom.value = Math.min(3, Math.round((zoom.value + 0.15) * 100) / 100)
  }

  function zoomOut() {
    zoom.value = Math.max(0.5, Math.round((zoom.value - 0.15) * 100) / 100)
  }

  function resetZoom() {
    zoom.value = defaultZoom
  }

  async function runInPdfSearch(query: string) {
    const doc = pdfDoc.value
    const normalized = query.trim()
    const seq = ++searchSeq
    if (!doc || !normalized) {
      appliedSearchQuery.value = ''
      searchMatches.value = []
      searchActiveIdx.value = -1
      searchLoading.value = false
      return
    }

    searchLoading.value = true
    try {
      const matches: PdfSearchMatch[] = []
      for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
        if (seq !== searchSeq) return
        let pageText = pageTextCache.get(pageNum)
        if (pageText === undefined) {
          const page = await doc.getPage(pageNum)
          if (seq !== searchSeq) return
          const textContent = await page.getTextContent()
          pageText = extractPageSearchText(textContent.items as ReadonlyArray<{ str?: string }>)
          pageTextCache.set(pageNum, pageText)
        }
        const pageMatches = findSearchMatchesInText(pageText, normalized)
        for (let pageMatchIndex = 0; pageMatchIndex < pageMatches.length; pageMatchIndex += 1) {
          matches.push({
            page: pageNum,
            pageMatchIndex,
            globalIndex: matches.length,
          })
        }
      }
      if (seq !== searchSeq) return
      appliedSearchQuery.value = normalized
      searchMatches.value = matches
      searchActiveIdx.value = matches.length > 0 ? 0 : -1
    } finally {
      if (seq === searchSeq) {
        searchLoading.value = false
      }
    }
  }

  function stepSearchMatch(delta: number): PdfSearchMatch | null {
    const total = searchMatches.value.length
    if (!total) return null
    const baseIdx = searchActiveIdx.value < 0 ? 0 : searchActiveIdx.value
    const nextIdx = (baseIdx + delta + total) % total
    searchActiveIdx.value = nextIdx
    return searchMatches.value[nextIdx] ?? null
  }

  function destroyCurrentDoc() {
    const existing = pdfDoc.value as (PDFDocumentProxy & { destroy?: () => Promise<void> }) | null
    pdfDoc.value = null
    pageCount.value = 0
    pageTextCache.clear()
    if (existing) {
      void (existing.destroy?.() ?? existing.cleanup?.())
    }
  }

  watch(options.mediaUrl, async (url) => {
    const seq = ++loadSeq
    searchSeq += 1
    cancelSearchDebounce()
    destroyCurrentDoc()
    error.value = null
    appliedSearchQuery.value = ''
    searchMatches.value = []
    searchActiveIdx.value = -1
    searchLoading.value = false

    if (!url) {
      loading.value = false
      return
    }

    loading.value = true
    try {
      const doc = await loadPdfDocument(url)
      if (seq !== loadSeq) {
        void (doc as PDFDocumentProxy & { destroy?: () => Promise<void> }).destroy?.()
        return
      }
      pdfDoc.value = doc
      pageCount.value = doc.numPages
      const target = Math.max(1, Math.min(doc.numPages, options.initialPage.value || 1))
      currentPage.value = target
      options.onPageChange?.(target)
      if (searchQuery.value.trim()) {
        void runInPdfSearch(searchQuery.value)
      }
    } catch (err) {
      if (seq !== loadSeq) return
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      if (seq === loadSeq) {
        loading.value = false
      }
    }
  }, { immediate: true })

  watch(searchQuery, (q) => {
    cancelSearchDebounce()
    if (!q.trim()) {
      void runInPdfSearch(q)
      return
    }
    searchDebounceTimer = setTimeout(() => {
      searchDebounceTimer = null
      void runInPdfSearch(q)
    }, 150)
  })

  onBeforeUnmount(() => {
    loadSeq += 1
    searchSeq += 1
    cancelSearchDebounce()
    destroyCurrentDoc()
  })

  return {
    pdfDoc,
    loading,
    error,
    pageCount,
    currentPage,
    zoom,
    searchQuery,
    appliedSearchQuery,
    searchMatches,
    searchLoading,
    searchMatchPages,
    searchMatchPageSet,
    searchActiveIdx,
    activeSearchMatch,
    setCurrentPage,
    stepSearchMatch,
    zoomIn,
    zoomOut,
    resetZoom,
  }
}
