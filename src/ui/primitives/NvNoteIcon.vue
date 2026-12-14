<script lang="ts">
import { ref } from 'vue'

let resolveLucideFn: ((exportName: string) => Component | null) | null = null
let lucidePromise: Promise<void> | null = null
const lucideLoaded = ref(false)

function ensureLucideLoaded(): void {
  if (resolveLucideFn || lucidePromise) return
  lucidePromise = import('./iconPickerIcons')
    .then((mod) => {
      resolveLucideFn = mod.resolveLucideIcon
      lucideLoaded.value = true
    })
    .catch(() => {
      lucidePromise = null
    })
}
</script>

<script setup lang="ts">
import { computed, type Component } from 'vue'
import { lucideExportNameFromToken } from '../../utils/noteIcon'
import { isGlyphToken } from '../../utils/workspaceGlyphs'
import NvGlyph from './NvGlyph.vue'

interface Props {
  value: string
  size?: number
}

const props = withDefaults(defineProps<Props>(), {
  size: 16,
})

const iconSize = computed(() => `${props.size}px`)

const isGlyph = computed(() => isGlyphToken(props.value))

const lucideComponent = computed<Component | null>(() => {
  const exportName = lucideExportNameFromToken(props.value)
  if (!exportName) return null
  if (!lucideLoaded.value || !resolveLucideFn) {
    ensureLucideLoaded()
    return null
  }

  return resolveLucideFn(exportName)
})

const emojiFallback = computed(() => {
  const value = props.value?.trim()
  return value || '📄'
})
</script>

<template>
  <span class="nv-note-icon tw:inline-flex tw:h-[1em] tw:w-[1em] tw:items-center tw:justify-center tw:leading-none" :style="{ fontSize: iconSize }">
    <NvGlyph v-if="isGlyph" :id="value" :size="size" />
    <component :is="lucideComponent" v-else-if="lucideComponent" :size="size" />
    <span v-else class="nv-note-icon__emoji tw:inline-flex tw:items-center tw:justify-center tw:text-[1em] tw:leading-none">{{ emojiFallback }}</span>
  </span>
</template>
