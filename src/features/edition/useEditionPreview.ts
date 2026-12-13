import { onBeforeUnmount, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import { buildEditionTypstExport, type EditionSnapshotV1, type ResolvedEditionChapter } from '../../core/edition'
import { noteCommands, type BlockLayoutAnchor } from '../../tauri/commands'
import type { NoteDocument } from '../../types/note'

export function useEditionPreview(options: {
  getWorkspacePath: () => string
  getNote: () => NoteDocument
  getTitle: () => string
  getEdition: () => EditionSnapshotV1
  getChapterSourceVersion: () => string
  resolveChapters: () => Promise<ResolvedEditionChapter[]>
  onChaptersResolved: (chapters: ResolvedEditionChapter[]) => void
  tocTitle: () => string
  unavailableMessage: () => string
  fallbackError: () => string
  spreadIndex: Ref<number>
  maxSpreadIndex: ComputedRef<number>
}) {
  const compiling = ref(false)
  const previewError = ref<string | null>(null)
  const previewToken = ref<number | null>(null)
  const totalPages = ref(0)
  const anchors = shallowRef<BlockLayoutAnchor[]>([])
  const pageDataUrls = ref<Record<number, string>>({})
  let generation = 0
  let compileTimer: ReturnType<typeof setTimeout> | undefined

  async function loadSpreadPages(token: number, gen: number) {
    if (totalPages.value === 0) return
    const start = options.spreadIndex.value === 0 ? 0 : options.spreadIndex.value * 2 - 1
    const count = Math.min(options.spreadIndex.value === 0 ? 1 : 2, totalPages.value - start)
    if (count <= 0) return
    if (pageDataUrls.value[start] && (count === 1 || pageDataUrls.value[start + 1])) return
    try {
      const pages = await noteCommands.renderNotePdfPreviewPages(token, start, count)
      if (gen !== generation) return
      const next = { ...pageDataUrls.value }
      pages.forEach((b64, offset) => {
        next[start + offset] = `data:image/png;base64,${b64}`
      })
      pageDataUrls.value = next
    } catch (err) {
      if (gen === generation) {
        previewToken.value = null
        previewError.value = err instanceof Error ? err.message : options.fallbackError()
      }
    }
  }

  async function compilePreview(gen = ++generation) {
    if (compileTimer) {
      clearTimeout(compileTimer)
      compileTimer = undefined
    }
    const workspacePath = options.getWorkspacePath()
    if (!workspacePath) {
      if (gen === generation) compiling.value = false
      return
    }
    compiling.value = true
    previewError.value = null
    previewToken.value = null
    try {
      const chapters = await options.resolveChapters()
      if (gen !== generation) return
      options.onChaptersResolved(chapters)
      if (chapters.some(item => !item.ref.excluded && item.note === null)) {
        throw new Error(options.unavailableMessage())
      }
      const payload = await buildEditionTypstExport(
        { ...options.getNote(), title: options.getTitle() },
        options.getEdition(),
        chapters,
        { tocTitle: options.tocTitle(), emitBlockAnchors: true },
      )
      if (gen !== generation) return
      const info = await noteCommands.prepareNotePdfPreview(workspacePath, payload.source, payload.assets)
      if (gen !== generation) return
      previewToken.value = info.token
      totalPages.value = info.totalPages
      anchors.value = info.anchors
      pageDataUrls.value = {}
      if (options.spreadIndex.value > options.maxSpreadIndex.value) {
        options.spreadIndex.value = options.maxSpreadIndex.value
      }
      await loadSpreadPages(info.token, gen)
    } catch (err) {
      if (gen === generation) {
        previewError.value = err instanceof Error ? err.message : options.fallbackError()
      }
    } finally {
      if (gen === generation) compiling.value = false
    }
  }

  watch(
    [
      () => JSON.stringify({
        profile: options.getEdition().profile,
        cover: options.getEdition().cover,
        chapters: options.getEdition().chapters.map(({ id, noteId, startOnOddPage, excluded }) => ({
          id,
          noteId,
          startOnOddPage,
          excluded,
        })),
      }),
      options.getTitle,
      options.getWorkspacePath,
      options.getChapterSourceVersion,
    ],
    () => {
      if (compileTimer) clearTimeout(compileTimer)
      const gen = ++generation
      compiling.value = true
      previewError.value = null
      previewToken.value = null
      compileTimer = setTimeout(() => {
        compileTimer = undefined
        void compilePreview(gen)
      }, 120)
    },
    { immediate: true },
  )

  watch(options.spreadIndex, () => {
    if (previewToken.value !== null) {
      void loadSpreadPages(previewToken.value, generation)
    }
  })

  onBeforeUnmount(() => {
    if (compileTimer) clearTimeout(compileTimer)
    generation += 1
  })

  return { compiling, previewError, previewToken, totalPages, anchors, pageDataUrls, compilePreview }
}
