import { describe, expect, it } from 'vitest'
import { extractProofSelection, findProofQuote } from './useProofSelection'
import type { BlockLayoutAnchor } from '../../../tauri/commands'

describe('findProofQuote', () => {
  it('keeps the original source quote and uses intersecting context to locate repeats', () => {
    expect(findProofQuote('First  quote. Second quote.', 'quote', 'First  ', '. Second quote.')).toEqual({
      quote: 'quote',
      prefix: 'First  ',
      suffix: '. Second quote.',
    })
  })

  it('rejects ambiguous repeated text and empty quotes', () => {
    expect(findProofQuote('quote and quote', 'quote', '', '')).toBeNull()
    expect(findProofQuote('quote', '', '', '')).toBeNull()
  })

  it('compares only the context shared with the selected block', () => {
    expect(findProofQuote('Prior sentence. Picked. Next sentence.', 'Picked', 'Prior sentence. ', '. Next sentence.')).toEqual({
      quote: 'Picked',
      prefix: 'Prior sentence. ',
      suffix: '. Next sentence.',
    })
  })

  it('matches the beginning of a long suffix context', () => {
    const text = `Prefix ${'x'.repeat(48)} Picked ${'y'.repeat(48)} Tail`
    const prefix = `${'x'.repeat(48)} `
    const suffix = ` ${'y'.repeat(48)} Tail`
    expect(findProofQuote(text, 'Picked', prefix, suffix)?.quote).toBe('Picked')
  })
})

describe('extractProofSelection', () => {
  it('uses the PDF.js text layer and resolves a unique block with neighboring paragraph context', () => {
    const sheets = document.createElement('div')
    const page = document.createElement('div')
    page.dataset.pdfPage = '1'
    page.getBoundingClientRect = () => ({ width: 600, height: 800 } as DOMRect)
    const layer = document.createElement('div')
    layer.className = 'pdf-page__text-layer'
    const span = document.createElement('span')
    const text = document.createTextNode('First block. Second unique quote after.')
    span.append(text)
    layer.append(span)
    page.append(layer)
    sheets.append(page)
    document.body.append(sheets)

    const start = text.textContent!.indexOf('unique')
    const range = document.createRange()
    range.setStart(text, start)
    range.setEnd(text, start + 'unique'.length)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    const anchors: BlockLayoutAnchor[] = [
      { noteId: 'n1', blockId: 'b1', page: 1, xPt: 0, yPt: 0 },
      { noteId: 'n1', blockId: 'b2', page: 1, xPt: 0, yPt: 20 },
    ]

    expect(extractProofSelection(selection, sheets, anchors, new Map([
      ['b1', 'First block.'],
      ['b2', 'Second unique quote after.'],
    ]))).toEqual({ blockId: 'b2', quote: 'unique', prefix: 'Second ', suffix: ' quote after.' })
    selection.removeAllRanges()
    sheets.remove()
  })
})
