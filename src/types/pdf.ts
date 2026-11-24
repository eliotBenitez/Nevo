export type PdfHighlightColor = 'yellow' | 'green' | 'blue' | 'pink' | 'purple'

export interface PdfHighlightRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PdfAnnotation {
  id: string
  page: number
  color: PdfHighlightColor | string
  quote: string
  comment: string
  rects: PdfHighlightRect[]
  createdAt: string
  updatedAt: string
  [extra: string]: unknown
}

export interface PdfAnnotationsDocument {
  version: number
  assetSrc: string
  annotations: PdfAnnotation[]
  [extra: string]: unknown
}

export interface PdfCitationPayload {
  assetSrc: string
  filename: string
  page: number
  quote: string
  comment?: string
}

export interface WorkspacePdfSearchResult {
  id: string
  assetSrc: string
  filename: string
  pageNumber: number
  noteId: string
  noteTitle: string
  snippet: string
  matchText: string
}
