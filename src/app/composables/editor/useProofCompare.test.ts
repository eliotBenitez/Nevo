import { effectScope } from 'vue'
import { describe, expect, it } from 'vitest'
import { useProofCompare } from './useProofCompare'
import type { NoteDocument } from '../../../types/note'

const snapshotNote = (text: string) => ({
  id: 'n1',
  content: { type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'b1' }, content: [{ type: 'text', text }] }] },
}) as unknown as NoteDocument

describe('useProofCompare', () => {
  it('ignores a slower result after a newer snapshot was selected', async () => {
    let finishOld!: (note: NoteDocument) => void
    const scope = effectScope()
    const state = scope.run(() => useProofCompare({
      getNoteId: () => 'n1',
      listSnapshots: async () => [{ id: 'old' }, { id: 'new' }],
      loadSnapshot: id => id === 'old'
        ? new Promise(resolve => { finishOld = resolve })
        : Promise.resolve(snapshotNote('new text')),
      prepare: async () => [{ noteId: 'n1', blockId: 'b1', page: 2, xPt: 0, yPt: 0 }],
    }))!

    const oldRequest = state.load('old')
    await Promise.resolve()
    expect(await state.load('new')).toBe(true)
    finishOld(snapshotNote('old text'))
    expect(await oldRequest).toBe(false)
    expect(state.selectedSnapshotId.value).toBe('new')
    expect(state.blocks.value.get('b1')).toBe('new text')
    expect(state.pagesByBlock.value.get('b1')).toBe(2)
    scope.stop()
  })
})
