<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { DbCellValue, DbField, DbRecord } from '../../../../../types/database-block'
import DatabaseCell from '../DatabaseCell.vue'
import type { TimelineT } from './timelineFormat'

const props = defineProps<{
  t: TimelineT
  record: DbRecord
  fields: DbField[]
  anchor: HTMLElement | null
}>()

const emit = defineEmits<{
  close: []
  'update-cell': [recordId: string, fieldId: string, value: DbCellValue, immediate: boolean]
}>()

const WIDTH = 300
const panelRef = ref<HTMLElement | null>(null)
const position = ref({ top: 0, left: 0 })

function place() {
  const rect = props.anchor?.getBoundingClientRect()
  const maxLeft = Math.max(8, window.innerWidth - WIDTH - 8)
  const left = rect ? Math.min(Math.max(8, rect.left), maxLeft) : 8
  const top = rect ? Math.min(rect.bottom + 6, Math.max(8, window.innerHeight - 280)) : 8
  position.value = { top, left }
}

function onPointerDown(event: PointerEvent) {
  const target = event.target as Element | null
  if (panelRef.value?.contains(target) || target?.closest('.nv-popup-menu__panel')) return
  emit('close')
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  emit('close')
}

onMounted(() => {
  place()
  document.addEventListener('pointerdown', onPointerDown, true)
  document.addEventListener('keydown', onKeydown, true)
  panelRef.value?.querySelector<HTMLElement>('input, button, [tabindex]')?.focus()
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown, true)
  document.removeEventListener('keydown', onKeydown, true)
})
</script>

<template>
  <Teleport to="body">
    <div
      ref="panelRef"
      role="dialog"
      :aria-label="t('database.timeline.editRecord')"
      class="tl-popover tw:fixed tw:z-[10000] tw:flex tw:flex-col tw:gap-2 tw:p-3 tw:rounded-[10px] tw:border tw:border-solid tw:border-transparent tw:bg-(--menu-bg,var(--surface-raised)) tw:shadow-(--menu-shadow) tw:max-h-[min(420px,calc(100vh-16px))] tw:overflow-y-auto"
      :style="{ top: `${position.top}px`, left: `${position.left}px`, width: `${WIDTH}px` }"
    >
      <label v-for="field in fields" :key="field.id" class="tw:flex tw:flex-col tw:gap-0.5">
        <span class="tw:text-[10.5px] tw:font-semibold tw:uppercase tw:tracking-[.04em] tw:text-content-muted">{{ field.name }}</span>
        <DatabaseCell :t="t" :field="field" :value="record.cells[field.id] ?? null" @update="(value, immediate) => emit('update-cell', record.id, field.id, value, immediate)" />
      </label>
    </div>
  </Teleport>
</template>
