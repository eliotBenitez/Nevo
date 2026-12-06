import type { BlockNode } from '../../types/note'
import type { PdfCitationPayload } from '../../types/pdf'

export const PDF_LINK_SCHEME = 'nevo-pdf://'
const ASSET_PREFIX = '.nevo/assets/'

export function isPdfAsset(src: string, mime?: string): boolean {
  if (mime?.trim().toLowerCase() === 'application/pdf') return true
  const trimmed = src.trim()
  const withoutHash = trimmed.split('#')[0]?.split('?')[0] ?? ''
  return withoutHash.toLowerCase().endsWith('.pdf')
}

export function extractPdfAssetKey(src: string): string | null {
  const trimmed = src.trim()
  if (!trimmed.startsWith(ASSET_PREFIX)) return null
  const filename = trimmed.slice(ASSET_PREFIX.length)
  if (
    !filename
    || filename === '.'
    || filename === '..'
    || filename.includes('/')
    || filename.includes('\\')
    || filename.includes('..')
    || !filename.toLowerCase().endsWith('.pdf')
  ) {
    return null
  }
  return filename
}

export function pdfAssetSrcFromKey(assetKey: string): string | null {
  const trimmed = assetKey.trim()
  if (
    !trimmed
    || trimmed === '.'
    || trimmed === '..'
    || trimmed.includes('/')
    || trimmed.includes('\\')
    || trimmed.includes('..')
    || !trimmed.toLowerCase().endsWith('.pdf')
  ) {
    return null
  }
  return `${ASSET_PREFIX}${trimmed}`
}

export function buildPdfCitationHref(assetSrc: string, page: number): string {
  const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1
  const key = extractPdfAssetKey(assetSrc)
  const normalizedSrc = key ? `${ASSET_PREFIX}${key}` : assetSrc.trim()
  return `${PDF_LINK_SCHEME}${normalizedSrc}#page=${safePage}`
}

export function parsePdfCitationHref(href: string): { assetSrc: string; page: number } | null {
  const trimmed = href.trim()
  if (!trimmed) return null

  let rawPath = trimmed
  if (rawPath.startsWith(PDF_LINK_SCHEME)) {
    rawPath = rawPath.slice(PDF_LINK_SCHEME.length)
  } else if (!rawPath.startsWith(ASSET_PREFIX)) {
    return null
  }

  const hashIdx = rawPath.indexOf('#')
  const assetPart = hashIdx === -1 ? rawPath : rawPath.slice(0, hashIdx)
  const fragment = hashIdx === -1 ? '' : rawPath.slice(hashIdx + 1)

  const key = extractPdfAssetKey(assetPart)
  if (!key) return null

  let page = 1
  if (fragment) {
    const pageMatch = fragment.match(/(?:^|&)page=(\d+)/i)
    if (pageMatch) {
      const parsed = Number.parseInt(pageMatch[1], 10)
      if (Number.isFinite(parsed) && parsed >= 1) {
        page = parsed
      }
    }
  }

  return {
    assetSrc: `${ASSET_PREFIX}${key}`,
    page,
  }
}

export function formatPdfCitationMarkdown(payload: PdfCitationPayload): string {
  const href = buildPdfCitationHref(payload.assetSrc, payload.page)
  const quoteLines = payload.quote
    .trim()
    .split(/\r?\n/)
    .map(line => `> ${line.trim()}`)
    .filter(line => line !== '>')
  const body = quoteLines.length > 0 ? quoteLines.join('\n') : '> '
  const label = `${payload.filename} (#page=${Math.max(1, Math.floor(payload.page))})`
  const commentPart = payload.comment?.trim() ? `\n\n${payload.comment.trim()}` : ''
  return `${body}\n> — [${label}](${href})${commentPart}`
}

export function buildPdfCitationBlockContent(payload: PdfCitationPayload): BlockNode {
  const safePage = Number.isFinite(payload.page) && payload.page >= 1 ? Math.floor(payload.page) : 1
  const href = buildPdfCitationHref(payload.assetSrc, safePage)
  const quoteText = payload.quote.trim()
  const label = `${payload.filename || extractPdfAssetKey(payload.assetSrc) || 'PDF'} (#page=${safePage})`

  const children: BlockNode[] = []
  if (quoteText) {
    children.push({
      type: 'paragraph',
      content: [{ type: 'text', text: quoteText }],
    })
  }
  if (payload.comment?.trim()) {
    children.push({
      type: 'paragraph',
      content: [{ type: 'text', text: payload.comment.trim() }],
    })
  }
  children.push({
    type: 'paragraph',
    content: [
      { type: 'text', text: '— ' },
      {
        type: 'text',
        text: label,
        marks: [{ type: 'link', attrs: { href, title: label } }],
      },
    ],
  })

  return {
    type: 'blockquote',
    content: children,
  }
}
