import { describe, expect, it } from 'vitest'
import type { BlockNode } from '@nevo/editor/types/content'
import {
  arePageLayoutsEqual,
  computePageBreakGuides,
  computeMeasuredPageBreaks,
  normalizePageLayout,
  pageLayoutToPdfOptions,
} from '../pageLayoutMapping'

describe('pageLayout core', () => {
  it('normalizes malformed inputs and compares layouts', () => {
    expect(normalizePageLayout(undefined)).toEqual({
      enabled: false,
      profile: 'academic',
      margins: 'normal',
    })
    expect(normalizePageLayout({ enabled: true, profile: 'tufte', margins: 'wide' })).toEqual({
      enabled: true,
      profile: 'tufte',
      margins: 'wide',
    })
    expect(normalizePageLayout({ enabled: true, profile: 'unknown', margins: 'bad' })).toEqual({
      enabled: true,
      profile: 'academic',
      margins: 'normal',
    })
    expect(arePageLayoutsEqual(undefined, { enabled: false, profile: 'academic', margins: 'normal' })).toBe(true)
    expect(arePageLayoutsEqual({ enabled: true, profile: 'brief', margins: 'normal' }, undefined)).toBe(false)
  })

  it('maps profiles to PdfExportOptions', () => {
    const gost = pageLayoutToPdfOptions({ enabled: true, profile: 'gost', margins: 'wide' })
    expect(gost.paperFormat).toBe('A4')
    expect(gost.marginPreset).toBe('wide')
    expect(gost.lineSpacing).toBe('relaxed')
    expect(gost.headingNumbers).toBe(true)
    expect(gost.pageNumbers).toBe(true)
    expect(gost.runningHeader).toBe(true)

    const brief = pageLayoutToPdfOptions({ enabled: true, profile: 'brief', margins: 'narrow' })
    expect(brief.fontFamily).toBe('Geist')
    expect(brief.headingNumbers).toBe(false)
  })

  it('paginates by rendered heights and keeps headings with the following block', () => {
    const result = computeMeasuredPageBreaks([
      { id: 'intro', type: 'paragraph', top: 80, height: 45 },
      { id: 'heading', type: 'heading', top: 125, height: 35 },
      { id: 'body', type: 'paragraph', top: 160, height: 30 },
      { id: 'table', type: 'table', top: 385, height: 90, gapBefore: 195 },
    ], 200, 20, 80, 52)

    expect(result.breaksByBlockId.get('heading')).toEqual({
      blockId: 'heading',
      page: 2,
      guardText: 'heading kept with next block',
    })
    expect(result.breaksByBlockId.get('table')?.page).toBe(3)
    expect(result.guardsByBlockId.get('heading')).toBe('heading kept with next block')
  })

  it('assigns unique sequential page numbers for a long measured document', () => {
    const blocks = Array.from({ length: 90 }, (_, index) => ({
      id: `block-${index}`,
      type: 'paragraph',
      top: index * 110,
      height: 100,
      gapBefore: index ? 10 : 0,
    }))
    const { breaksByBlockId } = computeMeasuredPageBreaks(blocks, 500, 35, 80, 48)
    const pages = [...breaksByBlockId.values()].map(item => item.page)

    expect(new Set(pages).size).toBe(pages.length)
    expect(pages).toEqual(Array.from({ length: pages.length }, (_, index) => index + 2))
  })

  it('computes page breaks and heading keep-with-next guards from anchors', () => {
    const doc: BlockNode = {
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { id: 'b1' }, content: [{ type: 'text', text: 'Intro' }] },
        { type: 'heading', attrs: { id: 'b2', level: 2 }, content: [{ type: 'text', text: 'Section 2' }] },
        { type: 'paragraph', attrs: { id: 'b3' }, content: [{ type: 'text', text: 'Body' }] },
      ],
    }

    const { breaksByBlockId, guardsByBlockId } = computePageBreakGuides(doc, [
      { noteId: 'n1', blockId: 'b1', page: 1, xPt: 40, yPt: 600 },
      { noteId: 'n1', blockId: '__nevo_end__:b1', page: 1, xPt: 40, yPt: 700 },
      { noteId: 'n1', blockId: 'b2', page: 2, xPt: 40, yPt: 70 },
      { noteId: 'n1', blockId: 'b3', page: 2, xPt: 40, yPt: 110 },
    ])

    expect(breaksByBlockId.size).toBe(1)
    expect(breaksByBlockId.get('b2')).toEqual({
      blockId: 'b2',
      page: 2,
      guardText: 'heading kept with next block',
    })
    expect(guardsByBlockId.get('b2')).toBe('heading kept with next block')
  })

  it('uses end markers to detect a genuinely low-filled page before a page break', () => {
    const doc: BlockNode = {
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { id: 'a' }, content: [{ type: 'text', text: 'Short page' }] },
        { type: 'table', attrs: { id: 'b' }, content: [] },
      ],
    }
    const { breaksByBlockId } = computePageBreakGuides(doc, [
      { noteId: 'n1', blockId: 'a', page: 1, xPt: 40, yPt: 80 },
      { noteId: 'n1', blockId: '__nevo_end__:a', page: 1, xPt: 40, yPt: 100 },
      { noteId: 'n1', blockId: 'b', page: 2, xPt: 40, yPt: 70 },
    ])
    expect(breaksByBlockId.get('b')?.guardText).toBe('12% filled')
  })

  it('does not show a low-fill guard before breakable text blocks', () => {
    const doc: BlockNode = {
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { id: 'a' }, content: [{ type: 'text', text: 'Short page' }] },
        { type: 'paragraph', attrs: { id: 'b' }, content: [{ type: 'text', text: 'Next page' }] },
      ],
    }
    const { breaksByBlockId } = computePageBreakGuides(doc, [
      { noteId: 'n1', blockId: 'a', page: 1, xPt: 40, yPt: 80 },
      { noteId: 'n1', blockId: '__nevo_end__:a', page: 1, xPt: 40, yPt: 100 },
      { noteId: 'n1', blockId: 'b', page: 2, xPt: 40, yPt: 70 },
    ])
    expect(breaksByBlockId.get('b')?.guardText).toBeUndefined()
  })

  it('computes breaks for top-level blocks without explicit attrs.id using nevo-top-{index}', () => {
    const doc: BlockNode = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Intro' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Page 2 start' }] },
      ],
    }

    const { breaksByBlockId } = computePageBreakGuides(doc, [
      { noteId: 'n1', blockId: 'nevo-top-0', page: 1, xPt: 40, yPt: 600 },
      { noteId: 'n1', blockId: 'nevo-top-1', page: 2, xPt: 40, yPt: 70 },
    ])

    expect(breaksByBlockId.get('nevo-top-1')).toEqual({
      blockId: 'nevo-top-1',
      page: 2,
      guardText: undefined,
    })
  })
})
