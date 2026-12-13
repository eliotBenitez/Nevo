import { nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { EditorView } from 'prosemirror-view'
import { setPageBreaksState } from '@nevo/editor'
import { buildTypstExport } from '../../../utils/noteExport/buildTypstExport'
import { noteCommands } from '../../../tauri/commands'
import {
  computePageBreakGuides,
  normalizePageLayout,
  pageLayoutToPdfOptions,
  type NotePageLayout,
} from '../../../core/pageLayout'
import type { NoteDocument } from '../../../types/note'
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
      totalPages.value = Math.max(1, info.totalPages)

      const view = options.getEditorView()
      if (!view || options.getViewMode() !== 'document') return

      const { breaksByBlockId, guardsByBlockId } = computePageBreakGuides(
        note.content,
        info.anchors,
        {
          headingMovedGuard: t('app.pageLayout.headingMovedGuard'),
          lowFillGuard: (percent) => t('app.pageLayout.lowFillGuard', { percent }),
        },
      )

      setPageBreaksState(view, {
        enabled: true,
        totalPages: totalPages.value,
        title: note.title || t('workspace.untitledNote'),
        profileLabel: t(`app.pageLayout.profiles.${layout.profile}`),
        breaksByBlockId,
        guardsByBlockId,
      })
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
      () => options.getEditorView(),
    ],
    () => { scheduleCompile() },
    { immediate: true, deep: true },
  )

  onBeforeUnmount(() => {
    if (debounceTimer) clearTimeout(debounceTimer)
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
