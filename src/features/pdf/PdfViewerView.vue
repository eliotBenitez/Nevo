<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Highlighter,
  Minus,
  Plus,
  Search,
} from '../../ui/icons'
import { mediaHttpUrl } from '../../tauri/mediaServer'
import { noteCommands } from '../../tauri/commands'
import { useTabsStore } from '../../stores/tabs'
import { useToast } from '../../ui/composables/useToast'
import { extractPdfAssetKey, formatPdfCitationMarkdown } from '../../core/pdf/pdfLink'
import { usePdfCitationInsert } from '../../app/composables/pdf/usePdfCitationInsert'
import type { PdfAnnotation, PdfHighlightColor, PdfHighlightRect } from '../../types/pdf'
import { usePdfDocument } from './usePdfDocument'
import { usePdfAnnotations } from './usePdfAnnotations'
import PdfPageCanvas from './PdfPageCanvas.vue'
import PdfSelectionToolbar from './PdfSelectionToolbar.vue'
import PdfAnnotationsSidebar from './PdfAnnotationsSidebar.vue'
import '../../styles/features/pdf-viewer.css'

const props = defineProps<{
  workspacePath: string | null
  assetSrc: string
  initialPage: number
  title?: string | null
  sourceNoteId?: string | null
}>()

const { t } = useI18n()
const { showToast } = useToast()
const tabsStore = useTabsStore()
const { insertCitationIntoNote } = usePdfCitationInsert()

const scrollContainerRef = ref<HTMLElement | null>(null)
const sidebarOpen = ref(true)
const activeAnnotationId = ref<string | null>(null)
const pageInput = ref(String(props.initialPage || 1))

const selectionState = ref<{
  visible: boolean
  x: number
  y: number
  page: number
  quote: string
  rects: PdfHighlightRect[]
}>({
  visible: false,
  x: 0,
  y: 0,
  page: 1,
  quote: '',
  rects: [],
})

const displayTitle = computed(() =>
  props.title?.trim() || extractPdfAssetKey(props.assetSrc) || 'PDF',
)

const mediaUrl = computed(() => {
  if (!props.workspacePath || !props.assetSrc) return null
  return mediaHttpUrl(`${props.workspacePath}/${props.assetSrc}`, props.assetSrc)
})

const noteTabs = computed(() =>
  tabsStore.tabs.filter(tab => (tab.kind ?? 'note') === 'note' && Boolean(tab.noteId)),
)

const defaultTargetNoteId = computed(() =>
  props.sourceNoteId
  ?? noteTabs.value[0]?.noteId
  ?? null,
)

const {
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
} = usePdfDocument({
  mediaUrl,
  initialPage: toRef(props, 'initialPage'),
  onPageChange: (page) => {
    pageInput.value = String(page)
    tabsStore.updatePdfTabPage(props.assetSrc, page)
  },
})

const {
  annotations,
  activeColor,
  addAnnotation,
  updateAnnotationComment,
  deleteAnnotation,
} = usePdfAnnotations(toRef(props, 'workspacePath'), toRef(props, 'assetSrc'))

const annotationsByPage = computed(() => {
  const map = new Map<number, PdfAnnotation[]>()
  for (const ann of annotations.value) {
    const list = map.get(ann.page) ?? []
    list.push(ann)
    map.set(ann.page, list)
  }
  return map
})

function scrollToPage(page: number) {
  const container = scrollContainerRef.value
  if (!container) return
  const targetPage = Math.max(1, Math.min(pageCount.value || page, Math.floor(page)))
  setCurrentPage(targetPage)
  const el = container.querySelector<HTMLElement>(`[data-pdf-page="${targetPage}"]`)
  el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

watch([() => props.initialPage, pageCount], ([page, count]) => {
  if (count > 0 && page >= 1) {
    void nextTick(() => scrollToPage(page))
  }
})

function onPageInputSubmit() {
  const parsed = Number.parseInt(pageInput.value, 10)
  if (!Number.isFinite(parsed)) {
    pageInput.value = String(currentPage.value)
    return
  }
  scrollToPage(parsed)
}

function jumpSearchMatch(delta: number) {
  const total = searchMatchPages.value.length
  if (!total) return
  const nextIdx = (searchActiveIdx.value + delta + total) % total
  searchActiveIdx.value = nextIdx
  scrollToPage(searchMatchPages.value[nextIdx])
}

function clearSelectionToolbar() {
  selectionState.value.visible = false
}

function captureTextSelection() {
  const sel = window.getSelection()
  const container = scrollContainerRef.value
  if (!sel || sel.isCollapsed || !container || sel.rangeCount === 0) {
    clearSelectionToolbar()
    return
  }
  const text = sel.toString().trim()
  if (!text) {
    clearSelectionToolbar()
    return
  }
  const range = sel.getRangeAt(0)
  const anchorEl = range.commonAncestorContainer instanceof Element
    ? range.commonAncestorContainer
    : range.commonAncestorContainer.parentElement
  const pageEl = anchorEl?.closest<HTMLElement>('[data-pdf-page]') ?? null
  if (!pageEl || !container.contains(pageEl)) {
    clearSelectionToolbar()
    return
  }

  const pageNumber = Number.parseInt(pageEl.dataset.pdfPage ?? '1', 10) || 1
  const pageRect = pageEl.getBoundingClientRect()
  if (pageRect.width <= 0 || pageRect.height <= 0) {
    clearSelectionToolbar()
    return
  }

  const clientRects = Array.from(range.getClientRects()).filter(r => r.width > 1 && r.height > 1)
  const rects: PdfHighlightRect[] = clientRects.map(r => ({
    x: Math.max(0, Math.min(1, (r.left - pageRect.left) / pageRect.width)),
    y: Math.max(0, Math.min(1, (r.top - pageRect.top) / pageRect.height)),
    width: Math.max(0.002, Math.min(1, r.width / pageRect.width)),
    height: Math.max(0.002, Math.min(1, r.height / pageRect.height)),
  }))

  const rangeBox = range.getBoundingClientRect()
  const x = Math.max(16, Math.min(window.innerWidth - 360, rangeBox.left + rangeBox.width / 2 - 150))
  const y = Math.max(56, rangeBox.top - 48)

  selectionState.value = {
    visible: true,
    x,
    y,
    page: pageNumber,
    quote: text,
    rects,
  }
}

async function handleHighlight(color: PdfHighlightColor, openSidebar = false) {
  if (!selectionState.value.quote) return
  activeColor.value = color
  const created = await addAnnotation({
    page: selectionState.value.page,
    color,
    quote: selectionState.value.quote,
    rects: selectionState.value.rects,
  })
  activeAnnotationId.value = created.id
  if (openSidebar) sidebarOpen.value = true
  window.getSelection()?.removeAllRanges()
  clearSelectionToolbar()
}

async function handleCiteInNote(targetNoteId: string) {
  if (!selectionState.value.quote) return
  await insertCitationIntoNote(targetNoteId, {
    assetSrc: props.assetSrc,
    filename: displayTitle.value,
    page: selectionState.value.page,
    quote: selectionState.value.quote,
  })
  window.getSelection()?.removeAllRanges()
  clearSelectionToolbar()
}

async function handleCiteAnnotation(ann: PdfAnnotation) {
  const target = defaultTargetNoteId.value
  if (!target) return
  await insertCitationIntoNote(target, {
    assetSrc: props.assetSrc,
    filename: displayTitle.value,
    page: ann.page,
    quote: ann.quote,
    comment: ann.comment,
  })
}

async function handleCopyCitation() {
  if (!selectionState.value.quote) return
  const markdown = formatPdfCitationMarkdown({
    assetSrc: props.assetSrc,
    filename: displayTitle.value,
    page: selectionState.value.page,
    quote: selectionState.value.quote,
  })
  try {
    await navigator.clipboard.writeText(markdown)
    showToast({ message: t('pdfViewer.citationCopied'), variant: 'success' })
  } catch {
    showToast({ message: t('pdfViewer.citeInsertError'), variant: 'error' })
  }
  clearSelectionToolbar()
}

function handleOpenExternal() {
  if (!props.workspacePath || !props.assetSrc) return
  void noteCommands.openWorkspaceAsset(props.workspacePath, props.assetSrc)
}

function onSelectAnnotation(id: string) {
  activeAnnotationId.value = id
  sidebarOpen.value = true
}

function onJumpToAnnotation(page: number, id: string) {
  activeAnnotationId.value = id
  scrollToPage(page)
}

function onDocumentMouseUp() {
  setTimeout(captureTextSelection, 0)
}

onMounted(() => {
  document.addEventListener('mouseup', onDocumentMouseUp)
})

onBeforeUnmount(() => {
  document.removeEventListener('mouseup', onDocumentMouseUp)
})
</script>

<template>
  <section class="pdf-viewer" :aria-label="displayTitle">
    <header class="pdf-viewer__toolbar">
      <div class="pdf-viewer__title-group">
        <span class="pdf-viewer__badge">PDF</span>
        <h1 class="pdf-viewer__title" :title="displayTitle">{{ displayTitle }}</h1>
      </div>

      <div class="pdf-viewer__controls">
        <button
          type="button"
          class="pdf-viewer__icon-btn"
          :disabled="currentPage <= 1"
          :title="t('pdfViewer.prevPage')"
          :aria-label="t('pdfViewer.prevPage')"
          @click="scrollToPage(currentPage - 1)"
        >
          <ChevronLeft :size="15" />
        </button>
        <form class="pdf-viewer__page-form" @submit.prevent="onPageInputSubmit">
          <input
            v-model="pageInput"
            class="pdf-viewer__page-input"
            type="text"
            inputmode="numeric"
            :aria-label="t('pdfViewer.pageInputAria')"
          />
          <span class="pdf-viewer__page-total">/ {{ pageCount || '—' }}</span>
        </form>
        <button
          type="button"
          class="pdf-viewer__icon-btn"
          :disabled="pageCount === 0 || currentPage >= pageCount"
          :title="t('pdfViewer.nextPage')"
          :aria-label="t('pdfViewer.nextPage')"
          @click="scrollToPage(currentPage + 1)"
        >
          <ChevronRight :size="15" />
        </button>

        <span class="pdf-viewer__divider" aria-hidden="true" />

        <button
          type="button"
          class="pdf-viewer__icon-btn"
          :title="t('pdfViewer.zoomOut')"
          :aria-label="t('pdfViewer.zoomOut')"
          @click="zoomOut"
        >
          <Minus :size="15" />
        </button>
        <button
          type="button"
          class="pdf-viewer__zoom-label"
          @click="resetZoom"
        >
          {{ Math.round(zoom * 100) }}%
        </button>
        <button
          type="button"
          class="pdf-viewer__icon-btn"
          :title="t('pdfViewer.zoomIn')"
          :aria-label="t('pdfViewer.zoomIn')"
          @click="zoomIn"
        >
          <Plus :size="15" />
        </button>

        <span class="pdf-viewer__divider" aria-hidden="true" />

        <div class="pdf-viewer__search">
          <Search :size="13" class="pdf-viewer__search-icon" />
          <input
            v-model="searchQuery"
            class="pdf-viewer__search-input"
            type="search"
            :placeholder="t('pdfViewer.searchPlaceholder')"
            @keydown.enter.prevent="jumpSearchMatch(1)"
          />
          <span v-if="searchMatchPages.length > 0" class="pdf-viewer__search-count">
            {{ searchActiveIdx + 1 }}/{{ searchMatchPages.length }}
          </span>
        </div>
      </div>

      <div class="pdf-viewer__actions">
        <button
          type="button"
          class="pdf-viewer__icon-btn"
          :class="{ 'is-active': sidebarOpen }"
          :title="t('pdfViewer.toggleAnnotations')"
          :aria-label="t('pdfViewer.toggleAnnotations')"
          @click="sidebarOpen = !sidebarOpen"
        >
          <Highlighter :size="15" />
        </button>
        <button
          type="button"
          class="pdf-viewer__icon-btn"
          :title="t('media.openExternal')"
          :aria-label="t('media.openExternal')"
          @click="handleOpenExternal"
        >
          <ExternalLink :size="15" />
        </button>
      </div>
    </header>

    <div class="pdf-viewer__body">
      <div ref="scrollContainerRef" class="pdf-viewer__scroll" @scroll="clearSelectionToolbar">
        <div v-if="loading" class="pdf-viewer__status" role="status">
          {{ t('pdfViewer.loading') }}
        </div>
        <div v-else-if="error" class="pdf-viewer__status is-error" role="alert">
          {{ t('pdfViewer.loadError') }}: {{ error }}
        </div>
        <div v-else-if="pdfDoc" class="pdf-viewer__pages">
          <PdfPageCanvas
            v-for="pageNum in pageCount"
            :key="pageNum"
            :pdf-doc="pdfDoc"
            :page-number="pageNum"
            :scale="zoom"
            :annotations="annotationsByPage.get(pageNum) ?? []"
            :active-annotation-id="activeAnnotationId"
            :scroll-root="scrollContainerRef"
            @select-annotation="onSelectAnnotation"
            @page-visible="(p) => { setCurrentPage(p) }"
          />
        </div>
      </div>

      <PdfAnnotationsSidebar
        v-if="sidebarOpen"
        :annotations="annotations"
        :active-annotation-id="activeAnnotationId"
        :can-cite="Boolean(defaultTargetNoteId)"
        @jump="onJumpToAnnotation"
        @update-comment="updateAnnotationComment"
        @cite="handleCiteAnnotation"
        @delete="deleteAnnotation"
      />
    </div>

    <PdfSelectionToolbar
      :visible="selectionState.visible"
      :x="selectionState.x"
      :y="selectionState.y"
      :page="selectionState.page"
      :quote="selectionState.quote"
      :active-color="activeColor"
      :note-targets="noteTabs"
      :default-target-note-id="defaultTargetNoteId"
      @highlight="handleHighlight($event, false)"
      @add-note="handleHighlight($event, true)"
      @cite-in-note="handleCiteInNote"
      @copy-citation="handleCopyCitation"
      @close="clearSelectionToolbar"
    />
  </section>
</template>
