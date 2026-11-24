import { reactive } from 'vue'
import {
  ignoreSpellWord,
  refreshSpellcheck,
  replaceSpellRange,
  type SpellErrorClickInfo,
} from '@nevo/editor'
import { addPersonalDictionaryWord, suggestSpellWord } from '../../../tauri/spellcheck'
import type { EditorCore } from './useEditorCore'
import { getEditorOverlayBoundaryRect } from './editorPopoverPosition'

export interface SpellcheckPopoverState {
  open: boolean
  word: string
  from: number
  to: number
  suggestions: string[]
  loading: boolean
  position: { top: number; left: number }
}

export function useSpellcheckPopover(core: EditorCore) {
  const spellcheckPopover = reactive<SpellcheckPopoverState>({
    open: false,
    word: '',
    from: 0,
    to: 0,
    suggestions: [],
    loading: false,
    position: { top: 0, left: 0 },
  })

  let requestSeq = 0

  function close() {
    requestSeq++
    spellcheckPopover.open = false
    spellcheckPopover.loading = false
  }

  function openAt(info: SpellErrorClickInfo) {
    const view = core.editorView
    if (!view) return

    const boundary = getEditorOverlayBoundaryRect(core)
    const bounds = boundary ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight)
    const popoverWidth = 240
    const popoverHeight = 220
    const margin = 12
    const gap = 8

    const centerX = info.rect.left + info.rect.width / 2
    const left = Math.min(
      Math.max(centerX, bounds.left + popoverWidth / 2 + margin),
      bounds.right - popoverWidth / 2 - margin,
    )
    const belowTop = info.rect.bottom + gap
    const aboveTop = info.rect.top - popoverHeight - gap
    const top = belowTop + popoverHeight <= bounds.bottom - margin || aboveTop < bounds.top + margin
      ? belowTop
      : aboveTop

    spellcheckPopover.position = { top, left }
    spellcheckPopover.word = info.word
    spellcheckPopover.from = info.from
    spellcheckPopover.to = info.to
    spellcheckPopover.suggestions = []
    spellcheckPopover.loading = true
    spellcheckPopover.open = true

    const seq = ++requestSeq
    const locale = document.documentElement.lang || undefined
    void suggestSpellWord(info.word, 6, locale)
      .then((items) => {
        if (seq !== requestSeq || !spellcheckPopover.open) return
        spellcheckPopover.suggestions = items
        spellcheckPopover.loading = false
      })
      .catch(() => {
        if (seq !== requestSeq || !spellcheckPopover.open) return
        spellcheckPopover.suggestions = []
        spellcheckPopover.loading = false
      })
  }

  function applySuggestion(replacement: string) {
    const view = core.editorView
    if (!view) return
    replaceSpellRange(view, spellcheckPopover.from, spellcheckPopover.to, replacement)
    close()
    view.focus()
  }

  async function addToDictionary() {
    const word = spellcheckPopover.word
    const view = core.editorView
    close()
    if (!word) return
    try {
      await addPersonalDictionaryWord(word)
    } finally {
      if (view) {
        refreshSpellcheck(view, true)
        view.focus()
      }
    }
  }

  function ignoreWord() {
    const word = spellcheckPopover.word
    const view = core.editorView
    close()
    if (view && word) {
      ignoreSpellWord(view, word)
      view.focus()
    }
  }

  return {
    spellcheckPopover,
    openAt,
    close,
    applySuggestion,
    addToDictionary,
    ignoreWord,
  }
}
