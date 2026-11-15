<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  createDbId,
  defaultViewStyle,
  type DatabaseBlockData,
  type DatabaseBlockDataV2,
  type DbCellValue,
  type DbChartConfig,
  type DbField,
  type DbFilterRule,
  type DbRecord,
  type DbSortRule,
  type DbTimelineConfig,
  type DbView,
  type DbViewStyle,
  type DbViewType,
} from '../../../../types/database-block'
import type { DatabaseRepository } from '../../../../features/database/databaseRepository'
import DatabaseToolbar from './DatabaseToolbar.vue'
import DatabaseTableView from './DatabaseTableView.vue'
import DatabaseListView from './DatabaseListView.vue'
import DatabaseCardsView from './DatabaseCardsView.vue'
import DatabaseChartView from './DatabaseChartView.vue'
import DatabaseCsvImport from './DatabaseCsvImport.vue'
import DatabaseTimelineView from './DatabaseTimelineView.vue'
import { defaultTimelineConfig, resolveTimelineConfig, TIMELINE_RECORD_LIMIT, timelineQuery, undatedQuery } from './timeline/timelineConfig'

const props = defineProps<{
  data: DatabaseBlockData
  repository: DatabaseRepository
  t: (key: string, params?: Record<string, unknown>) => string
  onChange: (next: DatabaseBlockData) => void
  onRequestDelete: () => void
}>()

const PAGE_SIZE = 180
const model = ref<DatabaseBlockDataV2 | null>(null)
const records = ref<DbRecord[]>([])
const recordsOffset = ref(0)
const rowCount = ref(0)
const undatedRecords = ref<DbRecord[]>([])
const undatedTotal = ref(0)
const timelineTotal = ref(0)
const loading = ref(true)
const migrationError = ref(false)
let loadGeneration = 0
let commitTimer: ReturnType<typeof setTimeout> | null = null

function commit(immediate = true) {
  if (!model.value) return
  if (commitTimer) clearTimeout(commitTimer)
  const run = () => {
    commitTimer = null
    if (model.value) props.onChange({ ...model.value, rowCount: rowCount.value })
  }
  if (immediate) run()
  else commitTimer = setTimeout(run, 200)
}

async function loadRange(offset = 0) {
  const data = model.value
  if (!data) return
  const generation = ++loadGeneration
  loading.value = true
  try {
    const view = data.views.find(item => item.id === data.activeView)
    if (view?.type === 'timeline') {
      // rowCount is persisted, so the timeline's filtered queries must never overwrite it.
      const cfg = resolveTimelineConfig(view.timeline, data.fields)
      if (!cfg.startField) {
        records.value = []
        undatedRecords.value = []
        undatedTotal.value = 0
        timelineTotal.value = 0
        return
      }
      const [dated, undated] = await Promise.all([
        props.repository.queryRecords(data.databaseId, timelineQuery(view, data.fields, cfg)),
        props.repository.queryRecords(data.databaseId, undatedQuery(view, data.fields, cfg)),
      ])
      if (generation !== loadGeneration) return
      records.value = dated.records
      recordsOffset.value = 0
      timelineTotal.value = dated.total
      undatedRecords.value = undated.records
      undatedTotal.value = undated.total
      return
    }
    const result = await props.repository.queryRecords(data.databaseId, {
      offset: Math.max(0, offset),
      limit: PAGE_SIZE,
      fields: data.fields,
      filters: view?.filters,
      sorts: view?.sorts,
    })
    if (generation !== loadGeneration) return
    records.value = result.records
    recordsOffset.value = Math.max(0, offset)
    rowCount.value = result.total
  } finally {
    if (generation === loadGeneration) loading.value = false
  }
}

async function bootstrap(data: DatabaseBlockData) {
  loading.value = true
  migrationError.value = false
  if (data.version === 1) {
    try {
      // The note is deliberately updated only after every legacy row has been
      // persisted. If this fails the v1 attrs remain intact and retry on reopen.
      const next: DatabaseBlockDataV2 = {
        version: 2,
        databaseId: createDbId('database'),
        rowCount: data.records.length,
        title: data.title,
        fields: data.fields,
        activeView: data.activeView,
        views: data.views,
      }
      await props.repository.importRecords(next.databaseId, data.records, 'replace')
      model.value = next
      rowCount.value = next.rowCount
      props.onChange(next)
    } catch {
      model.value = null
      migrationError.value = true
      loading.value = false
      return
    }
  } else {
    model.value = data
    rowCount.value = data.rowCount
  }
  await loadRange(0)
}

watch(() => props.data, data => {
  const current = model.value
  if (!current || data.version === 1 || data.databaseId !== current.databaseId) void bootstrap(data)
  else model.value = data
}, { immediate: true })

onBeforeUnmount(() => {
  if (commitTimer) { clearTimeout(commitTimer); commit() }
  if (timelineReloadTimer) clearTimeout(timelineReloadTimer)
})

// The edited record is already updated locally and the layout sorts by date, so the
// re-query (dated/undated split, server order) waits for a burst of edits to settle.
const TIMELINE_RELOAD_DELAY_MS = 500
let timelineReloadTimer: ReturnType<typeof setTimeout> | null = null
function scheduleTimelineReload() {
  if (timelineReloadTimer) clearTimeout(timelineReloadTimer)
  timelineReloadTimer = setTimeout(() => {
    timelineReloadTimer = null
    void loadRange(0)
  }, TIMELINE_RELOAD_DELAY_MS)
}

const activeView = computed<DbView | undefined>(() => model.value?.views.find(view => view.id === model.value?.activeView))

function pruneOrphanRules(data: DatabaseBlockDataV2) {
  const fieldIds = new Set(data.fields.map(field => field.id))
  for (const view of data.views) {
    view.filters = view.filters.filter(rule => fieldIds.has(rule.fieldId))
    view.sorts = view.sorts.filter(rule => fieldIds.has(rule.fieldId))
    if (view.chart) {
      const chart = view.chart
      if (chart.xField && !fieldIds.has(chart.xField)) chart.xField = data.fields[0]?.id ?? ''
      const yFields = chart.series !== undefined
        ? chart.series.map(series => series.fieldId)
        : chart.yFields ?? (chart.yField ? [chart.yField] : [])
      chart.yFields = [...new Set(yFields.filter(fieldId => fieldIds.has(fieldId)))]
      chart.yField = chart.yFields[0] ?? ''
      chart.series = chart.yFields.map((fieldId, index) => ({
        id: chart.series?.find(series => series.fieldId === fieldId)?.id ?? `${view.id}_series_${index}`,
        fieldId,
      }))
    }
    if (view.type === 'timeline') view.timeline = resolveTimelineConfig(view.timeline, data.fields)
  }
}

function onTitleInput(event: Event) { if (model.value) { model.value.title = (event.target as HTMLInputElement).value; commit(false) } }

async function updateCell(recordId: string, fieldId: string, value: DbCellValue, immediate: boolean) {
  const data = model.value
  if (!data) return
  const index = records.value.findIndex(record => record.id === recordId)
  const previous = index >= 0 ? records.value[index].cells[fieldId] ?? null : null
  if (index >= 0) {
    records.value[index] = { ...records.value[index], cells: { ...records.value[index].cells, [fieldId]: value } }
  }
  const undatedIndex = undatedRecords.value.findIndex(record => record.id === recordId)
  if (undatedIndex >= 0) {
    undatedRecords.value[undatedIndex] = { ...undatedRecords.value[undatedIndex], cells: { ...undatedRecords.value[undatedIndex].cells, [fieldId]: value } }
  }
  const view = activeView.value
  const movesInTimeline = view?.type === 'timeline' && fieldId === resolveTimelineConfig(view.timeline, data.fields).startField
  const persist = async () => {
    try {
      await props.repository.applyOperations(data.databaseId, [{ type: 'updateCell', recordId, fieldId, value }])
      if (movesInTimeline) scheduleTimelineReload()
    } catch {
      const currentIndex = records.value.findIndex(record => record.id === recordId)
      if (currentIndex >= 0 && records.value[currentIndex].cells[fieldId] === value) {
        records.value[currentIndex] = {
          ...records.value[currentIndex],
          cells: { ...records.value[currentIndex].cells, [fieldId]: previous },
        }
      }
    }
  }
  if (immediate) await persist()
  else void persist()
}

function updateField(fieldId: string, patch: Partial<DbField>, immediate: boolean) {
  const field = model.value?.fields.find(item => item.id === fieldId)
  if (field) { Object.assign(field, patch); commit(immediate) }
}

async function deleteField(fieldId: string) {
  const data = model.value
  if (!data) return
  data.fields = data.fields.filter(field => field.id !== fieldId)
  pruneOrphanRules(data)
  await props.repository.applyOperations(data.databaseId, [{ type: 'deleteField', fieldId }])
  records.value = records.value.map(record => { const cells = { ...record.cells }; delete cells[fieldId]; return { ...record, cells } })
  commit()
}

function addField() {
  const data = model.value
  if (!data) return
  data.fields.push({ id: createDbId('f'), name: `${props.t('database.field.defaultName')} ${data.fields.length + 1}`, type: 'text', width: 180 })
  commit()
}

function resizeField(fieldId: string, width: number) { updateField(fieldId, { width }, true) }

async function addRecord(cells: Record<string, DbCellValue> = {}) {
  const data = model.value
  if (!data) return
  const count = await props.repository.applyOperations(data.databaseId, [{ type: 'insert', record: { id: createDbId('r'), cells } }])
  rowCount.value = count
  await loadRange(activeView.value?.type === 'timeline' ? 0 : Math.max(0, count - PAGE_SIZE))
  commit()
}

async function deleteRecord(recordId: string) {
  const data = model.value
  if (!data) return
  rowCount.value = await props.repository.applyOperations(data.databaseId, [{ type: 'delete', recordId }])
  await loadRange(recordsOffset.value)
  commit()
}

function switchView(id: string) { if (model.value) { model.value.activeView = id; commit(); void loadRange(0) } }
function addView(type: DbViewType) {
  const data = model.value
  if (!data) return
  const view: DbView = { id: createDbId('v'), name: '', type, filters: [], sorts: [], style: defaultViewStyle() }
  if (type === 'chart') view.chart = { kind: 'bar', xField: data.fields[0]?.id ?? '', yField: '', yFields: [], series: [], aggregate: 'count' }
  if (type === 'timeline') view.timeline = defaultTimelineConfig(data.fields)
  data.views.push(view); data.activeView = view.id; commit()
  if (type === 'timeline') void loadRange(0)
}
function deleteView(id: string) {
  const data = model.value
  if (!data || data.views.length <= 1) return
  const index = data.views.findIndex(view => view.id === id)
  if (index < 0) return
  data.views.splice(index, 1)
  if (data.activeView === id) data.activeView = data.views[Math.min(index, data.views.length - 1)].id
  commit()
  void loadRange(0)
}
function updateFilters(rules: DbFilterRule[]) { if (activeView.value) { activeView.value.filters = rules; commit(); void loadRange(0) } }
function updateSorts(rules: DbSortRule[]) { if (activeView.value) { activeView.value.sorts = rules; commit(); void loadRange(0) } }
function updateStyle(style: DbViewStyle) { if (activeView.value) { activeView.value.style = style; commit() } }
function updateViewName(name: string) { if (activeView.value) { activeView.value.name = name; commit(false) } }
function updateChart(config: DbChartConfig) { if (activeView.value) { activeView.value.chart = config; commit() } }
function updateTimeline(config: DbTimelineConfig) { if (activeView.value) { activeView.value.timeline = config; commit(); void loadRange(0) } }
function addDateField() {
  const data = model.value
  const view = activeView.value
  if (!data || !view) return
  const field: DbField = { id: createDbId('f'), name: props.t('database.fieldTypes.date'), type: 'date', width: 150 }
  data.fields.push(field)
  view.timeline = { ...resolveTimelineConfig(view.timeline, data.fields), startField: field.id }
  commit()
  void loadRange(0)
}
function requestRange(offset: number) { if (offset !== recordsOffset.value) void loadRange(offset) }

const showCsvImport = ref(false)
function applyCsvImport(payload: { fields: DbField[]; records: DbRecord[]; mode: 'replace' | 'append' }) {
  const data = model.value
  if (!data) return
  data.fields = payload.fields
  pruneOrphanRules(data)
  showCsvImport.value = false
  void props.repository.importRecords(data.databaseId, payload.records, payload.mode).then(count => {
    rowCount.value = count
    commit()
    return loadRange(0)
  })
}
</script>

<template>
  <div class="nv-db-block tw:flex tw:flex-col tw:gap-0 tw:overflow-hidden tw:border tw:border-solid tw:border-transparent tw:rounded-(--db-radius) tw:bg-(--db-surface) tw:shadow-[0_1px_1px_rgb(15_23_42/2%),0_10px_28px_rgb(15_23_42/3%)] tw:transition-[border-color,box-shadow,transform] tw:duration-[160ms] tw:hover:border-[color-mix(in_oklab,var(--border-default)_88%,var(--accent)_12%)] tw:hover:shadow-[0_1px_1px_rgb(15_23_42/3%),0_12px_32px_rgb(15_23_42/5%)] tw:focus-within:shadow-[0_0_0_1px_color-mix(in_oklab,var(--accent)_40%,transparent)] tw:focus-within:hover:shadow-[0_0_0_1px_color-mix(in_oklab,var(--accent)_40%,transparent)]">
    <div v-if="migrationError" class="nv-db-table__empty">{{ t('database.table.empty') }}</div>
    <div v-else-if="!model" class="nv-db-table__empty">Loading…</div>
    <template v-else-if="activeView">
      <div class="nv-db-block__title-row tw:flex tw:items-center tw:min-h-12 tw:px-3.5 tw:pt-2 tw:pb-0.5"><input class="nv-db-block__title tw:flex-1 tw:border-0 tw:bg-transparent tw:outline-none tw:font-nv-ui tw:text-[16px]/[1.3] tw:font-[640] tw:tracking-[-.012em] tw:text-content-primary tw:px-0 tw:py-1 tw:rounded-[5px] tw:placeholder:text-content-muted tw:placeholder:font-medium" type="text" :value="model.title" :placeholder="t('database.titlePlaceholder')" @input="onTitleInput" /></div>
      <DatabaseToolbar :t="t" :views="model.views" :active-view-id="model.activeView" :active-view="activeView" :fields="model.fields" :on-request-delete="onRequestDelete" :on-open-csv-import="() => { showCsvImport = true }" @update:active-view-id="switchView" @add-view="addView" @delete-view="deleteView" @update:filters="updateFilters" @update:sorts="updateSorts" @update:style="updateStyle" @update:view-name="updateViewName" />
      <div class="nv-db-block__body tw:min-w-0 tw:px-3 tw:pt-2.5 tw:pb-3">
        <DatabaseTableView v-if="activeView.type === 'table'" :t="t" :fields="model.fields" :records="records" :record-offset="recordsOffset" :total-records="rowCount" :style="activeView.style ?? defaultViewStyle()" @request-range="requestRange" @update-cell="updateCell" @update-field="updateField" @delete-field="deleteField" @add-field="addField" @resize-field="resizeField" @add-record="addRecord" @delete-record="deleteRecord" />
        <DatabaseListView v-else-if="activeView.type === 'list'" :t="t" :fields="model.fields" :records="records" :record-offset="recordsOffset" :total-records="rowCount" @request-range="requestRange" />
        <DatabaseCardsView v-else-if="activeView.type === 'cards'" :t="t" :fields="model.fields" :records="records" :record-offset="recordsOffset" :total-records="rowCount" @request-range="requestRange" />
        <DatabaseTimelineView v-else-if="activeView.type === 'timeline'" :t="t" :fields="model.fields" :records="records" :undated-records="undatedRecords" :undated-total="undatedTotal" :view="activeView" :truncated="timelineTotal > TIMELINE_RECORD_LIMIT" @update-cell="updateCell" @add-record="addRecord" @update:timeline="updateTimeline" @add-date-field="addDateField" />
        <DatabaseChartView v-else-if="activeView.type === 'chart'" :t="t" :fields="model.fields" :records="records" :chart="activeView.chart" :on-open-csv-import="() => { showCsvImport = true }" @update:chart="updateChart" />
      </div>
    </template>
    <DatabaseCsvImport v-if="showCsvImport && model" :t="t" :existing-fields="model.fields" :existing-records="[]" @close="showCsvImport = false" @import="applyCsvImport" />
  </div>
</template>
