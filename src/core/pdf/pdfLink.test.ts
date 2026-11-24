import { describe, expect, it } from 'vitest'
import {
  buildPdfCitationBlockContent,
  buildPdfCitationHref,
  extractPdfAssetKey,
  formatPdfCitationMarkdown,
  isPdfAsset,
  parsePdfCitationHref,
  pdfAssetSrcFromKey,
} from './pdfLink'

describe('pdfLink', () => {
  it('detects PDF assets by mime or extension', () => {
    expect(isPdfAsset('.nevo/assets/paper.pdf')).toBe(true)
    expect(isPdfAsset('.nevo/assets/paper.PDF')).toBe(true)
    expect(isPdfAsset('.nevo/assets/file', 'application/pdf')).toBe(true)
    expect(isPdfAsset('.nevo/assets/image.png', 'image/png')).toBe(false)
  })

  it('validates asset keys and rejects path traversal', () => {
    expect(extractPdfAssetKey('.nevo/assets/paper-1.pdf')).toBe('paper-1.pdf')
    expect(extractPdfAssetKey('../paper.pdf')).toBeNull()
    expect(extractPdfAssetKey('.nevo/assets/sub/paper.pdf')).toBeNull()
    expect(extractPdfAssetKey('.nevo/assets/note.txt')).toBeNull()
    expect(pdfAssetSrcFromKey('paper-1.pdf')).toBe('.nevo/assets/paper-1.pdf')
    expect(pdfAssetSrcFromKey('../paper.pdf')).toBeNull()
  })

  it('builds and parses #page=N PDF citation hrefs', () => {
    const href = buildPdfCitationHref('.nevo/assets/abc.pdf', 12)
    expect(href).toBe('nevo-pdf://.nevo/assets/abc.pdf#page=12')
    expect(parsePdfCitationHref(href)).toEqual({
      assetSrc: '.nevo/assets/abc.pdf',
      page: 12,
    })
    expect(parsePdfCitationHref('.nevo/assets/abc.pdf#page=7')).toEqual({
      assetSrc: '.nevo/assets/abc.pdf',
      page: 7,
    })
    expect(parsePdfCitationHref('https://example.com/a.pdf#page=2')).toBeNull()
    expect(parsePdfCitationHref('nevo-pdf://../secret.pdf#page=1')).toBeNull()
  })

  it('builds blockquote ProseMirror JSON and markdown with #page=N link', () => {
    const block = buildPdfCitationBlockContent({
      assetSrc: '.nevo/assets/paper.pdf',
      filename: 'Paper.pdf',
      page: 12,
      quote: 'Attention is all you need.',
      comment: 'Core thesis',
    })
    expect(block.type).toBe('blockquote')
    const json = JSON.stringify(block)
    expect(json).toContain('Attention is all you need.')
    expect(json).toContain('Core thesis')
    expect(json).toContain('nevo-pdf://.nevo/assets/paper.pdf#page=12')

    const md = formatPdfCitationMarkdown({
      assetSrc: '.nevo/assets/paper.pdf',
      filename: 'Paper.pdf',
      page: 12,
      quote: 'Attention is all you need.',
    })
    expect(md).toContain('> Attention is all you need.')
    expect(md).toContain('[Paper.pdf (#page=12)](nevo-pdf://.nevo/assets/paper.pdf#page=12)')
  })
})
