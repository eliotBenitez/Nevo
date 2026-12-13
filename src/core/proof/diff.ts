import type { BlockNode } from '@nevo/editor/types/content'
import type { ProofWordDiffPart } from './types'

export function createProofMarkId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `pm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** Word-level LCS diff between `oldText` and `newText`. */
export function diffWords(oldText: string, newText: string): ProofWordDiffPart[] {
  const a = oldText.split(/\s+/).filter(Boolean)
  const b = newText.split(/\s+/).filter(Boolean)
  const m = a.length
  const n = b.length
  // Keep the quadratic LCS table bounded for unusually large note blocks.
  if (m * n > 250_000) {
    return [
      ...(oldText ? [{ kind: 'del' as const, text: oldText }] : []),
      ...(newText ? [{ kind: 'add' as const, text: newText }] : []),
    ]
  }
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }

  const out: ProofWordDiffPart[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i] })
      i += 1
      j += 1
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: 'del', text: a[i] })
      i += 1
    } else {
      out.push({ kind: 'add', text: b[j] })
      j += 1
    }
  }
  while (i < m) {
    out.push({ kind: 'del', text: a[i] })
    i += 1
  }
  while (j < n) {
    out.push({ kind: 'add', text: b[j] })
    j += 1
  }
  return out
}

const INLINE_NODE_TYPES = new Set(['text', 'hard_break', 'math_inline', 'date_mention'])

export function extractNodePlainText(node: BlockNode): string {
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'hard_break') return ' '
  if (!Array.isArray(node.content) || node.content.length === 0) return ''
  const isInlineContainer = node.content.every(c => INLINE_NODE_TYPES.has(c.type))
  return node.content.map(extractNodePlainText).filter(Boolean).join(isInlineContainer ? '' : ' ')
}

/** Collects plain text for every top-level block (falling back to `nevo-top-{i}`) and nested blocks carrying `attrs.id`. */
export function extractBlockTextMap(content: BlockNode): Map<string, string> {
  const map = new Map<string, string>()
  function walkNested(node: BlockNode) {
    const id = typeof node.attrs?.id === 'string' ? node.attrs.id.trim() : ''
    if (id && !map.has(id)) {
      map.set(id, extractNodePlainText(node))
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) walkNested(child)
    }
  }
  const topBlocks = Array.isArray(content.content) ? content.content : []
  topBlocks.forEach((child, index) => {
    const explicit = typeof child.attrs?.id === 'string' ? child.attrs.id.trim() : ''
    const id = explicit || `nevo-top-${index}`
    map.set(id, extractNodePlainText(child))
    if (Array.isArray(child.content)) {
      for (const grandChild of child.content) walkNested(grandChild)
    }
  })
  return map
}

/** Stacks margin cards vertically with at least `minGap` px between consecutive cards. */
export function layoutMarginCards(
  items: Array<{ id: string; rawTop: number; height: number }>,
  minGap = 8,
): Map<string, number> {
  const sorted = [...items].sort((a, b) => a.rawTop - b.rawTop)
  const result = new Map<string, number>()
  let nextMinTop = 0
  for (const item of sorted) {
    const top = Math.max(nextMinTop, Math.max(0, item.rawTop))
    result.set(item.id, top)
    nextMinTop = top + Math.max(0, item.height) + minGap
  }
  return result
}
