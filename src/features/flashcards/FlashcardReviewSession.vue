<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowLeft, CheckCircle2, Eye, Pause } from '../../ui/icons'
import NvNoteIcon from '../../ui/primitives/NvNoteIcon.vue'
import type { FlashcardReviewItem, FsrsRating } from '../../types/flashcards'
import { formatInterval } from './useFlashcardsSession'
import FlashcardCardFace from './FlashcardCardFace.vue'

const props = defineProps<{
  card: FlashcardReviewItem | null
  revealed: boolean
  completed: boolean
  submitting: boolean
  error?: string | null
  progressCurrent: number
  totalInSession: number
  reviewedCount: number
  againCount: number
}>()

const emit = defineEmits<{
  reveal: []
  rate: [rating: FsrsRating]
  suspend: []
  exit: []
  'open-note': [noteId: string]
}>()

const { t } = useI18n()

const progressPercent = computed(() => {
  if (!props.totalInSession) return 0
  if (props.completed) return 100
  return Math.round(((props.progressCurrent - 1) / props.totalInSession) * 100)
})

const ratingButtons = computed(() => {
  if (!props.card) return []
  const p = props.card.previews
  return [
    {
      rating: 1 as FsrsRating,
      label: t('flashcards.ratings.again'),
      interval: formatInterval(p.againSecs, t),
      toneClass: 'tw:border-(--danger-line) tw:bg-(--danger-soft) tw:text-(--danger) hover:tw:brightness-110',
    },
    {
      rating: 2 as FsrsRating,
      label: t('flashcards.ratings.hard'),
      interval: formatInterval(p.hardSecs, t),
      toneClass: 'tw:border-(--border-default) tw:bg-(--surface-warning) tw:text-(--warning) hover:tw:brightness-110',
    },
    {
      rating: 3 as FsrsRating,
      label: t('flashcards.ratings.good'),
      interval: formatInterval(p.goodSecs, t),
      toneClass: 'tw:border-(--accent) tw:bg-(--accent-soft) tw:text-accent hover:tw:brightness-110',
    },
    {
      rating: 4 as FsrsRating,
      label: t('flashcards.ratings.easy'),
      interval: formatInterval(p.easySecs, t),
      toneClass: 'tw:border-(--success-line) tw:bg-(--success-soft) tw:text-(--success) hover:tw:brightness-110',
    },
  ]
})
</script>

<template>
  <div class="tw:flex tw:h-full tw:min-h-0 tw:flex-1 tw:flex-col">
    <header class="tw:flex tw:min-h-[50px] tw:shrink-0 tw:items-center tw:justify-between tw:gap-3 tw:border-0 tw:border-b tw:border-solid tw:border-b-(--border-subtle) tw:px-6 tw:py-2">
      <button
        type="button"
        class="nv-btn tw:inline-flex tw:items-center tw:gap-1.5 tw:text-[12.5px] tw:text-content-secondary"
        @click="emit('exit')"
      >
        <ArrowLeft :size="14" />
        <span>{{ t('flashcards.session.exit') }}</span>
      </button>

      <div v-if="totalInSession > 0" class="tw:flex tw:items-center tw:gap-3 tw:text-[12px] tw:font-medium tw:text-content-muted">
        <span class="tw:tabular-nums">{{ progressCurrent }} / {{ totalInSession }}</span>
        <div class="tw:h-1.5 tw:w-32 tw:overflow-hidden tw:rounded-full tw:bg-(--surface-subtle)">
          <div
            class="tw:h-full tw:rounded-full tw:bg-accent tw:transition-[width] tw:duration-200"
            :style="{ width: `${progressPercent}%` }"
          />
        </div>
      </div>
    </header>

    <div class="tw:flex tw:flex-1 tw:flex-col tw:items-center tw:justify-center tw:px-6 tw:py-8">
      <div class="tw:flex tw:w-full tw:max-w-[680px] tw:flex-col tw:gap-4">
        <div
          v-if="props.error"
          class="tw:rounded-[var(--radius-md)] tw:border tw:border-solid tw:border-(--danger-line) tw:bg-(--danger-soft) tw:px-4 tw:py-3 tw:text-[13px] tw:text-(--danger)"
        >
          {{ props.error }}
        </div>
        <div
          v-if="completed"
          class="tw:flex tw:flex-col tw:items-center tw:gap-4 tw:rounded-[var(--radius-xl)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:p-10 tw:text-center tw:shadow-(--shadow-raised)"
        >
          <div class="tw:grid tw:size-12 tw:place-items-center tw:rounded-[14px] tw:bg-(--accent-soft) tw:text-accent">
            <CheckCircle2 :size="24" />
          </div>
          <div class="tw:text-[19px] tw:font-semibold tw:tracking-[-0.02em] tw:text-content-primary">
            {{ t('flashcards.session.completedTitle') }}
          </div>
          <div class="tw:text-[13.5px] tw:text-content-muted">
            {{ t('flashcards.session.completedSummary', { reviewed: reviewedCount, again: againCount }) }}
          </div>
          <button type="button" class="nv-btn nv-btn--primary tw:mt-2" @click="emit('exit')">
            {{ t('flashcards.session.backToDecks') }}
          </button>
        </div>

        <div
          v-else-if="card"
          class="tw:flex tw:min-h-[320px] tw:flex-col tw:justify-between tw:gap-6 tw:rounded-[var(--radius-xl)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:p-7 tw:shadow-(--shadow-raised)"
        >
          <div class="tw:flex tw:items-center tw:justify-between tw:gap-3">
            <button
              type="button"
              class="tw:inline-flex tw:items-center tw:gap-1.5 tw:rounded-[var(--radius-sm)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-subtle) tw:px-2.5 tw:py-1 tw:text-[12px] tw:text-content-secondary tw:cursor-pointer tw:transition-colors hover:tw:bg-(--hover-strong) hover:tw:text-content-primary"
              @click="emit('open-note', card.noteId)"
            >
              <NvNoteIcon :value="card.noteIcon || '📄'" :size="12" />
              <span class="tw:max-w-[260px] tw:truncate">{{ card.noteTitle || t('workspace.untitledNote') }}</span>
            </button>

            <button
              type="button"
              class="nv-btn tw:inline-flex tw:items-center tw:gap-1.5 tw:text-[11.5px] tw:text-content-muted"
              :title="t('flashcards.session.suspendTooltip')"
              :disabled="submitting"
              @click="emit('suspend')"
            >
              <Pause :size="12" />
              <span>{{ t('flashcards.session.suspend') }}</span>
            </button>
          </div>

          <FlashcardCardFace :card="card" :revealed="revealed" />

          <div class="tw:flex tw:items-center tw:justify-center tw:border-0 tw:border-t tw:border-solid tw:border-t-(--border-subtle) tw:pt-5">
            <button
              v-if="!revealed"
              type="button"
              class="nv-btn nv-btn--primary tw:inline-flex tw:items-center tw:gap-2.5 tw:px-6 tw:py-2.5 tw:text-[13.5px] tw:font-medium"
              @click="emit('reveal')"
            >
              <Eye :size="15" />
              <span>{{ t('flashcards.session.showAnswer') }}</span>
              <span class="tw:rounded-[4px] tw:bg-black/15 tw:px-1.5 tw:py-0.5 tw:font-nv-mono tw:text-[10.5px] tw:leading-none">Space</span>
            </button>

            <div v-else class="tw:grid tw:w-full tw:grid-cols-2 sm:tw:grid-cols-4 tw:gap-2.5">
              <button
                v-for="btn in ratingButtons"
                :key="btn.rating"
                type="button"
                :disabled="submitting"
                class="tw:relative tw:flex tw:flex-col tw:items-center tw:gap-1 tw:rounded-[var(--radius-md)] tw:border tw:border-solid tw:px-3 tw:py-2.5 tw:cursor-pointer tw:transition-[filter,transform] tw:duration-120 active:tw:scale-[0.98]"
                :class="btn.toneClass"
                @click="emit('rate', btn.rating)"
              >
                <span class="tw:absolute tw:top-1.5 tw:right-2 tw:font-nv-mono tw:text-[10px] tw:opacity-65">{{ btn.rating }}</span>
                <span class="tw:text-[13px] tw:font-semibold">{{ btn.label }}</span>
                <span class="tw:text-[11.5px] tw:font-medium tw:opacity-85">{{ btn.interval }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
