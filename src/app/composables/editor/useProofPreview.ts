import { onBeforeUnmount, ref, shallowRef } from 'vue'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { buildTypstExport } from '../../../utils/noteExport/buildTypstExport'
import { DEFAULT_PDF_OPTIONS } from '../../../utils/noteExport/pdfOptions'
import { pageLayoutToPdfOptions } from '../../../core/pageLayout'
import { noteCommands, type BlockLayoutAnchor } from '../../../tauri/commands'
import type { NoteDocument } from '../../../types/note'
import { loadPdfJs } from '../../../features/pdf/pdfjsLoader'

export function useProofPreview(options: {
  getNote: () => NoteDocument
  getWorkspacePath: () => string
  translate: (key: string) => string
}) {
  const loading = ref(false)
  const error = ref<string | null>(null)
  const token = ref<number | null>(null)
  const pdfDoc = shallowRef<PDFDocumentProxy | null>(null)
  const totalPages = ref(0)
  const anchors = shallowRef<BlockLayoutAnchor[]>([])
  let generation = 0
  let activeLoadTask: { destroy: () => Promise<void> } | null = null

  async function destroyActiveLoadTask() {
    const task = activeLoadTask
    activeLoadTask = null
    if (task) await task.destroy()
  }

  async function compile(): Promise<void> {
    const gen = ++generation
    const note = options.getNote()
    const workspacePath = options.getWorkspacePath()
    try { await destroyActiveLoadTask() } catch { /* PDF.js may reject when a render task has already stopped. */ }
    if (gen !== generation) return
    if (!workspacePath) {
      loading.value = false
      error.value = options.translate('app.proof.errors.previewFailure')
      return
    }
    loading.value = true
    error.value = null
    token.value = null
    pdfDoc.value?.cleanup()
    pdfDoc.value = null
    try {
      const pdfOptions = note.pageLayout?.enabled
        ? pageLayoutToPdfOptions(note.pageLayout, {
            tocTitle: options.translate('export.tableOfContents'),
            transcriptLabel: options.translate('media.transcript'),
          })
        : DEFAULT_PDF_OPTIONS
      const { source, assets } = await buildTypstExport(note, pdfOptions, { emitBlockAnchors: true })
      if (gen !== generation) return
      const info = await noteCommands.prepareNotePdfPreview(workspacePath, source, assets)
      if (gen !== generation) return
      token.value = info.token
      totalPages.value = info.totalPages
      anchors.value = info.anchors
      const buffer = await noteCommands.readCachedPdfPreview(info.token)
      if (gen !== generation) return
      const pdfjs = await loadPdfJs()
      if (gen !== generation) return
      const loadTask = pdfjs.getDocument({ data: new Uint8Array(buffer) })
      activeLoadTask = loadTask
      const document = await loadTask.promise
      if (gen !== generation) {
        if (activeLoadTask === loadTask) await destroyActiveLoadTask()
        return
      }
      pdfDoc.value = document
      totalPages.value = document.numPages
    } catch {
      if (gen === generation) error.value = options.translate('app.proof.errors.previewFailure')
    } finally {
      if (gen === generation) loading.value = false
    }
  }

  onBeforeUnmount(() => {
    generation += 1
    void destroyActiveLoadTask()
    pdfDoc.value?.cleanup()
  })
  return { loading, error, token, pdfDoc, totalPages, anchors, compile }
}
