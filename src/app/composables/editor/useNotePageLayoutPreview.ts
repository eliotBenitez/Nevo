import { nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { EditorView } from 'prosemirror-view'
import { setPageBreaksState } from '@nevo/editor'
import { buildTypstExport } from '../../../utils/noteExport/buildTypstExport'
import { noteCommands } from '../../../tauri/commands'
import {
  computeMeasuredPageBreaks,
  normalizePageLayout,
  pageLayoutToPdfOptions,
  resolveTopBlockId,
  type NotePageLayout,
} from '../../../core/pageLayout'
import type { BlockNode, NoteDocument } from '../../../types/note'
import type { NoteViewMode } from '../../../features/canvas/canvasPreferences'

export interface UseNotePageLayoutPreviewOptions {
  getNote: () => NoteDocument | null
  getWorkspacePath: () => string | null
  getViewMode: () => NoteViewMode
  getEditorView: () => EditorView | null
  flushPendingContentUpdate?: () => NoteDocument['content'] | null
  getDirtyRevision?: () => number
  assetBytes?: Ref<Map<string, Uint8Array> | undefined>
}

export function useNotePageLayoutPreview(options: UseNotePageLayoutPreviewOptions) {
  const { t } = useI18n()
  const totalPages = ref(1)
  const previewToken = ref<number | null>(null)
  const compiling = ref(false)
  const exporting = ref(false)
  const error = ref<string | null>(null)

  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let generation = 0
  let wasDocumentMode = options.getViewMode() === 'document'
  let editorObserver: ResizeObserver | null = null
  let observedView: EditorView | null = null
  let paginationFrame = 0
  let appliedLayoutSignature = ''

  function applyMeasuredLayout(view: EditorView, note: NoteDocument, layout: NotePageLayout) {
    const measured = measurePageBreaks(view, {
      headingMovedGuard: t('app.pageLayout.headingMovedGuard'),
      lowFillGuard: (percent) => t('app.pageLayout.lowFillGuard', { percent }),
    })
    const { breaksByBlockId, guardsByBlockId } = measured
    totalPages.value = 1 + breaksByBlockId.size
    const signature = JSON.stringify([
      note.id,
      note.title,
      layout.profile,
      totalPages.value,
      [...breaksByBlockId.values()].map(item => [item.blockId, item.page, item.guardText]),
    ])
    if (signature === appliedLayoutSignature) return
    appliedLayoutSignature = signature
    setPageBreaksState(view, {
      enabled: true,
      totalPages: totalPages.value,
      title: note.title || t('workspace.untitledNote'),
      profileLabel: t(`app.pageLayout.profiles.${layout.profile}`),
      breaksByBlockId,
      guardsByBlockId,
    })
  }

  function observeEditor(view: EditorView) {
    if (observedView === view) return
    editorObserver?.disconnect()
    observedView = view
    appliedLayoutSignature = ''
    if (typeof ResizeObserver === 'undefined') return
    editorObserver = new ResizeObserver(() => {
      if (paginationFrame) cancelAnimationFrame(paginationFrame)
      paginationFrame = requestAnimationFrame(() => {
        paginationFrame = 0
        const note = options.getNote()
        const currentView = options.getEditorView()
        const layout = normalizePageLayout(note?.pageLayout)
        if (note && currentView === view && layout.enabled && options.getViewMode() === 'document') {
          applyMeasuredLayout(view, note, layout)
        }
      })
    })
    editorObserver.observe(view.dom)
    const sheet = view.dom.closest<HTMLElement>('.doc-content--page-sheet')
    if (sheet) editorObserver.observe(sheet)
  }

  function waitForEditorAndPaginate(noteId: string, gen: number, attempt = 0) {
    if (gen !== generation || options.getNote()?.id !== noteId) return
    const view = options.getEditorView()
    const note = options.getNote()
    const layout = normalizePageLayout(note?.pageLayout)
    if (view && note && layout.enabled && options.getViewMode() === 'document') {
      observeEditor(view)
      applyMeasuredLayout(view, note, layout)
      return
    }
    if (attempt < 40) setTimeout(() => waitForEditorAndPaginate(noteId, gen, attempt + 1), 50)
  }

  function clearEditorPageBreaks() {
    const view = options.getEditorView()
    if (!view) return
    setPageBreaksState(view, {
      enabled: false,
      totalPages: 1,
      title: '',
      profileLabel: '',
      breaksByBlockId: new Map(),
      guardsByBlockId: new Map(),
    })
  }

  async function runCompile(note: NoteDocument, workspacePath: string, layout: NotePageLayout, gen: number) {
    compiling.value = true
    error.value = null
    try {
      const pdfOptions = pageLayoutToPdfOptions(layout, {
        tocTitle: t('export.tableOfContents'),
        transcriptLabel: t('media.transcript'),
      })
      const { source, assets } = await buildTypstExport(note, pdfOptions, {
        emitBlockAnchors: true,
        emitBlockEnds: true,
        assetBytes: options.assetBytes?.value,
      })
      if (gen !== generation) return
      const info = await noteCommands.prepareNotePdfPreview(workspacePath, source, assets)
      if (gen !== generation) return

      previewToken.value = info.token
    } catch (err) {
      if (gen === generation) {
        error.value = err instanceof Error ? err.message : t('export.pdfGenerateError')
      }
    } finally {
      if (gen === generation) compiling.value = false
    }
  }

  function scheduleCompile() {
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    const gen = ++generation
    const currentNote = options.getNote()
    const workspacePath = options.getWorkspacePath()
    const mode = options.getViewMode()
    const layout = normalizePageLayout(currentNote?.pageLayout)
    if (mode !== 'document' || !currentNote || !workspacePath || !layout.enabled) {
      if (mode === 'proof' && wasDocumentMode) options.flushPendingContentUpdate?.()
      wasDocumentMode = mode === 'document'
      generation += 1
      compiling.value = false
      error.value = null
      previewToken.value = null
      totalPages.value = 1
      appliedLayoutSignature = ''
      editorObserver?.disconnect()
      editorObserver = null
      observedView = null
      clearEditorPageBreaks()
      return
    }
    wasDocumentMode = true
    // Invalidate a previous note/revision immediately; debounce time is not a valid preview.
    previewToken.value = null
    compiling.value = true
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      if (generation !== gen) return
      const pendingContent = options.flushPendingContentUpdate?.() ?? null
      if (generation !== gen) return
      const latestNote = options.getNote()
      if (!latestNote || latestNote.id !== currentNote.id || options.getViewMode() !== 'document') return
      const note = pendingContent ? { ...latestNote, content: pendingContent } : latestNote
      waitForEditorAndPaginate(note.id, gen)
      void runCompile(note, workspacePath, layout, gen)
    }, 250)
  }

  async function exportSheetPdf(): Promise<boolean> {
    const beforeFlushNoteId = options.getNote()?.id
    if (!beforeFlushNoteId) return false
    const pendingContent = options.flushPendingContentUpdate?.() ?? null
    await nextTick()
    const currentNote = options.getNote()
    if (currentNote?.id !== beforeFlushNoteId) return false
    const gen = generation
    const note = currentNote && pendingContent ? { ...currentNote, content: pendingContent } : currentNote
    const workspacePath = options.getWorkspacePath()
    if (!note || !workspacePath || exporting.value) return false
    const layout = normalizePageLayout(note.pageLayout)
    exporting.value = true
    error.value = null
    try {
      const safeName = (note.title || 'note').replace(/[/\\?%*:|"<>]/g, '-').trim() || 'note'
      const fileName = `${safeName}.pdf`
      if (!pendingContent && previewToken.value != null && !compiling.value && !debounceTimer) {
        try {
          return await noteCommands.exportCachedPdfPreview(previewToken.value, fileName)
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          if (!/stale/i.test(msg)) throw err
        }
      }
      const pdfOptions = pageLayoutToPdfOptions(layout, {
        tocTitle: t('export.tableOfContents'),
        transcriptLabel: t('media.transcript'),
      })
      const { source, assets } = await buildTypstExport(note, pdfOptions, {
        emitBlockAnchors: false,
        assetBytes: options.assetBytes?.value,
      })
      if (generation !== gen) return false
      return await noteCommands.exportNotePdf(workspacePath, fileName, source, assets)
    } catch (err) {
      error.value = err instanceof Error ? err.message : t('export.pdfSaveError')
      return false
    } finally {
      exporting.value = false
    }
  }

  watch(
    [
      () => options.getNote()?.id,
      () => options.getNote()?.title,
      () => options.getNote()?.pageLayout,
      () => options.getDirtyRevision?.() ?? 0,
      () => options.getWorkspacePath(),
      () => options.getViewMode(),
    ],
    () => { scheduleCompile() },
    { immediate: true, deep: true },
  )

  onBeforeUnmount(() => {
    if (debounceTimer) clearTimeout(debounceTimer)
    if (paginationFrame) cancelAnimationFrame(paginationFrame)
    editorObserver?.disconnect()
    generation += 1
  })

  return {
    totalPages,
    compiling,
    exporting,
    error,
    exportSheetPdf,
    refresh: scheduleCompile,
  }
}

function measurePageBreaks(
  view: EditorView,
  texts: { headingMovedGuard: string; lowFillGuard: (percent: number) => string },
) {
  const editor = view.dom
  const sheet = editor.closest<HTMLElement>('.doc-content--page-sheet')
  if (!sheet) return { ...computeMeasuredPageBreaks([], 0, 0, 0, 0, texts), pageHeight: 0 }

  const previousMeasuringValue = sheet.getAttribute('data-sheet-measuring')
  try {
    sheet.setAttribute('data-sheet-measuring', '')
    const sheetRect = sheet.getBoundingClientRect()
    const pageHeight = sheetRect.width * (297 / 210)
    const children = Array.from(editor.children)
    const blocks: Array<{ id: string; type: string; top: number; height: number; gapBefore: number }> = []
    let domIndex = 0
    view.state.doc.forEach((node, _pos, index) => {
      while (children[domIndex]?.classList.contains('nv-page-break-spacer')) domIndex++
      while (children[domIndex]?.classList.contains('nv-page-guard-inline')) domIndex++
      const element = children[domIndex++] as HTMLElement | undefined
      if (!element) return
      const rect = element.getBoundingClientRect()
      blocks.push({
        id: resolveTopBlockId(node as unknown as BlockNode, index),
        type: node.type.name,
        top: Math.max(0, rect.top - sheetRect.top),
        height: rect.height,
        gapBefore: 0,
      })
    })
    for (let index = 1; index < blocks.length; index++) {
      const previous = blocks[index - 1]
      blocks[index].gapBefore = Math.max(0, blocks[index].top - previous.top - previous.height)
    }
    const firstPageInset = blocks[0]?.top ?? 0
    const bottomInset = Math.max(Number.parseFloat(getComputedStyle(sheet).paddingBottom) || 0, 32) + 12
    const nextPageHeader = sheet.querySelector<HTMLElement>('.nv-page-break-head')
    const nextPageStyle = nextPageHeader ? getComputedStyle(nextPageHeader) : null
    const measuredHeaderHeight = nextPageHeader?.getBoundingClientRect().height ?? 0
    const nextPageInset = measuredHeaderHeight > 0
      ? measuredHeaderHeight + (Number.parseFloat(nextPageStyle?.marginBottom ?? '0') || 0)
      : 46
    return {
      ...computeMeasuredPageBreaks(blocks, pageHeight, bottomInset, firstPageInset, nextPageInset, texts),
      pageHeight,
    }
  } finally {
    if (previousMeasuringValue === null) sheet.removeAttribute('data-sheet-measuring')
    else sheet.setAttribute('data-sheet-measuring', previousMeasuringValue)
  }
}
