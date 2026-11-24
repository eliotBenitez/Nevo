<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { EyeOff, Plus } from '../../../ui/icons'

const props = defineProps<{
  open: boolean
  word: string
  suggestions: string[]
  loading: boolean
  popoverStyle: Record<string, string>
}>()

const emit = defineEmits<{
  select: [suggestion: string]
  addPersonal: []
  ignore: []
  close: []
}>()

const { t } = useI18n()
const rootRef = ref<HTMLDivElement | null>(null)
const activeIndex = ref(0)

watch(
  () => [props.open, props.suggestions] as const,
  ([open]) => {
    activeIndex.value = 0
    if (open) {
      void nextTick(() => rootRef.value?.focus())
    }
  },
)

function onKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  const total = props.suggestions.length
  if (total === 0) return

  if (event.key === 'ArrowDown') {
    event.preventDefault()
    activeIndex.value = (activeIndex.value + 1) % total
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    activeIndex.value = (activeIndex.value - 1 + total) % total
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const chosen = props.suggestions[activeIndex.value]
    if (chosen) emit('select', chosen)
  }
}
</script>

<template>
  <div
    v-if="open"
    ref="rootRef"
    tabindex="-1"
    role="menu"
    :aria-label="t('editor.spellcheck.menuLabel', { word })"
    class="editor-overlay spellcheck-popover tw:fixed tw:z-60 tw:flex tw:w-[min(240px,calc(100vw-24px))] tw:-translate-x-1/2 tw:flex-col tw:gap-1 tw:rounded-[calc(12px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--menu-bg) tw:p-1.5 tw:shadow-(--shadow-overlay) tw:outline-none"
    :style="popoverStyle"
    @keydown="onKeyDown"
  >
    <div v-if="loading" class="tw:px-2.5 tw:py-1.5 tw:text-xs tw:text-content-muted">
      {{ t('editor.spellcheck.loading') }}
    </div>
    <div v-else-if="suggestions.length === 0" class="tw:px-2.5 tw:py-1.5 tw:text-xs tw:text-content-muted">
      {{ t('editor.spellcheck.noSuggestions') }}
    </div>
    <button
      v-for="(item, index) in suggestions"
      v-else
      :key="item"
      type="button"
      role="menuitem"
      class="tw:flex tw:w-full tw:cursor-pointer tw:items-center tw:rounded-[calc(8px*var(--radius-scale,1))] tw:border-0 tw:px-2.5 tw:py-1.5 tw:text-left tw:text-[13px] tw:font-medium tw:text-content-primary tw:transition-colors"
      :class="index === activeIndex ? 'tw:bg-(--surface-selected)' : 'tw:bg-transparent hover:tw:bg-(--surface-subtle)'"
      @mouseenter="activeIndex = index"
      @click="emit('select', item)"
    >
      {{ item }}
    </button>

    <div class="tw:my-0.5 tw:h-px tw:bg-(--border-subtle)" />

    <button
      type="button"
      role="menuitem"
      class="tw:flex tw:w-full tw:cursor-pointer tw:items-center tw:gap-2 tw:rounded-[calc(8px*var(--radius-scale,1))] tw:border-0 tw:bg-transparent tw:px-2.5 tw:py-1.5 tw:text-left tw:text-[12.5px] tw:text-content-secondary hover:tw:bg-(--surface-subtle)"
      @click="emit('addPersonal')"
    >
      <Plus :size="14" />
      <span>{{ t('editor.spellcheck.addToDictionary') }}</span>
    </button>
    <button
      type="button"
      role="menuitem"
      class="tw:flex tw:w-full tw:cursor-pointer tw:items-center tw:gap-2 tw:rounded-[calc(8px*var(--radius-scale,1))] tw:border-0 tw:bg-transparent tw:px-2.5 tw:py-1.5 tw:text-left tw:text-[12.5px] tw:text-content-secondary hover:tw:bg-(--surface-subtle)"
      @click="emit('ignore')"
    >
      <EyeOff :size="14" />
      <span>{{ t('editor.spellcheck.ignoreWord') }}</span>
    </button>
  </div>
</template>
