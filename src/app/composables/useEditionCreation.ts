import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { NoteDocument } from '../../types/note'
import { useTreeStore } from '../../stores/tree'
import { useToast } from '../../ui/composables/useToast'

export function useEditionCreation(onCreated: (note: NoteDocument) => void | Promise<void>) {
  const { t } = useI18n()
  const treeStore = useTreeStore()
  const { showToast } = useToast()
  const submitting = ref(false)

  async function create(folderId: string | null): Promise<void> {
    if (submitting.value) return
    submitting.value = true
    try {
      const note = await treeStore.createEdition(folderId, t('app.edition.defaultTitle'), '📚', 'book')
      if (!note) throw new Error(t('app.edition.createError'))
      await onCreated(note)
    } catch (cause) {
      showToast({
        message: cause instanceof Error && cause.message ? cause.message : t('app.edition.createError'),
        variant: 'error',
      })
    } finally {
      submitting.value = false
    }
  }

  return { submitting, create }
}
