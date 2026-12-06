import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { flashcardsCommands } from '../tauri/flashcards'
import type { FlashcardsSummary } from '../types/flashcards'

export const useFlashcardsStore = defineStore('flashcards', () => {
  const summary = ref<FlashcardsSummary | null>(null)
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

  function reset() {
    summary.value = null
    loading.value = false
    error.value = null
  }

  return {
    summary,
    dueCount,
    totalCount,
    loading,
    error,
    refreshSummary,
    reset,
  }
})
