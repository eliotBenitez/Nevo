import { ref, watch, type Ref } from 'vue'
import { pdfCommands } from '../../tauri/pdf'
import { appLogger } from '../../utils/logger'
import type {
  PdfAnnotation,
  PdfAnnotationsDocument,
  PdfHighlightColor,
  PdfHighlightRect,
} from '../../types/pdf'

export const PDF_HIGHLIGHT_COLORS: PdfHighlightColor[] = ['yellow', 'green', 'blue', 'pink', 'purple']

export function usePdfAnnotations(
  workspacePath: Readonly<Ref<string | null>>,
  assetSrc: Readonly<Ref<string>>,
) {
  const annotations = ref<PdfAnnotation[]>([])
  const activeColor = ref<PdfHighlightColor>('yellow')
  const loading = ref(false)
  const saving = ref(false)

  let loadedDoc: PdfAnnotationsDocument | null = null
  let loadSeq = 0

  async function load() {
    const ws = workspacePath.value
    const src = assetSrc.value
    const seq = ++loadSeq
    if (!ws || !src) {
      annotations.value = []
      loadedDoc = null
      return
    }
    loading.value = true
    try {
      const doc = await pdfCommands.loadAnnotations(ws, src)
      if (seq !== loadSeq) return
      loadedDoc = doc
      annotations.value = doc.annotations ?? []
    } catch (error) {
      if (seq !== loadSeq) return
      annotations.value = []
      loadedDoc = null
      await appLogger.warn({
        source: 'frontend.pdf',
        event: 'load_pdf_annotations',
        message: 'Failed to load PDF annotations',
        workspacePath: ws,
        payload: { assetSrc: src },
        error,
      })
    } finally {
      if (seq === loadSeq) loading.value = false
    }
  }

  async function persist() {
    const ws = workspacePath.value
    const src = assetSrc.value
    if (!ws || !src) return
    const nextDoc: PdfAnnotationsDocument = {
      ...(loadedDoc ?? {}),
      version: loadedDoc?.version ?? 1,
      assetSrc: src,
      annotations: annotations.value,
    }
    saving.value = true
    try {
      await pdfCommands.saveAnnotations(ws, src, nextDoc)
      loadedDoc = nextDoc
    } catch (error) {
      await appLogger.error({
        source: 'frontend.pdf',
        event: 'save_pdf_annotations',
        message: 'Failed to save PDF annotations',
        workspacePath: ws,
        payload: { assetSrc: src },
        error,
      })
    } finally {
      saving.value = false
    }
  }

  async function addAnnotation(input: {
    page: number
    quote: string
    comment?: string
    color?: PdfHighlightColor | string
    rects: PdfHighlightRect[]
  }): Promise<PdfAnnotation> {
    const now = new Date().toISOString()
    const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `pdf-ann-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const entry: PdfAnnotation = {
      id,
      page: Math.max(1, Math.floor(input.page)),
      color: input.color ?? activeColor.value,
      quote: input.quote,
      comment: input.comment ?? '',
      rects: input.rects,
      createdAt: now,
      updatedAt: now,
    }
    annotations.value = [...annotations.value, entry]
    await persist()
    return entry
  }

  async function updateAnnotationComment(id: string, comment: string) {
    const now = new Date().toISOString()
    annotations.value = annotations.value.map(item =>
      item.id === id ? { ...item, comment, updatedAt: now } : item,
    )
    await persist()
  }

  async function updateAnnotationColor(id: string, color: PdfHighlightColor | string) {
    const now = new Date().toISOString()
    annotations.value = annotations.value.map(item =>
      item.id === id ? { ...item, color, updatedAt: now } : item,
    )
    await persist()
  }

  async function deleteAnnotation(id: string) {
    annotations.value = annotations.value.filter(item => item.id !== id)
    await persist()
  }

  async function deleteAnnotations(ids: string[]) {
    if (ids.length === 0) return
    const idSet = new Set(ids)
    annotations.value = annotations.value.filter(item => !idSet.has(item.id))
    await persist()
  }

  watch([workspacePath, assetSrc], () => {
    void load()
  }, { immediate: true })

  return {
    annotations,
    activeColor,
    loading,
    saving,
    addAnnotation,
    updateAnnotationComment,
    updateAnnotationColor,
    deleteAnnotation,
    deleteAnnotations,
  }
}
