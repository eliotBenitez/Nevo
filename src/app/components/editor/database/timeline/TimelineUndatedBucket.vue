<script setup lang="ts">
import { ref } from 'vue'
import { ChevronDown, ChevronRight } from '../../../../../ui/icons'
import type { DbRecord } from '../../../../../types/database-block'
import type { TimelineT } from './timelineFormat'

defineProps<{
  t: TimelineT
  records: DbRecord[]
  total: number
  titleOf: (record: DbRecord) => string
}>()

const emit = defineEmits<{ open: [record: DbRecord, el: HTMLElement] }>()
const expanded = ref(false)
</script>

<template>
  <div v-if="total > 0" class="tl-undated tw:flex tw:flex-col tw:gap-1 tw:pt-2">
    <button
      type="button"
      class="tw:inline-flex tw:items-center tw:gap-1 tw:self-start tw:h-7 tw:px-1.5 tw:rounded-[6px] tw:border tw:border-solid tw:border-transparent tw:bg-transparent tw:text-[11.5px] tw:font-medium tw:text-content-muted tw:cursor-pointer tw:hover:bg-(--db-subtle) tw:hover:text-content-primary tw:focus-visible:outline-2 tw:focus-visible:outline-(--accent) tw:[@media(pointer:coarse)]:min-h-11"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      <component :is="expanded ? ChevronDown : ChevronRight" :size="12" />
      {{ t('database.timeline.undated', { n: total }) }}
    </button>
    <ul v-if="expanded" class="tw:m-0 tw:flex tw:list-none tw:flex-col tw:gap-px tw:p-0">
      <li v-for="record in records" :key="record.id">
        <button
          type="button"
          class="tw:block tw:w-full tw:truncate tw:h-7 tw:px-2 tw:rounded-[6px] tw:border-0 tw:bg-transparent tw:text-left tw:text-[12.5px] tw:text-content-secondary tw:cursor-pointer tw:hover:bg-(--db-subtle) tw:hover:text-content-primary tw:focus-visible:outline-2 tw:focus-visible:outline-(--accent) tw:[@media(pointer:coarse)]:min-h-11"
          :data-record-id="record.id"
          @click="emit('open', record, $event.currentTarget as HTMLElement)"
        >{{ titleOf(record) }}</button>
      </li>
    </ul>
  </div>
</template>
