<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { BookOpen, CheckCircle2, Folder, Layers, Pencil, Play, Plus, Tag, Trash2 } from '../../ui/icons'
import { useConfirmDialog } from '../../ui/composables/useConfirmDialog'
import { useFlashcardsStore } from '../../stores/flashcards'
import { flashcardsCommands } from '../../tauri/flashcards'
import type {
  CreateFlashcardInput,
  FlashcardDeckSummary,
  FlashcardFilter,
  FlashcardItem,
  UpdateFlashcardInput,
} from '../../types/flashcards'
import { useFlashcardsSession } from './useFlashcardsSession'
import FlashcardReviewSession from './FlashcardReviewSession.vue'
import FlashcardDeckDetail from './FlashcardDeckDetail.vue'
import FlashcardDeckModal from './FlashcardDeckModal.vue'
import FlashcardEditorModal from './FlashcardEditorModal.vue'

const props = defineProps<{
  workspacePath: string | null
}>()

const { t } = useI18n()
const { confirm } = useConfirmDialog()
const flashcardsStore = useFlashcardsStore()
const { summary, loading, error } = storeToRefs(flashcardsStore)

const activeDeckId = ref<string | null>(null)
const browsingAll = ref(false)
const deckCards = ref<FlashcardItem[]>([])
const loadingCards = ref(false)
const localError = ref<string | null>(null)

const deckModalOpen = ref(false)
const editingDeck = ref<FlashcardDeckSummary | null>(null)
const deckSubmitting = ref(false)
const deckModalError = ref<string | null>(null)

const cardModalOpen = ref(false)
const editingCard = ref<FlashcardItem | null>(null)
const cardSubmitting = ref(false)
const cardModalError = ref<string | null>(null)

const session = useFlashcardsSession({
  getWorkspacePath: () => props.workspacePath,
  onSessionChange: () => flashcardsStore.refreshSummary(props.workspacePath),
})

const selectedDeck = computed<FlashcardDeckSummary | null>(() => {
  if (!activeDeckId.value || !summary.value) return null
  return summary.value.decks.find((d) => d.id === activeDeckId.value) ?? null
})

const isBrowsing = computed(() => browsingAll.value || activeDeckId.value !== null)

async function loadDeckCards() {
  if (!props.workspacePath || !isBrowsing.value) {
    deckCards.value = []
    return
  }
  loadingCards.value = true
  localError.value = null
  try {
    deckCards.value = await flashcardsCommands.listCards(props.workspacePath, {
      deckId: activeDeckId.value ?? undefined,
      includeSuspended: true,
    })
  } catch (err) {
    localError.value = err instanceof Error ? err.message : String(err)
  } finally {
    loadingCards.value = false
  }
}

async function refreshAll() {
  await flashcardsStore.refreshSummary(props.workspacePath)
  if (isBrowsing.value) {
    await loadDeckCards()
  }
}

onMounted(() => {
  void flashcardsStore.refreshSummary(props.workspacePath)
})

watch(() => props.workspacePath, () => {
  session.exit()
  activeDeckId.value = null
  browsingAll.value = false
  deckCards.value = []
  void flashcardsStore.refreshSummary(props.workspacePath)
})

function openDeck(deckId: string) {
  browsingAll.value = false
  activeDeckId.value = deckId
  void loadDeckCards()
}

function openAllCards() {
  activeDeckId.value = null
  browsingAll.value = true
  void loadDeckCards()
}

function closeBrowser() {
  activeDeckId.value = null
  browsingAll.value = false
  deckCards.value = []
}

async function startDeck(filter: FlashcardFilter) {
  await session.start(filter)
}

function openCreateDeck() {
  editingDeck.value = null
  deckModalError.value = null
  deckModalOpen.value = true
}

function openEditDeck(deck: FlashcardDeckSummary) {
  editingDeck.value = deck
  deckModalError.value = null
  deckModalOpen.value = true
}

async function handleSaveDeck(payload: { name: string; description: string }) {
  if (!props.workspacePath) return
  deckSubmitting.value = true
  deckModalError.value = null
  try {
    if (editingDeck.value) {
      await flashcardsCommands.updateDeck(props.workspacePath, editingDeck.value.id, payload.name, payload.description)
    } else {
      await flashcardsCommands.createDeck(props.workspacePath, payload.name, payload.description)
    }
    deckModalOpen.value = false
    await refreshAll()
  } catch (err) {
    deckModalError.value = err instanceof Error ? err.message : String(err)
  } finally {
    deckSubmitting.value = false
  }
}

async function handleDeleteDeck(deck: FlashcardDeckSummary) {
  if (!props.workspacePath) return
  const deckLabel = deck.name || t('flashcards.defaultDeck')
  const confirmed = await confirm({
    title: t('flashcards.actions.deleteDeck'),
    message: t('flashcards.confirmDeleteDeck', { name: deckLabel }),
    confirmLabel: t('confirmDialog.delete'),
    variant: 'danger',
  })
  if (!confirmed) return
  localError.value = null
  try {
    await flashcardsCommands.deleteDeck(props.workspacePath, deck.id)
    if (activeDeckId.value === deck.id) {
      closeBrowser()
    }
    await refreshAll()
  } catch (err) {
    localError.value = err instanceof Error ? err.message : String(err)
  }
}

function openCreateCard() {
  editingCard.value = null
  cardModalError.value = null
  cardModalOpen.value = true
}

function openEditCard(card: FlashcardItem) {
  editingCard.value = card
  cardModalError.value = null
  cardModalOpen.value = true
}

async function handleCreateCard(payload: { input: CreateFlashcardInput; addAnother: boolean }) {
  if (!props.workspacePath) return
  cardSubmitting.value = true
  cardModalError.value = null
  try {
    await flashcardsCommands.createCard(props.workspacePath, payload.input)
    if (!payload.addAnother) {
      cardModalOpen.value = false
    }
    await refreshAll()
  } catch (err) {
    cardModalError.value = err instanceof Error ? err.message : String(err)
  } finally {
    cardSubmitting.value = false
  }
}

async function handleUpdateCard(input: UpdateFlashcardInput) {
  if (!props.workspacePath) return
  cardSubmitting.value = true
  cardModalError.value = null
  try {
    await flashcardsCommands.updateCard(props.workspacePath, input)
    cardModalOpen.value = false
    await refreshAll()
  } catch (err) {
    cardModalError.value = err instanceof Error ? err.message : String(err)
  } finally {
    cardSubmitting.value = false
  }
}

async function handleDeleteCard(card: FlashcardItem) {
  if (!props.workspacePath) return
  const confirmed = await confirm({
    title: t('flashcards.actions.deleteCard'),
    message: t('flashcards.confirmDeleteCard'),
    confirmLabel: t('confirmDialog.delete'),
    variant: 'danger',
  })
  if (!confirmed) return
  localError.value = null
  try {
    await flashcardsCommands.deleteCard(props.workspacePath, card.id)
    await refreshAll()
  } catch (err) {
    localError.value = err instanceof Error ? err.message : String(err)
  }
}

async function handleToggleSuspend(card: FlashcardItem) {
  if (!props.workspacePath) return
  localError.value = null
  try {
    await flashcardsCommands.setSuspended(props.workspacePath, card.id, !card.suspended)
    await refreshAll()
  } catch (err) {
    localError.value = err instanceof Error ? err.message : String(err)
  }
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
    />

    <FlashcardDeckDetail
      v-else-if="isBrowsing"
      :title="selectedDeck ? (selectedDeck.name || t('flashcards.defaultDeck')) : t('flashcards.allCards')"
      :description="selectedDeck?.description"
      :deck="selectedDeck"
      :cards="deckCards"
      :loading="loadingCards"
      @back="closeBrowser"
      @study="(includeUpcoming) => startDeck({ deckId: activeDeckId ?? undefined, includeUpcoming })"
      @create-card="openCreateCard"
      @edit-card="openEditCard"
      @delete-card="handleDeleteCard"
      @toggle-suspend="handleToggleSuspend"
      @edit-deck="selectedDeck && openEditDeck(selectedDeck)"
      @delete-deck="selectedDeck && handleDeleteDeck(selectedDeck)"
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

        <div class="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
          <button
            type="button"
            class="nv-btn tw:inline-flex tw:items-center tw:gap-1.5"
            @click="openCreateDeck"
          >
            <Plus :size="14" />
            <span>{{ t('flashcards.actions.newDeck') }}</span>
          </button>

          <button
            type="button"
            class="nv-btn tw:inline-flex tw:items-center tw:gap-1.5"
            @click="openCreateCard"
          >
            <Plus :size="14" />
            <span>{{ t('flashcards.actions.newCard') }}</span>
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
        v-if="error || localError || session.error.value"
        class="tw:rounded-[var(--radius-md)] tw:border tw:border-solid tw:border-(--danger-line) tw:bg-(--danger-soft) tw:px-4 tw:py-3 tw:text-[13px] tw:text-(--danger)"
      >
        {{ error || localError || session.error.value }}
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
        <button
          type="button"
          class="tw:rounded-[var(--radius-lg)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:p-4 tw:text-left tw:shadow-(--shadow-raised) tw:cursor-pointer tw:transition-colors hover:tw:border-(--border-default)"
          @click="openAllCards"
        >
          <div class="tw:text-[11.5px] tw:font-medium tw:text-content-muted">{{ t('flashcards.stats.total') }}</div>
          <div class="tw:mt-1.5 tw:text-[24px] tw:font-semibold tw:tabular-nums tw:tracking-[-0.02em] tw:text-content-primary">{{ summary?.totalCount ?? 0 }}</div>
        </button>
      </div>

      <div
        v-if="!loading && summary && summary.totalCount === 0 && summary.decks.length === 0"
        class="tw:flex tw:flex-col tw:items-center tw:gap-3 tw:rounded-[var(--radius-lg)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:p-8 tw:text-center tw:shadow-(--shadow-raised)"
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
        <div class="tw:mt-1 tw:flex tw:items-center tw:gap-2">
          <button type="button" class="nv-btn" @click="openCreateDeck">
            {{ t('flashcards.actions.newDeck') }}
          </button>
          <button type="button" class="nv-btn nv-btn--primary" @click="openCreateCard">
            {{ t('flashcards.actions.newCard') }}
          </button>
        </div>
      </div>

      <div
        v-else-if="summary && summary.totalCount > 0 && summary.dueCount === 0"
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
          @click="startDeck({ includeUpcoming: true })"
        >
          {{ t('flashcards.actions.practiceAhead') }}
        </button>
      </div>

      <div v-if="summary && summary.decks.length > 0" class="tw:flex tw:flex-col tw:gap-2.5">
        <div class="tw:flex tw:items-center tw:justify-between">
          <span class="tw:text-[11.5px] tw:font-semibold tw:uppercase tw:tracking-[0.06em] tw:text-content-muted">
            {{ t('flashcards.sections.decks') }}
          </span>
          <button
            type="button"
            class="tw:inline-flex tw:items-center tw:gap-1 tw:border-0 tw:bg-transparent tw:p-0 tw:text-[12px] tw:text-content-muted tw:cursor-pointer hover:tw:text-content-primary"
            @click="openAllCards"
          >
            <BookOpen :size="12" />
            <span>{{ t('flashcards.actions.browseAll') }}</span>
          </button>
        </div>
        <div class="tw:flex tw:flex-col tw:gap-1.5">
          <div
            v-for="deck in summary.decks"
            :key="deck.id"
            class="tw:flex tw:items-center tw:justify-between tw:gap-3 tw:rounded-[var(--radius-md)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-panel) tw:px-4 tw:py-3 tw:transition-[background-color,border-color] tw:duration-120 hover:tw:border-(--border-default)"
          >
            <button
              type="button"
              class="tw:flex tw:min-w-0 tw:flex-1 tw:items-center tw:gap-2.5 tw:border-0 tw:bg-transparent tw:p-0 tw:text-left tw:cursor-pointer"
              @click="openDeck(deck.id)"
            >
              <Folder :size="15" class="tw:shrink-0 tw:text-content-muted" />
              <span class="tw:min-w-0 tw:flex-1">
                <span class="tw:block tw:truncate tw:text-[13.5px] tw:font-medium tw:text-content-primary">
                  {{ deck.name || t('flashcards.defaultDeck') }}
                </span>
                <span v-if="deck.description" class="tw:block tw:truncate tw:text-[12px] tw:text-content-muted">
                  {{ deck.description }}
                </span>
              </span>
            </button>

            <div class="tw:flex tw:shrink-0 tw:items-center tw:gap-2 tw:text-[12px]">
              <span
                v-if="deck.dueCount > 0"
                class="tw:rounded-full tw:bg-(--accent-soft) tw:px-2 tw:py-0.5 tw:font-semibold tw:text-accent"
              >
                {{ t('flashcards.dueBadge', { n: deck.dueCount }) }}
              </span>
              <span class="tw:tabular-nums tw:text-content-muted">{{ deck.totalCount }}</span>

              <button
                v-if="deck.totalCount > 0"
                type="button"
                class="nv-btn nv-btn--icon"
                :title="t('flashcards.actions.studyDeck')"
                :aria-label="t('flashcards.actions.studyDeck')"
                @click="startDeck({ deckId: deck.id, includeUpcoming: deck.dueCount === 0 })"
              >
                <Play :size="13" />
              </button>
              <button
                v-if="deck.id !== 'default'"
                type="button"
                class="nv-btn nv-btn--icon"
                :title="t('flashcards.actions.editDeck')"
                :aria-label="t('flashcards.actions.editDeck')"
                @click="openEditDeck(deck)"
              >
                <Pencil :size="13" />
              </button>
              <button
                v-if="deck.id !== 'default'"
                type="button"
                class="nv-btn nv-btn--icon tw:text-(--danger)"
                :title="t('flashcards.actions.deleteDeck')"
                :aria-label="t('flashcards.actions.deleteDeck')"
                @click="handleDeleteDeck(deck)"
              >
                <Trash2 :size="13" />
              </button>
            </div>
          </div>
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

    <FlashcardDeckModal
      :open="deckModalOpen"
      :deck="editingDeck"
      :submitting="deckSubmitting"
      :error="deckModalError"
      @close="deckModalOpen = false"
      @save="handleSaveDeck"
    />

    <FlashcardEditorModal
      :open="cardModalOpen"
      :card="editingCard"
      :decks="summary?.decks ?? []"
      :default-deck-id="activeDeckId"
      :submitting="cardSubmitting"
      :error="cardModalError"
      @close="cardModalOpen = false"
      @create="handleCreateCard"
      @update="handleUpdateCard"
    />
  </main>
</template>
