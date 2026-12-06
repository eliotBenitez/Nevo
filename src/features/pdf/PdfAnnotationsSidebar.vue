<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Quote, Trash2 } from '../../ui/icons'
import type { PdfAnnotation } from '../../types/pdf'

const props = defineProps<{
  annotations: PdfAnnotation[]
  activeAnnotationId: string | null
  canCite: boolean
}>()

const emit = defineEmits<{
  jump: [page: number, id: string]
  'update-comment': [id: string, comment: string]
  cite: [annotation: PdfAnnotation]
  delete: [id: string]
}>()

const { t } = useI18n()
const editingId = ref<string | null>(null)
const draftComment = ref('')

const sortedAnnotations = computed(() =>
  [...props.annotations].sort((a, b) => a.page - b.page || a.createdAt.localeCompare(b.createdAt)),
)

function startEdit(ann: PdfAnnotation) {
  editingId.value = ann.id
  draftComment.value = ann.comment
}

function commitEdit(id: string) {
  if (editingId.value !== id) return
  editingId.value = null
  emit('update-comment', id, draftComment.value)
}
</script>

<template>
  <aside class="pdf-annotations-sidebar" :aria-label="t('pdfViewer.annotationsTitle')">
    <header class="pdf-annotations-sidebar__header">
      <h2 class="pdf-annotations-sidebar__title">{{ t('pdfViewer.annotationsTitle') }}</h2>
      <span class="pdf-annotations-sidebar__count">{{ sortedAnnotations.length }}</span>
    </header>

    <div v-if="sortedAnnotations.length === 0" class="pdf-annotations-sidebar__empty">
      {{ t('pdfViewer.annotationsEmpty') }}
    </div>

    <div v-else class="pdf-annotations-sidebar__list">
      <article
        v-for="ann in sortedAnnotations"
        :key="ann.id"
        class="pdf-annotation-card"
        :class="{ 'is-active': activeAnnotationId === ann.id }"
        @click="emit('jump', ann.page, ann.id)"
      >
        <div class="pdf-annotation-card__meta">
          <span class="pdf-annotation-card__swatch" :class="`pdf-color-dot--${ann.color}`" />
          <span class="pdf-annotation-card__page">{{ t('pdfViewer.pageLabel', { page: ann.page }) }}</span>
          <div class="pdf-annotation-card__actions" @click.stop>
            <button
              v-if="canCite"
              type="button"
              class="pdf-annotation-card__btn"
              :title="t('pdfViewer.citeInNote')"
              :aria-label="t('pdfViewer.citeInNote')"
              @click="emit('cite', ann)"
            >
              <Quote :size="13" />
            </button>
            <button
              type="button"
              class="pdf-annotation-card__btn is-danger"
              :title="t('pdfViewer.deleteAnnotation')"
              :aria-label="t('pdfViewer.deleteAnnotation')"
              @click="emit('delete', ann.id)"
            >
              <Trash2 :size="13" />
            </button>
          </div>
        </div>

        <blockquote class="pdf-annotation-card__quote">{{ ann.quote }}</blockquote>

        <div v-if="editingId === ann.id" class="pdf-annotation-card__editor" @click.stop>
          <textarea
            v-model="draftComment"
            class="pdf-annotation-card__textarea"
            rows="2"
            :placeholder="t('pdfViewer.commentPlaceholder')"
            @keydown.meta.enter="commitEdit(ann.id)"
            @keydown.ctrl.enter="commitEdit(ann.id)"
            @blur="commitEdit(ann.id)"
          />
        </div>
        <button
          v-else
          type="button"
          class="pdf-annotation-card__comment-btn"
          @click.stop="startEdit(ann)"
        >
          {{ ann.comment.trim() || t('pdfViewer.addComment') }}
        </button>
      </article>
    </div>
  </aside>
</template>
