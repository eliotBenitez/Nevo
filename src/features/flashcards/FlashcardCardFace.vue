<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { FlashcardReviewItem } from '../../types/flashcards'

const props = defineProps<{
  card: FlashcardReviewItem
  revealed: boolean
}>()

const { t } = useI18n()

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
  <div class="tw:flex tw:flex-1 tw:flex-col tw:justify-center tw:gap-5">
    <div class="tw:flex tw:flex-col tw:gap-2">
      <span class="tw:text-[11px] tw:font-semibold tw:tracking-[0.06em] tw:uppercase tw:text-content-muted">
        {{ t('flashcards.cardModal.frontLabel') }}
      </span>
      <div class="tw:text-[21px] tw:leading-[1.5] tw:font-medium tw:tracking-[-0.01em] tw:text-content-primary tw:whitespace-pre-wrap">
        <template v-for="(seg, idx) in frontSegments" :key="idx">
          <span
            v-if="seg.isBlank"
            class="tw:inline-block tw:rounded-[var(--radius-sm)] tw:border tw:border-solid tw:border-(--accent) tw:bg-(--accent-soft) tw:px-2 tw:py-0.5 tw:font-semibold tw:text-accent"
          >{{ seg.text }}</span>
          <span v-else>{{ seg.text }}</span>
        </template>
      </div>
    </div>

    <div
      v-if="revealed"
      class="tw:flex tw:flex-col tw:gap-2 tw:rounded-[var(--radius-md)] tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-(--surface-subtle) tw:px-4 tw:py-3.5"
    >
      <span class="tw:text-[11px] tw:font-semibold tw:tracking-[0.06em] tw:uppercase tw:text-content-muted">
        {{ t('flashcards.cardModal.backLabel') }}
      </span>
      <div class="tw:text-[17px] tw:leading-[1.6] tw:text-content-primary tw:whitespace-pre-wrap">
        {{ card.back }}
      </div>
    </div>
  </div>
</template>
