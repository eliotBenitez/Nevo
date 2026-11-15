<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import NvCalendar from '../../../ui/primitives/NvCalendar.vue'

const props = defineProps<{
  open: boolean
  date: string | null
  popoverStyle: Record<string, string>
}>()

const emit = defineEmits<{
  select: [iso: string]
  remove: []
  close: []
}>()

const { t } = useI18n()
const el = ref<HTMLDivElement | null>(null)
defineExpose({ el })

// Moves focus into the panel so the calendar and "Remove date" are keyboard reachable.
watch(() => props.open, async (open) => {
  if (!open) return
  await nextTick()
  el.value?.focus({ preventScroll: true })
})
</script>

<template>
  <div
    v-if="open"
    ref="el"
    class="editor-overlay date-popover tw:fixed tw:z-60 tw:w-60 tw:-translate-x-1/2 tw:rounded-[calc(12px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-transparent tw:bg-(--menu-bg) tw:p-2.5 tw:shadow-(--shadow-overlay) tw:outline-none"
    :style="popoverStyle"
    role="dialog"
    tabindex="-1"
    :aria-label="t('editor.dateMention.label')"
    @keydown.esc.stop.prevent="emit('close')"
  >
    <NvCalendar :model-value="date" @select="emit('select', $event)" />
    <button type="button" class="nv-btn tw:mt-2 tw:w-full" @click="emit('remove')">
      {{ t('editor.dateMention.remove') }}
    </button>
  </div>
</template>
