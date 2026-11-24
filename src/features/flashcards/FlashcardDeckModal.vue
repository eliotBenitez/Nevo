<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import NvButton from '../../ui/primitives/NvButton.vue'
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
          class="tw:w-full tw:resize-y tw:rounded-[calc(8px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-transparent tw:bg-[var(--input-bg)] tw:px-3 tw:py-2 tw:font-nv-ui tw:text-[13px] tw:text-content-primary tw:caret-accent tw:outline-none tw:transition-[background-color,box-shadow] tw:duration-[140ms] tw:placeholder:text-content-muted focus-visible:tw:bg-(--surface-raised) focus-visible:tw:shadow-[0_0_0_2px_var(--input-ring)]"
        />
      </label>
    </form>

    <template #footer>
      <NvButton @click="emit('close')">
        {{ t('workspace.context.cancel') }}
      </NvButton>
      <NvButton
        variant="primary"
        :disabled="!canSave"
        :loading="submitting"
        @click="submit"
      >
        {{ isEditing ? t('flashcards.actions.save') : t('flashcards.actions.create') }}
      </NvButton>
    </template>
  </NvModal>
</template>
