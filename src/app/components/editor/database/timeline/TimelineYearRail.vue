<script setup lang="ts">
import type { TimelineT } from './timelineFormat'

defineProps<{ t: TimelineT; years: number[] }>()
const emit = defineEmits<{ jump: [year: number] }>()
</script>

<template>
  <nav v-if="years.length > 1" class="tw:flex tw:flex-col tw:gap-0.5 tw:self-start tw:sticky tw:top-0 tw:pl-2 tw:@max-[479px]:flex-row tw:@max-[479px]:overflow-x-auto tw:@max-[479px]:static tw:@max-[479px]:p-0 tw:@max-[479px]:pb-1.5 tw:@max-[479px]:order-first" :aria-label="t('database.timeline.years')">
    <button v-for="year in years" :key="year" type="button" class="tw:h-6 tw:px-1.5 tw:border tw:border-solid tw:border-transparent tw:rounded-[6px] tw:bg-transparent tw:text-content-muted tw:font-nv-mono tw:text-[10.5px] tw:cursor-pointer tw:hover:text-content-primary tw:hover:bg-(--db-subtle) tw:focus-visible:outline-2 tw:focus-visible:outline-offset-1 tw:focus-visible:outline-(--accent) tw:[@media(pointer:coarse)]:min-h-11 tw:[@media(pointer:coarse)]:min-w-11" @click="emit('jump', year)">{{ year }}</button>
  </nav>
</template>
