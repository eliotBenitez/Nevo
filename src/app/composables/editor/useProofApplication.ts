import type { EditorView } from 'prosemirror-view'
import type { Node as ProseMirrorNode } from 'prosemirror-model'
import { noteCommands } from '../../../tauri/commands'
import type { NoteDocument } from '../../../types/note'
import type { ProofMark } from '../../../core/proof/types'

const applyingViews = new WeakSet<EditorView>()

function locateProofRange(view: EditorView, mark: ProofMark): { from: number; to: number } | null {
  if (mark.blockId.startsWith('nevo-top-')) return null
  const targets: Array<{ pos: number; node: ProseMirrorNode }> = []
  view.state.doc.forEach((node, offset, index) => {
    const id = typeof node.attrs.id === 'string' && node.attrs.id.trim()
      ? node.attrs.id.trim()
      : `nevo-top-${index}`
    if (id === mark.blockId) {
      targets.push({ pos: offset, node })
    }
  })
  if (targets.length !== 1) return null
  const { pos: targetPos, node: targetNode } = targets[0]!
  if (!['paragraph', 'heading'].includes(targetNode.type.name)) return null
  let blockText = ''
  let supported = true
  targetNode.forEach((child) => {
    if (!child.isText) {
      supported = false
      return
    }
    const text = child.text ?? ''
    blockText += text
  })
  if (!supported) return null
  const candidates: number[] = []
  const candidateOffsets = mark.quote
    ? (() => {
        const offsets: number[] = []
        let at = blockText.indexOf(mark.quote)
        while (at !== -1) {
          offsets.push(at)
          at = blockText.indexOf(mark.quote, at + 1)
        }
        return offsets
      })()
    : Array.from({ length: blockText.length + 1 }, (_, index) => index)
  for (const at of candidateOffsets) {
    const prefixOk = !mark.prefix || blockText.slice(0, at).endsWith(mark.prefix)
    const end = at + mark.quote.length
    const suffixOk = !mark.suffix || blockText.slice(end).startsWith(mark.suffix)
    if (prefixOk && suffixOk) candidates.push(at)
  }
  if (candidates.length !== 1) return null
  const start = candidates[0]!
  const end = start + mark.quote.length
  return { from: targetPos + 1 + start, to: targetPos + 1 + end }
}

export function useProofApplication(options: {
  getEditorView: () => EditorView | null
  getNote: () => NoteDocument
  getWorkspacePath: () => string
  flushDurably: () => Promise<{ ok: boolean; error?: unknown }>
}) {
  async function apply(mark: ProofMark, replacement?: string): Promise<void> {
    const view = options.getEditorView()
    const note = options.getNote()
    const workspacePath = options.getWorkspacePath()
    if (!view || view.isDestroyed || note.id !== options.getNote().id) throw new Error('proof-editor-unavailable')
    if (applyingViews.has(view)) throw new Error('proof-apply-in-progress')
    applyingViews.add(view)
    try {
      const { from, to } = locateProofRange(view, mark) ?? (() => { throw new Error('proof-quote-not-found') })()
      const docBeforeSave = view.state.doc
      const before = await options.flushDurably()
      if (!before.ok) throw before.error ?? new Error('proof-save-failed')
      if (options.getNote().id !== note.id || options.getWorkspacePath() !== workspacePath || options.getEditorView() !== view || view.isDestroyed || view.state.doc !== docBeforeSave) {
        throw new Error('proof-note-changed')
      }
      await noteCommands.createProofRecoverySnapshot(workspacePath, note.id)
      if (options.getNote().id !== note.id || options.getWorkspacePath() !== workspacePath || options.getEditorView() !== view || view.isDestroyed || view.state.doc !== docBeforeSave) {
        throw new Error('proof-note-changed')
      }
      let tr = view.state.tr
      if (replacement !== undefined) {
        tr = tr.insertText(replacement, from, to)
      } else if (mark.type === 'strike') {
        tr = tr.delete(from, to)
      } else if (mark.type === 'insert') {
        const insertion = mark.note.trim()
        if (!insertion) throw new Error('proof-empty-insertion')
        tr = tr.insertText(` ${insertion}`, to)
      } else {
        throw new Error('proof-unsupported-mark')
      }
      view.dispatch(tr)
      const saved = await options.flushDurably()
      if (!saved.ok) throw saved.error ?? new Error('proof-save-failed')
    } finally {
      applyingViews.delete(view)
    }
  }
  return { apply }
}
