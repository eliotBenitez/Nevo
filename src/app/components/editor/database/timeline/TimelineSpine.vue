<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Plus } from '../../../../../ui/icons'
import type { DbField, DbTimelineConfig } from '../../../../../types/database-block'
import { optionChipColor } from '../dbColorPalette'
import { TIMELINE_METRICS, type TimelineItem, type TimelineLayout } from './timelineLayout'
import { formatDay, formatMonth, gapText, pluralText, todayDay, type TimelineT } from './timelineFormat'
import type { TimelineDragState } from './useTimelineDrag'

const LANE_STEP = 10

const props = defineProps<{
  t: TimelineT
  layout: TimelineLayout
  config: DbTimelineConfig
  fields: DbField[]
  focusGroup: string | null
  dragState: TimelineDragState | null
}>()

const emit = defineEmits<{
  'drag-start': [event: PointerEvent, item: TimelineItem, mode: 'move' | 'end']
  'shift-key': [item: TimelineItem, event: KeyboardEvent]
  open: [item: TimelineItem, el: HTMLElement]
  create: [day: number]
  'toggle-gap': [id: string]
}>()

const rootRef = ref<HTMLElement | null>(null)
const hoverY = ref<number | null>(null)

const groupOptions = computed(() => props.fields.find(f => f.id === props.config.groupField)?.options ?? [])
const itemById = computed(() => new Map(props.layout.items.map(item => [item.recordId, item])))

function hue(item: TimelineItem): string {
  const option = groupOptions.value.find(o => o.id === item.groupOptionId)
  return option ? optionChipColor(option.color) : 'var(--text-muted)'
}

function dimmed(item: TimelineItem): boolean {
  return props.focusGroup !== null && item.groupOptionId !== props.focusGroup
}

function cardY(item: TimelineItem): number {
  const drag = props.dragState
  return drag && drag.recordId === item.recordId && drag.mode === 'move'
    ? props.layout.yForDay(drag.previewStartDay)
    : item.y
}

function isDragging(item: TimelineItem): boolean {
  return props.dragState?.recordId === item.recordId
}

function endY(item: TimelineItem): number {
  const drag = props.dragState
  const day = drag && drag.recordId === item.recordId && drag.previewEndDay !== null ? drag.previewEndDay : item.endDay!
  return props.layout.yForDay(day)
}

function dateLabel(item: TimelineItem): string {
  return item.endDay === null ? formatDay(item.startDay) : `${formatDay(item.startDay)} – ${formatDay(item.endDay)}`
}

function titleOf(item: TimelineItem): string {
  return item.title || props.t('database.list.untitled')
}

function periodHeight(index: number): number {
  const next = props.layout.periods[index + 1]
  return (next ? next.y : props.layout.height) - props.layout.periods[index].y
}

const todayY = computed<number | null>(() => {
  const items = props.layout.items
  if (!items.length) return null
  const days = items.flatMap(i => (i.endDay === null ? [i.startDay] : [i.startDay, i.endDay]))
  const today = todayDay()
  return today >= Math.min(...days) && today <= Math.max(...days) ? props.layout.yForDay(today) : null
})

const ticks = computed(() => {
  const drag = props.dragState
  if (!drag) return []
  const centre = drag.mode === 'end' ? drag.previewEndDay : drag.previewStartDay
  if (centre === null) return []
  return Array.from({ length: 13 }, (_, i) => centre - 6 + i).map(day => ({
    day, y: props.layout.yForDay(day), active: day === centre,
  }))
})

const dragLabel = computed(() => {
  const drag = props.dragState
  if (!drag) return null
  const day = drag.mode === 'end' ? drag.previewEndDay : drag.previewStartDay
  return day === null ? null : { text: formatDay(day), y: props.layout.yForDay(day) }
})

const hoverDay = computed(() => (hoverY.value === null ? null : props.layout.dayForY(hoverY.value)))

let touchTap = false

function onAxisDown(event: PointerEvent) {
  touchTap = event.pointerType === 'touch'
}

// Pinned on click, not pointerup: the "+" appears under the finger and would otherwise receive this same tap's click.
function onAxisClick(event: MouseEvent) {
  if (!touchTap || props.dragState) return
  touchTap = false
  const rect = rootRef.value?.getBoundingClientRect()
  if (rect) hoverY.value = event.clientY - rect.top
}

function onAddLeave(event: PointerEvent) {
  if (event.pointerType !== 'touch') hoverY.value = null
}

function createAtHover() {
  if (hoverDay.value === null) return
  emit('create', hoverDay.value)
  hoverY.value = null
}

function onDocPointerDown(event: PointerEvent) {
  if (hoverY.value === null || event.pointerType !== 'touch') return
  const target = event.target as Element | null
  if (target?.closest('[data-timeline-add]') || target?.closest('[data-timeline-axis-hit]')) return
  hoverY.value = null
}
function onDocKeydown(event: KeyboardEvent) { if (event.key === 'Escape') hoverY.value = null }

function findScroller(el: HTMLElement | null): HTMLElement | Document {
  for (let node = el?.parentElement ?? null; node; node = node.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) return node
  }
  return document
}
let scroller: HTMLElement | Document | null = null
const clearHover = () => { hoverY.value = null }

// On Android a long-press starts a native drag of the draggable database node (an ancestor, so its
// dragstart never passes through the spine); a texture that tall exceeds the GPU limit and the app ANRs.
let pressInSpine = false
const markPress = (event: PointerEvent) => { pressInSpine = !!rootRef.value?.contains(event.target as Node) }
const clearPress = () => { pressInSpine = false }
const blockNativeDrag = (event: DragEvent) => { if (pressInSpine) event.preventDefault() }

onMounted(() => {
  scroller = findScroller(rootRef.value)
  scroller.addEventListener('scroll', clearHover, { passive: true })
  document.addEventListener('pointerdown', onDocPointerDown, true)
  document.addEventListener('pointerdown', markPress, true)
  window.addEventListener('pointerup', clearPress, true)
  window.addEventListener('dragstart', blockNativeDrag, true)
  document.addEventListener('keydown', onDocKeydown)
})
onBeforeUnmount(() => {
  scroller?.removeEventListener('scroll', clearHover)
  document.removeEventListener('pointerdown', onDocPointerDown, true)
  document.removeEventListener('pointerdown', markPress, true)
  window.removeEventListener('pointerup', clearPress, true)
  window.removeEventListener('dragstart', blockNativeDrag, true)
  document.removeEventListener('keydown', onDocKeydown)
})

function onAxisMove(event: PointerEvent) {
  if (props.dragState || event.pointerType === 'touch') return
  const rect = rootRef.value?.getBoundingClientRect()
  if (rect) hoverY.value = event.clientY - rect.top
}

function onCardKey(item: TimelineItem, event: KeyboardEvent) {
  if (event.altKey) { emit('shift-key', item, event); return }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const cards = [...(rootRef.value?.querySelectorAll<HTMLElement>('[data-timeline-card]') ?? [])]
  const index = cards.indexOf(event.currentTarget as HTMLElement)
  const target = cards[index + (event.key === 'ArrowDown' ? 1 : -1)]
  if (target) { event.preventDefault(); target.focus() }
}

const rangeRows = computed(() => props.layout.ranges.flatMap(range => {
  const item = itemById.value.get(range.recordId)
  if (!item) return []
  const y1 = cardY(item)
  const y2 = endY(item)
  return [{
    item, broken: range.broken, top: Math.min(y1, y2), height: Math.max(6, Math.abs(y2 - y1)),
    offset: 14 + range.lane * LANE_STEP, handleY: y2,
  }]
}))

const lanesWidth = TIMELINE_METRICS.maxLanes * LANE_STEP
</script>

<template>
  <div ref="rootRef" class="tw:relative tw:min-w-0 tw:[--axis-x:112px] tw:@max-[479px]:[--axis-x:88px]" :style="{ height: `${layout.height}px` }" @touchmove="e => { if (dragState && e.cancelable) e.preventDefault() }">
    <!-- touchmove: Android decides scrolling at touchstart, so only a non-passive listener bound here in advance can stop the pan once a long-press drag is active. -->
    <div class="tw:absolute tw:inset-y-0 tw:left-(--axis-x) tw:w-px tw:bg-(--border-default) tw:opacity-60" aria-hidden="true" />

    <div class="tw:absolute tw:inset-y-0 tw:left-0 tw:w-14 tw:@max-[479px]:w-11 tw:pointer-events-none" aria-hidden="true">
      <div v-for="(period, index) in layout.periods" :key="period.key" class="tw:absolute tw:inset-x-0" :style="{ top: `${period.y - 10}px`, height: `${periodHeight(index)}px` }">
        <span class="tw:sticky tw:top-1.5 tw:inline-block tw:py-0.5 tw:font-nv-mono tw:text-[10.5px] tw:font-medium tw:tracking-[.04em] tw:uppercase tw:text-content-muted tw:bg-(--db-surface) tw:whitespace-nowrap">
          <template v-if="period.label.month">{{ formatMonth(period.label.month) }} </template>{{ period.label.year }}
        </span>
      </div>
    </div>

    <div v-if="todayY !== null" class="tw:absolute tw:left-14 tw:@max-[479px]:left-11 tw:right-0 tw:h-0 tw:border-0 tw:border-t tw:border-solid tw:border-(--accent) tw:pointer-events-none tw:z-[1]" :style="{ top: `${todayY}px` }" aria-hidden="true">
      <span class="tw:absolute tw:right-0 tw:-top-4 tw:font-nv-mono tw:text-[10px] tw:text-accent">{{ t('database.timeline.today') }}</span>
    </div>

    <div class="tw:absolute tw:inset-y-0 tw:left-[calc(var(--axis-x)-12px)] tw:w-6 tw:[@media(pointer:coarse)]:left-[calc(var(--axis-x)-22px)] tw:[@media(pointer:coarse)]:w-11" data-timeline-axis-hit aria-hidden="true" @pointermove="onAxisMove" @pointerleave="onAddLeave" @pointerdown="onAxisDown" @click="onAxisClick" />
    <button
      v-if="hoverY !== null && hoverDay !== null && !dragState"
      type="button"
      data-timeline-add
      class="tw:absolute tw:left-[calc(var(--axis-x)-10px)] tw:-mt-2.5 tw:size-5 tw:inline-flex tw:items-center tw:justify-center tw:p-0 tw:border tw:border-solid tw:border-transparent tw:rounded-full tw:bg-surface-raised tw:text-content-muted tw:cursor-pointer tw:z-[3] tw:hover:text-content-primary tw:focus-visible:outline-2 tw:focus-visible:outline-offset-1 tw:focus-visible:outline-(--accent) tw:[@media(pointer:coarse)]:min-h-11 tw:[@media(pointer:coarse)]:min-w-11"
      :style="{ top: `${hoverY}px` }"
      :aria-label="t('database.timeline.addAtDate', { date: formatDay(hoverDay) })"
      :title="t('database.timeline.addAtDate', { date: formatDay(hoverDay) })"
      @pointerleave="onAddLeave"
      @click="createAtHover"
    ><Plus :size="12" /></button>

    <template v-for="row in rangeRows" :key="`r-${row.item.recordId}`">
      <div
        class="tw:absolute tw:w-1.5 tw:rounded-[3px]"
        :class="row.broken ? 'tw:bg-[repeating-linear-gradient(to_bottom,var(--hue)_0_6px,transparent_6px_10px)]' : 'tw:bg-(--hue)'"
        :style="{ top: `${row.top}px`, height: `${row.height}px`, left: `calc(var(--axis-x) - ${row.offset}px)`, '--hue': hue(row.item), opacity: dimmed(row.item) ? 0.35 : 1 }"
        aria-hidden="true"
      />
      <span
        class="tw:absolute tw:size-3 tw:-mt-1.5 tw:rounded-full tw:bg-(--hue) tw:border-2 tw:border-solid tw:border-(--db-surface) tw:cursor-ns-resize tw:touch-none tw:z-[2] tw:[@media(pointer:coarse)]:size-5 tw:[@media(pointer:coarse)]:-mt-2.5"
        :style="{ top: `${row.handleY}px`, left: `calc(var(--axis-x) - ${row.offset + 3}px)`, '--hue': hue(row.item) }"
        :title="t('database.timeline.dragEnd')"
        aria-hidden="true"
        @pointerdown.stop.prevent="emit('drag-start', $event, row.item, 'end')"
      />
    </template>
    <span v-for="(over, index) in layout.overflow" :key="`o-${index}`" class="tw:absolute tw:font-nv-mono tw:text-[10.5px] tw:text-content-muted" :style="{ top: `${over.y}px`, left: `calc(var(--axis-x) - ${14 + lanesWidth + 26}px)` }" :title="pluralText(t, 'database.timeline.overflow', over.count)">+{{ over.count }}</span>

    <div v-for="gap in layout.gaps" :key="gap.id" class="tw:absolute tw:inset-x-0 tw:flex tw:items-center tw:z-[1]" :style="{ top: `${gap.y}px`, height: `${gap.height}px` }">
      <span v-if="!gap.expanded" class="tw:absolute tw:left-(--axis-x) tw:inset-y-0 tw:w-px tw:bg-(--db-surface) tw:border-0 tw:border-l tw:border-dashed tw:border-content-muted" aria-hidden="true" />
      <button type="button" class="tw:ml-[calc(var(--axis-x)+16px)] tw:h-6 tw:px-2 tw:border tw:border-solid tw:border-transparent tw:rounded-[6px] tw:bg-transparent tw:text-content-muted tw:font-nv-mono tw:text-[11px] tw:cursor-pointer tw:hover:text-content-primary tw:hover:bg-(--db-subtle) tw:focus-visible:outline-2 tw:focus-visible:outline-offset-1 tw:focus-visible:outline-(--accent) tw:[@media(pointer:coarse)]:min-h-11 tw:[@media(pointer:coarse)]:min-w-11" :aria-expanded="gap.expanded" @click="emit('toggle-gap', gap.id)">· {{ gapText(t, gap.unit, gap.units) }} ·</button>
    </div>

    <div v-if="dragLabel" class="tw:absolute tw:inset-0 tw:pointer-events-none tw:z-[3]" aria-hidden="true">
      <span v-for="tick in ticks" :key="tick.day" class="tw:absolute tw:h-0 tw:border-0 tw:border-t tw:border-solid" :class="tick.active ? 'tw:left-[calc(var(--axis-x)-10px)] tw:w-5 tw:border-content-primary' : 'tw:left-[calc(var(--axis-x)-6px)] tw:w-3 tw:border-content-muted tw:opacity-50'" :style="{ top: `${tick.y}px` }" />
      <span class="tw:absolute tw:left-1 tw:-mt-[9px] tw:px-1.5 tw:py-px tw:rounded-[4px] tw:bg-surface-raised tw:font-nv-mono tw:text-[10.5px] tw:text-content-primary" :style="{ top: `${dragLabel.y}px` }">{{ dragLabel.text }}</span>
    </div>

    <div role="list" class="tw:absolute tw:inset-0 tw:pointer-events-none">
      <div v-for="item in layout.items" :key="item.recordId" role="listitem" class="tw:absolute tw:inset-x-0 tw:h-0 tw:transition-opacity tw:duration-[120ms] tw:motion-reduce:transition-none" :style="{ top: `${cardY(item)}px`, opacity: dimmed(item) ? 0.35 : 1 }">
        <span class="tw:absolute tw:left-[calc(var(--axis-x)-4px)] tw:-top-1 tw:size-[9px] tw:rounded-full tw:bg-(--hue) tw:shadow-[0_0_0_2px_var(--db-surface)]" :style="{ '--hue': hue(item) }" aria-hidden="true" />
        <button
          type="button"
          class="tw:pointer-events-auto tw:absolute tw:left-[calc(var(--axis-x)+16px)] tw:right-0 tw:-top-3 tw:max-w-[420px] tw:flex tw:flex-col tw:gap-px tw:min-h-10 tw:px-2 tw:py-1 tw:border tw:border-solid tw:border-transparent tw:rounded-[8px] tw:text-left tw:text-content-primary tw:touch-pan-y tw:select-none tw:[-webkit-touch-callout:none] tw:focus-visible:outline-2 tw:focus-visible:outline-offset-1 tw:focus-visible:outline-(--accent) tw:[@media(pointer:coarse)]:min-h-11"
          :class="isDragging(item) ? 'tw:cursor-grabbing tw:bg-surface-raised tw:shadow-[0_8px_22px_rgb(15_23_42/18%)] tw:z-[4]' : 'tw:cursor-grab tw:bg-(--db-subtle) tw:hover:bg-[color-mix(in_oklab,var(--db-subtle)_70%,var(--hover-strong,var(--surface-overlay)))]'"
          data-timeline-card
          :data-record-id="item.recordId"
          :aria-label="`${titleOf(item)}, ${dateLabel(item)}`"
          :aria-description="t('database.timeline.dragHint')"
          @pointerdown="emit('drag-start', $event, item, 'move')"
          @click="emit('open', item, $event.currentTarget as HTMLElement)"
          @keydown="onCardKey(item, $event)"
        >
          <span class="tw:text-[12.5px] tw:font-[550] tw:truncate">{{ titleOf(item) }}</span>
          <span v-if="item.description" class="tw:text-[11.5px] tw:text-content-muted tw:truncate">{{ item.description }}</span>
          <span class="tw:font-nv-mono tw:text-[10.5px] tw:text-content-muted">{{ dateLabel(item) }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
