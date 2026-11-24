<script setup lang="ts">
import { computed } from 'vue'
import type { FlashcardReviewItem } from '../../types/flashcards'

const props = defineProps<{
  card: FlashcardReviewItem
  revealed: boolean
}>()

interface ClozeSegment {
  text: string
  isBlank: boolean
}

const frontSegments = computed<ClozeSegment[]>(() => {
  if (props.card.cardKind !== 'cloze') {
    return [{ text: props.card.front, isBlank: false }]
  }
  const parts: ClozeSegment[] = []
  const pattern = /(\[[^\]]+\])/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(props.card.front)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ text: props.card.front.slice(lastIndex, match.index), isBlank: false })
    }
    parts.push({ text: match[1], isBlank: true })
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < props.card.front.length) {
    parts.push({ text: props.card.front.slice(lastIndex), isBlank: false })
  }
  return parts
})
</script>

<template>
  <div class="tw:flex tw:flex-col tw:gap-5">
    <div class="tw:text-[18px] tw:leading-[1.55] tw:font-medium tw:text-content-primary tw:whitespace-pre-wrap">
      <template v-for="(seg, idx) in frontSegments" :key="idx">
        <span
          v-if="seg.isBlank"
          class="tw:inline-block tw:rounded-[calc(6px*var(--radius-scale,1))] tw:bg-(--accent-soft) tw:px-2 tw:py-0.5 tw:font-semibold tw:text-accent"
        >{{ seg.text }}</span>
        <span v-else>{{ seg.text }}</span>
      </template>
    </div>

    <div
      v-if="revealed"
      class="tw:border-0 tw:border-t tw:border-solid tw:border-t-(--border-subtle) tw:pt-5 tw:text-[16px] tw:leading-[1.6] tw:text-content-secondary tw:whitespace-pre-wrap"
    >
      {{ card.back }}
    </div>
  </div>
</template>
