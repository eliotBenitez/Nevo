<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, BookOpen, Eye, EyeOff, FileDown, GripVertical, MoreHorizontal, Plus, Search, Trash2 } from '../../ui/icons'
import { decodeNoteFormat } from '../../core/notebook/codec'
import {
  buildEditionTypstExport,
  createEdition,
  createEditionChapterId,
  type EditionChapterRef,
  type EditionProfile,
  type EditionSnapshotV1,
  type ResolvedEditionChapter,
} from '../../core/edition'
import { noteCommands } from '../../tauri/commands'
import type { NoteDocument } from '../../types/note'
import type { SaveStatus } from '../../stores/note'
import { useTreeStore } from '../../stores/tree'
import { useWorkspaceStore } from '../../stores/workspace'
import { useEditionPreview } from './useEditionPreview'

const props = defineProps<{
  note: NoteDocument
  workspacePath: string
  saveStatus: SaveStatus
}>()

const emit = defineEmits<{
  'update:edition': [snapshot: EditionSnapshotV1]
  'update:title': [title: string]
  'open-note': [noteId: string]
}>()

const { t } = useI18n()
const treeStore = useTreeStore()
const workspaceStore = useWorkspaceStore()

const editorRootEl = ref<HTMLElement | null>(null)
const addButtonEl = ref<HTMLButtonElement | null>(null)
const searchInputEl = ref<HTMLInputElement | null>(null)
const titleInput = ref(props.note.title)
const initialFormat = decodeNoteFormat(props.note)
const edition = shallowRef<EditionSnapshotV1>(
  initialFormat.status === 'edition' ? initialFormat.snapshot : createEdition('book'),
)

const addOpen = ref(false)
const addSearch = ref('')
const exporting = ref(false)
const spreadIndex = ref(0)
const loadedNotes = shallowRef<Map<string, NoteDocument | null>>(new Map())
const draggingChapterIndex = ref<number | null>(null)

watch(
  () => props.note.title,
  (next) => {
    if (next !== titleInput.value) titleInput.value = next
  },
)

watch(
  () => props.note.edition,
  (next) => {
    if (next && next !== edition.value) {
      edition.value = next
    }
  },
)

const availableNotes = computed(() => {
  const kindById = new Map<string, string | undefined>()
  for (const p of workspaceStore.sidebarNotePreviews) {
    kindById.set(p.noteId, p.documentKind)
  }
  const existingIds = new Set(edition.value.chapters.map(c => c.noteId))
  const q = addSearch.value.trim().toLowerCase()
  const list: { id: string; title: string; updatedAt: string }[] = []
  for (const meta of treeStore.noteById.values()) {
    if (meta.id === props.note.id || existingIds.has(meta.id)) continue
    const kind = kindById.get(meta.id)
    if (kind === 'edition' || kind === 'notebook') continue
    if (q && !meta.title.toLowerCase().includes(q)) continue
    list.push({ id: meta.id, title: meta.title || t('workspace.untitledNote'), updatedAt: meta.updatedAt })
  }
  return list.sort((a, b) => a.title.localeCompare(b.title))
})

const activeChapterCount = computed(() => edition.value.chapters.filter(c => !c.excluded).length)
const unavailableChapterCount = computed(() => edition.value.chapters.filter(c =>
  !c.excluded && loadedNotes.value.has(c.noteId) && loadedNotes.value.get(c.noteId) === null,
).length)

const chapterPageRanges = computed(() => {
  const starts = edition.value.chapters
    .map(chapter => ({
      chapterId: chapter.id,
      start: anchors.value.find(anchor => anchor.blockId === `__chapter_start__:${chapter.id}`)?.page,
      end: anchors.value.find(anchor => anchor.blockId === `__chapter_end__:${chapter.id}`)?.page,
    }))
    .filter((entry): entry is { chapterId: string; start: number; end: number | undefined } => entry.start !== undefined)
    .sort((a, b) => a.start - b.start)
  const ranges = new Map<string, { start: number; end: number }>()
  for (let index = 0; index < starts.length; index += 1) {
    const current = starts[index]
    const next = starts[index + 1]
    ranges.set(current.chapterId, {
      start: current.start,
      end: Math.max(current.start, current.end ?? (next?.start ?? totalPages.value + 1) - 1),
    })
  }
  return ranges
})

function chapterPageRangeLabel(chapterId: string): string {
  const range = chapterPageRanges.value.get(chapterId)
  if (!range) return ''
  return range.start === range.end ? String(range.start) : `${range.start}–${range.end}`
}

const maxSpreadIndex = computed(() => Math.max(0, Math.ceil(totalPages.value / 2) - 1))
const leftPageNum = computed(() => spreadIndex.value * 2 + 1)
const rightPageNum = computed(() => {
  const r = spreadIndex.value * 2 + 2
  return r <= totalPages.value ? r : null
})

function commitEdition(next: EditionSnapshotV1) {
  edition.value = next
  emit('update:edition', next)
}

function setProfile(profile: EditionProfile) {
  if (edition.value.profile === profile) return
  commitEdition({ ...edition.value, profile })
}

function toggleCover() {
  commitEdition({
    ...edition.value,
    cover: { ...edition.value.cover, enabled: !edition.value.cover.enabled },
  })
}

function addChapter(noteId: string) {
  const chapter: EditionChapterRef = {
    id: createEditionChapterId(),
    noteId,
    startOnOddPage: false,
    excluded: false,
  }
  commitEdition({
    ...edition.value,
    chapters: [...edition.value.chapters, chapter],
  })
  addOpen.value = false
  addSearch.value = ''
}

function removeChapter(id: string) {
  commitEdition({
    ...edition.value,
    chapters: edition.value.chapters.filter(c => c.id !== id),
  })
}

function moveChapter(index: number, delta: -1 | 1) {
  const target = index + delta
  if (target < 0 || target >= edition.value.chapters.length) return
  const next = [...edition.value.chapters]
  const [item] = next.splice(index, 1)
  next.splice(target, 0, item)
  commitEdition({ ...edition.value, chapters: next })
}

function reorderChapter(from: number, to: number) {
  if (from === to || from < 0 || to < 0 || from >= edition.value.chapters.length || to >= edition.value.chapters.length) return
  const chapters = [...edition.value.chapters]
  const [chapter] = chapters.splice(from, 1)
  chapters.splice(to, 0, chapter)
  commitEdition({ ...edition.value, chapters })
}

function updateCoverField(field: 'subtitle' | 'year', value: string) {
  commitEdition({
    ...edition.value,
    cover: { ...edition.value.cover, [field]: value },
  })
}

function trashedChapterId(chapter: EditionChapterRef): string | null {
  const trashItem = workspaceStore.manifest?.trash?.find(item => item.id === chapter.noteId && item.type === 'note')
  return trashItem?.id ?? null
}

async function restoreChapter(chapter: EditionChapterRef) {
  const id = trashedChapterId(chapter)
  if (!id) return
  try {
    await treeStore.restoreFromTrash(id)
    void compilePreview()
  } catch (err) {
    previewError.value = err instanceof Error ? err.message : t('export.pdfGenerateError')
  }
}

function toggleChapterOddPage(id: string) {
  commitEdition({
    ...edition.value,
    chapters: edition.value.chapters.map(c => (c.id === id ? { ...c, startOnOddPage: !c.startOnOddPage } : c)),
  })
}

function toggleChapterExcluded(id: string) {
  commitEdition({
    ...edition.value,
    chapters: edition.value.chapters.map(c => (c.id === id ? { ...c, excluded: !c.excluded } : c)),
  })
}

function isChapterStale(chapter: EditionChapterRef): boolean {
  if (!chapter.lastBuiltUpdatedAt) return false
  const meta = treeStore.noteById.get(chapter.noteId)
  if (!meta) return false
  return meta.updatedAt > chapter.lastBuiltUpdatedAt
}

function isChapterMissing(chapter: EditionChapterRef): boolean {
  if (!treeStore.noteById.has(chapter.noteId)) return true
  const loaded = loadedNotes.value.get(chapter.noteId)
  return loaded === null
}

function chapterTitle(chapter: EditionChapterRef): string {
  return treeStore.noteById.get(chapter.noteId)?.title
    || loadedNotes.value.get(chapter.noteId)?.title
    || t('app.edition.missingChapter')
}

function chapterWordCount(chapter: EditionChapterRef): number | null {
  const note = loadedNotes.value.get(chapter.noteId)
  if (!note) return null
  const textParts: string[] = []
  const collectText = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    const record = node as { text?: unknown; content?: unknown }
    if (typeof record.text === 'string') textParts.push(record.text)
    if (Array.isArray(record.content)) record.content.forEach(collectText)
  }
  collectText(note.content)
  return textParts.join(' ').trim().split(/\s+/u).filter(Boolean).length
}

async function resolveChapters(): Promise<ResolvedEditionChapter[]> {
  const backend = workspaceStore.backend
  const resolved: ResolvedEditionChapter[] = []
  for (const ref of edition.value.chapters) {
    if (ref.excluded || !backend) {
      resolved.push({ ref, note: null })
      continue
    }
    try {
      const cached = loadedNotes.value.get(ref.noteId)
      const updatedAt = treeStore.noteById.get(ref.noteId)?.updatedAt
      const note = cached && cached.updatedAt === updatedAt
        ? cached
        : await backend.loadNoteWithContent(ref.noteId)
      resolved.push({ ref, note })
    } catch {
      resolved.push({ ref, note: null })
    }
  }
  return resolved
}

const {
  compiling,
  previewError,
  previewToken,
  totalPages,
  anchors,
  pageDataUrls,
  compilePreview,
} = useEditionPreview({
  getWorkspacePath: () => props.workspacePath,
  getNote: () => props.note,
  getTitle: () => titleInput.value,
  getEdition: () => edition.value,
  getChapterSourceVersion: () => edition.value.chapters
    .map(chapter => treeStore.noteById.get(chapter.noteId)?.updatedAt ?? '')
    .join('|'),
  resolveChapters,
  onChaptersResolved: (chapters) => {
    const next = new Map(loadedNotes.value)
    for (const chapter of chapters) {
      if (!chapter.ref.excluded) next.set(chapter.ref.noteId, chapter.note)
    }
    loadedNotes.value = next
  },
  tocTitle: () => t('export.tableOfContents'),
  coverEyebrow: () => `${t(`app.edition.profiles.${edition.value.profile}`)} · Nevo`,
  unavailableMessage: () => t('app.edition.unavailableChapters'),
  fallbackError: () => t('export.pdfGenerateError'),
  spreadIndex,
  maxSpreadIndex,
})

async function exportPdf() {
  if (exporting.value || compiling.value || unavailableChapterCount.value > 0) return
  exporting.value = true
  previewError.value = null
  try {
    let builtChapters: ResolvedEditionChapter[] | null = null
    let chaptersAtBuild: ResolvedEditionChapter[] | null = null
    const safeName = (titleInput.value || 'edition').replace(/[/\\?%*:|"<>]/g, '-').trim() || 'edition'
    const fileName = `${safeName}.pdf`
    let saved = false
    if (previewToken.value != null) {
      chaptersAtBuild = edition.value.chapters.map(ref => ({
        ref,
        note: loadedNotes.value.get(ref.noteId) ?? null,
      }))
      try {
        saved = await noteCommands.exportCachedPdfPreview(previewToken.value, fileName)
        if (!saved) return
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!/stale/i.test(msg)) throw err
      }
    }
    if (!saved) {
      builtChapters = await resolveChapters()
      if (builtChapters.some(item => !item.ref.excluded && item.note === null)) {
        throw new Error(t('app.edition.unavailableChapters'))
      }
      chaptersAtBuild = builtChapters
      const payload = await buildEditionTypstExport(
        { ...props.note, title: titleInput.value },
        edition.value,
        builtChapters,
        {
          tocTitle: t('export.tableOfContents'),
          coverEyebrow: `${t(`app.edition.profiles.${edition.value.profile}`)} · Nevo`,
          emitBlockAnchors: false,
        },
      )
      saved = await noteCommands.exportNotePdf(props.workspacePath, fileName, payload.source, payload.assets)
    }
    if (saved) {
      const nowMap = new Map<string, string>()
      for (const ch of chaptersAtBuild ?? []) {
        if (ch.note && !ch.ref.excluded) nowMap.set(ch.ref.id, ch.note.updatedAt)
      }
      commitEdition({
        ...edition.value,
        chapters: edition.value.chapters.map(c => ({
          ...c,
          lastBuiltUpdatedAt: nowMap.get(c.id) ?? c.lastBuiltUpdatedAt,
        })),
      })
    }
  } catch (err) {
    previewError.value = err instanceof Error ? err.message : t('export.pdfSaveError')
  } finally {
    exporting.value = false
  }
}

function jumpToPage(pageNum: number) {
  spreadIndex.value = Math.floor((pageNum - 1) / 2)
}

function onTitleInput(e: Event) {
  const val = (e.target as HTMLInputElement).value
  titleInput.value = val
  emit('update:title', val)
}

function onEditionDrop(event: Event) {
  const noteId = (event as CustomEvent<{ noteId?: string }>).detail?.noteId
  if (!noteId || !treeStore.noteById.has(noteId)) return
  addChapter(noteId)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && addOpen.value) {
    e.preventDefault()
    addOpen.value = false
    addSearch.value = ''
    nextTick(() => addButtonEl.value?.focus())
    return
  }
  const tag = (e.target as HTMLElement | null)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA') return
  if (e.key === 'ArrowLeft' && spreadIndex.value > 0) {
    spreadIndex.value -= 1
  } else if (e.key === 'ArrowRight' && spreadIndex.value < maxSpreadIndex.value) {
    spreadIndex.value += 1
  }
}

watch(addOpen, (isOpen) => {
  if (isOpen) nextTick(() => searchInputEl.value?.focus())
})

defineExpose({
  editorRootEl,
  flushSave: () => undefined,
})
</script>

<template>
  <div ref="editorRootEl" class="edition-view" tabindex="-1" @keydown="onKeydown">
    <header class="edition-header">
      <div class="edition-title-group">
        <input
          class="edition-title-input"
          type="text"
          :value="titleInput"
          :aria-label="t('app.edition.titleLabel')"
          :placeholder="t('workspace.untitledNote')"
          @input="onTitleInput"
        >
        <span class="edition-badge mono">
          {{ t('app.edition.chaptersCount', { count: activeChapterCount }) }}
        </span>
        <span class="edition-save-status" :class="`is-${saveStatus}`">
          {{ t(`app.edition.saveStatus.${saveStatus}`) }}
        </span>
      </div>

      <div class="edition-controls">
        <div class="nv-seg" role="group" :aria-label="t('app.edition.profileLabel')">
          <button
            v-for="prof in (['book', 'report', 'article'] as const)"
            :key="prof"
            type="button"
            class="nv-seg__btn"
            :aria-pressed="edition.profile === prof"
            @click="setProfile(prof)"
          >
            {{ t(`app.edition.profiles.${prof}`) }}
          </button>
        </div>

        <button
          type="button"
          class="nv-btn"
          :class="{ 'is-active': edition.cover.enabled }"
          :aria-pressed="edition.cover.enabled"
          @click="toggleCover"
        >
          {{ t('app.edition.cover') }}
        </button>

        <button
          type="button"
          class="nv-btn nv-btn--primary"
          :disabled="exporting || compiling || activeChapterCount === 0 || unavailableChapterCount > 0"
          @click="exportPdf"
        >
          <FileDown class="tw:w-[15px] tw:h-[15px]" />
          <span>{{ t('app.edition.buildPdf') }}</span>
        </button>
      </div>
    </header>

    <div class="edition-body">
      <aside class="edition-composition" :aria-label="t('app.edition.compositionLabel')" data-edition-drop @nevo:edition-drop="onEditionDrop">
        <div class="edition-comp-fixed">
          <span>{{ t('app.edition.cover') }}</span>
          <span class="mono">{{ edition.cover.enabled ? '1' : t('app.edition.off') }}</span>
        </div>
        <details class="edition-cover-details">
          <summary>{{ t('app.edition.cover') }} · {{ t('app.edition.subtitleLabel') }}, {{ t('app.edition.yearLabel') }}</summary>
          <label class="edition-cover-field">
            <span>{{ t('app.edition.subtitleLabel') }}</span>
            <input :value="edition.cover.subtitle ?? ''" type="text" @input="updateCoverField('subtitle', ($event.target as HTMLInputElement).value)">
          </label>
          <label class="edition-cover-field">
            <span>{{ t('app.edition.yearLabel') }}</span>
            <input :value="edition.cover.year ?? ''" type="text" inputmode="numeric" @input="updateCoverField('year', ($event.target as HTMLInputElement).value)">
          </label>
        </details>
        <div class="edition-comp-fixed">
          <span>{{ t('export.tableOfContents') }}</span>
          <span class="mono">{{ activeChapterCount > 0 ? (edition.cover.enabled ? '2' : '1') : '-' }}</span>
        </div>

        <div class="edition-chapter-list">
          <div
            v-for="(ch, idx) in edition.chapters"
            :key="ch.id"
            class="edition-chapter-row"
            :class="{ 'is-excluded': ch.excluded }"
            @pointerdown="(event) => { if ((event.target as HTMLElement).closest('.edition-drag-handle')) draggingChapterIndex = idx }"
            @pointerup="() => { if (draggingChapterIndex !== null) reorderChapter(draggingChapterIndex, idx); draggingChapterIndex = null }"
          >
            <div class="edition-chapter-top">
              <span class="edition-drag-handle" :aria-label="t('app.edition.moveUp')" role="img">
                <GripVertical class="tw:w-[14px] tw:h-[14px]" />
              </span>
              <button
                type="button"
                class="edition-chapter-link"
                @click="chapterPageRanges.get(ch.id) && jumpToPage(chapterPageRanges.get(ch.id)!.start)"
              >
                {{ chapterTitle(ch) }}
              </button>
              <span v-if="chapterPageRanges.get(ch.id)" class="edition-range mono">
                {{ chapterPageRangeLabel(ch.id) }}
              </span>
              <details class="edition-chapter-menu">
                <summary :aria-label="t('app.edition.chapterActions')" :title="t('app.edition.chapterActions')">
                  <MoreHorizontal class="tw:w-[14px] tw:h-[14px]" />
                </summary>
                <div class="edition-chapter-actions">
                  <button
                    type="button"
                    class="edition-icon-btn"
                    :disabled="idx === 0"
                    :title="t('app.edition.moveUp')"
                    @click="moveChapter(idx, -1)"
                  >
                    <ArrowUp class="tw:w-[13px] tw:h-[13px]" />
                  </button>
                  <button
                    type="button"
                    class="edition-icon-btn"
                    :disabled="idx === edition.chapters.length - 1"
                    :title="t('app.edition.moveDown')"
                    @click="moveChapter(idx, 1)"
                  >
                    <ArrowDown class="tw:w-[13px] tw:h-[13px]" />
                  </button>
                  <button
                    type="button"
                    class="edition-icon-btn"
                    :class="{ 'is-on': ch.startOnOddPage }"
                    :title="t('app.edition.startOnOddPage')"
                    @click="toggleChapterOddPage(ch.id)"
                  >
                    <BookOpen class="tw:w-[13px] tw:h-[13px]" />
                  </button>
                  <button
                    type="button"
                    class="edition-icon-btn"
                    :title="ch.excluded ? t('app.edition.include') : t('app.edition.exclude')"
                    @click="toggleChapterExcluded(ch.id)"
                  >
                    <EyeOff v-if="ch.excluded" class="tw:w-[13px] tw:h-[13px]" />
                    <Eye v-else class="tw:w-[13px] tw:h-[13px]" />
                  </button>
                  <button
                    type="button"
                    class="edition-icon-btn"
                    :title="t('app.edition.openNote')"
                    :disabled="isChapterMissing(ch)"
                    @click="emit('open-note', ch.noteId)"
                  >
                    <ArrowUpRight class="tw:w-[13px] tw:h-[13px]" />
                  </button>
                  <button
                    type="button"
                    class="edition-icon-btn"
                    :title="t('app.edition.removeChapter')"
                    @click="removeChapter(ch.id)"
                  >
                    <Trash2 class="tw:w-[13px] tw:h-[13px]" />
                  </button>
                  <button
                    v-if="isChapterMissing(ch) && !ch.excluded"
                    type="button"
                    class="edition-icon-btn"
                    :title="t('app.edition.retryChapter')"
                    :disabled="compiling"
                    @click="compilePreview()"
                  >
                    <ArrowRight class="tw:w-[13px] tw:h-[13px]" />
                  </button>
                </div>
              </details>
            </div>

            <div class="edition-chapter-meta">
              <span v-if="chapterWordCount(ch) !== null" class="edition-meta-count mono">
                {{ t('app.edition.words') }} {{ chapterWordCount(ch) }}
              </span>
              <span v-if="ch.excluded" class="edition-tag">{{ t('app.edition.excluded') }}</span>
              <span v-if="ch.startOnOddPage && !ch.excluded" class="edition-tag">{{ t('app.edition.oddPageShort') }}</span>
              <span v-if="isChapterStale(ch) && !ch.excluded" class="edition-tag edition-tag--warn">
                {{ t('app.edition.stale') }}
              </span>
              <span v-if="isChapterMissing(ch)" class="edition-tag edition-tag--danger">
                {{ t('app.edition.missingBadge') }}
              </span>
              <button
                v-if="isChapterMissing(ch) && trashedChapterId(ch)"
                type="button"
                class="edition-restore-link"
                @click="restoreChapter(ch)"
              >
                {{ t('app.edition.restoreChapter') }}
              </button>
            </div>

          </div>
        </div>

        <div class="edition-add-wrap">
          <button ref="addButtonEl" type="button" class="nv-btn edition-add-btn" @click="addOpen = !addOpen">
            <Plus class="tw:w-[14px] tw:h-[14px]" />
            <span>{{ t('app.edition.addNote') }}</span>
          </button>
          <div v-if="addOpen" class="edition-add-popover" data-edition-drop @nevo:edition-drop="onEditionDrop">
            <div class="edition-search-row">
              <Search class="tw:w-[13px] tw:h-[13px]" />
              <input
                ref="searchInputEl"
                v-model="addSearch"
                type="text"
                class="edition-search-input"
                :placeholder="t('app.edition.searchNotes')"
              >
            </div>
            <div class="edition-add-list">
              <button
                v-for="item in availableNotes"
                :key="item.id"
                type="button"
                class="edition-add-item"
                @click="addChapter(item.id)"
              >
                <span>{{ item.title }}</span>
              </button>
              <div v-if="availableNotes.length === 0" class="edition-add-empty">
                {{ t('app.edition.noAvailableNotes') }}
              </div>
            </div>
          </div>
        </div>
      </aside>

      <section class="edition-spread-area" :aria-label="t('app.edition.spreadLabel')">
        <p v-if="previewError" class="edition-error" role="alert">{{ previewError }}</p>

        <div v-if="activeChapterCount === 0" class="edition-empty">
          <p>{{ t('app.edition.emptyState') }}</p>
        </div>

        <p v-else-if="compiling" class="edition-preview-pending" role="status">{{ t('app.edition.previewLoading') }}</p>
        <p v-else-if="totalPages === 0 && !previewError" class="edition-preview-pending">{{ t('app.edition.previewUnavailable') }}</p>
        <template v-else-if="totalPages > 0 && previewToken !== null">
          <div class="edition-book-stage">
            <div class="edition-page-frame">
              <img
                v-if="leftPageNum !== null && pageDataUrls[leftPageNum - 1]"
                :src="pageDataUrls[leftPageNum - 1]"
                :alt="`Page ${leftPageNum}`"
                class="edition-page-img"
              >
              <div v-else-if="leftPageNum !== null" class="edition-page-placeholder mono">{{ leftPageNum }}</div>
              <div v-else class="edition-page-placeholder edition-page-placeholder--blank" aria-hidden="true" />
            </div>
            <div v-if="rightPageNum !== null" class="edition-page-frame">
              <img
                v-if="pageDataUrls[rightPageNum - 1]"
                :src="pageDataUrls[rightPageNum - 1]"
                :alt="`Page ${rightPageNum}`"
                class="edition-page-img"
              >
              <div v-else class="edition-page-placeholder mono">{{ rightPageNum }}</div>
            </div>
          </div>

          <div class="edition-nav">
            <button
              type="button"
              class="nv-btn"
              :disabled="spreadIndex <= 0"
              :aria-label="t('app.edition.prevSpread')"
              @click="spreadIndex -= 1"
            >
              <ArrowLeft class="tw:w-[14px] tw:h-[14px]" />
            </button>
            <span class="mono edition-spread-counter">
              {{ leftPageNum === null ? rightPageNum : rightPageNum !== null ? `${leftPageNum}–${rightPageNum}` : leftPageNum }} / {{ totalPages }}
            </span>
            <button
              type="button"
              class="nv-btn"
              :disabled="spreadIndex >= maxSpreadIndex"
              :aria-label="t('app.edition.nextSpread')"
              @click="spreadIndex += 1"
            >
              <ArrowRight class="tw:w-[14px] tw:h-[14px]" />
            </button>
          </div>

          <div class="edition-tiles">
            <button
              v-for="p in totalPages"
              :key="p"
              type="button"
              class="edition-tile mono"
              :class="{ 'is-current': p === leftPageNum || p === rightPageNum }"
              @click="jumpToPage(p)"
            >
              {{ p }}
            </button>
          </div>
        </template>
      </section>
    </div>
  </div>
</template>

<style scoped src="../../styles/features/edition/edition-view.css"></style>
