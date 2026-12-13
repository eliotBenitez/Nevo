import type { BlockLayoutAnchor } from '../../../tauri/commands'

function normalized(text: string) {
  return text.replace(/\s+/g, ' ').trim()
}

function contextMatches(actual: string, context: string, side: 'prefix' | 'suffix') {
  const left = side === 'prefix' ? normalized(actual).slice(-32) : normalized(actual).slice(0, 32)
  const right = side === 'prefix' ? normalized(context).slice(-32) : normalized(context).slice(0, 32)
  const size = Math.min(left.length, right.length)
  if (!size) return true
  return side === 'prefix' ? left.slice(-size) === right.slice(-size) : left.slice(0, size) === right.slice(0, size)
}

export function findProofQuote(text: string, quote: string, prefix: string, suffix: string) {
  if (!quote) return null
  const matches: number[] = []
  for (let at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1)) {
    if (
      contextMatches(text.slice(0, at), prefix, 'prefix')
      && contextMatches(text.slice(at + quote.length), suffix, 'suffix')
    ) matches.push(at)
  }
  if (matches.length !== 1) return null
  const start = matches[0]!
  return {
    quote,
    prefix: text.slice(Math.max(0, start - 32), start) || undefined,
    suffix: text.slice(start + quote.length, start + quote.length + 32) || undefined,
  }
}

export function extractProofSelection(
  selection: Selection | null,
  sheets: HTMLElement | null,
  anchors: BlockLayoutAnchor[],
  blockTexts: Map<string, string>,
) {
  if (!selection || selection.isCollapsed || !selection.toString().trim() || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  const anchorNode = range.commonAncestorContainer
  const page = (anchorNode instanceof Element ? anchorNode : anchorNode.parentElement)?.closest<HTMLElement>('[data-pdf-page]')
  if (!page || !sheets?.contains(page)) return null
  const pageNumber = Number(page.dataset.pdfPage)
  const pageRect = page.getBoundingClientRect()
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageRect.width <= 0) return null
  const layer = page.querySelector<HTMLElement>('.pdf-page__text-layer')
  if (!layer || !layer.contains(range.startContainer) || !layer.contains(range.endContainer)) return null

  const before = range.cloneRange()
  before.selectNodeContents(layer)
  before.setEnd(range.startContainer, range.startOffset)
  const after = range.cloneRange()
  after.selectNodeContents(layer)
  after.setStart(range.endContainer, range.endOffset)
  const selectedPrefix = normalized(before.toString())
  const selectedSuffix = normalized(after.toString())
  const selectedQuote = range.toString().trim()
  if (!selectedQuote) return null
  const hits: Array<{ blockId: string; quote: string; prefix?: string; suffix?: string }> = []

  for (const anchor of anchors) {
    if (anchor.page !== pageNumber) continue
    const text = blockTexts.get(anchor.blockId) ?? ''
    const match = findProofQuote(text, selectedQuote, selectedPrefix, selectedSuffix)
    if (match) hits.push({ blockId: anchor.blockId, ...match })
  }
  return hits.length === 1 ? hits[0]! : null
}
