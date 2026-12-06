<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowDown, ArrowUp, Calendar, SlidersHorizontal } from '../../../../../ui/icons'
import NvPopupMenu from '../../../../../ui/primitives/NvPopupMenu.vue'
import NvSelect from '../../../../../ui/primitives/NvSelect.vue'
import type { DbField, DbFieldOption, DbFieldType, DbTimelineConfig, DbTimelineScale } from '../../../../../types/database-block'
import { optionChipColor } from '../dbColorPalette'
import type { TimelineT } from './timelineFormat'

const props = defineProps<{
  t: TimelineT
  fields: DbField[]
  config: DbTimelineConfig
  groupOptions: DbFieldOption[]
  focusGroup: string | null
}>()

const emit = defineEmits<{
  'update:config': [config: DbTimelineConfig]
  'update:focusGroup': [id: string | null]
  today: []
}>()

const SCALES: DbTimelineScale[] = ['day', 'week', 'month', 'year']
const LABEL_TYPES: DbFieldType[] = ['text', 'url', 'number', 'select']

function options(types: DbFieldType[], optional: boolean) {
  const list = props.fields.filter(f => types.includes(f.type)).map(f => ({ value: f.id, label: f.name }))
  return optional ? [{ value: '', label: props.t('database.timeline.fields.none') }, ...list] : list
}

const startOptions = computed(() => options(['date'], false))
const endOptions = computed(() => options(['date'], true))
const groupFieldOptions = computed(() => options(['select'], true))
const labelOptions = computed(() => options(LABEL_TYPES, true))

type OptionalKey = 'endField' | 'groupField' | 'titleField' | 'descriptionField'

function patch(next: Partial<DbTimelineConfig>) {
  emit('update:config', { ...props.config, ...next })
}

function setOptional(key: OptionalKey, value: string) {
  const next = { ...props.config }
  if (value) next[key] = value
  else delete next[key]
  emit('update:config', next)
}

const nextOrder = computed(() => (props.config.order === 'asc' ? 'desc' : 'asc'))

const fieldsOpen = ref(false)
const FIELD_LABEL = 'tw:text-[10.5px] tw:font-semibold tw:uppercase tw:tracking-[.04em] tw:text-content-muted'
const BTN = 'tw:inline-flex tw:items-center tw:justify-center tw:gap-1 tw:h-7 tw:min-w-7 tw:px-2 tw:rounded-[6px] tw:border tw:border-solid tw:border-transparent tw:bg-transparent tw:text-[11.5px] tw:font-medium tw:text-content-muted tw:cursor-pointer tw:hover:bg-(--db-subtle) tw:hover:text-content-primary tw:focus-visible:outline-2 tw:focus-visible:outline-offset-1 tw:focus-visible:outline-(--accent) tw:[@media(pointer:coarse)]:min-h-11 tw:[@media(pointer:coarse)]:min-w-11'
</script>

<template>
  <div class="tl-bar tw:flex tw:flex-wrap tw:items-center tw:gap-2 tw:pb-2">
    <div class="tw:inline-flex tw:items-center tw:gap-px tw:rounded-[7px] tw:bg-(--db-subtle) tw:p-0.5" role="radiogroup" :aria-label="t('database.timeline.scale.label')">
      <button
        v-for="scale in SCALES"
        :key="scale"
        type="button"
        role="radio"
        :aria-checked="config.scale === scale"
        class="tw:h-6 tw:min-w-6 tw:px-2 tw:rounded-[5px] tw:border-0 tw:text-[11.5px] tw:font-medium tw:cursor-pointer tw:focus-visible:outline-2 tw:focus-visible:outline-(--accent) tw:[@media(pointer:coarse)]:min-h-11"
        :class="config.scale === scale ? 'tw:bg-surface-raised tw:text-content-primary' : 'tw:bg-transparent tw:text-content-muted tw:hover:text-content-primary'"
        @click="patch({ scale })"
      >{{ t(`database.timeline.scale.${scale}`) }}</button>
    </div>

    <button type="button" :class="BTN" :aria-pressed="config.order === 'desc'" :aria-label="t('database.timeline.order.label') + ': ' + t(`database.timeline.order.${config.order}`)" :title="t(`database.timeline.order.${nextOrder}`)" @click="patch({ order: nextOrder })">
      <component :is="config.order === 'asc' ? ArrowDown : ArrowUp" :size="13" />
      <span>{{ t(`database.timeline.order.${config.order}`) }}</span>
    </button>

    <button type="button" :class="BTN" @click="emit('today')">
      <Calendar :size="13" />
      <span>{{ t('database.timeline.today') }}</span>
    </button>

    <NvPopupMenu v-model:open="fieldsOpen" placement="bottom-start" width="min(280px, calc(100vw - 24px))">
      <template #trigger>
        <button type="button" :class="[BTN, fieldsOpen ? 'tw:bg-(--db-subtle) tw:text-content-primary' : '']" :aria-expanded="fieldsOpen">
          <SlidersHorizontal :size="13" />
          <span>{{ t('database.timeline.fields.label') }}</span>
        </button>
      </template>
      <div class="tw:flex tw:flex-col tw:gap-2 tw:p-1.5">
        <label class="tw:flex tw:flex-col tw:gap-0.5">
          <span :class="FIELD_LABEL">{{ t('database.timeline.fields.start') }}</span>
          <NvSelect :model-value="config.startField" :options="startOptions" :min-width="120" :aria-label="t('database.timeline.fields.start')" @update:model-value="patch({ startField: $event })" />
        </label>
        <label class="tw:flex tw:flex-col tw:gap-0.5">
          <span :class="FIELD_LABEL">{{ t('database.timeline.fields.end') }}</span>
          <NvSelect :model-value="config.endField ?? ''" :options="endOptions" :min-width="120" :aria-label="t('database.timeline.fields.end')" @update:model-value="setOptional('endField', $event)" />
        </label>
        <label class="tw:flex tw:flex-col tw:gap-0.5">
          <span :class="FIELD_LABEL">{{ t('database.timeline.fields.group') }}</span>
          <NvSelect :model-value="config.groupField ?? ''" :options="groupFieldOptions" :min-width="120" :aria-label="t('database.timeline.fields.group')" @update:model-value="setOptional('groupField', $event)" />
        </label>
        <label class="tw:flex tw:flex-col tw:gap-0.5">
          <span :class="FIELD_LABEL">{{ t('database.timeline.fields.title') }}</span>
          <NvSelect :model-value="config.titleField ?? ''" :options="labelOptions" :min-width="120" :aria-label="t('database.timeline.fields.title')" @update:model-value="setOptional('titleField', $event)" />
        </label>
        <label class="tw:flex tw:flex-col tw:gap-0.5">
          <span :class="FIELD_LABEL">{{ t('database.timeline.fields.description') }}</span>
          <NvSelect :model-value="config.descriptionField ?? ''" :options="labelOptions" :min-width="120" :aria-label="t('database.timeline.fields.description')" @update:model-value="setOptional('descriptionField', $event)" />
        </label>
      </div>
    </NvPopupMenu>

    <div v-if="groupOptions.length" class="tw:flex tw:flex-wrap tw:items-center tw:gap-1">
      <button
        v-for="option in groupOptions"
        :key="option.id"
        type="button"
        :aria-pressed="focusGroup === option.id"
        :aria-label="t('database.timeline.focusGroup', { name: option.name })"
        class="tw:inline-flex tw:items-center tw:gap-1.5 tw:h-6 tw:px-2 tw:rounded-full tw:border tw:border-solid tw:text-[11px] tw:font-medium tw:cursor-pointer tw:bg-transparent tw:focus-visible:outline-2 tw:focus-visible:outline-(--accent) tw:[@media(pointer:coarse)]:min-h-11"
        :class="focusGroup === option.id ? 'tw:border-(--accent) tw:text-content-primary' : 'tw:border-transparent tw:text-content-muted tw:hover:text-content-primary'"
        @click="emit('update:focusGroup', focusGroup === option.id ? null : option.id)"
      >
        <span class="tw:size-2 tw:rounded-full" :style="{ background: optionChipColor(option.color) }" />
        {{ option.name }}
      </button>
    </div>
  </div>
</template>
