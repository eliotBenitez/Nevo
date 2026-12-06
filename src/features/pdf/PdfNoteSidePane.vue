<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ExternalLink } from '../../ui/icons'
import NvSelect from '../../ui/primitives/NvSelect.vue'
import { useWorkspaceStore } from '../../stores/workspace'
import { parsePdfCitationHref } from '../../core/pdf/pdfLink'
import type { BlockNode, NoteDocument } from '../../types/note'

const props = defineProps<{
  targetNoteId: string | null
  noteOptions: Array<{ id: string; title: string }>
  refreshTick: number
  isDraggingCitation: boolean
}>()

const emit = defineEmits<{
  'update:targetNoteId': [noteId: string]
  'open-note': [noteId: string]
  'jump-page': [page: number]
}>()

const { t } = useI18n()
const workspaceStore = useWorkspaceStore()

const noteDoc = ref<NoteDocument | null>(null)
const loading = ref(false)

const selectedTitle = computed(() =>
  props.noteOptions.find(opt => opt.id === props.targetNoteId)?.title
  ?? noteDoc.value?.title
  ?? t('workspace.untitledNote'),
)

const selectOptions = computed(() =>
  props.noteOptions.map(opt => ({ value: opt.id, label: opt.title })),
)

interface RenderedBlock {
  key: string
  kind: 'heading' | 'blockquote' | 'paragraph'
  lines: Array<{ text: string; pdfPage?: number }>
}

function extractInlineParts(node: BlockNode): Array<{ text: string; pdfPage?: number }> {
  const parts: Array<{ text: string; pdfPage?: number }> = []
  const children = Array.isArray(node.content) ? node.content : []
  for (const child of children) {
    if (child.type === 'text' && typeof child.text === 'string') {
      const linkMark = Array.isArray(child.marks)
        ? child.marks.find(m => m.type === 'link' && typeof m.attrs?.href === 'string')
        : undefined
      const href = typeof linkMark?.attrs?.href === 'string' ? linkMark.attrs.href : ''
      const parsed = href ? parsePdfCitationHref(href) : null
      parts.push({ text: child.text, pdfPage: parsed?.page })
    } else if (Array.isArray(child.content)) {
      parts.push(...extractInlineParts(child))
    }
  }
  return parts
}

const renderedBlocks = computed<RenderedBlock[]>(() => {
  const blocks = Array.isArray(noteDoc.value?.content?.content) ? noteDoc.value.content.content : []
  const out: RenderedBlock[] = []
  blocks.forEach((block, idx) => {
    if (block.type === 'blockquote') {
      const inner = Array.isArray(block.content) ? block.content : []
      const lines = inner.flatMap(child => extractInlineParts(child))
      if (lines.length > 0) out.push({ key: `bq-${idx}`, kind: 'blockquote', lines })
      return
    }
    const lines = extractInlineParts(block)
    if (lines.length === 0) return
    out.push({
      key: `b-${idx}`,
      kind: block.type === 'heading' ? 'heading' : 'paragraph',
      lines,
    })
  })
  return out
})

async function loadTargetNote() {
  const id = props.targetNoteId
  const backend = workspaceStore.backend
  if (!id || !backend) {
    noteDoc.value = null
    return
  }
  loading.value = true
  try {
    noteDoc.value = await backend.loadNoteWithContent(id)
  } catch {
    noteDoc.value = null
  } finally {
    loading.value = false
  }
}

watch([() => props.targetNoteId, () => props.refreshTick], () => {
  void loadTargetNote()
}, { immediate: true })
</script>

<template>
  <section
    class="pdf-note-pane"
    :data-pdf-note-drop-id="targetNoteId || undefined"
    :data-pdf-note-drop-title="selectedTitle"
    :aria-label="t('pdfViewer.noteTab')"
  >
    <div class="pdf-note-pane__header">
      <div class="pdf-note-pane__select">
        <NvSelect
          :model-value="targetNoteId ?? ''"
          :options="selectOptions"
          :placeholder="t('pdfViewer.noNotesAvailable')"
          :empty-text="t('pdfViewer.noNotesAvailable')"
          :aria-label="t('pdfViewer.selectNote')"
          min-width="0px"
          @update:model-value="emit('update:targetNoteId', $event)"
        />
      </div>
      <button
        v-if="targetNoteId"
        type="button"
        class="pdf-note-pane__open-btn"
        :title="t('pdfViewer.openNote')"
        :aria-label="t('pdfViewer.openNote')"
        @click="emit('open-note', targetNoteId)"
      >
        <ExternalLink :size="14" />
      </button>
    </div>

    <div class="pdf-note-pane__body">
      <div v-if="!targetNoteId" class="pdf-note-pane__empty">
        {{ t('pdfViewer.noNotesAvailable') }}
      </div>
      <div v-else-if="loading && !noteDoc" class="pdf-note-pane__empty">
        {{ t('pdfViewer.loading') }}
      </div>
      <template v-else>
        <template v-for="block in renderedBlocks" :key="block.key">
          <blockquote v-if="block.kind === 'blockquote'" class="pdf-note-pane__quote">
            <template v-for="(part, pIdx) in block.lines" :key="pIdx">
              <button
                v-if="part.pdfPage"
                type="button"
                class="pdf-note-pane__link"
                @click="emit('jump-page', part.pdfPage)"
              >
                {{ part.text }}
              </button>
              <span v-else>{{ part.text }}</span>
            </template>
          </blockquote>
          <div
            v-else
            class="pdf-note-pane__block"
            :class="{ 'pdf-note-pane__heading': block.kind === 'heading' }"
          >
            <template v-for="(part, pIdx) in block.lines" :key="pIdx">
              <button
                v-if="part.pdfPage"
                type="button"
                class="pdf-note-pane__link"
                @click="emit('jump-page', part.pdfPage)"
              >
                {{ part.text }}
              </button>
              <span v-else>{{ part.text }}</span>
            </template>
          </div>
        </template>
      </template>
    </div>

    <div
      v-if="targetNoteId"
      class="pdf-note-pane__dropzone"
      :class="{ 'is-dragging': isDraggingCitation }"
    >
      {{ isDraggingCitation ? t('pdfViewer.dropZoneActive') : t('pdfViewer.dropZoneHint') }}
    </div>
  </section>
</template>
