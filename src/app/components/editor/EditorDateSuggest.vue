<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { DateMentionSuggestion } from '../../../editor-core/utils/dateMention'
import { Calendar } from '../../../ui/icons'

defineProps<{
  open: boolean
  suggestions: DateMentionSuggestion[]
  activeIndex: number
  menuStyle: Record<string, string>
}>()

const emit = defineEmits<{ pick: [index: number] }>()

const { t } = useI18n()
const el = ref<HTMLDivElement | null>(null)
defineExpose({ el })
</script>

<template>
  <div
    v-if="open && suggestions.length > 0"
    ref="el"
    class="editor-overlay date-suggest tw:fixed tw:z-60 tw:w-[260px] tw:max-w-[min(260px,calc(100vw-24px))] tw:overflow-hidden tw:rounded-[calc(12px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-transparent tw:bg-(--menu-bg) tw:shadow-(--shadow-overlay)"
    :style="menuStyle"
    role="listbox"
    :aria-label="t('editor.dateMention.label')"
  >
    <div class="date-suggest__hint tw:flex tw:items-center tw:justify-between tw:gap-2 tw:px-3 tw:py-2 tw:font-nv-ui tw:text-[11.5px] tw:leading-none tw:text-content-muted">
      <span class="tw:truncate">{{ t('editor.dateMention.suggestHint') }}</span>
      <span class="nv-kbd tw:text-[10px]">{{ t('common.keyboard.esc') }}</span>
    </div>
    <button
      v-for="(suggestion, index) in suggestions"
      :key="suggestion.iso"
      type="button"
      role="option"
      :aria-selected="index === activeIndex"
      class="date-suggest__item tw:flex tw:w-full tw:cursor-pointer tw:items-center tw:gap-2.5 tw:rounded-none tw:border-0 tw:px-3 tw:py-[7px] tw:text-left tw:font-nv-ui tw:text-[13px] tw:leading-[1.35] tw:text-content-secondary tw:transition-[background] tw:duration-140 tw:hover:bg-(--accent-soft)"
      :class="index === activeIndex ? 'is-active tw:bg-(--accent-soft)' : 'tw:bg-transparent'"
      @mousedown.prevent
      @click="emit('pick', index)"
    >
      <Calendar :size="14" class="tw:shrink-0 tw:text-content-muted" />
      <span class="tw:min-w-0 tw:flex-1 tw:truncate tw:font-medium tw:text-content-primary">{{ suggestion.label }}</span>
      <span class="tw:shrink-0 tw:font-nv-mono tw:text-[11px] tw:text-content-muted">{{ suggestion.iso }}</span>
    </button>
  </div>
</template>
