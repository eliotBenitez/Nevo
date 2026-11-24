import type { Node as PMNode } from 'prosemirror-model'
import { Selection, TextSelection } from 'prosemirror-state'
import { undo, redo } from 'prosemirror-history'
import type { EditorView as PMView } from 'prosemirror-view'
import type { EditorView as CMView, ViewUpdate } from '@codemirror/view'
import { resolveNodePosition, type NodeViewPosition } from '../utils'

export interface TextDiff {
  from: number
  to: number
  insert: string
}

/** Computes the minimal prefix/suffix replacement range between two strings, or null if equal. */
export function computeTextDiff(oldText: string, newText: string): TextDiff | null {
  if (oldText === newText) return null

  let start = 0
  const minLen = Math.min(oldText.length, newText.length)
  while (start < minLen && oldText.charCodeAt(start) === newText.charCodeAt(start)) {
    start += 1
  }

  let oldEnd = oldText.length
  let newEnd = newText.length
  while (oldEnd > start && newEnd > start && oldText.charCodeAt(oldEnd - 1) === newText.charCodeAt(newEnd - 1)) {
    oldEnd -= 1
    newEnd -= 1
  }

  return {
    from: start,
    to: oldEnd,
    insert: newText.slice(start, newEnd),
  }
}

/** Applies an external ProseMirror text change into CodeMirror without replacing unchanged ranges. */
export function applyExternalTextToCodeMirror(cm: CMView, nextText: string): boolean {
  const diff = computeTextDiff(cm.state.doc.toString(), nextText)
  if (!diff) return false

  cm.dispatch({
    changes: diff,
  })
  return true
}

export interface ProseMirrorBridgeOptions {
  pmView: PMView
  getPos: NodeViewPosition
  getNode: () => PMNode
  getCm: () => CMView
}

export interface ProseMirrorBridge {
  forwardSelection: () => void
  forwardDocUpdate: (update: ViewUpdate) => void
  maybeEscape: (unit: 'line' | 'char', dir: -1 | 1) => boolean
  exitCodeBlock: () => boolean
  deleteEmptyOnBackspace: () => boolean
  forwardUndo: () => boolean
  forwardRedo: () => boolean
}

export function createProseMirrorBridge({
  pmView,
  getPos,
  getNode,
  getCm,
}: ProseMirrorBridgeOptions): ProseMirrorBridge {
  const forwardSelection = () => {
    const cm = getCm()
    if (!cm.hasFocus) return
    const pos = resolveNodePosition(getPos)
    if (typeof pos !== 'number') return

    const sel = cm.state.selection.main
    const anchor = pos + 1 + sel.anchor
    const head = pos + 1 + sel.head
    const docSize = pmView.state.doc.content.size
    if (anchor < 0 || head < 0 || anchor > docSize || head > docSize) return

    const current = pmView.state.selection
    if (current.anchor !== anchor || current.head !== head) {
      pmView.dispatch(
        pmView.state.tr.setSelection(TextSelection.create(pmView.state.doc, anchor, head)),
      )
    }
  }

  const forwardDocUpdate = (update: ViewUpdate) => {
    if (!pmView.editable) return
    const pos = resolveNodePosition(getPos)
    if (typeof pos !== 'number') return

    const currentNode = getNode()
    const nextText = update.state.doc.toString()
    const diff = computeTextDiff(currentNode.textContent, nextText)

    let tr = pmView.state.tr
    if (diff) {
      const start = pos + 1 + diff.from
      const end = pos + 1 + diff.to
      if (diff.insert) {
        tr = tr.replaceWith(start, end, pmView.state.schema.text(diff.insert))
      } else {
        tr = tr.delete(start, end)
      }
    }

    const sel = update.state.selection.main
    const anchor = pos + 1 + sel.anchor
    const head = pos + 1 + sel.head
    if (anchor <= tr.doc.content.size && head <= tr.doc.content.size) {
      tr = tr.setSelection(TextSelection.create(tr.doc, anchor, head))
    }

    if (tr.docChanged || !tr.selection.eq(pmView.state.selection)) {
      pmView.dispatch(tr)
    }
  }

  const maybeEscape = (unit: 'line' | 'char', dir: -1 | 1): boolean => {
    const cm = getCm()
    const sel = cm.state.selection.main
    if (!sel.empty) return false

    const pos = resolveNodePosition(getPos)
    if (typeof pos !== 'number') return false

    if (unit === 'line') {
      const line = cm.state.doc.lineAt(sel.head)
      if (dir === -1 && line.number !== 1) return false
      if (dir === 1 && line.number !== cm.state.doc.lines) return false
    } else {
      if (dir === -1 && sel.head !== 0) return false
      if (dir === 1 && sel.head !== cm.state.doc.length) return false
    }

    const node = getNode()
    const targetPos = dir === -1 ? pos : pos + node.nodeSize
    const resolved = pmView.state.doc.resolve(targetPos)
    const nextSelection = Selection.findFrom(resolved, dir)
    if (!nextSelection || (nextSelection.from >= pos && nextSelection.from < pos + node.nodeSize)) {
      return false
    }
    pmView.dispatch(pmView.state.tr.setSelection(nextSelection).scrollIntoView())
    pmView.focus()
    return true
  }

  const exitCodeBlock = (): boolean => {
    if (!pmView.editable) return false
    const paragraph = pmView.state.schema.nodes.paragraph
    if (!paragraph) return false
    const pos = resolveNodePosition(getPos)
    if (typeof pos !== 'number') return false

    const node = getNode()
    const insertPos = pos + node.nodeSize
    const paragraphNode = paragraph.createAndFill()
    if (!paragraphNode) return false

    const tr = pmView.state.tr.insert(insertPos, paragraphNode)
    pmView.dispatch(tr.setSelection(TextSelection.create(tr.doc, insertPos + 1)).scrollIntoView())
    pmView.focus()
    return true
  }

  const deleteEmptyOnBackspace = (): boolean => {
    if (!pmView.editable) return false
    const cm = getCm()
    const sel = cm.state.selection.main
    if (cm.state.doc.length !== 0 || !sel.empty || sel.head !== 0) return false

    const paragraph = pmView.state.schema.nodes.paragraph
    if (!paragraph) return false
    const pos = resolveNodePosition(getPos)
    if (typeof pos !== 'number') return false

    const node = getNode()
    const paragraphNode = paragraph.createAndFill()
    if (!paragraphNode) return false

    const tr = pmView.state.tr.replaceWith(pos, pos + node.nodeSize, paragraphNode)
    pmView.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView())
    pmView.focus()
    return true
  }

  const isSelectionInsideBlock = (): boolean => {
    const pos = resolveNodePosition(getPos)
    if (typeof pos !== 'number') return false
    const node = pmView.state.doc.nodeAt(pos)
    if (!node || node.type !== getNode().type) return false
    const sel = pmView.state.selection
    return sel.from > pos && sel.to < pos + node.nodeSize
  }

  const forwardUndo = (): boolean => {
    if (!pmView.editable) return false
    const handled = undo(pmView.state, pmView.dispatch)
    if (handled && !isSelectionInsideBlock()) pmView.focus()
    return handled
  }

  const forwardRedo = (): boolean => {
    if (!pmView.editable) return false
    const handled = redo(pmView.state, pmView.dispatch)
    if (handled && !isSelectionInsideBlock()) pmView.focus()
    return handled
  }

  return {
    forwardSelection,
    forwardDocUpdate,
    maybeEscape,
    exitCodeBlock,
    deleteEmptyOnBackspace,
    forwardUndo,
    forwardRedo,
  }
}
