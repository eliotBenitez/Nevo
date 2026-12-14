import { Plugin } from 'prosemirror-state'
import type { EditorState, Transaction } from 'prosemirror-state'
import type { Node as PMNode, NodeType } from 'prosemirror-model'
import type { Slice } from 'prosemirror-model'
import { isPureInlineTextStep } from './stepPredicates'

/** A column counts as empty when it holds nothing but empty textblocks (or nothing). */
function columnIsEmpty(col: PMNode): boolean {
  for (let i = 0; i < col.childCount; i++) {
    const child = col.child(i)
    if (!(child.isTextblock && child.content.size === 0)) return false
  }
  return true
}

/**
 * Cheap pre-check: does this transaction's change even come near a column/column_list?
 * Mirrors the `collectRemovedAssetSrcs` pattern in `useEditorCore.ts` — scan only the
 * (small) changed ranges instead of the whole document, and bail out before the full
 * (pruned) `normalizeColumns` traversal when there is nothing column-related to fix.
 * Deliberately conservative: it flags "touched" for any edit inside a column's subtree,
 * even ones that don't actually empty it, so we never miss a genuine cleanup.
 */
function hasColumnAncestor(doc: PMNode, pos: number, isColumnNode: (node: PMNode) => boolean): boolean {
  const clamped = Math.max(0, Math.min(pos, doc.content.size))
  const $pos = doc.resolve(clamped)
  for (let d = $pos.depth; d >= 0; d--) {
    if (isColumnNode($pos.node(d))) return true
  }
  return false
}

type NormalizeTarget = { from: number; to: number; attrs: PMNode['attrs']; kept: PMNode[] }

function inspectColumnListNode(
  node: PMNode,
  pos: number,
  columnType: NodeType,
  columnListType: NodeType,
  selFrom: number,
  targets: NormalizeTarget[],
  descendIntoColumns: boolean,
): void {
  const shouldKeep = (col: PMNode, start: number, end: number) =>
    col.type === columnType && (!columnIsEmpty(col) || (selFrom > start && selFrom < end))

  const kept: PMNode[] = []
  let changed = false
  let childPos = pos + 1
  node.forEach((col) => {
    const start = childPos
    const end = childPos + col.nodeSize
    childPos = end
    if (shouldKeep(col, start, end)) kept.push(col)
    else changed = true
  })
  if (changed || kept.length < 2) {
    targets.push({ from: pos, to: pos + node.nodeSize, attrs: node.attrs, kept })
  }
  if (descendIntoColumns) {
    // Keep descending: a column can itself contain a nested column_list.
    let nestedPos = pos + 1
    node.forEach((col) => {
      col.descendants((inner, innerOffset) => {
        if (inner.isTextblock || inner.isLeaf) return false
        if (inner.type === columnListType) {
          inspectColumnListNode(inner, nestedPos + 1 + innerOffset, columnType, columnListType, selFrom, targets, false)
        }
        return true
      })
      nestedPos += col.nodeSize
    })
  }
}

function applyNormalizeTargets(state: EditorState, columnListType: NodeType, targets: NormalizeTarget[]): Transaction | null {
  if (!targets.length) return null

  const byFrom = new Map<number, NormalizeTarget>()
  for (const target of targets) {
    if (!byFrom.has(target.from)) byFrom.set(target.from, target)
  }
  const unique = Array.from(byFrom.values())
  // Apply only non-overlapping innermost targets in this pass so outer normalization
  // inspects up-to-date children on ProseMirror's follow-up appendTransaction pass.
  const innermost = unique.filter(
    outer => !unique.some(inner => inner !== outer && inner.from > outer.from && inner.to <= outer.to),
  )
  innermost.sort((a, b) => b.from - a.from)

  const tr = state.tr
  for (const { from, to, attrs, kept } of innermost) {
    const mFrom = tr.mapping.map(from, -1)
    const mTo = tr.mapping.map(to, 1)
    if (kept.length >= 2) tr.replaceWith(mFrom, mTo, columnListType.create(attrs, kept))
    else if (kept.length === 1) tr.replaceWith(mFrom, mTo, kept[0].content)
    else tr.delete(mFrom, mTo)
  }
  return tr.docChanged ? tr : null
}

/**
 * Classifies what a set of doc-changing transactions touched:
 * - `'full'`: structural column changes requiring a full (pruned) doc scan
 * - `Set<number>`: positions (in `newState.doc`) of enclosing `column_list` nodes touched by pure inline edits
 * - `null`: no column/column_list was touched at all
 */
function findColumnNormalizationScope(
  oldState: EditorState,
  changed: Transaction[],
  columnType: NodeType,
  columnListType: NodeType,
): 'full' | Set<number> | null {
  const isColumnNode = (node: PMNode) => node.type === columnType || node.type === columnListType
  const touchedLists = new Set<number>()
  let doc = oldState.doc

  for (let t = 0; t < changed.length; t += 1) {
    const tr = changed[t]
    const mapToNewState = (pos: number, stepIndex: number) => {
      let mapped = tr.mapping.slice(stepIndex).map(pos, -1)
      for (let k = t + 1; k < changed.length; k += 1) {
        mapped = changed[k].mapping.map(mapped, -1)
      }
      return mapped
    }

    let stepDoc = doc
    for (let i = 0; i < tr.steps.length; i += 1) {
      const step = tr.steps[i]
      const after = i + 1 < tr.steps.length ? (tr.docs[i + 1] ?? tr.doc) : tr.doc
      if (isPureInlineTextStep(stepDoc, step)) {
        const from = (step as unknown as { from: number }).from
        const $from = stepDoc.resolve(Math.max(0, Math.min(from, stepDoc.content.size)))
        for (let d = $from.depth; d >= 0; d--) {
          if ($from.node(d).type === columnListType) {
            touchedLists.add(mapToNewState($from.before(d), i))
          }
        }
        stepDoc = after
        continue
      }

      let structuralTouch = false
      step.getMap().forEach((oldStart, oldEnd) => {
        if (structuralTouch) return
        if (hasColumnAncestor(stepDoc, oldStart, isColumnNode)) { structuralTouch = true; return }
        if (oldEnd <= oldStart) return
        stepDoc.nodesBetween(oldStart, oldEnd, (node) => {
          if (structuralTouch) return false
          if (isColumnNode(node)) { structuralTouch = true; return false }
          return true
        })
      })
      if (structuralTouch) return 'full'

      const slice = (step as unknown as { slice?: Slice }).slice
      if (slice) {
        let found = false
        slice.content.descendants((node) => {
          if (found) return false
          if (isColumnNode(node)) { found = true; return false }
          return true
        })
        if (found) return 'full'
      }
      stepDoc = after
    }
    doc = tr.doc
  }

  return touchedLists.size > 0 ? touchedLists : null
}

/** Removes empty columns and unwraps column_lists left with fewer than two columns. */
function normalizeColumns(state: EditorState): Transaction | null {
  const columnType = state.schema.nodes.column
  const columnListType = state.schema.nodes.column_list
  if (!columnType || !columnListType) return null

  const selFrom = state.selection.from
  const targets: NormalizeTarget[] = []
  state.doc.descendants((node, pos) => {
    if (node.isTextblock || node.isLeaf) return false
    if (node.type !== columnListType) return true
    inspectColumnListNode(node, pos, columnType, columnListType, selFrom, targets, false)
    // Keep descending: a column can itself contain a nested column_list.
    return true
  })
  return applyNormalizeTargets(state, columnListType, targets)
}

// Block drag-and-drop itself is driven by pointer events from the block handle (see
// useBlockHandle). This plugin only keeps the document tidy after a drop: collapsing
// empty columns and unwrapping single-column lists.
export function createColumnDropPlugin(): Plugin {
  return new Plugin({
    appendTransaction(transactions, oldState, newState) {
      const changed = transactions.filter((t) => t.docChanged)
      if (!changed.length) return null

      const columnType = newState.schema.nodes.column
      const columnListType = newState.schema.nodes.column_list
      if (!columnType || !columnListType) return null

      const scope = findColumnNormalizationScope(oldState, changed, columnType, columnListType)
      if (!scope) return null
      if (scope === 'full') return normalizeColumns(newState)

      const selFrom = newState.selection.from
      const targets: NormalizeTarget[] = []
      for (const pos of scope) {
        const node = newState.doc.nodeAt(pos)
        if (node && node.type === columnListType) {
          inspectColumnListNode(node, pos, columnType, columnListType, selFrom, targets, false)
        }
      }
      return applyNormalizeTargets(newState, columnListType, targets)
    },
  })
}
