<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'

const props = withDefaults(defineProps<{
  modelValue: string
  suggestions: readonly string[]
  placeholder?: string
  ariaLabel?: string
  readonly?: boolean
  inputClass?: string
  inputTestId?: string
}>(), {
  placeholder: '',
  ariaLabel: undefined,
  readonly: false,
  inputClass: '',
  inputTestId: undefined,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  focus: [event: FocusEvent]
  blur: [event: FocusEvent]
  keydown: [event: KeyboardEvent]
  select: [value: string]
}>()

const inputRef = ref<HTMLInputElement | null>(null)
const menuRef = ref<HTMLElement | null>(null)
const draft = ref(props.modelValue)
const focused = ref(false)
const dismissed = ref(false)
const activeIndex = ref(-1)
const menuPos = ref({ top: 0, left: 0, width: 160 })

watch(() => props.modelValue, (next) => {
  draft.value = next
})

const filteredSuggestions = computed(() => {
  const q = draft.value.trim().toLowerCase()
  const out: string[] = []
  for (const item of props.suggestions) {
    const trimmed = item.trim()
    if (!trimmed) continue
    if (!q || trimmed.toLowerCase().includes(q)) {
      out.push(trimmed)
      if (out.length >= 8) break
    }
  }
  if (out.length === 1 && out[0].toLowerCase() === q) return []
  return out
})

const isOpen = computed(() =>
  !props.readonly && focused.value && !dismissed.value && filteredSuggestions.value.length > 0,
)

function updatePosition() {
  const el = inputRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const menuHeight = menuRef.value?.offsetHeight || 204
  const flipUp = rect.bottom + menuHeight + 4 > window.innerHeight && rect.top > menuHeight + 4
  menuPos.value = {
    top: flipUp
      ? Math.max(4, Math.round(rect.top - menuHeight - 4))
      : Math.round(rect.bottom + 4),
    left: Math.round(rect.left),
    width: Math.max(Math.round(rect.width), 148),
  }
}

let trackingViewport = false
function attachViewportListeners() {
  if (trackingViewport) return
  trackingViewport = true
  window.addEventListener('scroll', updatePosition, true)
  window.addEventListener('resize', updatePosition)
}

function detachViewportListeners() {
  if (!trackingViewport) return
  trackingViewport = false
  window.removeEventListener('scroll', updatePosition, true)
  window.removeEventListener('resize', updatePosition)
}

watch(isOpen, async (open) => {
  if (!open) {
    activeIndex.value = -1
    detachViewportListeners()
    return
  }
  attachViewportListeners()
  await nextTick()
  updatePosition()
})

onBeforeUnmount(detachViewportListeners)

function onFocus(event: FocusEvent) {
  focused.value = true
  dismissed.value = false
  updatePosition()
  emit('focus', event)
}

function onBlur(event: FocusEvent) {
  focused.value = false
  activeIndex.value = -1
  emit('blur', event)
  void nextTick(() => {
    draft.value = props.modelValue
  })
}

function onInput(event: Event) {
  const next = (event.target as HTMLInputElement).value
  draft.value = next
  dismissed.value = false
  activeIndex.value = -1
  emit('update:modelValue', next)
}

function choose(value: string) {
  draft.value = value
  emit('update:modelValue', value)
  emit('select', value)
  dismissed.value = true
  activeIndex.value = -1
  void nextTick(() => {
    draft.value = props.modelValue
  })
}

function onKeydown(event: KeyboardEvent) {
  if (isOpen.value) {
    const total = filteredSuggestions.value.length
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      activeIndex.value = (activeIndex.value + 1) % total
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      activeIndex.value = (activeIndex.value - 1 + total) % total
      return
    }
    if (event.key === 'Enter' && activeIndex.value >= 0) {
      event.preventDefault()
      const chosen = filteredSuggestions.value[activeIndex.value]
      if (chosen) choose(chosen)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      dismissed.value = true
      activeIndex.value = -1
      return
    }
  }
  emit('keydown', event)
}

defineExpose({
  focus: () => inputRef.value?.focus(),
})
</script>

<template>
  <input
    ref="inputRef"
    type="text"
    autocomplete="off"
    :data-testid="inputTestId"
    :class="inputClass"
    :value="draft"
    :readonly="readonly"
    :placeholder="placeholder"
    :aria-label="ariaLabel"
    :aria-expanded="isOpen ? 'true' : undefined"
    @focus="onFocus"
    @blur="onBlur"
    @input="onInput"
    @keydown="onKeydown"
  >

  <Teleport to="body">
    <div
      v-if="isOpen"
      ref="menuRef"
      role="listbox"
      class="nv-prop-suggest tw:fixed tw:p-1 tw:rounded-[calc(10px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-surface-overlay tw:shadow-(--shadow-overlay) tw:max-h-[200px] tw:overflow-y-auto"
      :style="{
        top: `${menuPos.top}px`,
        left: `${menuPos.left}px`,
        minWidth: `${menuPos.width}px`,
        zIndex: 'var(--z-popover)',
      }"
    >
      <button
        v-for="(item, index) in filteredSuggestions"
        :key="item"
        type="button"
        role="option"
        :aria-selected="activeIndex === index"
        class="tw:w-full tw:flex tw:items-center tw:h-7 tw:px-2 tw:border-0 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:text-left tw:font-nv-ui tw:text-xs tw:font-medium tw:text-content-primary tw:cursor-pointer tw:transition-[background-color] tw:duration-[80ms] tw:hover:bg-surface-subtle"
        :class="activeIndex === index ? 'tw:bg-surface-subtle' : 'tw:bg-transparent'"
        @mousedown.prevent="choose(item)"
      >
        <span class="tw:truncate">{{ item }}</span>
      </button>
    </div>
  </Teleport>
</template>
