import type { Node as PMNode } from 'prosemirror-model'
import type { Transaction } from 'prosemirror-state'
import { ReplaceStep, type Step } from 'prosemirror-transform'

/**
 * Returns true when `step` is a pure inline edit inside a single textblock
 * (no block boundaries crossed, no block nodes inserted/deleted).
 */
export function isPureInlineTextStep(beforeDoc: PMNode, step: Step): boolean {
  if (!(step instanceof ReplaceStep)) return false
  if (step.slice.openStart !== 0 || step.slice.openEnd !== 0) return false
  const $from = beforeDoc.resolve(step.from)
  const $to = beforeDoc.resolve(step.to)
  if (!$from.sameParent($to) || !$from.parent.isTextblock) return false
  const content = step.slice.content
  for (let i = 0; i < content.childCount; i += 1) {
    if (!content.child(i).isInline) return false
  }
  return true
}

export function isPureInlineTextTransaction(tr: Transaction): boolean {
  if (tr.steps.length === 0) return false
  let before = tr.before
  for (let i = 0; i < tr.steps.length; i += 1) {
    const step = tr.steps[i]
    if (!isPureInlineTextStep(before, step)) return false
    if (i + 1 < tr.steps.length) {
      before = tr.docs[i + 1] ?? tr.doc
    }
  }
  return true
}
