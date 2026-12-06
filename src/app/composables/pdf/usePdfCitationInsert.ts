import { useI18n } from 'vue-i18n'
import { parseNoteContentToDoc } from '@nevo/editor/serialization'
import { getActiveEditor } from '../editor/activeEditorRegistry'
import { buildPdfCitationBlockContent } from '../../../core/pdf/pdfLink'
import { useWorkspaceStore } from '../../../stores/workspace'
import { useNoteStore } from '../../../stores/note'
import { useTreeStore } from '../../../stores/tree'
import { useToast } from '../../../ui/composables/useToast'
import type { PdfCitationPayload } from '../../../types/pdf'

export function usePdfCitationInsert() {
  const { t } = useI18n()
  const { showToast } = useToast()
  const workspaceStore = useWorkspaceStore()
  const noteStore = useNoteStore()
  const treeStore = useTreeStore()

  async function insertCitationIntoNote(targetNoteId: string, payload: PdfCitationPayload): Promise<boolean> {
    const backend = workspaceStore.backend
    if (!backend || !targetNoteId) return false

    const citationBlock = buildPdfCitationBlockContent(payload)
    const noteTitle = treeStore.noteById.get(targetNoteId)?.title ?? t('workspace.untitledNote')

    try {
      const active = getActiveEditor()
      if (active && active.noteId === targetNoteId && !active.view.isDestroyed) {
        const doc = parseNoteContentToDoc(active.view.state.schema, {
          type: 'doc',
          content: [citationBlock],
        })
        const node = doc.firstChild
        if (!node) return false
        const insertPos = active.view.state.doc.content.size
        const tr = active.view.state.tr.insert(insertPos, node).scrollIntoView()
        active.view.dispatch(tr)
        showToast({ message: t('pdfViewer.citeInserted', { title: noteTitle }), variant: 'success' })
        return true
      }

      let savedTitle = noteTitle
      await noteStore.writeNoteExternally(targetNoteId, async () => {
        const loaded = await backend.loadNoteWithContent(targetNoteId)
        savedTitle = loaded.title || noteTitle
        const existingContent = Array.isArray(loaded.content?.content) ? loaded.content.content : []
        const updated = {
          ...loaded,
          updatedAt: new Date().toISOString(),
          content: {
            ...loaded.content,
            type: 'doc',
            content: [...existingContent, citationBlock],
          },
        }
        await backend.saveNote(updated)
      })

      if (noteStore.activeNote?.id === targetNoteId) {
        await noteStore.loadNote(targetNoteId, { force: true })
      }

      showToast({ message: t('pdfViewer.citeInserted', { title: savedTitle }), variant: 'success' })
      return true
    } catch {
      showToast({ message: t('pdfViewer.citeInsertError'), variant: 'error' })
      return false
    }
  }

  return {
    insertCitationIntoNote,
  }
}
