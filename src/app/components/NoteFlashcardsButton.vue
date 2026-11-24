<script setup lang="ts">
import { watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Layers } from '../../ui/icons'
import { useWorkspaceStore } from '../../stores/workspace'
import { useNoteStore } from '../../stores/note'
import { useFlashcardsStore } from '../../stores/flashcards'
import type { NoteDocument } from '../../types/note'

const props = defineProps<{ note: NoteDocument | null }>()

const { t } = useI18n()
const router = useRouter()
const workspaceStore = useWorkspaceStore()
const noteStore = useNoteStore()
const flashcardsStore = useFlashcardsStore()
const { saveStatus } = storeToRefs(noteStore)
const { noteStats } = storeToRefs(flashcardsStore)

watch(
  () => [workspaceStore.activePath, props.note?.id] as const,
  ([workspacePath, noteId]) => {
    void flashcardsStore.refreshNoteStats(workspacePath, noteId)
  },
  { immediate: true },
)

watch(saveStatus, (next, prev) => {
  if (prev === 'saving' && next === 'saved') {
    void flashcardsStore.refreshNoteStats(workspaceStore.activePath, props.note?.id)
  }
})

function reviewNoteFlashcards() {
  if (!props.note?.id) return
  void router.push({ path: '/workspace/flashcards', query: { noteId: props.note.id } })
}
</script>

<template>
  <button
    v-if="note && noteStats && noteStats.noteId === note.id && noteStats.totalCount > 0"
    type="button"
    class="nv-btn tw:inline-flex tw:items-center tw:gap-1.5 tw:px-2 tw:text-[12px]"
    :class="noteStats.dueCount > 0 ? 'tw:text-accent' : 'tw:text-content-muted'"
    :title="t('flashcards.actions.reviewNote')"
    @click="reviewNoteFlashcards"
  >
    <Layers :size="13" />
    <span>{{ noteStats.dueCount > 0 ? noteStats.dueCount : noteStats.totalCount }}</span>
  </button>
</template>
