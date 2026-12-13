import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditorState } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { nevoBaseSchema } from '@nevo/editor'
import { useProofApplication } from './useProofApplication'
import { noteCommands } from '../../../tauri/commands'
import type { ProofMark } from '../../../core/proof/types'
import type { NoteDocument } from '../../../types/note'

vi.mock('../../../tauri/commands', () => ({
  noteCommands: { createProofRecoverySnapshot: vi.fn(async () => 'snapshot-1') },
}))

const mark = (quote: string, context: Partial<ProofMark> = {}): ProofMark => ({
  id: 'm1', type: 'strike', blockId: 'b1', quote, note: '', resolved: false,
  createdAt: '', updatedAt: '', ...context,
})

function setup(text: string, context?: Partial<ProofMark>) {
  const doc = nevoBaseSchema.node('doc', null, [
    nevoBaseSchema.node('paragraph', { id: 'b1' }, [nevoBaseSchema.text(text, [nevoBaseSchema.marks.strong.create()])]),
  ])
  const view = new EditorView(document.createElement('div'), { state: EditorState.create({ schema: nevoBaseSchema, doc }) })
  const note = { id: 'n1' } as NoteDocument
  const flushDurably = vi.fn(async () => ({ ok: true }))
  const apply = useProofApplication({
    getEditorView: () => view,
    getNote: () => note,
    getWorkspacePath: () => '/workspace',
    flushDurably,
  }).apply
  return { view, apply, flushDurably, context }
}

afterEach(() => vi.clearAllMocks())

describe('useProofApplication', () => {
  it('targets a repeated quote by exact surrounding context and preserves inline marks', async () => {
    const { view, apply, flushDurably } = setup('red blue red')
    await apply(mark('red', { prefix: 'red blue ', suffix: '' }))
    expect(view.state.doc.textContent).toBe('red blue ')
    expect(view.state.doc.firstChild?.firstChild?.marks.map(item => item.type.name)).toContain('strong')
    expect(noteCommands.createProofRecoverySnapshot).toHaveBeenCalledWith('/workspace', 'n1')
    expect(flushDurably).toHaveBeenCalledTimes(2)
    view.destroy()
  })

  it('refuses ambiguous and positional targets before writing', async () => {
    const { view, apply } = setup('red blue red')
    await expect(apply(mark('red'))).rejects.toThrow('proof-quote-not-found')
    await expect(apply(mark('red', { blockId: 'nevo-top-0' }))).rejects.toThrow('proof-quote-not-found')
    expect(noteCommands.createProofRecoverySnapshot).not.toHaveBeenCalled()
    view.destroy()
  })

  it('creates recovery snapshot only after the durable flush succeeds', async () => {
    const { view, apply } = setup('exact')
    // Replace the helper with a failing flush to verify no mutation is dispatched.
    const blocked = useProofApplication({
      getEditorView: () => view,
      getNote: () => ({ id: 'n1' } as NoteDocument),
      getWorkspacePath: () => '/workspace',
      flushDurably: async () => ({ ok: false, error: new Error('disk failed') }),
    }).apply
    await expect(blocked(mark('exact'))).rejects.toThrow('disk failed')
    expect(noteCommands.createProofRecoverySnapshot).not.toHaveBeenCalled()
    expect(view.state.doc.textContent).toBe('exact')
    void apply
    view.destroy()
  })
})
