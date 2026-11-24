<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import NvModal from '../../ui/primitives/NvModal.vue'
import NvTextInput from '../../ui/primitives/NvTextInput.vue'
import type { FlashcardDeckSummary } from '../../types/flashcards'

const props = defineProps<{
  open: boolean
  deck: FlashcardDeckSummary | null
  submitting?: boolean
  error?: string | null
}>()

const emit = defineEmits<{
  close: []
  save: [payload: { name: string; description: string }]
}>()

const { t } = useI18n()

const name = ref('')
const description = ref('')

watch(
  () => [props.open, props.deck] as const,
  ([isOpen, deck]) => {
    if (!isOpen) return
    name.value = deck?.name ?? ''
    description.value = deck?.description ?? ''
  },
  { immediate: true },
)

const isEditing = computed(() => Boolean(props.deck))
const canSave = computed(() => name.value.trim().length > 0 && !props.submitting)

function submit() {
  if (!canSave.value) return
  emit('save', {
    name: name.value.trim(),
    description: description.value.trim(),
  })
}
</script>

<template>
  <NvModal
    :open="open"
    :title="isEditing ? t('flashcards.deckModal.editTitle') : t('flashcards.deckModal.createTitle')"
    size="sm"
    @close="emit('close')"
  >
    <form class="tw:flex tw:flex-col tw:gap-4" @submit.prevent="submit">
      <div
        v-if="error"
        class="tw:rounded-[var(--radius-md)] tw:border tw:border-solid tw:border-(--danger-line) tw:bg-(--danger-soft) tw:px-3 tw:py-2 tw:text-[12.5px] tw:text-(--danger)"
      >
        {{ error }}
      </div>

      <label class="tw:flex tw:flex-col tw:gap-1.5">
        <span class="tw:text-[12px] tw:font-medium tw:text-content-secondary">
          {{ t('flashcards.deckModal.nameLabel') }}
        </span>
        <NvTextInput
          v-model="name"
          :placeholder="t('flashcards.deckModal.namePlaceholder')"
          autofocus
        />
      </label>

      <label class="tw:flex tw:flex-col tw:gap-1.5">
        <span class="tw:text-[12px] tw:font-medium tw:text-content-secondary">
          {{ t('flashcards.deckModal.descriptionLabel') }}
        </span>
        <textarea
          v-model="description"
          rows="2"
          :placeholder="t('flashcards.deckModal.descriptionPlaceholder')"
          class="tw:w-full tw:resize-y tw:rounded-[var(--radius-md)] tw:border tw:border-solid tw:border-(--border-default) tw:bg-(--surface-panel) tw:px-3 tw:py-2 tw:font-nv-ui tw:text-[13px] tw:text-content-primary tw:outline-none focus:tw:border-(--accent)"
        />
      </label>
    </form>

    <template #footer>
      <button type="button" class="nv-btn" @click="emit('close')">
        {{ t('workspace.context.cancel') }}
      </button>
      <button
        type="button"
        class="nv-btn nv-btn--primary"
        :disabled="!canSave"
        @click="submit"
      >
        {{ isEditing ? t('flashcards.actions.save') : t('flashcards.actions.create') }}
      </button>
    </template>
  </NvModal>
</template>
