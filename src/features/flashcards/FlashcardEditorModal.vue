<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import NvButton from '../../ui/primitives/NvButton.vue'
import NvCheckbox from '../../ui/primitives/NvCheckbox.vue'
import NvModal from '../../ui/primitives/NvModal.vue'
import NvSelect from '../../ui/primitives/NvSelect.vue'
import NvTextInput from '../../ui/primitives/NvTextInput.vue'
import type {
  CreateFlashcardInput,
  FlashcardDeckSummary,
  FlashcardItem,
  UpdateFlashcardInput,
} from '../../types/flashcards'
import { parseClozeInput } from './clozeParser'

const props = defineProps<{
  open: boolean
  card: FlashcardItem | null
  decks: FlashcardDeckSummary[]
  defaultDeckId?: string | null
  submitting?: boolean
  error?: string | null
}>()

const emit = defineEmits<{
  close: []
  create: [payload: { input: CreateFlashcardInput; addAnother: boolean }]
  update: [input: UpdateFlashcardInput]
}>()

const { t } = useI18n()

const selectedDeckId = ref('default')
const mode = ref<'qa' | 'cloze'>('qa')
const front = ref('')
const back = ref('')
const hint = ref('')
const clozeRaw = ref('')
const reversed = ref(false)
const tagsInput = ref('')

const isEditing = computed(() => Boolean(props.card))

const deckOptions = computed(() => {
  const options = props.decks.map((d) => ({
    value: d.id,
    label: d.name || t('flashcards.defaultDeck'),
  }))
  if (!options.some((o) => o.value === 'default') && (options.length === 0 || selectedDeckId.value === 'default')) {
    options.unshift({ value: 'default', label: t('flashcards.defaultDeck') })
  }
  return options
})

watch(
  () => [props.open, props.card, props.defaultDeckId] as const,
  ([isOpen, card, defaultDeckId]) => {
    if (!isOpen) return
    if (card) {
      selectedDeckId.value = card.deckId
      mode.value = card.cardKind === 'cloze' ? 'cloze' : 'qa'
      front.value = card.front
      back.value = card.back
      hint.value = card.hint
      clozeRaw.value = ''
      reversed.value = false
      tagsInput.value = card.tags.join(', ')
    } else {
      selectedDeckId.value = defaultDeckId || props.decks[0]?.id || 'default'
      mode.value = 'qa'
      front.value = ''
      back.value = ''
      hint.value = ''
      clozeRaw.value = ''
      reversed.value = false
      tagsInput.value = ''
    }
  },
  { immediate: true },
)

const parsedCloze = computed(() => parseClozeInput(clozeRaw.value))

const canSave = computed(() => {
  if (props.submitting) return false
  if (!isEditing.value && mode.value === 'cloze') {
    return parsedCloze.value !== null
  }
  return front.value.trim().length > 0 && back.value.trim().length > 0
})

function parseTags(): string[] {
  return tagsInput.value
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

function submit(addAnother = false) {
  if (!canSave.value) return
  const tags = parseTags()
  if (props.card) {
    emit('update', {
      cardId: props.card.id,
      deckId: selectedDeckId.value,
      cardKind: mode.value === 'cloze' ? 'cloze' : props.card.cardKind === 'qa_reversed' ? 'qa_reversed' : 'qa',
      front: front.value.trim(),
      back: back.value.trim(),
      hint: hint.value.trim(),
      tags,
    })
    return
  }

  if (mode.value === 'cloze') {
    const parsed = parsedCloze.value
    if (!parsed) return
    emit('create', {
      addAnother,
      input: {
        deckId: selectedDeckId.value,
        cardKind: 'cloze',
        front: parsed.front,
        back: parsed.back,
        hint: parsed.hint || undefined,
        tags,
      },
    })
  } else {
    emit('create', {
      addAnother,
      input: {
        deckId: selectedDeckId.value,
        cardKind: 'qa',
        front: front.value.trim(),
        back: back.value.trim(),
        hint: hint.value.trim() || undefined,
        tags,
        reversed: reversed.value,
      },
    })
  }

  if (addAnother) {
    front.value = ''
    back.value = ''
    hint.value = ''
    clozeRaw.value = ''
  }
}
</script>

<template>
  <NvModal
    :open="open"
    :title="isEditing ? t('flashcards.cardModal.editTitle') : t('flashcards.cardModal.createTitle')"
    size="md"
    @close="emit('close')"
  >
    <div class="tw:flex tw:flex-col tw:gap-4">
      <div
        v-if="error"
        class="tw:rounded-[var(--radius-md)] tw:border tw:border-solid tw:border-(--danger-line) tw:bg-(--danger-soft) tw:px-3 tw:py-2 tw:text-[12.5px] tw:text-(--danger)"
      >
        {{ error }}
      </div>

      <div class="tw:flex tw:flex-wrap tw:items-center tw:justify-between tw:gap-3">
        <div class="tw:flex tw:flex-col tw:gap-1">
          <span class="tw:text-[12px] tw:font-medium tw:text-content-secondary">
            {{ t('flashcards.cardModal.deckLabel') }}
          </span>
          <NvSelect
            v-model="selectedDeckId"
            :options="deckOptions"
            :min-width="200"
            :aria-label="t('flashcards.cardModal.deckLabel')"
          />
        </div>

        <div v-if="!isEditing" class="tw:flex tw:flex-col tw:gap-1">
          <span class="tw:text-[12px] tw:font-medium tw:text-content-secondary">
            {{ t('flashcards.cardModal.typeLabel') }}
          </span>
          <div class="tw:inline-flex tw:rounded-[var(--radius-md)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-subtle) tw:p-0.5">
            <button
              type="button"
              class="tw:rounded-[var(--radius-sm)] tw:border-0 tw:px-3 tw:py-1 tw:text-[12.5px] tw:font-medium tw:cursor-pointer tw:transition-colors"
              :class="mode === 'qa' ? 'tw:bg-(--surface-elevated) tw:text-content-primary tw:shadow-(--shadow-sm)' : 'tw:bg-transparent tw:text-content-muted'"
              @click="mode = 'qa'"
            >
              {{ t('flashcards.cardModal.typeQa') }}
            </button>
            <button
              type="button"
              class="tw:rounded-[var(--radius-sm)] tw:border-0 tw:px-3 tw:py-1 tw:text-[12.5px] tw:font-medium tw:cursor-pointer tw:transition-colors"
              :class="mode === 'cloze' ? 'tw:bg-(--surface-elevated) tw:text-content-primary tw:shadow-(--shadow-sm)' : 'tw:bg-transparent tw:text-content-muted'"
              @click="mode = 'cloze'"
            >
              {{ t('flashcards.cardModal.typeCloze') }}
            </button>
          </div>
        </div>
      </div>

      <template v-if="!isEditing && mode === 'cloze'">
        <label class="tw:flex tw:flex-col tw:gap-1.5">
          <span class="tw:text-[12px] tw:font-medium tw:text-content-secondary">
            {{ t('flashcards.cardModal.clozeInputLabel') }}
          </span>
          <textarea
            v-model="clozeRaw"
            rows="3"
            :placeholder="t('flashcards.cardModal.clozePlaceholder')"
            class="tw:w-full tw:resize-y tw:rounded-[calc(8px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-transparent tw:bg-[var(--input-bg)] tw:px-3 tw:py-2 tw:font-nv-ui tw:text-[13px] tw:text-content-primary tw:caret-accent tw:outline-none tw:transition-[background-color,box-shadow] tw:duration-[140ms] tw:placeholder:text-content-muted focus-visible:tw:bg-(--surface-raised) focus-visible:tw:shadow-[0_0_0_2px_var(--input-ring)]"
          />
          <span class="tw:text-[11.5px] tw:text-content-muted">
            {{ t('flashcards.cardModal.clozeHint') }}
          </span>
        </label>

        <div
          v-if="parsedCloze"
          class="tw:flex tw:flex-col tw:gap-1.5 tw:rounded-[var(--radius-md)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-subtle) tw:px-3.5 tw:py-2.5 tw:text-[12.5px]"
        >
          <div>
            <span class="tw:font-medium tw:text-content-muted">{{ t('flashcards.cardModal.frontLabel') }}: </span>
            <span class="tw:text-content-primary">{{ parsedCloze.front }}</span>
          </div>
          <div>
            <span class="tw:font-medium tw:text-content-muted">{{ t('flashcards.cardModal.backLabel') }}: </span>
            <span class="tw:font-medium tw:text-accent">{{ parsedCloze.back }}</span>
          </div>
        </div>
      </template>

      <template v-else>
        <label class="tw:flex tw:flex-col tw:gap-1.5">
          <span class="tw:text-[12px] tw:font-medium tw:text-content-secondary">
            {{ t('flashcards.cardModal.frontLabel') }}
          </span>
          <textarea
            v-model="front"
            rows="3"
            :placeholder="t('flashcards.cardModal.frontPlaceholder')"
            class="tw:w-full tw:resize-y tw:rounded-[calc(8px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-transparent tw:bg-[var(--input-bg)] tw:px-3 tw:py-2 tw:font-nv-ui tw:text-[13px] tw:text-content-primary tw:caret-accent tw:outline-none tw:transition-[background-color,box-shadow] tw:duration-[140ms] tw:placeholder:text-content-muted focus-visible:tw:bg-(--surface-raised) focus-visible:tw:shadow-[0_0_0_2px_var(--input-ring)]"
          />
        </label>

        <label class="tw:flex tw:flex-col tw:gap-1.5">
          <span class="tw:text-[12px] tw:font-medium tw:text-content-secondary">
            {{ t('flashcards.cardModal.backLabel') }}
          </span>
          <textarea
            v-model="back"
            rows="3"
            :placeholder="t('flashcards.cardModal.backPlaceholder')"
            class="tw:w-full tw:resize-y tw:rounded-[calc(8px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-transparent tw:bg-[var(--input-bg)] tw:px-3 tw:py-2 tw:font-nv-ui tw:text-[13px] tw:text-content-primary tw:caret-accent tw:outline-none tw:transition-[background-color,box-shadow] tw:duration-[140ms] tw:placeholder:text-content-muted focus-visible:tw:bg-(--surface-raised) focus-visible:tw:shadow-[0_0_0_2px_var(--input-ring)]"
          />
        </label>

        <label class="tw:flex tw:flex-col tw:gap-1.5">
          <span class="tw:text-[12px] tw:font-medium tw:text-content-secondary">
            {{ t('flashcards.cardModal.hintLabel') }}
          </span>
          <NvTextInput
            v-model="hint"
            :placeholder="t('flashcards.cardModal.hintPlaceholder')"
          />
        </label>

        <NvCheckbox
          v-if="!isEditing"
          v-model="reversed"
          :label="t('flashcards.cardModal.createReversed')"
        />
      </template>

      <label class="tw:flex tw:flex-col tw:gap-1.5">
        <span class="tw:text-[12px] tw:font-medium tw:text-content-secondary">
          {{ t('flashcards.cardModal.tagsLabel') }}
        </span>
        <NvTextInput
          v-model="tagsInput"
          :placeholder="t('flashcards.cardModal.tagsPlaceholder')"
        />
      </label>
    </div>

    <template #footer>
      <NvButton @click="emit('close')">
        {{ t('workspace.context.cancel') }}
      </NvButton>
      <NvButton
        v-if="!isEditing"
        :disabled="!canSave"
        @click="submit(true)"
      >
        {{ t('flashcards.actions.saveAndAddAnother') }}
      </NvButton>
      <NvButton
        variant="primary"
        :disabled="!canSave"
        :loading="submitting"
        @click="submit(false)"
      >
        {{ isEditing ? t('flashcards.actions.save') : t('flashcards.actions.create') }}
      </NvButton>
    </template>
  </NvModal>
</template>
