import type { BlockLayoutAnchor } from '../../tauri/commands'
import type { ProofMark } from '../../core/proof/types'

export function findProofHighlightMatches(text: string, quote: string, prefix?: string, suffix?: string) {
  if (!quote) return []
  const positions: number[] = []
  let from = 0
  while ((from = text.indexOf(quote, from)) !== -1) {
    positions.push(from)
    from += Math.max(1, quote.length)
  }
  const normalize = (value: string) => value.replace(/\s+/g, ' ')
  const normalizedPrefix = normalize(prefix ?? '')
  const normalizedSuffix = normalize(suffix ?? '')
  const contextual = positions.filter(position => {
    const before = normalize(text.slice(0, position))
    const after = normalize(text.slice(position + quote.length))
    return (!normalizedPrefix || before.endsWith(normalizedPrefix))
      && (!normalizedSuffix || after.startsWith(normalizedSuffix))
  })
  if (contextual.length === 1) return contextual
  return positions.length === 1 ? positions : []
}

export function renderProofHighlights(
  root: HTMLElement,
  marks: ProofMark[],
  anchors: BlockLayoutAnchor[],
) {
  const marksByPage = new Map<number, ProofMark[]>()
  for (const mark of marks) {
    const anchor = anchors.find(item => item.blockId === mark.blockId)
    if (!anchor) continue
    marksByPage.set(anchor.page, [...(marksByPage.get(anchor.page) ?? []), mark])
  }
  for (const page of root.querySelectorAll<HTMLElement>('.pdf-page')) {
    const layer = page.querySelector<HTMLElement>('.pdf-page__text-layer')
    const overlay = page.querySelector<HTMLElement>('.pdf-page__highlights')
    if (!layer || !overlay) continue
    overlay.querySelectorAll('.proof-mark-highlight').forEach(el => el.remove())
    const nodes: Text[] = []
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) nodes.push(walker.currentNode as Text)
    const text = nodes.map(node => node.data).join('')
    const offsets: number[] = []
    let length = 0
    for (const node of nodes) {
      offsets.push(length)
      length += node.data.length
    }
    const pageMarks = marksByPage.get(Number(page.dataset.pdfPage)) ?? []
    for (const mark of pageMarks) {
      const positions = findProofHighlightMatches(text, mark.quote, mark.prefix, mark.suffix)
      for (const position of positions) {
        const startIndex = offsets.findIndex((offset, index) => position >= offset && position <= offset + nodes[index].length)
        const endPosition = position + mark.quote.length
        const endIndex = offsets.findIndex((offset, index) => endPosition >= offset && endPosition <= offset + nodes[index].length)
        if (startIndex < 0 || endIndex < 0) continue
        const range = document.createRange()
        range.setStart(nodes[startIndex], position - offsets[startIndex])
        range.setEnd(nodes[endIndex], endPosition - offsets[endIndex])
        for (const rect of range.getClientRects()) {
          const highlight = document.createElement('span')
          highlight.className = `proof-mark-highlight is-${mark.type}${mark.resolved ? ' is-resolved' : ''}`
          highlight.setAttribute('aria-hidden', 'true')
          highlight.style.left = `${rect.left - page.getBoundingClientRect().left}px`
          highlight.style.top = `${rect.top - page.getBoundingClientRect().top}px`
          highlight.style.width = `${rect.width}px`
          highlight.style.height = `${rect.height}px`
          overlay.appendChild(highlight)
        }
      }
    }
  }
}
