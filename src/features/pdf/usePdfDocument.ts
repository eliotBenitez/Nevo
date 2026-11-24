import { onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { loadPdfDocument } from './pdfjsLoader'

export interface UsePdfDocumentOptions {
  mediaUrl: Readonly<Ref<string | null>>
  initialPage: Readonly<Ref<number>>
  onPageChange?: (page: number) => void
}

export function usePdfDocument(options: UsePdfDocumentOptions) {
  const pdfDoc = shallowRef<PDFDocumentProxy | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const pageCount = ref(0)
  const currentPage = ref(Math.max(1, options.initialPage.value || 1))
  const zoom = ref(1.15)
  const searchQuery = ref('')
  const searchMatchPages = ref<number[]>([])
  const searchActiveIdx = ref(-1)

  let loadSeq = 0
  let searchSeq = 0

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
    zoom.value = 1.15
  }

  async function runInPdfSearch(query: string) {
    const doc = pdfDoc.value
    const normalized = query.trim().toLowerCase()
    const seq = ++searchSeq
    if (!doc || !normalized) {
      searchMatchPages.value = []
      searchActiveIdx.value = -1
      return
    }
    const matches: number[] = []
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
      if (seq !== searchSeq) return
      const page = await doc.getPage(pageNum)
      const textContent = await page.getTextContent()
      const pageText = textContent.items
        .map(item => ('str' in item ? item.str : ''))
        .join(' ')
        .toLowerCase()
      if (pageText.includes(normalized)) {
        matches.push(pageNum)
      }
    }
    if (seq !== searchSeq) return
    searchMatchPages.value = matches
    searchActiveIdx.value = matches.length > 0 ? 0 : -1
  }

  function destroyCurrentDoc() {
    const existing = pdfDoc.value as (PDFDocumentProxy & { destroy?: () => Promise<void> }) | null
    pdfDoc.value = null
    pageCount.value = 0
    if (existing) {
      void (existing.destroy?.() ?? existing.cleanup?.())
    }
  }

  watch(options.mediaUrl, async (url) => {
    const seq = ++loadSeq
    destroyCurrentDoc()
    error.value = null
    searchMatchPages.value = []
    searchActiveIdx.value = -1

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
    void runInPdfSearch(q)
  })

  onBeforeUnmount(() => {
    loadSeq += 1
    searchSeq += 1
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
    searchMatchPages,
    searchActiveIdx,
    setCurrentPage,
    zoomIn,
    zoomOut,
    resetZoom,
  }
}
