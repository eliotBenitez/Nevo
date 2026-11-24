import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { flashcardsCommands } from '../../tauri/flashcards'
import type {
  FlashcardFilter,
  FlashcardReviewItem,
  FsrsRating,
} from '../../types/flashcards'

export function formatInterval(seconds: number, t: (key: string, params?: Record<string, unknown>) => string): string {
  const safe = Math.max(60, Math.round(seconds))
  if (safe < 3600) {
    const mins = Math.max(1, Math.round(safe / 60))
    return t('flashcards.intervals.minutes', { n: mins })
  }
  if (safe < 86400) {
    const hours = Math.max(1, Math.round(safe / 3600))
    return t('flashcards.intervals.hours', { n: hours })
  }
  const days = Math.max(1, Math.round(safe / 86400))
  if (days < 30) {
    return t('flashcards.intervals.days', { n: days })
  }
  if (days < 365) {
    const months = Math.max(1, Math.round(days / 30))
    return t('flashcards.intervals.months', { n: months })
  }
  const years = Math.max(1, Math.round((days / 365) * 10) / 10)
  return t('flashcards.intervals.years', { n: years })
}

export interface UseFlashcardsSessionOptions {
  getWorkspacePath: () => string | null | undefined
  onSessionChange?: () => void | Promise<void>
  onExit?: () => void
  enableKeyboard?: boolean
}

export function useFlashcardsSession(options: UseFlashcardsSessionOptions) {
  const queue = ref<FlashcardReviewItem[]>([])
  const currentIndex = ref(0)
  const revealed = ref(false)
  const loading = ref(false)
  const submitting = ref(false)
  const error = ref<string | null>(null)
  const active = ref(false)
  const reviewedCount = ref(0)
  const againCount = ref(0)
  const activeFilter = ref<FlashcardFilter>({})

  const currentCard = computed<FlashcardReviewItem | null>(() => {
    if (!active.value) return null
    return queue.value[currentIndex.value] ?? null
  })

  const completed = computed(() =>
    active.value
    && currentIndex.value >= queue.value.length
    && (queue.value.length > 0 || reviewedCount.value > 0),
  )
  const totalInSession = computed(() => queue.value.length)
  const progressCurrent = computed(() => Math.min(currentIndex.value + (completed.value ? 0 : 1), queue.value.length))

  async function start(filter: FlashcardFilter = {}): Promise<boolean> {
    const workspacePath = options.getWorkspacePath()
    if (!workspacePath) return false
    loading.value = true
    error.value = null
    activeFilter.value = filter
    try {
      const items = await flashcardsCommands.getDueQueue(workspacePath, filter, 100)
      queue.value = items
      currentIndex.value = 0
      revealed.value = false
      reviewedCount.value = 0
      againCount.value = 0
      active.value = items.length > 0
      return items.length > 0
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
      active.value = false
      return false
    } finally {
      loading.value = false
    }
  }

  function reveal() {
    if (!currentCard.value || revealed.value) return
    revealed.value = true
  }

  async function rate(rating: FsrsRating) {
    const workspacePath = options.getWorkspacePath()
    const card = currentCard.value
    if (!workspacePath || !card || submitting.value) return
    submitting.value = true
    error.value = null
    try {
      const result = await flashcardsCommands.reviewCard(workspacePath, card.id, rating)
      reviewedCount.value += 1
      if (rating === 1) {
        againCount.value += 1
        // Re-queue missed card at the end of the current session with authoritative FSRS state & previews.
        queue.value = [
          ...queue.value,
          {
            ...card,
            state: result.state,
            lapses: result.lapses,
            due: result.nextDue,
            previews: result.previews,
          },
        ]
      }
      revealed.value = false
      currentIndex.value += 1
      await options.onSessionChange?.()
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      submitting.value = false
    }
  }

  async function suspendCurrent() {
    const workspacePath = options.getWorkspacePath()
    const card = currentCard.value
    if (!workspacePath || !card || submitting.value) return
    submitting.value = true
    error.value = null
    try {
      await flashcardsCommands.setSuspended(workspacePath, card.id, true)
      queue.value = queue.value.filter((_, idx) => idx !== currentIndex.value)
      revealed.value = false
      await options.onSessionChange?.()
      if (queue.value.length === 0 && reviewedCount.value === 0) {
        exit()
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      submitting.value = false
    }
  }

  function exit() {
    active.value = false
    queue.value = []
    currentIndex.value = 0
    revealed.value = false
    options.onExit?.()
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (!active.value) return
    const target = event.target as HTMLElement | null
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      exit()
      return
    }
    if (!currentCard.value) return

    if (!revealed.value && (event.code === 'Space' || event.key === 'Enter')) {
      event.preventDefault()
      reveal()
      return
    }
    if (revealed.value && !submitting.value) {
      if (event.key === '1') { event.preventDefault(); void rate(1) }
      else if (event.key === '2') { event.preventDefault(); void rate(2) }
      else if (event.key === '3') { event.preventDefault(); void rate(3) }
      else if (event.key === '4') { event.preventDefault(); void rate(4) }
    }
  }

  if (options.enableKeyboard !== false) {
    onMounted(() => {
      window.addEventListener('keydown', handleKeyDown)
    })
    onBeforeUnmount(() => {
      window.removeEventListener('keydown', handleKeyDown)
    })
  }

  return {
    queue,
    currentIndex,
    currentCard,
    revealed,
    loading,
    submitting,
    error,
    active,
    completed,
    reviewedCount,
    againCount,
    totalInSession,
    progressCurrent,
    activeFilter,
    start,
    reveal,
    rate,
    suspendCurrent,
    exit,
    handleKeyDown,
  }
}
