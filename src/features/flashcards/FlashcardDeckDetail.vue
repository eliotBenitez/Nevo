<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowLeft, Pause, Pencil, Play, Plus, Search, Trash2 } from '../../ui/icons'
import type { FlashcardDeckSummary, FlashcardItem } from '../../types/flashcards'

const props = defineProps<{
  title: string
  description?: string
  deck: FlashcardDeckSummary | null
  cards: FlashcardItem[]
  loading?: boolean
}>()

const emit = defineEmits<{
  back: []
  study: [includeUpcoming: boolean]
  'create-card': []
  'edit-card': [card: FlashcardItem]
  'delete-card': [card: FlashcardItem]
  'toggle-suspend': [card: FlashcardItem]
  'edit-deck': []
  'delete-deck': []
}>()

const { t } = useI18n()

const search = ref('')
const showSuspended = ref(true)

const filteredCards = computed(() => {
  const q = search.value.trim().toLowerCase()
  return props.cards.filter((card) => {
    if (!showSuspended.value && card.suspended) return false
    if (!q) return true
    return (
      card.front.toLowerCase().includes(q)
      || card.back.toLowerCase().includes(q)
      || card.hint.toLowerCase().includes(q)
      || card.tags.some((tag) => tag.toLowerCase().includes(q))
    )
  })
})

const nowIso = computed(() => new Date().toISOString())

function cardStatusLabel(card: FlashcardItem): { label: string; toneClass: string } {
  if (card.suspended) {
    return {
      label: t('flashcards.status.suspended'),
      toneClass: 'tw:bg-(--surface-subtle) tw:text-content-muted',
    }
  }
  if (card.state === 0) {
    return {
      label: t('flashcards.status.new'),
      toneClass: 'tw:bg-(--accent-soft) tw:text-accent',
    }
  }
  if (card.due <= nowIso.value) {
    return {
      label: t('flashcards.status.due'),
      toneClass: 'tw:bg-(--surface-warning) tw:text-(--warning)',
    }
  }
  return {
    label: t('flashcards.status.scheduled'),
    toneClass: 'tw:bg-(--success-soft) tw:text-(--success)',
  }
}
</script>

<template>
  <div class="tw:mx-auto tw:flex tw:w-full tw:max-w-[900px] tw:flex-col tw:gap-5 tw:px-6 tw:py-8">
    <div class="tw:flex tw:flex-wrap tw:items-start tw:justify-between tw:gap-4">
      <div class="tw:flex tw:items-start tw:gap-3">
        <button
          type="button"
          class="nv-btn nv-btn--icon tw:mt-0.5"
          :aria-label="t('flashcards.session.backToDecks')"
          @click="emit('back')"
        >
          <ArrowLeft :size="16" />
        </button>
        <div>
          <h1 class="tw:m-0 tw:text-[20px] tw:font-[620] tw:tracking-[-0.02em] tw:text-content-primary">
            {{ title }}
          </h1>
          <p v-if="description" class="tw:m-0 tw:mt-0.5 tw:text-[13px] tw:text-content-muted">
            {{ description }}
          </p>
        </div>
      </div>

      <div class="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        <template v-if="deck && deck.id !== 'default'">
          <button type="button" class="nv-btn tw:inline-flex tw:items-center tw:gap-1.5" @click="emit('edit-deck')">
            <Pencil :size="13" />
            <span>{{ t('flashcards.actions.editDeck') }}</span>
          </button>
          <button
            type="button"
            class="nv-btn tw:inline-flex tw:items-center tw:gap-1.5 tw:text-(--danger)"
            @click="emit('delete-deck')"
          >
            <Trash2 :size="13" />
            <span>{{ t('flashcards.actions.deleteDeck') }}</span>
          </button>
        </template>

        <button
          v-if="cards.length > 0"
          type="button"
          class="nv-btn tw:inline-flex tw:items-center tw:gap-1.5"
          @click="emit('study', (deck?.dueCount ?? 0) === 0)"
        >
          <Play :size="13" />
          <span>
            {{
              (deck?.dueCount ?? 0) > 0
                ? t('flashcards.actions.studyDueCount', { n: deck?.dueCount ?? 0 })
                : t('flashcards.actions.practiceAhead')
            }}
          </span>
        </button>

        <button
          type="button"
          class="nv-btn nv-btn--primary tw:inline-flex tw:items-center tw:gap-1.5"
          @click="emit('create-card')"
        >
          <Plus :size="14" />
          <span>{{ t('flashcards.actions.newCard') }}</span>
        </button>
      </div>
    </div>

    <div class="tw:flex tw:flex-wrap tw:items-center tw:justify-between tw:gap-3">
      <div class="tw:relative tw:flex-1 tw:min-w-[220px]">
        <Search :size="14" class="tw:pointer-events-none tw:absolute tw:top-1/2 tw:left-3 tw:-translate-y-1/2 tw:text-content-muted" />
        <input
          v-model="search"
          type="text"
          :placeholder="t('flashcards.browser.searchPlaceholder')"
          class="tw:w-full tw:rounded-[var(--radius-md)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:py-1.5 tw:pr-3 tw:pl-8 tw:font-nv-ui tw:text-[13px] tw:text-content-primary tw:outline-none focus:tw:border-(--accent)"
        />
      </div>

      <label class="tw:inline-flex tw:items-center tw:gap-2 tw:text-[12.5px] tw:text-content-secondary tw:cursor-pointer">
        <input v-model="showSuspended" type="checkbox" class="tw:accent-(--accent)" />
        <span>{{ t('flashcards.browser.showSuspended') }}</span>
      </label>
    </div>

    <div
      v-if="loading && cards.length === 0"
      class="tw:py-10 tw:text-center tw:text-[13px] tw:text-content-muted"
    >
      {{ t('flashcards.browser.loading') }}
    </div>

    <div
      v-else-if="filteredCards.length === 0"
      class="tw:flex tw:flex-col tw:items-center tw:gap-3 tw:rounded-[var(--radius-lg)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:p-8 tw:text-center"
    >
      <div class="tw:text-[14px] tw:font-medium tw:text-content-primary">
        {{ cards.length === 0 ? t('flashcards.empty.noCardsInDeckTitle') : t('flashcards.browser.noMatches') }}
      </div>
      <button
        v-if="cards.length === 0"
        type="button"
        class="nv-btn nv-btn--primary tw:inline-flex tw:items-center tw:gap-1.5"
        @click="emit('create-card')"
      >
        <Plus :size="14" />
        <span>{{ t('flashcards.actions.newCard') }}</span>
      </button>
    </div>

    <div v-else class="tw:flex tw:flex-col tw:gap-2">
      <div
        v-for="card in filteredCards"
        :key="card.id"
        class="tw:flex tw:items-start tw:justify-between tw:gap-4 tw:rounded-[var(--radius-md)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:px-4 tw:py-3"
        :class="{ 'tw:opacity-65': card.suspended }"
      >
        <div class="tw:min-w-0 tw:flex-1 tw:flex tw:flex-col tw:gap-1.5">
          <div class="tw:flex tw:flex-wrap tw:items-center tw:gap-1.5">
            <span
              class="tw:rounded-full tw:px-2 tw:py-0.5 tw:text-[11px] tw:font-medium"
              :class="cardStatusLabel(card).toneClass"
            >
              {{ cardStatusLabel(card).label }}
            </span>
            <span class="tw:rounded-full tw:bg-(--surface-subtle) tw:px-2 tw:py-0.5 tw:text-[11px] tw:text-content-muted">
              {{ card.cardKind === 'cloze' ? t('flashcards.cardModal.typeCloze') : t('flashcards.cardModal.typeQa') }}
            </span>
            <span
              v-for="tag in card.tags"
              :key="tag"
              class="tw:rounded-full tw:bg-(--surface-subtle) tw:px-2 tw:py-0.5 tw:text-[11px] tw:text-content-secondary"
            >
              #{{ tag }}
            </span>
          </div>

          <div class="tw:text-[14px] tw:font-medium tw:text-content-primary tw:whitespace-pre-wrap tw:break-words">
            {{ card.front }}
          </div>
          <div class="tw:text-[13px] tw:text-content-muted tw:whitespace-pre-wrap tw:break-words">
            {{ card.back }}
          </div>
        </div>

        <div class="tw:flex tw:shrink-0 tw:items-center tw:gap-1">
          <button
            type="button"
            class="nv-btn nv-btn--icon"
            :title="card.suspended ? t('flashcards.actions.unsuspend') : t('flashcards.actions.suspend')"
            :aria-label="card.suspended ? t('flashcards.actions.unsuspend') : t('flashcards.actions.suspend')"
            @click="emit('toggle-suspend', card)"
          >
            <Pause v-if="!card.suspended" :size="14" />
            <Play v-else :size="14" />
          </button>
          <button
            type="button"
            class="nv-btn nv-btn--icon"
            :title="t('flashcards.actions.editCard')"
            :aria-label="t('flashcards.actions.editCard')"
            @click="emit('edit-card', card)"
          >
            <Pencil :size="14" />
          </button>
          <button
            type="button"
            class="nv-btn nv-btn--icon tw:text-(--danger)"
            :title="t('flashcards.actions.deleteCard')"
            :aria-label="t('flashcards.actions.deleteCard')"
            @click="emit('delete-card', card)"
          >
            <Trash2 :size="14" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
