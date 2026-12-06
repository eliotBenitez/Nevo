<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronDown, X } from '../../ui/icons'
import NvPopupMenu from '../../ui/primitives/NvPopupMenu.vue'
import NvNoteIcon from '../../ui/primitives/NvNoteIcon.vue'
import type { TabEntry } from '../../stores/tabs'

const props = defineProps<{
  tabs: TabEntry[]
  activeTabId: string | null
}>()

const emit = defineEmits<{
  select: [noteId: string]
  close: [tabId: string]
}>()

const { t } = useI18n()
const menuOpen = ref(false)

function onSelect(tab: TabEntry) {
  emit('select', tab.noteId || tab.id)
  menuOpen.value = false
}

function onClose(tab: TabEntry) {
  emit('close', tab.id)
  if (props.tabs.length <= 1) {
    menuOpen.value = false
  }
}

function onRowItemKeydown(event: KeyboardEvent, tab: TabEntry) {
  if ((event.key === 'Delete' || event.key === 'Backspace') && !tab.isPinned) {
    event.preventDefault()
    event.stopPropagation()
    onClose(tab)
    return
  }
  if (event.key === 'ArrowRight' && !tab.isPinned) {
    const row = (event.currentTarget as HTMLElement | null)?.closest('.titlebar-tabs-overflow-row')
    const closeBtn = row?.querySelector<HTMLButtonElement>('.titlebar-tabs-overflow-close')
    if (closeBtn) {
      event.preventDefault()
      event.stopPropagation()
      closeBtn.focus()
    }
  }
}

function onCloseBtnKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowLeft') {
    const row = (event.currentTarget as HTMLElement | null)?.closest('.titlebar-tabs-overflow-row')
    const itemBtn = row?.querySelector<HTMLButtonElement>('.nv-menu-item')
    if (itemBtn) {
      event.preventDefault()
      event.stopPropagation()
      itemBtn.focus()
    }
  }
}
</script>

<template>
  <NvPopupMenu
    v-model:open="menuOpen"
    placement="bottom-end"
    width="240px"
  >
    <template #trigger>
      <button
        type="button"
        class="titlebar-tabs-overflow-btn tw:appearance-none tw:flex tw:items-center tw:justify-center tw:gap-1 tw:h-[30px] tw:min-w-[30px] tw:px-1.5 tw:rounded-[calc(8px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-transparent tw:bg-transparent tw:text-content-muted tw:text-[11px] tw:font-medium tw:flex-none tw:cursor-pointer tw:select-none tw:[-webkit-app-region:no-drag] tw:transition-[background,color,box-shadow] tw:duration-150"
        :class="{ 'titlebar-tabs-overflow-btn--open': menuOpen }"
        :aria-label="t('workspace.tabs.allTabs')"
        :title="t('workspace.tabs.allTabs')"
        aria-haspopup="menu"
        :aria-expanded="menuOpen"
      >
        <ChevronDown :size="13" />
        <span class="tw:tabular-nums tw:leading-none">{{ tabs.length }}</span>
      </button>
    </template>

    <div
      v-for="tab in tabs"
      :key="tab.id"
      role="none"
      class="titlebar-tabs-overflow-row tw:group tw:flex tw:items-center tw:gap-0.5 tw:rounded-[calc(8px*var(--radius-scale,1))]"
      :class="{ 'titlebar-tabs-overflow-item--active': tab.id === activeTabId }"
    >
      <button
        type="button"
        role="menuitem"
        class="nv-menu-item tw:flex tw:h-8 tw:min-w-0 tw:flex-1 tw:cursor-pointer tw:items-center tw:gap-[7px] tw:whitespace-nowrap tw:rounded-[calc(8px*var(--radius-scale,1))] tw:border-0 tw:bg-transparent tw:px-2 tw:text-left tw:font-nv-ui tw:text-[12.5px] tw:font-medium tw:text-content-primary tw:transition-[background-color,color] tw:duration-[80ms] tw:hover:bg-surface-subtle tw:focus:outline-none tw:focus-visible:bg-surface-subtle"
        :aria-current="tab.id === activeTabId ? 'true' : undefined"
        @click="onSelect(tab)"
        @keydown="onRowItemKeydown($event, tab)"
      >
        <span class="tw:flex tw:flex-none tw:items-center tw:leading-none">
          <NvNoteIcon :value="tab.icon" :size="14" />
        </span>
        <span class="tw:min-w-0 tw:flex-1 tw:truncate">{{ tab.title }}</span>
        <span
          v-if="tab.isDirty"
          class="tw:size-1.5 tw:flex-none tw:rounded-full tw:bg-(--accent)"
          aria-hidden="true"
        />
      </button>
      <button
        v-if="!tab.isPinned"
        type="button"
        tabindex="-1"
        class="titlebar-tabs-overflow-close tw:appearance-none tw:border-0 tw:grid tw:place-items-center tw:size-6 tw:mr-1 tw:flex-none tw:rounded-[calc(5px*var(--radius-scale,1))] tw:bg-transparent tw:text-content-muted tw:cursor-pointer tw:transition-[background-color,color,opacity] tw:duration-[80ms]"
        :aria-label="t('workspace.tabs.close', { title: tab.title })"
        @click.stop="onClose(tab)"
        @keydown="onCloseBtnKeydown"
      >
        <X :size="11" />
      </button>
    </div>
  </NvPopupMenu>
</template>
