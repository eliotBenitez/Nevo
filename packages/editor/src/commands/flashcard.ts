import type { NodeType } from 'prosemirror-model'
import { NodeSelection, type Command } from 'prosemirror-state'
import { createInsertBlockCommand, createSetNodeAttrsCommand } from './utils'

export interface FlashcardBlockAttrs {
  cardId: string
  front: string
  back: string
  reversed: boolean
}

function generateCardId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `fc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function createInsertFlashcardCommand(
  flashcardBlock: NodeType,
  initial?: Partial<FlashcardBlockAttrs>,
): Command {
  return (state, dispatch) => {
    const attrs: FlashcardBlockAttrs = {
      cardId: initial?.cardId?.trim() || generateCardId(),
      front: initial?.front ?? '',
      back: initial?.back ?? '',
      reversed: Boolean(initial?.reversed),
    }
    return createInsertBlockCommand(flashcardBlock, { ...attrs })(state, dispatch)
  }
}

export function createUpdateFlashcardCommand(
  flashcardBlock: NodeType,
  attrs: Partial<FlashcardBlockAttrs>,
): Command {
  return createSetNodeAttrsCommand(flashcardBlock, (node) => ({
    ...node.attrs,
    ...attrs,
  }))
}

export function createRemoveFlashcardCommand(flashcardBlock: NodeType): Command {
  return (state, dispatch) => {
    const { selection } = state
    if (selection instanceof NodeSelection && selection.node.type === flashcardBlock) {
      if (dispatch) dispatch(state.tr.deleteSelection().scrollIntoView())
      return true
    }
    return false
  }
}
