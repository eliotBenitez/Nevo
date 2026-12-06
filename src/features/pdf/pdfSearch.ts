export interface PdfTextMatchRange {
  start: number
  end: number
}

export interface PdfSearchMatch {
  page: number
  pageMatchIndex: number
  globalIndex: number
}

export function extractPageSearchText(items: ReadonlyArray<{ str?: string }>): string {
  let result = ''
  for (const item of items) {
    if (item.str) {
      result += item.str
    }
  }
  return result
}

export function findSearchMatchesInText(text: string, query: string): PdfTextMatchRange[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized || !text) return []

  const haystack = text.toLowerCase()
  const matches: PdfTextMatchRange[] = []
  let pos = 0
  while (pos <= haystack.length - normalized.length) {
    const idx = haystack.indexOf(normalized, pos)
    if (idx === -1) break
    matches.push({ start: idx, end: idx + normalized.length })
    pos = idx + normalized.length
  }
  return matches
}

export function clearTextLayerHighlights(container: HTMLElement): void {
  const marks = container.querySelectorAll('mark.pdf-search-highlight')
  if (marks.length === 0) return

  const parents = new Set<Node>()
  for (const mark of marks) {
    const parent = mark.parentNode
    if (!parent) continue
    parent.replaceChild(document.createTextNode(mark.textContent ?? ''), mark)
    parents.add(parent)
  }
  for (const parent of parents) {
    parent.normalize()
  }
}

export function applyTextLayerHighlights(
  container: HTMLElement,
  query: string,
  activeMatchIndex: number | null,
): HTMLElement | null {
  clearTextLayerHighlights(container)
  if (!query.trim()) return null

  const segments: Array<{ node: Text; start: number; end: number }> = []
  let fullText = ''
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  let current = walker.nextNode()
  while (current) {
    const textNode = current as Text
    const len = textNode.length
    if (len > 0) {
      const start = fullText.length
      fullText += textNode.data
      segments.push({ node: textNode, start, end: start + len })
    }
    current = walker.nextNode()
  }

  const matches = findSearchMatchesInText(fullText, query)
  if (matches.length === 0) return null

  for (let mIdx = matches.length - 1; mIdx >= 0; mIdx -= 1) {
    const match = matches[mIdx]!
    const overlapping = segments.filter(seg => seg.end > match.start && seg.start < match.end)
    for (let sIdx = overlapping.length - 1; sIdx >= 0; sIdx -= 1) {
      const seg = overlapping[sIdx]!
      const parent = seg.node.parentNode
      if (!parent) continue

      const localStart = Math.max(0, match.start - seg.start)
      const localEnd = Math.min(seg.node.length, match.end - seg.start)
      if (localEnd <= localStart) continue

      if (localEnd < seg.node.length) {
        seg.node.splitText(localEnd)
      }
      const targetNode = localStart > 0 ? seg.node.splitText(localStart) : seg.node

      const mark = document.createElement('mark')
      mark.className = mIdx === activeMatchIndex
        ? 'pdf-search-highlight is-active'
        : 'pdf-search-highlight'
      mark.dataset.searchMatchIndex = String(mIdx)
      parent.replaceChild(mark, targetNode)
      mark.appendChild(targetNode)
    }
  }

  return container.querySelector<HTMLElement>('mark.pdf-search-highlight.is-active')
}
