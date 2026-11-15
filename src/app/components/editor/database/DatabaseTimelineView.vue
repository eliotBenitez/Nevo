<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { DbCellValue, DbField, DbRecord, DbTimelineConfig, DbView } from '../../../../types/database-block'
import { formatCellValue } from './dbCellFormat'
import { resolveTimelineConfig } from './timeline/timelineConfig'
import { dateOnlyFromDay, layoutTimeline, type TimelineItem } from './timeline/timelineLayout'
import { todayDay, type TimelineT } from './timeline/timelineFormat'
import { useTimelineDrag, type TimelineDates } from './timeline/useTimelineDrag'
import TimelineConfigBar from './timeline/TimelineConfigBar.vue'
import TimelineSpine from './timeline/TimelineSpine.vue'
import TimelineYearRail from './timeline/TimelineYearRail.vue'
import TimelineUndatedBucket from './timeline/TimelineUndatedBucket.vue'
import TimelineRecordPopover from './timeline/TimelineRecordPopover.vue'

const props = defineProps<{
  t: TimelineT
  fields: DbField[]
  records: DbRecord[]
  undatedRecords: DbRecord[]
  undatedTotal: number
  view: DbView
  truncated: boolean
}>()

const emit = defineEmits<{
  'update-cell': [recordId: string, fieldId: string, value: DbCellValue, immediate: boolean]
  'add-record': [cells: Record<string, DbCellValue>]
  'update:timeline': [config: DbTimelineConfig]
  'add-date-field': []
}>()

const rootRef = ref<HTMLElement | null>(null)
const scrollerRef = ref<HTMLElement | null>(null)
const spineWrapRef = ref<HTMLElement | null>(null)
const expandedGaps = ref<ReadonlySet<string>>(new Set())
const focusGroup = ref<string | null>(null)
const opened = ref<{ recordId: string; anchor: HTMLElement | null } | null>(null)

const hasDateField = computed(() => props.fields.some(f => f.type === 'date'))
const config = computed(() => resolveTimelineConfig(props.view.timeline, props.fields))
const layout = computed(() => layoutTimeline({
  records: props.records, fields: props.fields, config: config.value, expandedGaps: expandedGaps.value,
}))
const groupOptions = computed(() => props.fields.find(f => f.id === config.value.groupField)?.options ?? [])
const years = computed(() => [...new Set(layout.value.periods.map(p => p.label.year))])

const openedRecord = computed(() => {
  const id = opened.value?.recordId
  return id ? [...props.records, ...props.undatedRecords].find(r => r.id === id) ?? null : null
})

function titleOf(record: DbRecord): string {
  const field = props.fields.find(f => f.id === config.value.titleField)
  const text = field ? formatCellValue(field, record.cells[field.id] ?? null, props.t) : ''
  return text || props.t('database.list.untitled')
}

function commitDates(recordId: string, dates: TimelineDates) {
  const item = layout.value.items.find(i => i.recordId === recordId)
  if (!item) return
  const { startField, endField } = config.value
  armFocusRestore(recordId)
  // End first: the start write triggers a reload, and the serialized write queue must already hold the end.
  if (endField && dates.endDay !== item.endDay) {
    emit('update-cell', recordId, endField, dates.endDay === null ? null : dateOnlyFromDay(dates.endDay), true)
  }
  if (dates.startDay !== item.startDay) emit('update-cell', recordId, startField, dateOnlyFromDay(dates.startDay), true)
}

// Reordering cards moves their DOM nodes, which drops focus; put it back on the same record's card.
let restoreId: string | null = null
let restoreTimer: ReturnType<typeof setTimeout> | null = null

function cardOf(id: string): HTMLElement | null {
  return rootRef.value?.querySelector<HTMLElement>(`[data-timeline-card][data-record-id="${CSS.escape(id)}"]`) ?? null
}

function armFocusRestore(recordId: string) {
  const active = document.activeElement as HTMLElement | null
  if (active?.dataset.timelineCard === undefined || active.dataset.recordId !== recordId) return
  restoreId = recordId
  if (restoreTimer) clearTimeout(restoreTimer)
  restoreTimer = setTimeout(() => { restoreId = null }, 1500)
}

watch(layout, () => {
  if (!restoreId) return
  const id = restoreId
  void nextTick(() => {
    const active = document.activeElement
    if (active && active !== document.body && active.getAttribute('data-record-id') === id) return
    if (active && active !== document.body) { restoreId = null; return }
    const card = cardOf(id)
    if (!card) return
    card.focus({ preventScroll: true })
    card.scrollIntoView?.({ block: 'nearest' })
  })
})

const drag = useTimelineDrag({
  layout: () => layout.value,
  config: () => config.value,
  toLayoutY: clientY => clientY - (spineWrapRef.value?.getBoundingClientRect().top ?? 0),
  onCommit: commitDates,
})

function openRecord(recordId: string, anchor: HTMLElement | null) {
  opened.value = { recordId, anchor }
}

function onOpenItem(item: TimelineItem, el: HTMLElement) {
  if (drag.consumeDragged()) return
  openRecord(item.recordId, el)
}

function closePopover() {
  const id = opened.value?.recordId
  opened.value = null
  if (!id) return
  void nextTick(() => rootRef.value?.querySelector<HTMLElement>(`[data-record-id="${CSS.escape(id)}"]`)?.focus())
}

function toggleGap(id: string) {
  const next = new Set(expandedGaps.value)
  if (!next.delete(id)) next.add(id)
  expandedGaps.value = next
}

function scrollToY(y: number, center = false) {
  const el = scrollerRef.value
  if (!el) return
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollTo?.({ top: Math.max(0, y - (center ? el.clientHeight / 2 : 8)), behavior: reduced ? 'auto' : 'smooth' })
}

function jumpToYear(year: number) {
  const period = layout.value.periods.find(p => p.label.year === year)
  if (period) scrollToY(period.y)
}

function goToday() {
  scrollToY(layout.value.yForDay(todayDay()), true)
}

function createAt(day: number) {
  emit('add-record', { [config.value.startField]: dateOnlyFromDay(day) })
}
</script>

<template>
  <div ref="rootRef" class="nv-db-timeline tw:@container">
    <div v-if="!hasDateField" class="tw:flex tw:flex-col tw:items-center tw:gap-2 tw:p-4 tw:text-center tw:text-[12.5px] tw:text-content-muted">
      <span>{{ t('database.timeline.noDateField') }}</span>
      <button type="button" class="tw:inline-flex tw:items-center tw:h-7 tw:px-2.5 tw:rounded-[6px] tw:border tw:border-solid tw:border-transparent tw:bg-(--db-subtle) tw:text-content-secondary tw:text-[12px] tw:font-[550] tw:cursor-pointer tw:hover:text-accent tw:focus-visible:outline-2 tw:focus-visible:outline-(--accent) tw:[@media(pointer:coarse)]:min-h-11" @click="emit('add-date-field')">{{ t('database.timeline.addDateField') }}</button>
    </div>

    <template v-else>
      <TimelineConfigBar :t="t" :fields="fields" :config="config" :group-options="groupOptions" :focus-group="focusGroup" @update:config="emit('update:timeline', $event)" @update:focus-group="focusGroup = $event" @today="goToday" />

      <div v-if="!config.startField" class="tw:p-4 tw:text-center tw:text-[12.5px] tw:text-content-muted">{{ t('database.timeline.pickStart') }}</div>
      <template v-else>
        <div v-if="!layout.items.length" class="tw:p-4 tw:text-center tw:text-[12.5px] tw:text-content-muted">{{ t('database.timeline.empty') }}</div>
        <div v-else class="tw:grid tw:grid-cols-[minmax(0,1fr)_auto] tw:gap-2 tw:@max-[479px]:grid-cols-[minmax(0,1fr)]">
          <div ref="scrollerRef" class="tw:max-h-[520px] tw:overflow-auto tw:overscroll-contain tw:pr-1">
            <div ref="spineWrapRef">
              <TimelineSpine :t="t" :layout="layout" :config="config" :fields="fields" :focus-group="focusGroup" :drag-state="drag.dragState.value" @drag-start="drag.begin" @shift-key="drag.shiftByKeyboard" @open="onOpenItem" @create="createAt" @toggle-gap="toggleGap" />
            </div>
          </div>
          <TimelineYearRail :t="t" :years="years" @jump="jumpToYear" />
        </div>
        <p v-if="truncated" class="tw:m-0 tw:pt-1.5 tw:text-[11.5px] tw:text-content-muted">{{ t('database.timeline.truncated') }}</p>
        <TimelineUndatedBucket :t="t" :records="undatedRecords" :total="undatedTotal" :title-of="titleOf" @open="(record, el) => openRecord(record.id, el)" />
      </template>
    </template>

    <TimelineRecordPopover v-if="openedRecord" :t="t" :record="openedRecord" :fields="fields" :anchor="opened?.anchor ?? null" @close="closePopover" @update-cell="(...args) => emit('update-cell', ...args)" />
  </div>
</template>
