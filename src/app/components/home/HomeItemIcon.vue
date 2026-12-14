<script setup lang="ts">
import { Folder } from '../../../ui/icons'
import NvNoteIcon from '../../../ui/primitives/NvNoteIcon.vue'
import { getNoteHueColor, isDefaultFolderIcon, isDefaultNoteIcon } from '../../../utils/note-display-icon'
import type { WorkspaceHomeItem } from '../../composables/useWorkspaceHome'

withDefaults(defineProps<{
  item: WorkspaceHomeItem
  size?: number
}>(), {
  size: 15,
})
</script>

<template>
  <Folder
    v-if="item.kind === 'folder' && isDefaultFolderIcon(item.icon)"
    :size="size"
    class="tw:text-accent"
    aria-hidden="true"
  />
  <span
    v-else-if="item.kind === 'note' && isDefaultNoteIcon(item.icon)"
    class="tw:size-2 tw:rounded-full"
    :style="{ backgroundColor: getNoteHueColor(item.favorite.kind === 'note' ? item.favorite.id : item.key) }"
    aria-hidden="true"
  />
  <NvNoteIcon v-else :value="item.icon" :size="size" />
</template>
