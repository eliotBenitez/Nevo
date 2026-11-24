import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { flashcardsCommands } from '../tauri/flashcards'
import type { FlashcardsSummary, NoteFlashcardsStats } from '../types/flashcards'

export const useFlashcardsStore = defineStore('flashcards', () => {
  const summary = ref<FlashcardsSummary | null>(null)
  const noteStats = ref<NoteFlashcardsStats | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)

  const dueCount = computed(() => summary.value?.dueCount ?? 0)
  const totalCount = computed(() => summary.value?.totalCount ?? 0)

  async function refreshSummary(workspacePath: string | null | undefined) {
    if (!workspacePath) {
      summary.value = null
      return
    }
    loading.value = true
    error.value = null
    try {
      summary.value = await flashcardsCommands.getSummary(workspacePath)
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      loading.value = false
    }
  }

  async function syncWorkspace(workspacePath: string | null | undefined) {
    if (!workspacePath) return
    loading.value = true
    error.value = null
    try {
      summary.value = await flashcardsCommands.syncWorkspace(workspacePath)
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      loading.value = false
    }
  }

  async function refreshNoteStats(
    workspacePath: string | null | undefined,
    noteId: string | null | undefined,
  ) {
    if (!workspacePath || !noteId) {
      noteStats.value = null
      return
    }
    try {
      noteStats.value = await flashcardsCommands.getNoteStats(workspacePath, noteId)
    } catch {
      noteStats.value = null
    }
  }

  function reset() {
    summary.value = null
    noteStats.value = null
    loading.value = false
    error.value = null
  }

  return {
    summary,
    noteStats,
    dueCount,
    totalCount,
    loading,
    error,
    refreshSummary,
    syncWorkspace,
    refreshNoteStats,
    reset,
  }
})
