import { onScopeDispose, ref, shallowRef } from 'vue'
import { extractBlockTextMap } from '../../../core/proof'
import type { BlockLayoutAnchor } from '../../../tauri/commands'
import type { NoteDocument } from '../../../types/note'

export interface ProofSnapshotRef { id: string; createdAt?: string; updatedAt?: string }

export function useProofCompare(options: {
  getNoteId: () => string
  listSnapshots: () => Promise<ProofSnapshotRef[]>
  loadSnapshot: (snapshotId: string) => Promise<NoteDocument>
  prepare: (note: NoteDocument) => Promise<BlockLayoutAnchor[]>
}) {
  const snapshots = shallowRef<ProofSnapshotRef[]>([])
  const selectedSnapshotId = ref<string | null>(null)
  const blocks = shallowRef<Map<string, string>>(new Map())
  const pagesByBlock = shallowRef<Map<string, number>>(new Map())
  let generation = 0

  async function load(snapshotId = selectedSnapshotId.value) {
    const request = ++generation
    const noteId = options.getNoteId()
    const list = await options.listSnapshots()
    if (request !== generation || options.getNoteId() !== noteId) return false
    snapshots.value = list
    if (!list.length) return false
    const chosen = list.find(snapshot => snapshot.id === snapshotId) ?? list[0]!
    const note = await options.loadSnapshot(chosen.id)
    if (request !== generation || options.getNoteId() !== noteId) return false
    const anchors = await options.prepare(note)
    if (request !== generation || options.getNoteId() !== noteId) return false
    const pages = new Map<string, number>()
    for (const anchor of anchors) if (!pages.has(anchor.blockId)) pages.set(anchor.blockId, anchor.page)
    selectedSnapshotId.value = chosen.id
    blocks.value = extractBlockTextMap(note.content)
    pagesByBlock.value = pages
    return true
  }

  function invalidate() { generation += 1 }
  onScopeDispose(invalidate)
  return { snapshots, selectedSnapshotId, blocks, pagesByBlock, load, invalidate }
}
