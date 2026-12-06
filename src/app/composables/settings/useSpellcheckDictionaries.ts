import { computed, ref } from 'vue'
import { i18n } from '../../../i18n'
import {
  cancelSpellDictionaryDownload,
  deleteSpellDictionary,
  downloadSpellDictionary,
  listPersonalDictionaryWords,
  listSpellDictionaries,
  removePersonalDictionaryWord,
  setSpellDictionaryEnabled,
  type SpellDictionaryId,
  type SpellDictionaryInfo,
} from '../../../tauri/spellcheck'
import { useToast } from '../../../ui/composables/useToast'

// Module scope so download progress survives leaving and re-entering Settings.
const dictionaries = ref<SpellDictionaryInfo[]>([])
const personalWords = ref<string[]>([])
const downloadingId = ref<SpellDictionaryId | null>(null)
const progress = ref(0)
const pending = ref(false)
const busy = computed(() => pending.value || downloadingId.value !== null)

export function useSpellcheckDictionaries() {
  const { showToast } = useToast()

  function localeHint(): string {
    return String(i18n.global.locale.value || 'en')
  }

  function reportError(error: unknown) {
    const code = typeof error === 'string' ? error : error instanceof Error ? error.message : ''
    if (code === 'download_cancelled') return
    const key = code === 'integrity_failed'
      ? 'settings.editor.spellcheckDictionaries.errors.integrity'
      : 'settings.editor.spellcheckDictionaries.errors.generic'
    showToast({ message: i18n.global.t(key), variant: 'error' })
  }

  async function refresh() {
    try {
      const [dicts, words] = await Promise.all([
        listSpellDictionaries(localeHint()),
        listPersonalDictionaryWords(),
      ])
      dictionaries.value = dicts
      personalWords.value = words
    } catch (error) {
      reportError(error)
    }
  }

  async function toggleEnabled(id: SpellDictionaryId, enabled: boolean) {
    if (pending.value) return
    pending.value = true
    try {
      dictionaries.value = await setSpellDictionaryEnabled(id, enabled, localeHint())
    } catch (error) {
      reportError(error)
      await refresh()
    } finally {
      pending.value = false
    }
  }

  async function download(id: SpellDictionaryId) {
    if (busy.value) return
    downloadingId.value = id
    progress.value = 0
    try {
      await downloadSpellDictionary(id, (p) => {
        progress.value = p.total > 0 ? Math.min(1, p.received / p.total) : 0
      })
      dictionaries.value = await setSpellDictionaryEnabled(id, true, localeHint())
    } catch (error) {
      reportError(error)
    } finally {
      downloadingId.value = null
      await refresh()
    }
  }

  async function cancel() {
    try {
      await cancelSpellDictionaryDownload()
    } catch (error) {
      reportError(error)
    }
  }

  async function remove(id: SpellDictionaryId) {
    if (busy.value) return
    pending.value = true
    try {
      await deleteSpellDictionary(id)
    } catch (error) {
      reportError(error)
    } finally {
      pending.value = false
      await refresh()
    }
  }

  async function removePersonalWord(word: string) {
    if (pending.value) return
    pending.value = true
    try {
      personalWords.value = await removePersonalDictionaryWord(word)
    } catch (error) {
      reportError(error)
    } finally {
      pending.value = false
    }
  }

  return {
    dictionaries,
    personalWords,
    downloadingId,
    progress,
    busy,
    refresh,
    toggleEnabled,
    download,
    cancel,
    remove,
    removePersonalWord,
  }
}
