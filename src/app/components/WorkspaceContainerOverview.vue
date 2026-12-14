<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ArrowUpDown,
  BookOpen,
  ChevronRight,
  Folder,
  FolderPlus,
  Plus,
  Search,
  X,
} from '../../ui/icons'
import NvNoteIcon from '../../ui/primitives/NvNoteIcon.vue'
import NvSelect from '../../ui/primitives/NvSelect.vue'
import { useTreeStore } from '../../stores/tree'
import { useWorkspaceStore } from '../../stores/workspace'
import type { FolderMeta, NoteMeta, SidebarNotePreview, TreeNode } from '../../types/note'
import { getNoteHueColor, isDefaultFolderIcon, isDefaultNoteIcon } from '../../utils/note-display-icon'
import { pluralChoice } from '../../utils/plural-index'

type ContainerSortMode = 'default' | 'updated' | 'title'

interface BreadcrumbSegment {
  id: string
  title: string
}

interface Props {
  title: string
  kind: 'root' | 'folder'
  folderId?: string | null
  workspaceName?: string
  items: TreeNode[]
}

const props = withDefaults(defineProps<Props>(), {
  folderId: null,
  workspaceName: '',
})

const emit = defineEmits<{
  'open-folder': [folderId: string]
  'open-note': [noteId: string]
  'open-home': []
  'create-note': []
  'create-folder': []
}>()

const { t, locale } = useI18n()
const workspaceStore = useWorkspaceStore()
const treeStore = useTreeStore()

const filterQuery = ref('')
const sortMode = ref<ContainerSortMode>('default')

const sortOptions = computed(() => [
  { value: 'default', label: t('workspace.containerOverview.sortDefault') },
  { value: 'updated', label: t('workspace.actions.sortUpdated') },
  { value: 'title', label: t('workspace.actions.sortNameAsc') },
])

function onSortModeUpdate(value: string) {
  if (value === 'default' || value === 'updated' || value === 'title') {
    sortMode.value = value
  }
}

watch(
  () => [props.folderId, props.kind, props.title],
  () => {
    filterQuery.value = ''
  },
)

const rootLabel = computed(
  () => props.workspaceName || workspaceStore.manifest?.name || t('workspace.localWorkspace'),
)

const breadcrumbTrail = computed<BreadcrumbSegment[]>(() => {
  if (props.kind !== 'folder' || !props.folderId) return []
  const segments: BreadcrumbSegment[] = []
  const visited = new Set<string>()
  let currentId: string | null = props.folderId
  while (currentId && !visited.has(currentId)) {
    visited.add(currentId)
    const folder = treeStore.folderById.get(currentId)
    if (!folder) break
    segments.unshift({ id: folder.id, title: folder.title })
    currentId = folder.parentId
  }
  return segments
})

const previewByNoteId = computed(() => {
  const map = new Map<string, SidebarNotePreview>()
  for (const preview of workspaceStore.sidebarNotePreviews) {
    map.set(preview.noteId, preview)
  }
  return map
})

const allFolders = computed(() =>
  props.items.filter((item): item is { kind: 'folder'; meta: FolderMeta } => item.kind === 'folder'),
)

function parseTimestampMs(iso: string): number {
  if (!iso) return 0
  const parsed = Date.parse(iso)
  return Number.isNaN(parsed) ? 0 : parsed
}

function computeFolderStats(folder: FolderMeta): { noteCount: number; latestUpdatedMs: number; latestUpdatedIso: string } {
  let noteCount = folder.notes.length
  let latestUpdatedMs = 0
  let latestUpdatedIso = ''

  for (const note of folder.notes) {
    const time = parseTimestampMs(note.updatedAt)
    if (time > latestUpdatedMs) {
      latestUpdatedMs = time
      latestUpdatedIso = note.updatedAt
    }
  }

  for (const child of folder.children) {
    const childStats = computeFolderStats(child)
    noteCount += childStats.noteCount
    if (childStats.latestUpdatedMs > latestUpdatedMs) {
      latestUpdatedMs = childStats.latestUpdatedMs
      latestUpdatedIso = childStats.latestUpdatedIso
    }
  }

  return { noteCount, latestUpdatedMs, latestUpdatedIso }
}

const folderStatsById = computed(() => {
  const map = new Map<string, { noteCount: number; latestUpdatedMs: number; latestUpdatedIso: string }>()
  for (const folder of allFolders.value) {
    map.set(folder.meta.id, computeFolderStats(folder.meta))
  }
  return map
})

const allNotes = computed(() =>
  props.items.filter((item): item is { kind: 'note'; meta: NoteMeta } => item.kind === 'note'),
)

const filteredFolders = computed(() => {
  const query = filterQuery.value.trim().toLowerCase()
  const base = query
    ? allFolders.value.filter(folder => folder.meta.title.toLowerCase().includes(query))
    : allFolders.value

  if (sortMode.value === 'title') {
    return [...base].sort((a, b) => a.meta.title.localeCompare(b.meta.title, String(locale.value)))
  }
  if (sortMode.value === 'updated') {
    return [...base].sort((a, b) => {
      const bTime = folderStatsById.value.get(b.meta.id)?.latestUpdatedMs ?? 0
      const aTime = folderStatsById.value.get(a.meta.id)?.latestUpdatedMs ?? 0
      return bTime - aTime
    })
  }
  return base
})

const filteredNotes = computed(() => {
  const query = filterQuery.value.trim().toLowerCase()
  const base = query
    ? allNotes.value.filter((note) => {
        if (note.meta.title.toLowerCase().includes(query)) return true
        if (note.meta.id.toLowerCase().includes(query)) return true
        const preview = previewByNoteId.value.get(note.meta.id)
        return preview?.tags.some(tag => tag.toLowerCase().includes(query)) ?? false
      })
    : allNotes.value

  if (sortMode.value === 'title') {
    return [...base].sort((a, b) => a.meta.title.localeCompare(b.meta.title, String(locale.value)))
  }
  if (sortMode.value === 'updated') {
    return [...base].sort((a, b) => parseTimestampMs(b.meta.updatedAt) - parseTimestampMs(a.meta.updatedAt))
  }
  return base
})

const hasFilteredItems = computed(
  () => filteredFolders.value.length > 0 || filteredNotes.value.length > 0,
)

const summaryText = computed(() => {
  const parts: string[] = []
  const folderTotal = filteredFolders.value.length
  const noteTotal = filteredNotes.value.length
  if (folderTotal > 0) {
    parts.push(
      t('workspace.containerOverview.folderCount', pluralChoice(String(locale.value), folderTotal), {
        named: { total: folderTotal },
      }),
    )
  }
  if (noteTotal > 0) {
    parts.push(
      t('workspace.containerOverview.noteCount', pluralChoice(String(locale.value), noteTotal), {
        named: { total: noteTotal },
      }),
    )
  }
  return parts.join(' · ')
})

function getFolderLatestUpdatedAt(folderId: string): string {
  return folderStatsById.value.get(folderId)?.latestUpdatedIso ?? ''
}

function formatFolderNoteCount(folderId: string): string {
  const count = folderStatsById.value.get(folderId)?.noteCount ?? 0
  if (count <= 0) return ''
  return t('workspace.containerOverview.noteCount', pluralChoice(String(locale.value), count), {
    named: { total: count },
  })
}

function formatNoteFileName(noteId: string): string {
  if (noteId.length > 14) return `note-${noteId.slice(0, 4)}.nevo`
  if (noteId.endsWith('.nevo')) return noteId
  return `${noteId}.nevo`
}

function formatNoteUpdatedAt(updatedAt: string): string {
  if (!updatedAt) return ''
  return workspaceStore.getRelativeTime(updatedAt)
}

function getNoteTags(noteId: string): string[] {
  return previewByNoteId.value.get(noteId)?.tags.slice(0, 2) ?? []
}

function getNotebookPageCount(noteId: string): number | null {
  const preview = previewByNoteId.value.get(noteId)
  if (preview?.documentKind !== 'notebook' || !preview.notebookPageCount) return null
  return preview.notebookPageCount
}

function clearFilter() {
  filterQuery.value = ''
}
</script>

<template>
  <section class="container-overview tw:min-h-0 tw:flex-1 tw:overflow-y-auto tw:px-6 tw:pt-6 tw:pb-10 tw:max-[900px]:px-4 tw:max-[900px]:pt-5 tw:max-[900px]:pb-7">
    <div class="tw:mx-auto tw:w-[min(100%,980px)]">
      <header class="container-overview__header tw:mb-4 tw:flex tw:flex-col tw:gap-3">
        <nav
          v-if="breadcrumbTrail.length > 0"
          class="tw:flex tw:flex-wrap tw:items-center tw:gap-1 tw:text-xs tw:text-content-muted"
          :aria-label="props.title"
        >
          <button
            type="button"
            class="tw:cursor-pointer tw:rounded-[calc(6px*var(--radius-scale,1))] tw:border-0 tw:bg-transparent tw:px-1.5 tw:py-0.5 tw:text-xs tw:text-content-muted tw:transition-[background-color,color] tw:duration-120 tw:hover:bg-surface-subtle tw:hover:text-content-primary tw:focus-visible:outline-2 tw:focus-visible:outline-offset-2 tw:focus-visible:outline-accent"
            @click="emit('open-home')"
          >
            {{ rootLabel }}
          </button>
          <template v-for="(segment, index) in breadcrumbTrail" :key="segment.id">
            <ChevronRight :size="12" class="tw:shrink-0 tw:opacity-60" aria-hidden="true" />
            <span
              v-if="index === breadcrumbTrail.length - 1"
              class="tw:px-1.5 tw:py-0.5 tw:font-medium tw:text-content-secondary"
            >
              {{ segment.title }}
            </span>
            <button
              v-else
              type="button"
              class="tw:cursor-pointer tw:rounded-[calc(6px*var(--radius-scale,1))] tw:border-0 tw:bg-transparent tw:px-1.5 tw:py-0.5 tw:text-xs tw:text-content-muted tw:transition-[background-color,color] tw:duration-120 tw:hover:bg-surface-subtle tw:hover:text-content-primary tw:focus-visible:outline-2 tw:focus-visible:outline-offset-2 tw:focus-visible:outline-accent"
              @click="emit('open-folder', segment.id)"
            >
              {{ segment.title }}
            </button>
          </template>
        </nav>

        <div class="tw:flex tw:flex-wrap tw:items-center tw:justify-between tw:gap-3">
          <div class="tw:flex tw:min-w-0 tw:items-baseline tw:gap-2.5">
            <h2 class="container-overview__title tw:m-0 tw:truncate tw:text-[22px] tw:leading-[1.2] tw:font-semibold tw:tracking-[-0.02em] tw:text-content-primary">
              {{ props.title }}
            </h2>
            <span v-if="summaryText" class="tw:shrink-0 tw:text-xs tw:text-content-muted">
              {{ summaryText }}
            </span>
          </div>

          <div class="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
            <button
              type="button"
              class="nv-btn tw:inline-flex tw:h-7 tw:items-center tw:gap-1.5 tw:px-3 tw:text-[12.5px] tw:font-medium tw:active:translate-y-px"
              @click="emit('create-folder')"
            >
              <FolderPlus :size="14" aria-hidden="true" />
              <span>{{ t('workspace.containerOverview.newSubfolder') }}</span>
            </button>
            <button
              type="button"
              class="nv-btn nv-btn--primary tw:inline-flex tw:h-7 tw:items-center tw:gap-1.5 tw:px-3 tw:text-[12.5px] tw:font-medium tw:active:translate-y-px"
              @click="emit('create-note')"
            >
              <Plus :size="14" aria-hidden="true" />
              <span>{{ t('workspace.createNote') }}</span>
            </button>
          </div>
        </div>

        <div class="tw:flex tw:flex-wrap tw:items-center tw:justify-between tw:gap-2 tw:pt-1">
          <div class="tw:relative tw:min-w-[180px] tw:flex-1 tw:max-w-[320px]">
            <Search
              :size="14"
              class="tw:pointer-events-none tw:absolute tw:top-1/2 tw:left-2.5 tw:-translate-y-1/2 tw:text-content-muted"
              aria-hidden="true"
            />
            <input
              v-model="filterQuery"
              type="text"
              class="container-overview__filter tw:h-[30px] tw:w-full tw:rounded-[calc(8px*var(--radius-scale,1))] tw:border tw:border-solid tw:border-transparent tw:bg-surface-subtle tw:pr-7 tw:pl-8 tw:text-[12.5px] tw:text-content-primary tw:placeholder:text-content-muted tw:transition-[background-color,border-color] tw:duration-120 tw:focus:bg-(--surface-elevated) tw:focus:outline-2 tw:focus:outline-offset-1 tw:focus:outline-accent"
              :placeholder="t('workspace.containerOverview.filterPlaceholder')"
              :aria-label="t('workspace.containerOverview.filterPlaceholder')"
            />
            <button
              v-if="filterQuery"
              type="button"
              class="tw:absolute tw:top-1/2 tw:right-1.5 tw:inline-flex tw:size-5 tw:-translate-y-1/2 tw:cursor-pointer tw:items-center tw:justify-center tw:rounded-[calc(6px*var(--radius-scale,1))] tw:border-0 tw:bg-transparent tw:text-content-muted tw:hover:text-content-primary tw:focus-visible:outline-2 tw:focus-visible:outline-accent"
              :aria-label="t('workspace.containerOverview.clearFilter')"
              @click="clearFilter"
            >
              <X :size="12" aria-hidden="true" />
            </button>
          </div>

          <div class="tw:inline-flex tw:items-center tw:gap-1.5">
            <ArrowUpDown :size="13" class="tw:text-content-muted" aria-hidden="true" />
            <NvSelect
              :model-value="sortMode"
              :options="sortOptions"
              :min-width="172"
              :aria-label="t('workspace.actions.sort')"
              class="container-overview__sort"
              @update:model-value="onSortModeUpdate"
            />
          </div>
        </div>
      </header>

      <div v-if="!hasFilteredItems && filterQuery.trim()" class="tw:py-12 tw:px-4 tw:text-center">
        <p class="tw:m-0 tw:mb-3 tw:text-[13px] tw:font-medium tw:text-content-secondary">
          {{ t('workspace.containerOverview.noMatches', { query: filterQuery.trim() }) }}
        </p>
        <button
          type="button"
          class="nv-btn tw:h-7 tw:px-3 tw:text-xs"
          @click="clearFilter"
        >
          {{ t('workspace.containerOverview.clearFilter') }}
        </button>
      </div>

      <div v-else class="container-overview__list">
        <div
          class="tw:grid tw:grid-cols-[minmax(0,1fr)_auto] tw:sm:grid-cols-[minmax(0,1.65fr)_170px_110px_124px] tw:items-center tw:gap-3 tw:border-x-0 tw:border-t-0 tw:border-b tw:border-solid tw:border-(--border-subtle) tw:px-3 tw:py-1.5 tw:text-xs tw:font-medium tw:text-content-muted"
        >
          <span>{{ t('workspace.containerOverview.colName') }}</span>
          <span class="tw:hidden tw:sm:block">{{ t('workspace.containerOverview.colTags') }}</span>
          <span class="tw:hidden tw:sm:block tw:text-right">{{ t('workspace.containerOverview.colUpdated') }}</span>
          <span class="tw:hidden tw:sm:block tw:text-right">{{ t('workspace.containerOverview.colFile') }}</span>
        </div>

        <div>
          <button
            v-for="folder in filteredFolders"
            :key="folder.meta.id"
            type="button"
            class="container-overview__item container-overview__item--folder tw:grid tw:min-h-[46px] tw:w-full tw:cursor-pointer tw:grid-cols-[minmax(0,1fr)_auto] tw:sm:grid-cols-[minmax(0,1.65fr)_170px_110px_124px] tw:items-center tw:gap-3 tw:rounded-[calc(8px*var(--radius-scale,1))] tw:border-x-0 tw:border-t-0 tw:border-b tw:border-solid tw:border-(--border-subtle) tw:bg-transparent tw:px-3 tw:py-2.5 tw:text-left tw:transition-[background-color,color] tw:duration-120 tw:hover:bg-surface-subtle tw:last:border-b-transparent tw:focus-visible:outline-2 tw:focus-visible:outline-offset-2 tw:focus-visible:outline-accent tw:max-[719px]:min-h-11"
            @click="emit('open-folder', folder.meta.id)"
          >
            <span class="tw:flex tw:min-w-0 tw:items-center tw:gap-2.5">
              <span class="tw:inline-flex tw:w-[18px] tw:shrink-0 tw:items-center tw:justify-center tw:leading-none">
                <Folder
                  v-if="isDefaultFolderIcon(folder.meta.icon)"
                  :size="16"
                  class="tw:shrink-0 tw:text-accent"
                  aria-hidden="true"
                />
                <NvNoteIcon
                  v-else
                  :value="folder.meta.icon"
                  :size="15"
                  class="tw:leading-none tw:text-accent"
                />
              </span>
              <span class="tw:min-w-0 tw:truncate tw:text-[13.5px] tw:font-medium tw:text-content-primary">
                {{ folder.meta.title }}
              </span>
              <span
                v-if="formatFolderNoteCount(folder.meta.id)"
                class="tw:shrink-0 tw:text-xs tw:text-content-muted"
              >
                {{ formatFolderNoteCount(folder.meta.id) }}
              </span>
            </span>
            <span class="tw:hidden tw:sm:block tw:text-xs tw:text-content-muted">
              {{ t('workspace.containerOverview.kindFolder') }}
            </span>
            <span class="tw:hidden tw:sm:block tw:whitespace-nowrap tw:text-right tw:text-xs tw:[font-variant-numeric:tabular-nums] tw:text-content-muted">
              {{ formatNoteUpdatedAt(getFolderLatestUpdatedAt(folder.meta.id)) || '—' }}
            </span>
            <span class="tw:flex tw:justify-end tw:text-content-muted" aria-hidden="true">
              <ChevronRight :size="14" />
            </span>
          </button>

          <button
            v-for="note in filteredNotes"
            :key="note.meta.id"
            type="button"
            class="container-overview__item container-overview__item--note tw:grid tw:min-h-[46px] tw:w-full tw:cursor-pointer tw:grid-cols-[minmax(0,1fr)_auto] tw:sm:grid-cols-[minmax(0,1.65fr)_170px_110px_124px] tw:items-center tw:gap-3 tw:rounded-[calc(8px*var(--radius-scale,1))] tw:border-x-0 tw:border-t-0 tw:border-b tw:border-solid tw:border-(--border-subtle) tw:bg-transparent tw:px-3 tw:py-2.5 tw:text-left tw:transition-[background-color,color] tw:duration-120 tw:hover:bg-surface-subtle tw:last:border-b-transparent tw:focus-visible:outline-2 tw:focus-visible:outline-offset-2 tw:focus-visible:outline-accent tw:max-[719px]:min-h-11"
            @click="emit('open-note', note.meta.id)"
          >
            <span class="tw:flex tw:min-w-0 tw:items-center tw:gap-2.5">
              <span class="tw:inline-flex tw:w-[18px] tw:shrink-0 tw:items-center tw:justify-center tw:leading-none">
                <span
                  v-if="isDefaultNoteIcon(note.meta.icon)"
                  class="tw:size-2 tw:shrink-0 tw:rounded-full"
                  :style="{ backgroundColor: getNoteHueColor(note.meta.id) }"
                  aria-hidden="true"
                />
                <NvNoteIcon
                  v-else
                  :value="note.meta.icon"
                  :size="15"
                  class="tw:leading-none tw:text-content-secondary"
                />
              </span>
              <span class="tw:min-w-0 tw:truncate tw:text-[13.5px] tw:font-medium tw:text-content-primary">
                {{ note.meta.title }}
              </span>
              <span
                v-if="getNotebookPageCount(note.meta.id)"
                class="tw:inline-flex tw:shrink-0 tw:items-center tw:gap-1 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:bg-surface-subtle tw:px-1.5 tw:py-0.5 tw:text-[11.5px] tw:text-content-secondary"
              >
                <BookOpen :size="12" aria-hidden="true" />
                <span>{{ t('workspace.containerOverview.notebookPages', { count: getNotebookPageCount(note.meta.id) }) }}</span>
              </span>
            </span>
            <span class="tw:hidden tw:sm:flex tw:min-w-0 tw:items-center tw:gap-1.5 tw:overflow-hidden">
              <span
                v-for="tag in getNoteTags(note.meta.id)"
                :key="tag"
                class="tw:inline-flex tw:h-5 tw:max-w-[96px] tw:shrink-0 tw:items-center tw:truncate tw:rounded-full tw:bg-surface-subtle tw:px-2 tw:text-[11.5px] tw:text-content-secondary"
              >
                #{{ tag }}
              </span>
            </span>
            <span class="tw:whitespace-nowrap tw:text-right tw:text-xs tw:[font-variant-numeric:tabular-nums] tw:text-content-muted">
              {{ formatNoteUpdatedAt(note.meta.updatedAt) }}
            </span>
            <span class="tw:hidden tw:sm:block tw:truncate tw:text-right tw:font-nv-mono tw:text-xs tw:text-content-muted">
              {{ formatNoteFileName(note.meta.id) }}
            </span>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
