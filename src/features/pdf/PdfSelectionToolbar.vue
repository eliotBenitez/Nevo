<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Copy, GripVertical, PenLine, Quote } from '../../ui/icons'
import { trackPointerDrag } from '../../utils/pointerDrag'
import type { PdfHighlightColor } from '../../types/pdf'
import { PDF_HIGHLIGHT_COLORS } from './usePdfAnnotations'

export interface PdfNoteTargetOption {
  id: string
  noteId: string
  title: string
}

const props = defineProps<{
  visible: boolean
  x: number
  y: number
  page: number
  quote: string
  activeColor: PdfHighlightColor
  noteTargets: PdfNoteTargetOption[]
  defaultTargetNoteId: string | null
}>()

const emit = defineEmits<{
  highlight: [color: PdfHighlightColor]
  'add-note': [color: PdfHighlightColor]
  'cite-in-note': [targetNoteId: string]
  'copy-citation': []
  'drag-start': []
  'drag-end': []
  close: []
}>()

const { t } = useI18n()
const notePickerOpen = ref(false)
const dragging = ref(false)
const dragX = ref(0)
const dragY = ref(0)
const hoveredNoteTitle = ref<string | null>(null)

let cancelDrag: (() => void) | null = null
let highlightedDropEl: HTMLElement | null = null

const primaryTargetId = computed(() =>
  props.defaultTargetNoteId
  ?? props.noteTargets[0]?.noteId
  ?? null,
)

function resolveDropTarget(clientX: number, clientY: number): { el: HTMLElement; noteId: string; title: string } | null {
  const hit = document.elementFromPoint?.(clientX, clientY)
  if (!hit) return null

  const paneTarget = hit.closest<HTMLElement>('[data-pdf-note-drop-id]')
  if (paneTarget) {
    const noteId = paneTarget.dataset.pdfNoteDropId?.trim() ?? ''
    if (noteId) {
      const title = paneTarget.dataset.pdfNoteDropTitle?.trim() || t('workspace.untitledNote')
      return { el: paneTarget, noteId, title }
    }
  }

  const tabTarget = hit.closest<HTMLElement>('[data-tab-kind="note"][data-note-id]')
  if (tabTarget) {
    const noteId = tabTarget.dataset.noteId?.trim() ?? ''
    if (noteId) {
      const title = tabTarget.getAttribute('title') || t('workspace.untitledNote')
      return { el: tabTarget, noteId, title }
    }
  }

  return null
}

function clearDropHighlight() {
  if (highlightedDropEl) {
    highlightedDropEl.classList.remove('title-tab--pdf-drop-target', 'is-pdf-drop-hover')
    highlightedDropEl = null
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
      emit('drag-start')
    },
    onMove: (e) => {
      dragX.value = e.clientX
      dragY.value = e.clientY
      const target = resolveDropTarget(e.clientX, e.clientY)
      if (target?.el !== highlightedDropEl) {
        clearDropHighlight()
        if (target) {
          target.el.classList.add(
            target.el.hasAttribute('data-pdf-note-drop-id')
              ? 'is-pdf-drop-hover'
              : 'title-tab--pdf-drop-target',
          )
          highlightedDropEl = target.el
          hoveredNoteTitle.value = target.title
        }
      }
    },
    onEnd: (e) => {
      const target = resolveDropTarget(e.clientX, e.clientY)
      clearDropHighlight()
      dragging.value = false
      emit('drag-end')
      if (target?.noteId) {
        emit('cite-in-note', target.noteId)
      }
    },
    onAbort: () => {
      clearDropHighlight()
      dragging.value = false
      emit('drag-end')
    },
    onFinish: () => {
      cancelDrag = null
      clearDropHighlight()
      dragging.value = false
      emit('drag-end')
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
  clearDropHighlight()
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
