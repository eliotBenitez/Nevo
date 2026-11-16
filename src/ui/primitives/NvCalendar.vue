<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight } from '../icons'
import { formatDateOnly, parseDateOnly } from '../../editor-core/utils/dateOnly'
import { i18n } from '../../i18n'

const props = defineProps<{ modelValue: string | null }>()
const emit = defineEmits<{ select: [iso: string] }>()

// The global instance, not useI18n(): the calendar also renders inside editor
// node views and plugin surfaces mounted without the app's i18n plugin.
const t = i18n.global.t
const locale = computed(() => String(i18n.global.locale.value))

const today = new Date()
const todayIso = formatDateOnly(today)

function monthOf(value: string | null): Date {
  const parsed = value ? parseDateOnly(value) : null
  const base = parsed ?? today
  return new Date(base.getFullYear(), base.getMonth(), 1)
}

const viewDate = ref(monthOf(props.modelValue))
watch(() => props.modelValue, (value) => {
  if (value && parseDateOnly(value)) viewDate.value = monthOf(value)
})

const monthTitle = computed(() =>
  viewDate.value.toLocaleDateString(locale.value, { month: 'long', year: 'numeric' })
)

// Monday-first weekday initials in the app locale (2024-01-01 was a Monday).
const DOW = computed(() => Array.from({ length: 7 }, (_, index) =>
  new Date(2024, 0, 1 + index).toLocaleDateString(locale.value, { weekday: 'short' })))

const calGrid = computed(() => {
  const year = viewDate.value.getFullYear()
  const month = viewDate.value.getMonth()
  const first = new Date(year, month, 1)
  let startDay = first.getDay()
  if (startDay === 0) startDay = 7
  const start = new Date(first)
  start.setDate(start.getDate() - (startDay - 1))

  const weeks: { date: Date; iso: string; inMonth: boolean; isToday: boolean; isSelected: boolean }[][] = []
  const cur = new Date(start)
  for (let w = 0; w < 6; w++) {
    const week = []
    for (let d = 0; d < 7; d++) {
      const iso = formatDateOnly(cur)
      week.push({
        date: new Date(cur),
        iso,
        inMonth: cur.getMonth() === month,
        isToday: iso === todayIso,
        isSelected: iso === props.modelValue,
      })
      cur.setDate(cur.getDate() + 1)
    }
    weeks.push(week)
    if (w >= 4 && week.every(d => !d.inMonth)) break
  }
  return weeks
})

function prevMonth() {
  const d = viewDate.value
  viewDate.value = new Date(d.getFullYear(), d.getMonth() - 1, 1)
}

function nextMonth() {
  const d = viewDate.value
  viewDate.value = new Date(d.getFullYear(), d.getMonth() + 1, 1)
}
</script>

<template>
  <div class="nv-calendar">
    <!-- Month nav -->
    <div class="ndp-nav tw:mb-2 tw:flex tw:items-center tw:gap-1">
      <button type="button" class="ndp-nav__btn tw:grid tw:size-[22px] tw:coarse:size-9 tw:cursor-pointer tw:place-items-center tw:rounded-[calc(5px*var(--radius-scale,1))] tw:border-0 tw:bg-transparent tw:text-content-muted tw:transition-colors tw:duration-100 tw:hover:bg-(--hover-strong)" :aria-label="t('common.datePicker.previousMonth')" @click="prevMonth">
        <ChevronLeft :size="12" />
      </button>
      <span class="ndp-nav__title tw:flex-1 tw:text-center tw:text-xs tw:font-semibold tw:text-content-primary">{{ monthTitle }}</span>
      <button type="button" class="ndp-nav__btn tw:grid tw:size-[22px] tw:coarse:size-9 tw:cursor-pointer tw:place-items-center tw:rounded-[calc(5px*var(--radius-scale,1))] tw:border-0 tw:bg-transparent tw:text-content-muted tw:transition-colors tw:duration-100 tw:hover:bg-(--hover-strong)" :aria-label="t('common.datePicker.nextMonth')" @click="nextMonth">
        <ChevronRight :size="12" />
      </button>
    </div>

    <!-- Day-of-week headers -->
    <div class="ndp-dow tw:mb-1 tw:grid tw:grid-cols-7">
      <span v-for="d in DOW" :key="d" class="ndp-dow__cell tw:py-0.5 tw:text-center tw:text-[10px] tw:font-semibold tw:text-content-muted">{{ d }}</span>
    </div>

    <!-- Grid -->
    <div class="ndp-grid tw:grid tw:grid-cols-7 tw:gap-0.5">
      <template v-for="(week, wi) in calGrid" :key="wi">
        <button
          v-for="day in week"
          :key="day.iso"
          type="button"
          class="ndp-day tw:grid tw:aspect-square tw:cursor-pointer tw:place-items-center tw:rounded-[calc(6px*var(--radius-scale,1))] tw:border-0 tw:text-[11.5px] tw:transition-colors tw:duration-100"
          :class="[
            !day.inMonth && 'ndp-day--muted',
            day.isToday && 'ndp-day--today',
            day.isSelected && 'ndp-day--selected',
            day.isToday && !day.isSelected && 'tw:font-bold',
            day.isSelected && 'tw:font-semibold',
            day.isSelected
              ? 'tw:bg-accent tw:hover:bg-accent tw:hover:opacity-90'
              : 'tw:bg-transparent tw:hover:bg-(--hover-strong)',
            day.isSelected ? 'tw:text-content-on-accent' : day.isToday ? 'tw:text-accent' : day.inMonth ? 'tw:text-content-primary' : 'tw:text-content-muted',
          ]"
          @click="emit('select', day.iso)"
        >
          {{ day.date.getDate() }}
        </button>
      </template>
    </div>
  </div>
</template>

