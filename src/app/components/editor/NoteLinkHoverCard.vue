<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import NvNoteIcon from '../../../ui/primitives/NvNoteIcon.vue'
import { NOTE_LINK_PREVIEW_CARD_WIDTH, type NoteLinkPreviewState } from '../../composables/editor/useNoteLinkHoverPreview'

const props = defineProps<{ state: NoteLinkPreviewState }>()

const emit = defineEmits<{
  open: []
  pointerenter: []
  pointerleave: []
}>()

const { t } = useI18n()

const style = computed(() => {
  const { left, top, bottom } = props.state.position
  return {
    left: `${left}px`,
    width: `${NOTE_LINK_PREVIEW_CARD_WIDTH}px`,
    ...(top !== undefined ? { top: `${top}px` } : {}),
    ...(bottom !== undefined ? { bottom: `${bottom}px` } : {}),
  }
})

const bodyEl = ref<HTMLElement | null>(null)
const clipped = ref(false)

// Fade the bottom edge only when the content actually overflows the clip height.
watch(() => [props.state.html, props.state.open], async () => {
  await nextTick()
  const el = bodyEl.value
  clipped.value = Boolean(el && el.scrollHeight > el.clientHeight + 1)
}, { flush: 'post' })

const message = computed(() => {
  if (props.state.status === 'loading') return t('editor.linkPreview.loading')
  if (props.state.status === 'empty') return t('editor.linkPreview.empty')
  if (props.state.status === 'error') return t('editor.linkPreview.error')
  return ''
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="state.open"
      class="note-link-hover-card editor-overlay tw:fixed tw:z-60 tw:max-w-[calc(100vw-24px)] tw:cursor-pointer tw:overflow-hidden tw:rounded-[calc(12px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-transparent tw:bg-(--menu-bg) tw:shadow-(--shadow-overlay)"
      :style="style"
      role="tooltip"
      @click="emit('open')"
      @pointerenter="emit('pointerenter')"
      @pointerleave="emit('pointerleave')"
    >
      <div class="tw:flex tw:items-center tw:gap-2 tw:px-3 tw:pt-2.5 tw:pb-1.5">
        <NvNoteIcon :value="state.icon" :size="15" class="tw:shrink-0" />
        <span class="tw:min-w-0 tw:flex-1 tw:truncate tw:font-nv-ui tw:text-[13px] tw:font-semibold tw:text-content-primary">{{ state.title }}</span>
      </div>
      <p v-if="message" class="note-link-hover-card__message tw:m-0 tw:px-3 tw:pb-3 tw:font-nv-ui tw:text-[12.5px] tw:text-content-muted">{{ message }}</p>
      <!-- eslint-disable-next-line vue/no-v-html -- sanitized by sanitizeEmbedHtml in useNoteLinkHoverPreview -->
      <div v-else ref="bodyEl" class="note-link-hover-card__body tw:px-3 tw:pb-3" :class="{ 'is-clipped': clipped }" v-html="state.html" />
    </div>
  </Teleport>
</template>

