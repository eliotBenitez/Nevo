<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ArrowLeft, Check, FileDown, GitCompare, MessageSquareQuote, MousePointer2, Plus, Strikethrough, X,
} from '../../ui/icons'
import { buildTypstExport } from '../../utils/noteExport/buildTypstExport'
import { DEFAULT_PDF_OPTIONS } from '../../utils/noteExport/pdfOptions'
import { pageLayoutToPdfOptions } from '../../core/pageLayout'
import { noteCommands } from '../../tauri/commands'
import {
  createProofMarkId,
  diffWords,
  extractBlockTextMap,
  PROOF_MARKS_VERSION,
  type ProofMark,
  type ProofMarksDocument,
  type ProofMarkType,
} from '../../core/proof'
import { useNoteStore } from '../../stores/note'
import { useWorkspaceStore } from '../../stores/workspace'
import { useProofApplication } from '../../app/composables/editor/useProofApplication'
import { useProofCardLayout } from '../../app/composables/editor/useProofCardLayout'
import { useProofPreview } from '../../app/composables/editor/useProofPreview'
import { extractProofSelection } from '../../app/composables/editor/useProofSelection'
import { useProofCompare } from '../../app/composables/editor/useProofCompare'
import PdfPageCanvas from '../pdf/PdfPageCanvas.vue'
import { renderProofHighlights as renderProofPageHighlights } from './proofHighlights'
import '../../styles/features/pdf-viewer.css'
import type { EditorView } from 'prosemirror-view'
import type { NoteDocument } from '../../types/note'

type ProofTool = 'pointer' | ProofMarkType

const props = defineProps<{
  note: NoteDocument
  workspacePath: string
  getEditorView: () => EditorView | null
}>()
const emit = defineEmits<{ exit: [] }>()

const { t } = useI18n()
const noteStore = useNoteStore()
const workspaceStore = useWorkspaceStore()
const proofApplication = useProofApplication({
  getEditorView: () => props.getEditorView(),
  getNote: () => props.note,
  getWorkspacePath: () => props.workspacePath,
  flushDurably: async () => {
    const result = await noteStore.flushDurably()
    return result.ok ? { ok: true } : { ok: false, error: result.error }
  },
})

const activeTool = ref<ProofTool>('pointer')
const compareEnabled = ref(false)
const compareUnavailable = ref(false)
const activeMarkId = ref<string | null>(null)
const inlineFixMarkId = ref<string | null>(null)
const inlineFixDraft = ref('')
const applyingMarkIds = ref(new Set<string>())
const isApplyingMark = computed(() => applyingMarkIds.value.size > 0)
const inlineFixSource = ref('')
const inlineFixNoteId = ref<string | null>(null)

const marksState = ref<'loading' | 'ready' | 'error'>('loading')
const exporting = ref(false)
const proofBodyRef = ref<HTMLElement | null>(null)
const pageColumnWidth = ref(0)
let pageColumnObserver: ResizeObserver | null = null
let proofTextObserver: MutationObserver | null = null
const pageScale = computed(() => Math.min(0.92, Math.max(0.2, pageColumnWidth.value / 612)))

function proofPdfOptions(note: NoteDocument) {
  const options = note.pageLayout?.enabled
    ? pageLayoutToPdfOptions(note.pageLayout, {
        tocTitle: t('export.tableOfContents'),
        transcriptLabel: t('media.transcript'),
      })
    : { ...DEFAULT_PDF_OPTIONS, marginPreset: 'narrow' as const }
  return { ...options, fontSize: 13.5 }
}

const { loading, error, token: previewToken, pdfDoc, totalPages, anchors, compile: compileProof } = useProofPreview({
  getNote: () => props.note,
  getWorkspacePath: () => props.workspacePath,
  getPdfOptions: () => proofPdfOptions(props.note),
  translate: key => t(key),
})
const proofSheetsRef = ref<HTMLElement | null>(null)
const proofCardsRef = ref<HTMLElement | null>(null)


const marksDoc = shallowRef<ProofMarksDocument>({
  version: PROOF_MARKS_VERSION,
  noteId: props.note.id,
  marks: [],
})
const confirmedMarksDoc = shallowRef(marksDoc.value)

let marksSaveQueue: Promise<boolean | void> = Promise.resolve()
let marksLoadGeneration = 0
let marksRevision = 0

const currentBlockTexts = computed(() => extractBlockTextMap(props.note.content))
const currentPageByBlock = computed(() => {
  const map = new Map<string, number>()
  for (const anchor of anchors.value) {
    if (!map.has(anchor.blockId)) map.set(anchor.blockId, anchor.page)
  }
  return map
})

const openMarksCount = computed(() => marksDoc.value.marks.filter(m => !m.resolved).length)
const resolvedMarksCount = computed(() => marksDoc.value.marks.filter(m => m.resolved).length)
const proofMarks = computed(() => marksDoc.value.marks)
const cardLayout = useProofCardLayout(proofMarks, anchors, proofSheetsRef, proofCardsRef)

function renderProofHighlights() {
  if (proofSheetsRef.value) renderProofPageHighlights(proofSheetsRef.value, proofMarks.value, anchors.value)
}

const blockOrderList = computed(() => {
  const list: { blockId: string; text: string; page: number; yPt: number }[] = []
  const seen = new Set<string>()
  for (const anchor of anchors.value) {
    if (seen.has(anchor.blockId)) continue
    seen.add(anchor.blockId)
    const text = currentBlockTexts.value.get(anchor.blockId) ?? ''
    if (!text) continue
    list.push({ blockId: anchor.blockId, text, page: anchor.page, yPt: anchor.yPt })
  }
  if (list.length === 0) {
    for (const [blockId, text] of currentBlockTexts.value.entries()) {
      if (!text) continue
      list.push({ blockId, text, page: 1, yPt: list.length * 42 })
    }
  }
  return list
})
const deletedBlocks = computed(() => [...proofCompare.blocks.value.entries()]
  .filter(([blockId]) => !currentBlockTexts.value.has(blockId)))

const proofCompare = useProofCompare({
  getNoteId: () => props.note.id,
  listSnapshots: async () => {
    const backend = workspaceStore.backend
    return noteStore.snapshots.length ? noteStore.snapshots : backend ? backend.listNoteSnapshots(props.note.id) : []
  },
  loadSnapshot: snapshotId => {
    const backend = workspaceStore.backend
    if (!backend) throw new Error('proof-snapshot-unavailable')
    return backend.loadNoteSnapshot(props.note.id, snapshotId)
  },
  prepare: async note => {
    const { source, assets } = await buildTypstExport(note, proofPdfOptions(note), { emitBlockAnchors: true, proofEdition: true })
    return (await noteCommands.prepareNotePdfPreview(props.workspacePath, source, assets)).anchors
  },
})

async function persistMarks(next: ProofMarksDocument) {
  if (marksState.value !== 'ready') return false
  const previous = marksDoc.value
  marksDoc.value = next
  const revision = ++marksRevision
  const noteId = props.note.id
  const workspacePath = props.workspacePath
  marksSaveQueue = marksSaveQueue.then(async () => {
    if (marksState.value !== 'ready' || props.note.id !== noteId || props.workspacePath !== workspacePath) return
    await noteCommands.saveProofMarks(workspacePath, noteId, next)
    confirmedMarksDoc.value = next
    return true
  }).catch(() => {
    error.value = t('app.proof.errors.marksSaveFailure')
    if (revision === marksRevision && props.note.id === noteId && props.workspacePath === workspacePath) {
      marksDoc.value = confirmedMarksDoc.value
    }
    return false
  })
  const saved = await marksSaveQueue
  const ok = saved === true && marksState.value === 'ready' && props.note.id === noteId && props.workspacePath === workspacePath
  if (!ok && marksDoc.value === next) marksDoc.value = previous
  return ok
}

async function loadInitialMarks() {
  const loadGeneration = ++marksLoadGeneration
  const noteId = props.note.id
  const workspacePath = props.workspacePath
  marksState.value = 'loading'
  try {
    const loaded = await noteCommands.loadProofMarks(workspacePath, noteId)
    if (loadGeneration !== marksLoadGeneration) return
    if (loaded.version !== PROOF_MARKS_VERSION || loaded.noteId !== noteId || !Array.isArray(loaded.marks)) {
      throw new Error(t('app.proof.marksInvalid'))
    }
    marksDoc.value = loaded
    confirmedMarksDoc.value = loaded
    marksRevision += 1
    marksState.value = 'ready'
  } catch {
    if (loadGeneration !== marksLoadGeneration) return
    marksState.value = 'error'
    error.value = t('app.proof.errors.marksLoadFailure')
  }
}

function toggleCompare() {
  compareEnabled.value = !compareEnabled.value
  if (compareEnabled.value) void loadComparison()
}

async function loadComparison() {
  compareUnavailable.value = false
  if (!compareEnabled.value) return

  const backend = workspaceStore.backend
  if (!backend) {
    compareUnavailable.value = true
    return
  }
  try {
    if (!await proofCompare.load()) compareUnavailable.value = true
  } catch {
    compareUnavailable.value = true
    error.value = t('app.proof.errors.compareFailure')
  }
}

function createMarkFromPdfSelection() {
  if (marksState.value !== 'ready' || activeTool.value === 'pointer') return
  const found = extractProofSelection(
    typeof window !== 'undefined' ? window.getSelection() : null,
    proofSheetsRef.value,
    anchors.value,
    currentBlockTexts.value,
  )
  if (!found) {
    error.value = t('app.proof.errors.selectionNoMatch')
    return
  }
  const now = new Date().toISOString()
  const mark: ProofMark = {
    id: createProofMarkId(),
    type: activeTool.value,
    blockId: found.blockId,
    quote: found.quote,
    prefix: found.prefix,
    suffix: found.suffix,
    note: '',
    resolved: false,
    createdAt: now,
    updatedAt: now,
  }
  activeMarkId.value = mark.id
  void persistMarks({
    ...marksDoc.value,
    marks: [...marksDoc.value.marks, mark],
  })
}

function updateMarkNote(markId: string, value: string) {
  const now = new Date().toISOString()
  void persistMarks({
    ...marksDoc.value,
    marks: marksDoc.value.marks.map(m => (m.id === markId ? { ...m, note: value, updatedAt: now } : m)),
  })
}

async function applyMark(mark: ProofMark) {
  if (applyingMarkIds.value.has(mark.id)) return
  applyingMarkIds.value = new Set(applyingMarkIds.value).add(mark.id)
  try {
    await proofApplication.apply(mark)
  } catch {
    error.value = t('app.proof.errors.applyFailure')
    return
  } finally {
    const pending = new Set(applyingMarkIds.value)
    pending.delete(mark.id)
    applyingMarkIds.value = pending
  }
  const now = new Date().toISOString()
  const saved = await persistMarks({
    ...marksDoc.value,
    marks: marksDoc.value.marks.map(m => (m.id === mark.id ? { ...m, resolved: true, updatedAt: now } : m)),
  })
  if (!saved) return
}

function openInlineFix(mark: ProofMark) {
  inlineFixMarkId.value = mark.id
  inlineFixSource.value = currentBlockTexts.value.get(mark.blockId) ?? mark.quote
  inlineFixDraft.value = inlineFixSource.value
  inlineFixNoteId.value = props.note.id
  activeMarkId.value = mark.id
}

async function saveInlineFix(mark: ProofMark) {
  if (applyingMarkIds.value.has(mark.id)) return
  const current = currentBlockTexts.value.get(mark.blockId) ?? ''
  const noteId = inlineFixNoteId.value
  if (noteId !== props.note.id || current !== inlineFixSource.value) {
    error.value = t('app.proof.errors.staleInlineFix')
    return
  }
  const sourceDraft = inlineFixDraft.value
  let start = 0
  while (start < current.length && start < inlineFixDraft.value.length && current[start] === inlineFixDraft.value[start]) start += 1
  let oldEnd = current.length
  let newEnd = inlineFixDraft.value.length
  while (oldEnd > start && newEnd > start && current[oldEnd - 1] === inlineFixDraft.value[newEnd - 1]) {
    oldEnd -= 1
    newEnd -= 1
  }
  if (start === oldEnd && start === newEnd) {
    inlineFixMarkId.value = null
    return
  }
  try {
    applyingMarkIds.value = new Set(applyingMarkIds.value).add(mark.id)
    await proofApplication.apply({
      ...mark,
      quote: current.slice(start, oldEnd),
      prefix: current.slice(Math.max(0, start - 32), start) || undefined,
      suffix: current.slice(oldEnd, oldEnd + 32) || undefined,
    }, sourceDraft.slice(start, newEnd))
  } catch {
    error.value = t('app.proof.errors.applyFailure')
    return
  } finally {
    const pending = new Set(applyingMarkIds.value)
    pending.delete(mark.id)
    applyingMarkIds.value = pending
  }
  inlineFixMarkId.value = null
  const now = new Date().toISOString()
  const saved = await persistMarks({
    ...marksDoc.value,
    marks: marksDoc.value.marks.map(m => (m.id === mark.id ? { ...m, resolved: true, updatedAt: now } : m)),
  })
  if (!saved) return
}

function resolveMark(markId: string) {
  const now = new Date().toISOString()
  void persistMarks({
    ...marksDoc.value,
    marks: marksDoc.value.marks.map(m => (m.id === markId ? { ...m, resolved: true, updatedAt: now } : m)),
  })
}

function deleteMark(markId: string) {
  if (activeMarkId.value === markId) activeMarkId.value = null
  if (inlineFixMarkId.value === markId) inlineFixMarkId.value = null
  void persistMarks({
    ...marksDoc.value,
    marks: marksDoc.value.marks.filter(m => m.id !== markId),
  })
}

async function exportPdf() {
  if (exporting.value || loading.value) return
  exporting.value = true
  error.value = null
  try {
    const safeName = (props.note.title || 'proof').replace(/[/\\?%*:|"<>]/g, '-').trim() || 'proof'
    const fileName = `${safeName}.pdf`
    if (previewToken.value != null) {
      try {
        // A false result means the file picker was cancelled.
        await noteCommands.exportCachedPdfPreview(previewToken.value, fileName)
        return
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!/stale/i.test(msg)) throw err
      }
    }
    const { source, assets } = await buildTypstExport(props.note, proofPdfOptions(props.note), { emitBlockAnchors: false, proofEdition: true })
    await noteCommands.exportNotePdf(props.workspacePath, fileName, source, assets)
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('export.pdfSaveError')
  } finally {
    exporting.value = false
  }
}

function movedFromPage(blockId: string): number | null {
  if (!compareEnabled.value) return null
  const prev = proofCompare.pagesByBlock.value.get(blockId)
  const curr = currentPageByBlock.value.get(blockId)
  if (!prev || !curr || prev === curr) return null
  return prev
}

function onKeydown(e: KeyboardEvent) {
  const target = e.target as HTMLElement | null
  const tag = target?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
  if (e.key === 'Escape') activeTool.value = 'pointer'
  else if (e.code === 'KeyC') activeTool.value = 'comment'
  else if (e.code === 'KeyD') activeTool.value = 'strike'
  else if (e.code === 'KeyI') activeTool.value = 'insert'
}

watch(
  [() => props.note.id, () => props.workspacePath],
  () => {
    proofCompare.invalidate()
    inlineFixMarkId.value = null
    inlineFixNoteId.value = null
    void loadInitialMarks()
  },
  { immediate: true },
)

watch(proofSheetsRef, (el) => {
  pageColumnObserver?.disconnect()
  proofTextObserver?.disconnect()
  if (!el) return
  if (typeof ResizeObserver !== 'undefined') {
    pageColumnObserver = new ResizeObserver(() => { pageColumnWidth.value = el.clientWidth })
    pageColumnObserver.observe(el)
  }
  pageColumnWidth.value = el.clientWidth
  if (typeof MutationObserver !== 'undefined') {
    proofTextObserver = new MutationObserver(records => {
      if (records.some(record => !(record.target instanceof Element) || !record.target.closest('.pdf-page__highlights'))) {
        renderProofHighlights()
      }
    })
    proofTextObserver.observe(el, { subtree: true, childList: true, characterData: true })
  }
}, { flush: 'post' })

watch([proofMarks, anchors], renderProofHighlights, { deep: true, flush: 'post' })

onBeforeUnmount(() => {
  pageColumnObserver?.disconnect()
  proofTextObserver?.disconnect()
})

watch(
  [() => props.note.id, () => props.note.content, () => props.workspacePath],
  () => { void compileProof() },
  { immediate: true, deep: true },
)

</script>

<template>
  <div class="proof-view" tabindex="-1" @keydown="onKeydown">
    <header class="proof-header">
      <div class="proof-meta">
        <button type="button" class="proof-back" :aria-label="t('common.back')" @click="emit('exit')">
          <ArrowLeft class="tw:w-[15px] tw:h-[15px]" />
        </button>
        <h1 class="proof-title">{{ t('app.proof.tab') }}</h1>
        <span class="proof-counter mono">
          {{ t('app.proof.counters', { open: openMarksCount, resolved: resolvedMarksCount }) }}
        </span>
      </div>

      <div class="proof-actions">
        <select
          v-if="compareEnabled && proofCompare.snapshots.value.length"
          v-model="proofCompare.selectedSnapshotId.value"
          class="nv-select"
          :aria-label="t('app.proof.compareSnapshot')"
          @change="loadComparison"
        >
          <option v-for="snapshot in proofCompare.snapshots.value" :key="snapshot.id" :value="snapshot.id">
            {{ snapshot.updatedAt ?? snapshot.createdAt ?? snapshot.id }}
          </option>
        </select>
        <button
          type="button"
          class="nv-btn"
          :class="{ 'is-active': compareEnabled }"
          :aria-pressed="compareEnabled"
          data-proof-compare
          @click="toggleCompare"
        >
          <GitCompare class="tw:w-[14px] tw:h-[14px]" />
          <span>{{ t('app.proof.compareSnapshot') }}</span>
        </button>
        <button
          type="button"
          class="nv-btn nv-btn--primary"
          :disabled="exporting || loading"
          @click="exportPdf"
        >
          <FileDown class="tw:w-[14px] tw:h-[14px]" />
          <span>{{ t('app.proof.exportPdf') }}</span>
        </button>
      </div>
    </header>

    <div class="proof-tool-row">
      <div class="nv-seg" role="group" :aria-label="t('app.proof.toolbar')">
        <button type="button" class="nv-seg__btn" data-proof-tool="pointer" :aria-label="t('app.proof.pointer')" :aria-pressed="activeTool === 'pointer'" @click="activeTool = 'pointer'"><MousePointer2 class="tw:w-[13px] tw:h-[13px]" /><span>{{ t('app.proof.pointer') }}</span></button>
        <button type="button" class="nv-seg__btn" data-proof-tool="comment" :aria-label="t('app.proof.comment')" :aria-pressed="activeTool === 'comment'" @click="activeTool = 'comment'"><MessageSquareQuote class="tw:w-[13px] tw:h-[13px]" /><span>{{ t('app.proof.comment') }}</span></button>
        <button type="button" class="nv-seg__btn" data-proof-tool="strike" :aria-label="t('app.proof.strike')" :aria-pressed="activeTool === 'strike'" @click="activeTool = 'strike'"><Strikethrough class="tw:w-[13px] tw:h-[13px]" /><span>{{ t('app.proof.strike') }}</span></button>
        <button type="button" class="nv-seg__btn" data-proof-tool="insert" :aria-label="t('app.proof.insert')" :aria-pressed="activeTool === 'insert'" @click="activeTool = 'insert'"><Plus class="tw:w-[13px] tw:h-[13px]" /><span>{{ t('app.proof.insert') }}</span></button>
      </div>
    </div>

    <p v-if="marksState === 'loading'" class="proof-banner" role="status">{{ t('app.proof.loadingMarks') }}</p>
    <p v-else-if="marksState === 'error'" class="proof-banner" role="alert">{{ error }}</p>
    <p v-else-if="error" class="proof-banner" role="alert">{{ error }}</p>
    <p v-else-if="compareUnavailable" class="proof-banner" role="status">{{ t('app.proof.noSnapshots') }}</p>

    <div ref="proofBodyRef" class="proof-body" @mouseup="createMarkFromPdfSelection">
      <div v-if="activeTool !== 'pointer'" class="proof-hint">
        {{ t('app.proof.selectBlockHint') }}
      </div>
      <div class="proof-stage">
        <div class="proof-pages-col">
          <div ref="proofSheetsRef" class="proof-sheets">
            <template v-if="pdfDoc">
              <PdfPageCanvas
                v-for="p in totalPages"
                :key="p"
                :pdf-doc="pdfDoc"
                :page-number="p"
                :scale="pageScale"
                :annotations="[]"
                :scroll-root="proofBodyRef"
                :data-proof-page="p"
              />
            </template>
          </div>

          <div class="proof-blocks-surface proof-accessible-text" :aria-label="t('app.proof.blocksHeader')">
            <div
              v-for="item in blockOrderList"
              :key="item.blockId"
              class="proof-block-item"
              :class="{ 'is-clickable': activeTool !== 'pointer' }"
              :data-proof-block="item.blockId"
            >
              <div class="proof-block-meta">
                <span class="mono">p. {{ item.page }}</span>
                <span v-if="movedFromPage(item.blockId) !== null" class="proof-moved-tag mono">
                  {{ t('app.proof.movedFromPage', { page: movedFromPage(item.blockId) }) }}
                </span>
              </div>

              <p v-if="compareEnabled" class="proof-block-text">
                <template v-for="(part, idx) in diffWords(proofCompare.blocks.value.get(item.blockId) ?? '', item.text)" :key="idx">
                  <span :class="`proof-diff-${part.kind}`">{{ part.text }}</span>{{ ' ' }}
                </template>
              </p>
              <p v-else class="proof-block-text">{{ item.text }}</p>

            </div>
          </div>
          <div v-if="compareEnabled" class="proof-blocks-surface proof-compare-surface" :aria-label="t('app.proof.blocksHeader')">
            <div v-for="[blockId, text] in deletedBlocks" :key="`deleted-${blockId}`" class="proof-block-item">
              <div class="proof-block-meta"><span class="mono">{{ blockId }}</span></div>
              <p class="proof-block-text"><span class="proof-diff-del">{{ text }}</span></p>
            </div>
          </div>
        </div>
        <aside ref="proofCardsRef" class="proof-margin-col" :style="{ minHeight: `${cardLayout.contentHeight.value}px` }" :aria-label="t('app.proof.marginHeader')">
          <div
            v-for="mark in marksDoc.marks"
            :key="mark.id"
            class="proof-mark-card"
            :class="{ 'is-resolved': mark.resolved, 'is-active': activeMarkId === mark.id }"
            :style="cardLayout.cardStyle(mark.id)"
            :data-proof-card="mark.id"
            @click="activeMarkId = mark.id"
          >
            <div class="proof-mark-head" :class="`is-${mark.type}`">
              <span>{{ t(`app.proof.${mark.type}`) }}</span>
              <button
                type="button"
                class="proof-del-btn"
                :aria-label="t('app.proof.deleteMark')"
                @click.stop="deleteMark(mark.id)"
              >
                <X class="tw:w-[13px] tw:h-[13px]" />
              </button>
            </div>

            <div class="proof-mark-quote">«{{ mark.quote }}»</div>

            <div
              v-if="inlineFixMarkId === mark.id"
              class="proof-inline-fix"
              @click.stop
            >
              <textarea v-model="inlineFixDraft" class="proof-inline-textarea" rows="3" :disabled="isApplyingMark" />
              <div class="proof-inline-actions">
                <button type="button" class="nv-btn" @click="inlineFixMarkId = null">
                  {{ t('app.proof.cancel') }}
                </button>
                <button
                  type="button"
                  class="nv-btn nv-btn--primary"
                  data-proof-inline-save
                  :disabled="isApplyingMark"
                  @click="saveInlineFix(mark)"
                >
                  {{ t('app.proof.save') }}
                </button>
              </div>
            </div>

            <textarea
              v-if="!mark.resolved"
              class="proof-mark-note"
              :value="mark.note"
              :placeholder="t('app.proof.notePlaceholder')"
              rows="2"
              @input="updateMarkNote(mark.id, ($event.target as HTMLTextAreaElement).value)"
            />

            <div class="proof-mark-actions">
              <span v-if="mark.resolved" class="proof-resolved-chip">
                <Check class="tw:w-[12px] tw:h-[12px]" />
                <span>{{ t('app.proof.resolved') }}</span>
              </span>
              <template v-else>
                <button
                  v-if="mark.type === 'comment'"
                  type="button"
                  class="nv-btn nv-btn--primary"
                  data-proof-fix
                  @click.stop="openInlineFix(mark)"
                >
                  {{ t('app.proof.fixHere') }}
                </button>
                <button
                  v-else
                  type="button"
                  class="nv-btn nv-btn--primary"
                  data-proof-apply
                  :disabled="isApplyingMark"
                  @click.stop="applyMark(mark)"
                >
                  {{ t('app.proof.apply') }}
                </button>
                <button
                  type="button"
                  class="nv-btn"
                  data-proof-resolve
                  @click.stop="resolveMark(mark.id)"
                >
                  {{ t('app.proof.resolve') }}
                </button>
              </template>
            </div>
          </div>
        </aside>
      </div>
    </div>
  </div>
</template>

<style scoped src="../../styles/features/proof/proof-view.css"></style>
