import type { BlockNode } from '@nevo/editor/types/content'
import type { BlockLayoutAnchor } from '../../tauri/commands'
import { DEFAULT_PDF_OPTIONS, type PdfExportOptions } from '../../utils/noteExport/pdfOptions'
import {
  DEFAULT_NOTE_PAGE_LAYOUT,
  type NotePageLayout,
  type PageBreakInfo,
  type PageLayoutMargins,
  type PageLayoutProfile,
} from './types'

export function normalizePageLayout(raw: unknown): NotePageLayout {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_NOTE_PAGE_LAYOUT }
  const obj = raw as Record<string, unknown>
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : false
  const profile: PageLayoutProfile =
    obj.profile === 'academic' || obj.profile === 'brief' || obj.profile === 'gost' || obj.profile === 'tufte'
      ? obj.profile
      : 'academic'
  const margins: PageLayoutMargins =
    obj.margins === 'narrow' || obj.margins === 'normal' || obj.margins === 'wide'
      ? obj.margins
      : 'normal'
  return { enabled, profile, margins }
}

export function arePageLayoutsEqual(
  a: NotePageLayout | undefined,
  b: NotePageLayout | undefined,
): boolean {
  if (a === b) return true
  const na = normalizePageLayout(a)
  const nb = normalizePageLayout(b)
  return na.enabled === nb.enabled && na.profile === nb.profile && na.margins === nb.margins
}

export function pageLayoutToPdfOptions(
  layout: NotePageLayout,
  options: { tocTitle?: string; transcriptLabel?: string } = {},
): PdfExportOptions {
  const base: PdfExportOptions = {
    ...DEFAULT_PDF_OPTIONS,
    paperFormat: 'A4',
    orientation: 'portrait',
    marginPreset: layout.margins,
    pageNumbers: true,
    runningHeader: true,
    tocTitle: options.tocTitle,
    transcriptLabel: options.transcriptLabel,
  }

  switch (layout.profile) {
    case 'brief':
      return {
        ...base,
        fontFamily: 'Geist',
        fontSize: 10.5,
        lineSpacing: 'normal',
        headingNumbers: false,
      }
    case 'gost':
      return {
        ...base,
        fontFamily: 'Times New Roman',
        fontSize: 12,
        lineSpacing: 'relaxed',
        headingNumbers: true,
      }
    case 'tufte':
      return {
        ...base,
        fontFamily: '',
        fontSize: 10.5,
        lineSpacing: 'normal',
        headingNumbers: false,
      }
    case 'academic':
    default:
      return {
        ...base,
        fontFamily: '',
        fontSize: 11,
        lineSpacing: 'normal',
        headingNumbers: true,
      }
  }
}

export interface PageLayoutComputationResult {
  breaksByBlockId: Map<string, PageBreakInfo>
  guardsByBlockId: Map<string, string>
}

export interface MeasuredPageBlock {
  id: string
  type: string
  top: number
  height: number
  gapBefore?: number
  marginTop?: number
  marginBottom?: number
}

/** Paginates whole top-level editor blocks using their rendered heights. */
export function computeMeasuredPageBreaks(
  blocks: MeasuredPageBlock[],
  pageHeight: number,
  bottomInset: number,
  firstPageInset: number,
  nextPageInset: number,
  texts: PageLayoutTexts = DEFAULT_GUARD_TEXTS,
): PageLayoutComputationResult {
  const breaksByBlockId = new Map<string, PageBreakInfo>()
  const guardsByBlockId = new Map<string, string>()
  if (!Number.isFinite(pageHeight) || pageHeight <= 0) return { breaksByBlockId, guardsByBlockId }

  let page = 1
  let y = Math.max(0, firstPageInset)
  for (let index = 0; index < blocks.length;) {
    const block = blocks[index]
    const keepNext = block.type === 'heading' && index + 1 < blocks.length
    const group = keepNext ? blocks.slice(index, index + 2) : [block]
    const last = group[group.length - 1]
    const height = Math.max(0, last.top + last.height - block.top)
    if (index > 0) y += Math.max(0, block.gapBefore ?? 0)
    const pageBottom = pageHeight - bottomInset
    if (index > 0 && y + height > pageBottom) {
      let guardText: string | undefined
      if (keepNext) {
        guardText = texts.headingMovedGuard
        guardsByBlockId.set(block.id, guardText)
      } else if ((block.type === 'table' || block.type === 'draw_block' || block.type === 'image') && index > 0) {
        const fill = Math.round((y / pageHeight) * 100)
        if (fill < 25) {
          guardText = texts.lowFillGuard(fill)
          guardsByBlockId.set(block.id, guardText)
        }
      }
      page += 1
      y = Math.max(0, nextPageInset)
      breaksByBlockId.set(block.id, { blockId: block.id, page, guardText })
    }
    y += height
    index += group.length
  }
  return { breaksByBlockId, guardsByBlockId }
}

export interface PageLayoutTexts {
  headingMovedGuard: string
  lowFillGuard: (percent: number) => string
}

const DEFAULT_GUARD_TEXTS: PageLayoutTexts = {
  headingMovedGuard: 'heading kept with next block',
  lowFillGuard: (percent) => `${percent}% filled`,
}

export function resolveTopBlockId(node: BlockNode, index: number): string {
  const explicit = typeof node.attrs?.id === 'string' ? node.attrs.id.trim() : ''
  return explicit || `nevo-top-${index}`
}

/**
 * Derives per-block page breaks (first anchored block of each page >= 2) and
 * typographic guard hints from Typst `BlockLayoutAnchor`s and top-level blocks.
 */
export function computePageBreakGuides(
  content: BlockNode,
  anchors: BlockLayoutAnchor[],
  texts: PageLayoutTexts = DEFAULT_GUARD_TEXTS,
): PageLayoutComputationResult {
  const breaksByBlockId = new Map<string, PageBreakInfo>()
  const guardsByBlockId = new Map<string, string>()

  const topBlocks = Array.isArray(content.content) ? content.content : []
  const pageByBlockId = new Map<string, { page: number; yPt: number }>()
  const endByBlockId = new Map<string, { page: number; yPt: number }>()
  for (const anchor of anchors) {
    if (anchor.blockId.startsWith('__nevo_end__:')) {
      const blockId = anchor.blockId.slice('__nevo_end__:'.length)
      if (!endByBlockId.has(blockId)) endByBlockId.set(blockId, { page: anchor.page, yPt: anchor.yPt })
      continue
    }
    if (!pageByBlockId.has(anchor.blockId)) {
      pageByBlockId.set(anchor.blockId, { page: anchor.page, yPt: anchor.yPt })
    }
  }

  let currentPage = 1
  let prevBlockId: string | null = null

  topBlocks.forEach((b, index) => {
    const id = resolveTopBlockId(b, index)
    const pos = pageByBlockId.get(id)
    if (!pos) return

    if (pos.page > currentPage) {
      let guardText: string | undefined
      const next = topBlocks[index + 1]
      const nextId = next ? resolveTopBlockId(next, index + 1) : null
      const nextPosition = nextId ? pageByBlockId.get(nextId) : null
      if (b.type === 'heading' && nextPosition?.page === pos.page) {
        guardText = texts.headingMovedGuard
        guardsByBlockId.set(id, guardText)
      } else if ((b.type === 'table' || b.type === 'draw_block') && prevBlockId !== null) {
        const previousEnd = endByBlockId.get(prevBlockId)
        if (previousEnd && previousEnd.page === pos.page - 1) {
          const fillPct = Math.min(100, Math.max(0, Math.round((previousEnd.yPt / 842) * 100)))
          if (fillPct < 25) {
            guardText = texts.lowFillGuard(fillPct)
            guardsByBlockId.set(id, guardText)
          }
        }
      }
      breaksByBlockId.set(id, {
        blockId: id,
        page: pos.page,
        guardText,
      })
      currentPage = pos.page
    }
    prevBlockId = id
  })

  return { breaksByBlockId, guardsByBlockId }
}
