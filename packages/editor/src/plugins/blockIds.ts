import { Plugin, type Transaction } from 'prosemirror-state'
import type { Node as PMNode } from 'prosemirror-model'
import { ReplaceStep, type Step } from 'prosemirror-transform'

function isPureInlineOrDeleteStep(step: Step): boolean {
  if (!(step instanceof ReplaceStep)) return false
  const { slice } = step
  if (slice.size === 0) return true
  if (slice.openStart !== 0 || slice.openEnd !== 0) return false
  for (let i = 0; i < slice.content.childCount; i += 1) {
    if (!slice.content.child(i).isInline) return false
  }
  return true
}

function canTransactionDuplicateBlockIds(tr: Transaction): boolean {
  if (!tr.docChanged) return false
  for (const step of tr.steps) {
    if (!isPureInlineOrDeleteStep(step)) return true
  }
  return false
}

/**
 * Generates a fresh stable block id. Mirrors the `crypto.randomUUID`-with-
 * fallback convention already used elsewhere in the codebase (see
 * `draw/drawEngine.ts` `generateDrawId`, `types/databaseBlock.ts`
 * `createDbId`) rather than importing one of those domain-specific
 * generators into editor-core's block-reference foundation.
 */
export function generateBlockId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `blk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function collectAttrDuplicatePositions(
  doc: PMNode,
  attrName: string,
  nodeTypeName?: string,
): Map<string, number[]> {
  const positions = new Map<string, number[]>()
  doc.descendants((node, pos) => {
    if (nodeTypeName && node.type.name !== nodeTypeName) return
    const id = node.attrs[attrName]
    if (typeof id !== 'string' || !id) return
    const existing = positions.get(id)
    if (existing) existing.push(pos)
    else positions.set(id, [pos])
  })
  return positions
}

/**
 * Re-keys duplicate block ids (and `flashcard_block` `cardId`s) introduced by
 * split/paste/duplicate.
 *
 * Ids are meant to be stable AND unique per block (see `commands/blockId.ts`
 * `ensureBlockId`), but a plain ProseMirror transaction copies a node's full
 * `attrs` — including `id` / `cardId` — when it splits or duplicates a
 * referenceable block (e.g. pressing Enter inside a heading that already has an
 * id, or pasting a copy of one elsewhere). Without this pass, two blocks could
 * silently end up pointing at the same reference target or flashcard record.
 *
 * The scan itself only inspects `attrs.id` (present on very few blocks,
 * since ids are assigned lazily — see `schema/blockIdAttr.ts`) and `attrs.cardId`
 * on `flashcard_block`, so this is a no-op for the common case where no block
 * has an id yet. The FIRST occurrence (lowest position) keeps its id; every
 * later occurrence gets a fresh one.
 */
export function createBlockIdRekeyPlugin(): Plugin {
  return new Plugin({
    appendTransaction(transactions, _oldState, newState) {
      if (!transactions.some(canTransactionDuplicateBlockIds)) return null

      const patches = new Map<number, Record<string, unknown>>()
      const collectDuplicates = (attrName: string, nodeTypeName?: string) => {
        const positions = collectAttrDuplicatePositions(newState.doc, attrName, nodeTypeName)
        for (const posList of positions.values()) {
          if (posList.length < 2) continue
          for (const pos of posList.slice(1)) {
            const patch = patches.get(pos) ?? {}
            patch[attrName] = generateBlockId()
            patches.set(pos, patch)
          }
        }
      }

      collectDuplicates('id')
      collectDuplicates('cardId', 'flashcard_block')

      if (!patches.size) return null

      // setNodeMarkup only rewrites markup (type/attrs/marks), never node
      // size, so positions collected from `newState.doc` above stay valid
      // across all calls on the same transaction — no remapping needed.
      const tr = newState.tr
      for (const [pos, patch] of patches) {
        const node = newState.doc.nodeAt(pos)
        if (!node) continue
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...patch })
      }
      return tr
    },
  })
}
