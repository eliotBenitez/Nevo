<script setup lang="ts">
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import NvButton from '../../../ui/primitives/NvButton.vue'
import NvToggle from '../../../ui/primitives/NvToggle.vue'
import { X } from '../../../ui/icons'
import { formatBytes } from '../../../utils/format-bytes'
import { useSpellcheckDictionaries } from '../../composables/settings/useSpellcheckDictionaries'

const { t } = useI18n()
const {
  dictionaries,
  personalWords,
  downloadingId,
  progress,
  busy,
  refresh,
  toggleEnabled,
  download,
  cancel,
  remove,
  removePersonalWord,
} = useSpellcheckDictionaries()

onMounted(refresh)
</script>

<template>
  <div class="spellcheck-dictionaries tw:flex tw:w-full tw:flex-col tw:gap-3">
    <ul class="tw:m-0 tw:flex tw:list-none tw:flex-col tw:gap-2 tw:p-0">
      <li
        v-for="dict in dictionaries"
        :key="dict.id"
        class="tw:flex tw:flex-wrap tw:items-center tw:gap-x-4 tw:gap-y-2 tw:rounded-[calc(10px*var(--radius-scale,1))] tw:bg-surface-subtle tw:px-3.5 tw:py-2.5"
      >
        <div class="tw:min-w-0 tw:flex-1 tw:basis-[200px]">
          <div class="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
            <span class="tw:text-[13px] tw:font-[550] tw:text-content-primary">
              {{ t(`settings.editor.spellcheckDictionaries.languages.${dict.id}`) }}
            </span>
            <span class="tw:font-nv-mono tw:text-[11.5px] tw:text-content-muted">
              {{ formatBytes(dict.bytes) }}
            </span>
            <span
              v-if="dict.installed"
              class="tw:rounded-full tw:bg-surface-overlay tw:px-2 tw:py-px tw:text-[11px] tw:text-content-secondary"
            >
              {{ t(`settings.editor.spellcheckDictionaries.sources.${dict.source}`) }}
            </span>
          </div>

          <div
            v-if="downloadingId === dict.id"
            class="tw:mt-2 tw:h-1.5 tw:overflow-hidden tw:rounded-full tw:bg-surface-overlay"
            role="progressbar"
            :aria-label="t(`settings.editor.spellcheckDictionaries.languages.${dict.id}`)"
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-valuenow="Math.round(progress * 100)"
          >
            <div class="tw:h-full tw:bg-[var(--accent)] tw:transition-[width] tw:duration-150" :style="{ width: `${progress * 100}%` }" />
          </div>
        </div>

        <div class="tw:flex tw:shrink-0 tw:items-center tw:gap-2">
          <template v-if="downloadingId === dict.id">
            <NvButton size="sm" @click="cancel">{{ t('settings.editor.spellcheckDictionaries.cancel') }}</NvButton>
          </template>
          <template v-else-if="!dict.installed">
            <NvButton size="sm" :disabled="busy" @click="download(dict.id)">
              {{ t('settings.editor.spellcheckDictionaries.download') }}
            </NvButton>
          </template>
          <template v-else>
            <NvToggle
              :aria-label="t(`settings.editor.spellcheckDictionaries.languages.${dict.id}`)"
              :model-value="dict.enabled"
              @update:model-value="val => toggleEnabled(dict.id, val)"
            />
            <NvButton
              v-if="dict.source === 'downloaded'"
              size="sm"
              variant="danger"
              :disabled="busy"
              @click="remove(dict.id)"
            >
              {{ t('settings.editor.spellcheckDictionaries.delete') }}
            </NvButton>
          </template>
        </div>
      </li>
    </ul>

    <div v-if="personalWords.length > 0" class="tw:flex tw:flex-col tw:gap-1.5 tw:pt-1">
      <div class="tw:text-xs tw:font-medium tw:text-content-secondary">
        {{ t('settings.editor.spellcheckDictionaries.personalTitle') }}
      </div>
      <div class="tw:flex tw:flex-wrap tw:gap-1.5">
        <span
          v-for="word in personalWords"
          :key="word"
          class="tw:inline-flex tw:items-center tw:gap-1 tw:rounded-full tw:bg-surface-subtle tw:px-2.5 tw:py-0.5 tw:text-xs tw:text-content-primary"
        >
          <span>{{ word }}</span>
          <button
            type="button"
            class="tw:inline-flex tw:cursor-pointer tw:items-center tw:border-0 tw:bg-transparent tw:p-0.5 tw:text-content-muted hover:tw:text-content-primary"
            :aria-label="t('settings.editor.spellcheckDictionaries.removeWord', { word })"
            @click="removePersonalWord(word)"
          >
            <X :size="12" />
          </button>
        </span>
      </div>
    </div>
  </div>
</template>
