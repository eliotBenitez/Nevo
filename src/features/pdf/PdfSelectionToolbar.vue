<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Copy, GripVertical, PenLine, Quote } from '../../ui/icons'
import { trackPointerDrag } from '../../utils/pointerDrag'
import type { PdfHighlightColor } from '../../types/pdf'
import type { TabEntry } from '../../stores/tabs'
import { PDF_HIGHLIGHT_COLORS } from './usePdfAnnotations'

const props = defineProps<{
  visible: boolean
  x: number
  y: number
  page: number
  quote: string
  activeColor: PdfHighlightColor
  noteTargets: TabEntry[]
  defaultTargetNoteId: string | null
}>()

const emit = defineEmits<{
  highlight: [color: PdfHighlightColor]
  'add-note': [color: PdfHighlightColor]
  'cite-in-note': [targetNoteId: string]
  'copy-citation': []
  close: []
}>()

const { t } = useI18n()
const notePickerOpen = ref(false)
const dragging = ref(false)
const dragX = ref(0)
const dragY = ref(0)
const hoveredNoteTitle = ref<string | null>(null)

let cancelDrag: (() => void) | null = null
let highlightedTabEl: HTMLElement | null = null

const primaryTargetId = computed(() =>
  props.defaultTargetNoteId
  ?? props.noteTargets[0]?.noteId
  ?? null,
)

function clearTabHighlight() {
  if (highlightedTabEl) {
    highlightedTabEl.classList.remove('title-tab--pdf-drop-target')
    highlightedTabEl = null
  }
  hoveredNoteTitle.value = null
}

function onDragPointerDown(event: PointerEvent) {
  if (event.button !== 0 || cancelDrag) return
  event.preventDefault()

  cancelDrag = trackPointerDrag(event, {
    onStart: (e) => {
      dragging.value = true
      dragX.value = e.clientX
      dragY.value = e.clientY
    },
    onMove: (e) => {
      dragX.value = e.clientX
      dragY.value = e.clientY
      const targetTab = document.elementFromPoint?.(e.clientX, e.clientY)
        ?.closest<HTMLElement>('[data-tab-kind="note"][data-note-id]') ?? null
      if (targetTab !== highlightedTabEl) {
        clearTabHighlight()
        if (targetTab) {
          targetTab.classList.add('title-tab--pdf-drop-target')
          highlightedTabEl = targetTab
          hoveredNoteTitle.value = targetTab.getAttribute('title') || t('workspace.untitledNote')
        }
      }
    },
    onEnd: (e) => {
      const targetTab = document.elementFromPoint?.(e.clientX, e.clientY)
        ?.closest<HTMLElement>('[data-tab-kind="note"][data-note-id]') ?? null
      const noteId = targetTab?.dataset.noteId?.trim()
      clearTabHighlight()
      dragging.value = false
      if (noteId) {
        emit('cite-in-note', noteId)
      }
    },
    onAbort: () => {
      clearTabHighlight()
      dragging.value = false
    },
    onFinish: () => {
      cancelDrag = null
      clearTabHighlight()
      dragging.value = false
    },
  })
}

function onCiteClick() {
  if (props.noteTargets.length > 1) {
    notePickerOpen.value = !notePickerOpen.value
    return
  }
  if (primaryTargetId.value) {
    emit('cite-in-note', primaryTargetId.value)
  }
}

onBeforeUnmount(() => {
  cancelDrag?.()
  clearTabHighlight()
})
</script>

<template>
  <div
    v-if="visible"
    class="pdf-selection-toolbar"
    :style="{ left: `${x}px`, top: `${y}px` }"
    role="toolbar"
    :aria-label="t('pdfViewer.selectionToolbar')"
    @mousedown.prevent
  >
    <div class="pdf-selection-toolbar__colors">
      <button
        v-for="color in PDF_HIGHLIGHT_COLORS"
        :key="color"
        type="button"
        class="pdf-color-dot"
        :class="[`pdf-color-dot--${color}`, { 'is-active': activeColor === color }]"
        :title="t('pdfViewer.highlight')"
        :aria-label="t('pdfViewer.highlight')"
        @click="emit('highlight', color)"
      />
    </div>
    <span class="pdf-selection-toolbar__sep" aria-hidden="true" />
    <button
      type="button"
      class="pdf-selection-toolbar__btn"
      @click="emit('add-note', activeColor)"
    >
      <PenLine :size="14" />
      <span>{{ t('pdfViewer.addNote') }}</span>
    </button>
    <div class="pdf-selection-toolbar__cite-wrap">
      <button
        type="button"
        class="pdf-selection-toolbar__btn"
        :disabled="!primaryTargetId"
        @click="onCiteClick"
      >
        <Quote :size="14" />
        <span>{{ t('pdfViewer.citeInNote') }}</span>
      </button>
      <div v-if="notePickerOpen && noteTargets.length > 0" class="pdf-cite-picker" role="menu">
        <button
          v-for="tab in noteTargets"
          :key="tab.id"
          type="button"
          role="menuitem"
          class="pdf-cite-picker__item"
          @click="notePickerOpen = false; emit('cite-in-note', tab.noteId)"
        >
          {{ tab.title }}
        </button>
      </div>
    </div>
    <button
      type="button"
      class="pdf-selection-toolbar__btn pdf-selection-toolbar__drag"
      :title="t('pdfViewer.dragToTabHint')"
      @pointerdown="onDragPointerDown"
    >
      <GripVertical :size="13" />
      <span>{{ t('pdfViewer.dragCite') }}</span>
    </button>
    <button
      type="button"
      class="pdf-selection-toolbar__icon-btn"
      :title="t('pdfViewer.copyCitation')"
      :aria-label="t('pdfViewer.copyCitation')"
      @click="emit('copy-citation')"
    >
      <Copy :size="14" />
    </button>
  </div>

  <Teleport to="body">
    <div
      v-if="dragging"
      class="pdf-drag-ghost"
      :style="{ left: `${dragX + 12}px`, top: `${dragY + 12}px` }"
    >
      <Quote :size="13" />
      <span>
        {{ hoveredNoteTitle ? t('pdfViewer.dropOnNote', { title: hoveredNoteTitle }) : t('pdfViewer.dragCitePage', { page }) }}
      </span>
    </div>
  </Teleport>
</template>
