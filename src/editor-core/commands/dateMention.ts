import type { NodeType } from 'prosemirror-model'
import { NodeSelection, TextSelection, type Command } from 'prosemirror-state'
import { formatDateOnly } from '../../utils/dateOnly'

export function createInsertDateMentionCommand(nodeType: NodeType, date?: string): Command {
  return (state, dispatch) => {
    const node = nodeType.create({ date: date ?? formatDateOnly(new Date()) })
    if (!dispatch) return true
    const tr = state.tr.replaceSelectionWith(node, false)
    // replaceSelectionWith may wrap the chip (block-level selection), so find where it landed.
    let chipPos = -1
    tr.doc.nodesBetween(Math.max(0, tr.mapping.map(state.selection.from, -1) - 1), tr.mapping.map(state.selection.to), (child, pos) => {
      if (child === node) chipPos = pos
      return chipPos < 0
    })
    if (chipPos >= 0) tr.setSelection(NodeSelection.create(tr.doc, chipPos))
    dispatch(tr.scrollIntoView())
    return true
  }
}

/** Replaces the typed `@query` range with a chip and leaves the caret right after it. */
export function createReplaceRangeWithDateMentionCommand(nodeType: NodeType, from: number, to: number, date: string): Command {
  return (state, dispatch) => {
    if (from < 0 || to > state.doc.content.size || from > to) return false
    if (!dispatch) return true
    const tr = state.tr.replaceWith(from, to, nodeType.create({ date }))
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(from + 1))).scrollIntoView())
    return true
  }
}

export function createUpdateDateMentionCommand(nodeType: NodeType, pos: number, date: string): Command {
  return (state, dispatch) => {
    const node = state.doc.nodeAt(pos)
    if (!node || node.type !== nodeType) return false
    if (!dispatch) return true
    dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, date }))
    return true
  }
}

export function createRemoveDateMentionCommand(nodeType: NodeType, pos: number): Command {
  return (state, dispatch) => {
    const node = state.doc.nodeAt(pos)
    if (!node || node.type !== nodeType) return false
    if (!dispatch) return true
    dispatch(state.tr.delete(pos, pos + node.nodeSize).scrollIntoView())
    return true
  }
}
