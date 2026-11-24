<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { CheckCircle2, Folder, Layers, Play, RefreshCw, Tag } from '../../ui/icons'
import { useFlashcardsStore } from '../../stores/flashcards'
import type { FlashcardFilter } from '../../types/flashcards'
import { useFlashcardsSession } from './useFlashcardsSession'
import FlashcardReviewSession from './FlashcardReviewSession.vue'

const props = defineProps<{
  workspacePath: string | null
}>()

const emit = defineEmits<{
  'open-note': [noteId: string]
}>()

const { t } = useI18n()
const route = useRoute()
const flashcardsStore = useFlashcardsStore()
const { summary, loading, error } = storeToRefs(flashcardsStore)

const routeNoteId = computed(() => {
  const raw = route.query.noteId
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null
})

const session = useFlashcardsSession({
  getWorkspacePath: () => props.workspacePath,
  onSessionChange: () => flashcardsStore.refreshSummary(props.workspacePath),
})

async function startNoteDeck(noteId: string) {
  const started = await session.start({ noteId })
  if (!started) {
    await session.start({ noteId, includeUpcoming: true })
  }
}

async function loadInitial() {
  await flashcardsStore.refreshSummary(props.workspacePath)
  if (routeNoteId.value) {
    await startNoteDeck(routeNoteId.value)
  }
}

onMounted(() => {
  void loadInitial()
})

watch(() => props.workspacePath, () => {
  session.exit()
  void loadInitial()
})

watch(routeNoteId, (noteId) => {
  if (noteId) {
    void startNoteDeck(noteId)
  }
})

async function startDeck(filter: FlashcardFilter) {
  await session.start(filter)
}

async function rescan() {
  await flashcardsStore.syncWorkspace(props.workspacePath)
}
</script>

<template>
  <main class="tw:flex tw:h-full tw:min-h-0 tw:min-w-0 tw:flex-1 tw:flex-col tw:overflow-y-auto tw:rounded-(--island-radius) tw:bg-(--island-bg) tw:text-content-primary">
    <FlashcardReviewSession
      v-if="session.active.value && (session.currentCard.value || session.completed.value)"
      :card="session.currentCard.value"
      :revealed="session.revealed.value"
      :completed="session.completed.value"
      :submitting="session.submitting.value"
      :error="session.error.value"
      :progress-current="session.progressCurrent.value"
      :total-in-session="session.totalInSession.value"
      :reviewed-count="session.reviewedCount.value"
      :again-count="session.againCount.value"
      @reveal="session.reveal()"
      @rate="(r) => session.rate(r)"
      @suspend="session.suspendCurrent()"
      @exit="session.exit()"
      @open-note="(noteId) => emit('open-note', noteId)"
    />

    <div v-else class="tw:mx-auto tw:flex tw:w-full tw:max-w-[860px] tw:flex-col tw:gap-7 tw:px-6 tw:py-10">
      <div class="tw:flex tw:flex-wrap tw:items-center tw:justify-between tw:gap-4">
        <div class="tw:flex tw:items-center tw:gap-3.5">
          <div class="tw:grid tw:size-11 tw:place-items-center tw:rounded-[12px] tw:bg-(--accent-soft) tw:text-accent">
            <Layers :size="20" />
          </div>
          <div>
            <h1 class="tw:m-0 tw:text-[22px] tw:font-[620] tw:tracking-[-0.02em] tw:text-content-primary">
              {{ t('flashcards.title') }}
            </h1>
            <p class="tw:m-0 tw:mt-0.5 tw:text-[13px] tw:text-content-muted">
              {{ t('flashcards.subtitle') }}
            </p>
          </div>
        </div>

        <div class="tw:flex tw:items-center tw:gap-2">
          <button
            type="button"
            class="nv-btn tw:inline-flex tw:items-center tw:gap-1.5"
            :disabled="loading"
            @click="rescan"
          >
            <RefreshCw :size="14" :class="{ 'tw:animate-spin': loading }" />
            <span>{{ t('flashcards.actions.rescan') }}</span>
          </button>

          <button
            v-if="(summary?.dueCount ?? 0) > 0"
            type="button"
            class="nv-btn nv-btn--primary tw:inline-flex tw:items-center tw:gap-1.5"
            @click="startDeck({})"
          >
            <Play :size="14" />
            <span>{{ t('flashcards.actions.studyAll', { n: summary?.dueCount ?? 0 }) }}</span>
          </button>
        </div>
      </div>

      <div
        v-if="error || session.error.value"
        class="tw:rounded-[var(--radius-md)] tw:border tw:border-solid tw:border-(--danger-line) tw:bg-(--danger-soft) tw:px-4 tw:py-3 tw:text-[13px] tw:text-(--danger)"
      >
        {{ error || session.error.value }}
      </div>

      <div class="tw:grid tw:grid-cols-2 sm:tw:grid-cols-4 tw:gap-3">
        <div class="tw:rounded-[var(--radius-lg)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:p-4 tw:shadow-(--shadow-raised)">
          <div class="tw:text-[11.5px] tw:font-medium tw:text-content-muted">{{ t('flashcards.stats.due') }}</div>
          <div class="tw:mt-1.5 tw:text-[24px] tw:font-semibold tw:tabular-nums tw:tracking-[-0.02em] tw:text-accent">{{ summary?.dueCount ?? 0 }}</div>
        </div>
        <div class="tw:rounded-[var(--radius-lg)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:p-4 tw:shadow-(--shadow-raised)">
          <div class="tw:text-[11.5px] tw:font-medium tw:text-content-muted">{{ t('flashcards.stats.new') }}</div>
          <div class="tw:mt-1.5 tw:text-[24px] tw:font-semibold tw:tabular-nums tw:tracking-[-0.02em] tw:text-content-primary">{{ summary?.newCount ?? 0 }}</div>
        </div>
        <div class="tw:rounded-[var(--radius-lg)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:p-4 tw:shadow-(--shadow-raised)">
          <div class="tw:text-[11.5px] tw:font-medium tw:text-content-muted">{{ t('flashcards.stats.reviewedToday') }}</div>
          <div class="tw:mt-1.5 tw:text-[24px] tw:font-semibold tw:tabular-nums tw:tracking-[-0.02em] tw:text-content-primary">{{ summary?.reviewedToday ?? 0 }}</div>
        </div>
        <div class="tw:rounded-[var(--radius-lg)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:p-4 tw:shadow-(--shadow-raised)">
          <div class="tw:text-[11.5px] tw:font-medium tw:text-content-muted">{{ t('flashcards.stats.total') }}</div>
          <div class="tw:mt-1.5 tw:text-[24px] tw:font-semibold tw:tabular-nums tw:tracking-[-0.02em] tw:text-content-primary">{{ summary?.totalCount ?? 0 }}</div>
        </div>
      </div>

      <div
        v-if="summary && summary.totalCount === 0"
        class="tw:flex tw:flex-col tw:items-center tw:gap-2.5 tw:rounded-[var(--radius-lg)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:p-8 tw:text-center tw:shadow-(--shadow-raised)"
      >
        <div class="tw:grid tw:size-11 tw:place-items-center tw:rounded-[12px] tw:bg-(--surface-raised) tw:text-accent">
          <Layers :size="20" />
        </div>
        <div class="tw:text-[15px] tw:font-semibold tw:text-content-primary">
          {{ t('flashcards.empty.noCardsTitle') }}
        </div>
        <div class="tw:max-w-[440px] tw:text-[13px] tw:text-content-muted">
          {{ t('flashcards.empty.noCardsHint') }}
        </div>
      </div>

      <div
        v-else-if="summary && summary.dueCount === 0"
        class="tw:flex tw:flex-col tw:items-center tw:gap-3 tw:rounded-[var(--radius-lg)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:p-8 tw:text-center tw:shadow-(--shadow-raised)"
      >
        <div class="tw:grid tw:size-11 tw:place-items-center tw:rounded-[12px] tw:bg-(--success-soft) tw:text-(--success)">
          <CheckCircle2 :size="20" />
        </div>
        <div class="tw:text-[15px] tw:font-semibold tw:text-content-primary">
          {{ t('flashcards.empty.allCaughtUpTitle') }}
        </div>
        <button
          type="button"
          class="nv-btn"
          @click="startDeck({ includeUpcoming: true, noteId: routeNoteId ?? undefined })"
        >
          {{ t('flashcards.actions.practiceAhead') }}
        </button>
      </div>

      <div v-if="summary && summary.decks.length > 0" class="tw:flex tw:flex-col tw:gap-2.5">
        <div class="tw:text-[11.5px] tw:font-semibold tw:uppercase tw:tracking-[0.06em] tw:text-content-muted">
          {{ t('flashcards.sections.byFolder') }}
        </div>
        <div class="tw:flex tw:flex-col tw:gap-1.5">
          <button
            v-for="deck in summary.decks"
            :key="deck.folderId ?? '__root__'"
            type="button"
            class="tw:flex tw:items-center tw:justify-between tw:gap-3 tw:rounded-[var(--radius-md)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:px-4 tw:py-3 tw:text-left tw:cursor-pointer tw:transition-[background-color,border-color] tw:duration-120 hover:tw:border-(--border-default) hover:tw:bg-(--surface-subtle)"
            @click="startDeck({ folderId: deck.folderId ?? '__root__', includeUpcoming: deck.dueCount === 0 })"
          >
            <span class="tw:flex tw:min-w-0 tw:items-center tw:gap-2.5">
              <Folder :size="15" class="tw:shrink-0 tw:text-content-muted" />
              <span class="tw:truncate tw:text-[13.5px] tw:font-medium tw:text-content-primary">
                {{ deck.folderPath || t('flashcards.rootFolder') }}
              </span>
            </span>
            <span class="tw:flex tw:shrink-0 tw:items-center tw:gap-3 tw:text-[12px]">
              <span
                v-if="deck.dueCount > 0"
                class="tw:rounded-full tw:bg-(--accent-soft) tw:px-2 tw:py-0.5 tw:font-semibold tw:text-accent"
              >
                {{ t('flashcards.dueBadge', { n: deck.dueCount }) }}
              </span>
              <span class="tw:tabular-nums tw:text-content-muted">{{ deck.totalCount }}</span>
            </span>
          </button>
        </div>
      </div>

      <div v-if="summary && summary.tags.length > 0" class="tw:flex tw:flex-col tw:gap-2.5">
        <div class="tw:text-[11.5px] tw:font-semibold tw:uppercase tw:tracking-[0.06em] tw:text-content-muted">
          {{ t('flashcards.sections.byTag') }}
        </div>
        <div class="tw:flex tw:flex-wrap tw:gap-2">
          <button
            v-for="tagItem in summary.tags"
            :key="tagItem.tag"
            type="button"
            class="tw:inline-flex tw:items-center tw:gap-1.5 tw:rounded-full tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:px-3 tw:py-1.5 tw:text-[12.5px] tw:cursor-pointer tw:transition-[background-color,border-color] tw:duration-120 hover:tw:border-(--border-default) hover:tw:bg-(--surface-subtle)"
            @click="startDeck({ tag: tagItem.tag, includeUpcoming: tagItem.dueCount === 0 })"
          >
            <Tag :size="12" class="tw:text-content-muted" />
            <span class="tw:text-content-primary">{{ tagItem.tag }}</span>
            <span v-if="tagItem.dueCount > 0" class="tw:font-semibold tw:text-accent">{{ tagItem.dueCount }}</span>
            <span v-else class="tw:text-content-muted">{{ tagItem.totalCount }}</span>
          </button>
        </div>
      </div>
    </div>
  </main>
</template>
