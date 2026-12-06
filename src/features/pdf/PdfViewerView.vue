<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Highlighter,
  Minus,
  PanelLeft,
  Plus,
  Search,
  X,
} from '../../ui/icons'
import { safeWorkspaceAssetUrl } from '../../utils/workspaceAssetUrl'
import { noteCommands } from '../../tauri/commands'
import { useTabsStore } from '../../stores/tabs'
import { useTreeStore } from '../../stores/tree'
import { useToast } from '../../ui/composables/useToast'
import { extractPdfAssetKey, formatPdfCitationMarkdown } from '../../core/pdf/pdfLink'
import { usePdfCitationInsert } from '../../app/composables/pdf/usePdfCitationInsert'
import type { PdfAnnotation, PdfHighlightColor, PdfHighlightRect } from '../../types/pdf'
import { usePdfDocument } from './usePdfDocument'
import { usePdfAnnotations } from './usePdfAnnotations'
import { resolveHighlightAction } from './pdfHighlightGeometry'
import { usePdfSelection } from './usePdfSelection'
import PdfPageCanvas from './PdfPageCanvas.vue'
import PdfPagesSidebar from './PdfPagesSidebar.vue'
import PdfSelectionToolbar, { type PdfNoteTargetOption } from './PdfSelectionToolbar.vue'
import PdfAnnotationsSidebar from './PdfAnnotationsSidebar.vue'
import PdfNoteSidePane from './PdfNoteSidePane.vue'
import '../../styles/features/pdf-viewer.css'

const props = defineProps<{
  workspacePath: string | null
  assetSrc: string
  initialPage: number
  title?: string | null
  sourceNoteId?: string | null
  embedded?: boolean
}>()

const emit = defineEmits<{
  'open-note': [noteId: string]
}>()

const { t } = useI18n()
const { showToast } = useToast()
const tabsStore = useTabsStore()
const treeStore = useTreeStore()
const { insertCitationIntoNote } = usePdfCitationInsert()

const viewerRootRef = ref<HTMLElement | null>(null)
const scrollContainerRef = ref<HTMLElement | null>(null)
const pagesSidebarOpen = ref(false)
const sidebarOpen = ref(!props.embedded)
const sidebarTab = ref<'note' | 'annotations'>(props.embedded ? 'annotations' : 'note')
const activeAnnotationId = ref<string | null>(null)
const pageInput = ref(String(props.initialPage || 1))
const EMPTY_RECTS: PdfHighlightRect[] = []
const EMPTY_ANNOTATIONS: PdfAnnotation[] = []

const noteRefreshTick = ref(0)
const isDraggingCitation = ref(false)

const displayTitle = computed(() =>
  props.title?.trim() || extractPdfAssetKey(props.assetSrc) || 'PDF',
)

const mediaUrl = computed(() => {
  if (!props.workspacePath || !props.assetSrc) return null
  return safeWorkspaceAssetUrl(props.assetSrc)
})

const noteOptions = computed<Array<{ id: string; title: string }>>(() => {
  const seen = new Set<string>()
  const list: Array<{ id: string; title: string }> = []
  for (const tab of tabsStore.tabs) {
    if ((tab.kind ?? 'note') === 'note' && tab.noteId && !seen.has(tab.noteId)) {
      seen.add(tab.noteId)
      list.push({ id: tab.noteId, title: tab.title || t('workspace.untitledNote') })
    }
  }
  for (const [id, meta] of treeStore.noteById.entries()) {
    if (seen.has(id)) continue
    seen.add(id)
    list.push({ id, title: meta.title || t('workspace.untitledNote') })
  }
  return list
})

const noteTargets = computed<PdfNoteTargetOption[]>(() =>
  noteOptions.value.map(opt => ({ id: opt.id, noteId: opt.id, title: opt.title })),
)

const selectedTargetNoteId = ref<string | null>(
  props.sourceNoteId
  ?? noteOptions.value[0]?.id
  ?? null,
)

watch([() => props.sourceNoteId, noteOptions], ([sourceId, options]) => {
  if (sourceId && (!selectedTargetNoteId.value || !options.some(o => o.id === selectedTargetNoteId.value))) {
    selectedTargetNoteId.value = sourceId
    return
  }
  if (!selectedTargetNoteId.value && options.length > 0) {
    selectedTargetNoteId.value = options[0].id
  }
}, { immediate: true })

const defaultTargetNoteId = computed(() =>
  selectedTargetNoteId.value
  ?? props.sourceNoteId
  ?? noteOptions.value[0]?.id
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
  appliedSearchQuery,
  searchMatches,
  searchLoading,
  searchMatchPageSet,
  searchActiveIdx,
  activeSearchMatch,
  setCurrentPage,
  stepSearchMatch,
  zoomIn,
  zoomOut,
  resetZoom,
} = usePdfDocument({
  mediaUrl,
  initialPage: toRef(props, 'initialPage'),
  initialZoom: props.embedded ? 1 : 1.15,
  onPageChange: (page) => {
    pageInput.value = String(page)
    if (!props.embedded) {
      tabsStore.updatePdfTabPage(props.assetSrc, page)
    }
  },
})

const {
  annotations,
  activeColor,
  addAnnotation,
  updateAnnotationComment,
  updateAnnotationColor,
  deleteAnnotation,
  deleteAnnotations,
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

const { selectionState, liveSelection, clearSelectionToolbar } = usePdfSelection({
  scrollContainerRef,
  annotationsByPage,
  activeAnnotationId,
})

function selectionRectsForPage(pageNum: number): PdfHighlightRect[] {
  if (selectionState.value.visible && !selectionState.value.editingAnnotationId && selectionState.value.page === pageNum) {
    return selectionState.value.rects
  }
  if (liveSelection.value && liveSelection.value.page === pageNum) {
    return liveSelection.value.rects
  }
  return EMPTY_RECTS
}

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
  stepSearchMatch(delta)
}

watch(
  activeSearchMatch,
  (match) => {
    if (!match) return
    const container = scrollContainerRef.value
    const activeEl = container?.querySelector<HTMLElement>(
      `[data-pdf-page="${match.page}"] mark.pdf-search-highlight.is-active`,
    )
    if (!activeEl || match.page !== currentPage.value) {
      scrollToPage(match.page)
    }
  },
  { flush: 'post' },
)

async function handleHighlight(color: PdfHighlightColor, openSidebar = false) {
  const { editingAnnotationId, page, quote, rects } = selectionState.value
  const pageAnnotations = annotationsByPage.value.get(page) ?? EMPTY_ANNOTATIONS
  const action = resolveHighlightAction({
    color,
    openSidebar,
    editingAnnotationId,
    quote,
    rects,
    pageAnnotations,
  })

  if (action.type === 'noop') return

  if (action.type === 'focus') {
    activeAnnotationId.value = action.id
    sidebarOpen.value = true
    sidebarTab.value = 'annotations'
    if (!editingAnnotationId) {
      window.getSelection()?.removeAllRanges()
    }
    clearSelectionToolbar()
    return
  }

  if (action.type === 'delete') {
    await deleteAnnotations(action.ids)
    if (activeAnnotationId.value && action.ids.includes(activeAnnotationId.value)) {
      activeAnnotationId.value = null
    }
    if (!editingAnnotationId) {
      window.getSelection()?.removeAllRanges()
    }
    clearSelectionToolbar()
    return
  }

  if (action.type === 'recolor') {
    await updateAnnotationColor(action.id, action.color)
    activeColor.value = action.color
    activeAnnotationId.value = action.id
    if (!editingAnnotationId) {
      window.getSelection()?.removeAllRanges()
    }
    clearSelectionToolbar()
    return
  }

  if (action.replaceIds.length > 0) {
    await deleteAnnotations(action.replaceIds)
  }
  activeColor.value = action.color
  const created = await addAnnotation({
    page,
    color: action.color,
    quote,
    comment: action.preservedComment,
    rects,
  })
  activeAnnotationId.value = created.id
  if (openSidebar) {
    sidebarOpen.value = true
    sidebarTab.value = 'annotations'
  }
  window.getSelection()?.removeAllRanges()
  clearSelectionToolbar()
}

async function handleRemoveHighlight() {
  const ids = selectionState.value.overlappingIds.length > 0
    ? selectionState.value.overlappingIds
    : (selectionState.value.editingAnnotationId ? [selectionState.value.editingAnnotationId] : [])
  if (ids.length > 0) {
    await deleteAnnotations(ids)
    if (activeAnnotationId.value && ids.includes(activeAnnotationId.value)) {
      activeAnnotationId.value = null
    }
  }
  window.getSelection()?.removeAllRanges()
  clearSelectionToolbar()
}

async function handleCiteInNote(targetNoteId: string) {
  if (!selectionState.value.quote) return
  const ok = await insertCitationIntoNote(targetNoteId, {
    assetSrc: props.assetSrc,
    filename: displayTitle.value,
    page: selectionState.value.page,
    quote: selectionState.value.quote,
  })
  if (ok) {
    selectedTargetNoteId.value = targetNoteId
    noteRefreshTick.value += 1
  }
  window.getSelection()?.removeAllRanges()
  clearSelectionToolbar()
}

async function handleCiteAnnotation(ann: PdfAnnotation) {
  const target = defaultTargetNoteId.value
  if (!target) return
  const ok = await insertCitationIntoNote(target, {
    assetSrc: props.assetSrc,
    filename: displayTitle.value,
    page: ann.page,
    quote: ann.quote,
    comment: ann.comment,
  })
  if (ok) {
    noteRefreshTick.value += 1
  }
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

function onDragStart() {
  isDraggingCitation.value = true
  if (!props.embedded) {
    sidebarOpen.value = true
    sidebarTab.value = 'note'
  }
}

function onDragEnd() {
  isDraggingCitation.value = false
}

function onJumpToAnnotation(page: number, id: string) {
  activeAnnotationId.value = id
  scrollToPage(page)
}

function onWindowKeydown(event: KeyboardEvent) {
  if (
    event.key === 'Escape'
    && selectionState.value.visible
    && !document.body.classList.contains('nv-select-open')
  ) {
    clearSelectionToolbar()
    return
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return
  if (props.embedded && !viewerRootRef.value?.contains(document.activeElement)) return
  if (event.key === '+' || event.key === '=' || event.code === 'Equal' || event.code === 'NumpadAdd') {
    event.preventDefault()
    event.stopPropagation()
    zoomIn()
    return
  }
  if (event.key === '-' || event.key === '_' || event.code === 'Minus' || event.code === 'NumpadSubtract') {
    event.preventDefault()
    event.stopPropagation()
    zoomOut()
    return
  }
  if (event.key === '0' || event.code === 'Digit0' || event.code === 'Numpad0') {
    event.preventDefault()
    event.stopPropagation()
    resetZoom()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
})
</script>

<template>
  <section
    ref="viewerRootRef"
    class="pdf-viewer"
    :class="{ 'pdf-viewer--embedded': embedded }"
    :aria-label="displayTitle"
  >
    <header class="pdf-viewer__toolbar">
      <div class="pdf-viewer__title-group">
        <button
          type="button"
          class="pdf-viewer__icon-btn"
          :class="{ 'is-active': pagesSidebarOpen }"
          :aria-pressed="pagesSidebarOpen"
          :title="t('pdfViewer.togglePagesSidebar')"
          :aria-label="t('pdfViewer.togglePagesSidebar')"
          @click="pagesSidebarOpen = !pagesSidebarOpen"
        >
          <PanelLeft :size="15" />
        </button>
        <template v-if="!embedded">
          <span class="pdf-viewer__badge">PDF</span>
          <h1 class="pdf-viewer__title" :title="displayTitle">{{ displayTitle }}</h1>
        </template>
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
            @keydown.enter.exact.prevent="jumpSearchMatch(1)"
            @keydown.shift.enter.prevent="jumpSearchMatch(-1)"
            @keydown.escape="searchQuery = ''"
          />
          <template v-if="searchQuery.trim().length > 0">
            <span
              class="pdf-viewer__search-count"
              :class="{ 'is-empty': !searchLoading && searchMatches.length === 0 }"
            >
              {{ searchMatches.length > 0 ? `${searchActiveIdx + 1}/${searchMatches.length}` : (searchLoading ? '…' : '0/0') }}
            </span>
            <button
              type="button"
              class="pdf-viewer__search-nav-btn"
              :disabled="searchMatches.length === 0"
              :title="t('pdfViewer.prevMatch')"
              :aria-label="t('pdfViewer.prevMatch')"
              @click="jumpSearchMatch(-1)"
            >
              <ChevronUp :size="13" />
            </button>
            <button
              type="button"
              class="pdf-viewer__search-nav-btn"
              :disabled="searchMatches.length === 0"
              :title="t('pdfViewer.nextMatch')"
              :aria-label="t('pdfViewer.nextMatch')"
              @click="jumpSearchMatch(1)"
            >
              <ChevronDown :size="13" />
            </button>
            <button
              type="button"
              class="pdf-viewer__search-nav-btn"
              :title="t('pdfViewer.clearSearch')"
              :aria-label="t('pdfViewer.clearSearch')"
              @click="searchQuery = ''"
            >
              <X :size="13" />
            </button>
          </template>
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
      <PdfPagesSidebar
        v-if="pagesSidebarOpen && pdfDoc && !loading && !error"
        :pdf-doc="pdfDoc"
        :page-count="pageCount"
        :current-page="currentPage"
        :search-match-pages="searchMatchPageSet"
        @select-page="scrollToPage"
      />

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
            :annotations="annotationsByPage.get(pageNum) ?? EMPTY_ANNOTATIONS"
            :active-annotation-id="activeAnnotationId"
            :selection-rects="selectionRectsForPage(pageNum)"
            :search-query="appliedSearchQuery"
            :active-search-match-index="activeSearchMatch?.page === pageNum ? activeSearchMatch.pageMatchIndex : null"
            :scroll-root="scrollContainerRef"
            @page-visible="(p) => { setCurrentPage(p) }"
          />
        </div>
      </div>

      <aside v-if="sidebarOpen" class="pdf-sidebar">
        <div v-if="!embedded" class="pdf-sidebar__tabs" role="tablist">
          <button
            type="button"
            role="tab"
            class="pdf-sidebar__tab"
            :class="{ 'is-active': sidebarTab === 'note' }"
            :aria-selected="sidebarTab === 'note'"
            @click="sidebarTab = 'note'"
          >
            {{ t('pdfViewer.noteTab') }}
          </button>
          <button
            type="button"
            role="tab"
            class="pdf-sidebar__tab"
            :class="{ 'is-active': sidebarTab === 'annotations' }"
            :aria-selected="sidebarTab === 'annotations'"
            @click="sidebarTab = 'annotations'"
          >
            {{ t('pdfViewer.annotationsTitle') }} ({{ annotations.length }})
          </button>
        </div>

        <PdfNoteSidePane
          v-if="!embedded && sidebarTab === 'note'"
          :target-note-id="selectedTargetNoteId"
          :note-options="noteOptions"
          :refresh-tick="noteRefreshTick"
          :is-dragging-citation="isDraggingCitation"
          @update:target-note-id="selectedTargetNoteId = $event"
          @open-note="emit('open-note', $event)"
          @jump-page="scrollToPage"
        />

        <PdfAnnotationsSidebar
          v-else
          :annotations="annotations"
          :active-annotation-id="activeAnnotationId"
          :can-cite="Boolean(defaultTargetNoteId)"
          @jump="onJumpToAnnotation"
          @update-comment="updateAnnotationComment"
          @cite="handleCiteAnnotation"
          @delete="deleteAnnotation"
        />
      </aside>
    </div>

    <PdfSelectionToolbar
      :visible="selectionState.visible"
      :x="selectionState.x"
      :y="selectionState.y"
      :page="selectionState.page"
      :quote="selectionState.quote"
      :active-color="activeColor"
      :note-targets="noteTargets"
      :default-target-note-id="defaultTargetNoteId"
      :can-remove-highlight="selectionState.overlappingIds.length > 0 || Boolean(selectionState.editingAnnotationId)"
      :highlighted-color="selectionState.highlightedColor"
      @highlight="handleHighlight($event, false)"
      @add-note="handleHighlight($event, true)"
      @remove-highlight="handleRemoveHighlight"
      @cite-in-note="handleCiteInNote"
      @copy-citation="handleCopyCitation"
      @drag-start="onDragStart"
      @drag-end="onDragEnd"
      @close="clearSelectionToolbar"
    />
  </section>
</template>
