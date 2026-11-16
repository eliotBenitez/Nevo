<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { X, Calendar } from '../icons'
import { parseDateOnly } from '../../editor-core/utils/dateOnly'
import NvCalendar from './NvCalendar.vue'
import { i18n } from '../../i18n'

interface Props {
  modelValue: string | null
  placeholder?: string
  disabled?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  placeholder: undefined,
  disabled: false,
})

// The global instance, not useI18n(): pickers also render inside editor node
// views and plugin surfaces that are mounted without the app's i18n plugin.
const t = i18n.global.t
const locale = computed(() => String(i18n.global.locale.value))
const placeholderLabel = computed(() => props.placeholder ?? t('common.datePicker.placeholder'))

const emit = defineEmits<{ 'update:modelValue': [value: string | null] }>()

const isOpen = ref(false)
const triggerRef = ref<HTMLButtonElement | null>(null)
const popoverRef = ref<HTMLDivElement | null>(null)
const popoverPos = ref({ top: 0, left: 0 })

const displayLabel = computed(() => {
  if (!props.modelValue) return null
  const d = parseDateOnly(props.modelValue)
  if (!d) return null
  return d.toLocaleDateString(locale.value, { year: 'numeric', month: 'short', day: 'numeric' })
})

function selectDay(iso: string) {
  emit('update:modelValue', iso)
  close()
}

function clear(e: MouseEvent) {
  e.stopPropagation()
  emit('update:modelValue', null)
}

async function open() {
  if (props.disabled || isOpen.value) return
  isOpen.value = true
  await nextTick()
  positionPopover()
  document.addEventListener('pointerdown', onDocPointerDown, true)
}

function close() {
  isOpen.value = false
  document.removeEventListener('pointerdown', onDocPointerDown, true)
}

function positionPopover() {
  const trigger = triggerRef.value
  const popover = popoverRef.value
  if (!trigger || !popover) return
  const rect = trigger.getBoundingClientRect()
  const pw = popover.offsetWidth || 240
  const ph = popover.offsetHeight || 280
  let left = rect.left
  let top = rect.bottom + 6
  if (left + pw > window.innerWidth - 12) left = window.innerWidth - pw - 12
  if (top + ph > window.innerHeight - 12) top = rect.top - ph - 6
  popoverPos.value = { top, left }
}

function onDocPointerDown(e: PointerEvent) {
  const t = e.target as Node
  if (triggerRef.value?.contains(t) || popoverRef.value?.contains(t)) return
  close()
}

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointerDown, true)
})
</script>

<template>
  <div class="ndp-root tw:inline-flex">
    <button
      ref="triggerRef"
      type="button"
      class="ndp-trigger tw:inline-flex tw:h-8 tw:min-w-[120px] tw:cursor-pointer tw:items-center tw:gap-1.5 tw:rounded-[calc(8px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-transparent tw:px-2.5 tw:text-xs tw:transition-[background-color,box-shadow] tw:duration-100 tw:enabled:hover:bg-[color-mix(in_oklab,var(--input-bg)_88%,var(--text-primary)_6%)] tw:disabled:cursor-not-allowed tw:disabled:opacity-50"
      :class="[
        isOpen ? 'ndp-trigger--open tw:bg-(--surface-raised) tw:shadow-[0_0_0_2px_var(--input-ring)]' : 'tw:bg-(--input-bg)',
        disabled && 'ndp-trigger--disabled',
        modelValue ? 'ndp-trigger--filled tw:text-content-primary' : 'tw:text-content-muted',
      ]"
      :disabled="disabled"
      @click="isOpen ? close() : open()"
    >
      <Calendar :size="12" class="ndp-trigger__icon tw:shrink-0 tw:text-content-muted" />
      <span class="ndp-trigger__label tw:flex-1 tw:truncate tw:text-left">{{ displayLabel ?? placeholderLabel }}</span>
      <button v-if="modelValue" type="button" class="ndp-clear tw:grid tw:size-3.5 tw:shrink-0 tw:cursor-pointer tw:place-items-center tw:rounded-full tw:border-0 tw:bg-(--hover-strong) tw:p-0 tw:text-content-muted tw:transition-colors tw:duration-100 tw:hover:bg-accent tw:hover:text-content-on-accent" :aria-label="t('common.datePicker.clear')" @click="clear">
        <X :size="10" />
      </button>
    </button>

    <Teleport to="body">
      <div
        v-if="isOpen"
        ref="popoverRef"
        class="ndp-popover tw:fixed tw:z-[2000] tw:w-60 tw:rounded-[calc(12px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-transparent tw:bg-(--menu-bg) tw:p-2.5 tw:shadow-(--menu-shadow)"
        :style="{ top: popoverPos.top + 'px', left: popoverPos.left + 'px' }"
      >
        <NvCalendar :model-value="modelValue" @select="selectDay" />
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.ndp-popover {
  animation: ndp-in 0.12s ease;
}

@keyframes ndp-in {
  from { opacity: 0; transform: scale(0.96) translateY(-4px); }
  to   { opacity: 1; transform: scale(1) translateY(0); }
}

/* Touch: the 14px clear dot is too small to hit. */
@media (pointer: coarse) {
  .ndp-clear { position: relative; }
  .ndp-clear::after { content: ''; position: absolute; inset: -10px; }
}

</style>
