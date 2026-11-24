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
    { rating: 1 as FsrsRating, label: t('flashcards.ratings.again'), interval: formatInterval(p.againSecs, t), tone: 'danger' },
    { rating: 2 as FsrsRating, label: t('flashcards.ratings.hard'), interval: formatInterval(p.hardSecs, t), tone: 'warn' },
    { rating: 3 as FsrsRating, label: t('flashcards.ratings.good'), interval: formatInterval(p.goodSecs, t), tone: 'accent' },
    { rating: 4 as FsrsRating, label: t('flashcards.ratings.easy'), interval: formatInterval(p.easySecs, t), tone: 'success' },
  ]
})
</script>

<template>
  <div class="tw:flex tw:flex-1 tw:flex-col tw:items-center tw:justify-center tw:px-6 tw:py-8">
    <div class="tw:w-full tw:max-w-[680px] tw:flex tw:flex-col tw:gap-5">
      <div class="tw:flex tw:items-center tw:justify-between tw:gap-3">
        <button
          type="button"
          class="nv-btn tw:inline-flex tw:items-center tw:gap-1.5 tw:text-[12.5px] tw:text-content-muted"
          @click="emit('exit')"
        >
          <ArrowLeft :size="14" />
          <span>{{ t('flashcards.session.exit') }}</span>
        </button>

        <div v-if="totalInSession > 0" class="tw:flex tw:items-center tw:gap-3 tw:text-[12px] tw:text-content-muted">
          <span>{{ progressCurrent }} / {{ totalInSession }}</span>
          <div class="tw:h-1.5 tw:w-28 tw:overflow-hidden tw:rounded-full tw:bg-(--hover-strong)">
            <div
              class="tw:h-full tw:rounded-full tw:bg-accent tw:transition-[width] tw:duration-200"
              :style="{ width: `${progressPercent}%` }"
            />
          </div>
        </div>
      </div>

      <div
        v-if="completed"
        class="tw:flex tw:flex-col tw:items-center tw:gap-4 tw:rounded-[calc(14px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--bg-secondary,transparent) tw:p-10 tw:text-center"
      >
        <CheckCircle2 :size="36" class="tw:text-accent" />
        <div class="tw:text-[18px] tw:font-semibold tw:text-content-primary">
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
        class="tw:flex tw:flex-col tw:gap-6 tw:rounded-[calc(14px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--bg-secondary,transparent) tw:p-7"
      >
        <div class="tw:flex tw:items-center tw:justify-between tw:gap-3">
          <button
            type="button"
            class="tw:inline-flex tw:items-center tw:gap-1.5 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:border-0 tw:bg-(--hover) tw:px-2.5 tw:py-1 tw:text-[12px] tw:text-content-secondary tw:cursor-pointer hover:tw:bg-(--hover-strong)"
            @click="emit('open-note', card.noteId)"
          >
            <NvNoteIcon :value="card.noteIcon || '📄'" :size="12" />
            <span class="tw:truncate tw:max-w-[260px]">{{ card.noteTitle || t('workspace.untitledNote') }}</span>
          </button>

          <button
            type="button"
            class="nv-btn tw:inline-flex tw:items-center tw:gap-1 tw:text-[11.5px] tw:text-content-muted"
            :title="t('flashcards.session.suspendTooltip')"
            :disabled="submitting"
            @click="emit('suspend')"
          >
            <Pause :size="12" />
            <span>{{ t('flashcards.session.suspend') }}</span>
          </button>
        </div>

        <FlashcardCardFace :card="card" :revealed="revealed" />

        <div class="tw:flex tw:items-center tw:justify-center tw:pt-2">
          <button
            v-if="!revealed"
            type="button"
            class="nv-btn nv-btn--primary tw:inline-flex tw:items-center tw:gap-2 tw:px-6 tw:py-2.5 tw:text-[13.5px]"
            @click="emit('reveal')"
          >
            <Eye :size="15" />
            <span>{{ t('flashcards.session.showAnswer') }}</span>
            <span class="nv-kbd tw:text-[10px]">Space</span>
          </button>

          <div v-else class="tw:grid tw:w-full tw:grid-cols-2 sm:tw:grid-cols-4 tw:gap-2.5">
            <button
              v-for="btn in ratingButtons"
              :key="btn.rating"
              type="button"
              :disabled="submitting"
              class="tw:flex tw:flex-col tw:items-center tw:gap-1 tw:rounded-[calc(10px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-transparent tw:px-3 tw:py-2.5 tw:cursor-pointer tw:transition-colors hover:tw:bg-(--hover)"
              @click="emit('rate', btn.rating)"
            >
              <span class="tw:flex tw:items-center tw:gap-1.5 tw:text-[13px] tw:font-medium tw:text-content-primary">
                <span>{{ btn.label }}</span>
                <span class="nv-kbd tw:text-[10px]">{{ btn.rating }}</span>
              </span>
              <span class="tw:text-[11px] tw:text-content-muted">{{ btn.interval }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
