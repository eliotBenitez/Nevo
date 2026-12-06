import type { PdfAnnotation, PdfHighlightColor, PdfHighlightRect } from '../../types/pdf'

export type HighlightAction =
  | { type: 'noop' }
  | { type: 'focus'; id: string }
  | { type: 'delete'; ids: string[] }
  | { type: 'recolor'; id: string; color: PdfHighlightColor }
  | { type: 'create'; color: PdfHighlightColor; replaceIds: string[]; preservedComment?: string }

export interface ResolveHighlightInput {
  color: PdfHighlightColor
  openSidebar: boolean
  editingAnnotationId: string | null
  quote: string
  rects: PdfHighlightRect[]
  pageAnnotations: PdfAnnotation[]
}

/**
 * Pure policy resolver for clicking a highlight color or commenting on an
 * existing highlight / drag-selection. When editing a clicked highlight, only
 * that single annotation is targeted (leaving overlapping neighbors intact).
 * When drag-selecting over existing highlights, only superseded ones
 * (`ratioOfAnnotation >= 0.5`) are replaced and any non-empty comments are
 * preserved.
 */
export function resolveHighlightAction(input: ResolveHighlightInput): HighlightAction {
  const { color, openSidebar, editingAnnotationId, quote, rects, pageAnnotations } = input

  if (editingAnnotationId) {
    const existing = pageAnnotations.find(a => a.id === editingAnnotationId)
    if (existing) {
      if (openSidebar) {
        return { type: 'focus', id: existing.id }
      }
      if (existing.color === color) {
        return { type: 'delete', ids: [existing.id] }
      }
      return { type: 'recolor', id: existing.id, color }
    }
  }

  if (!quote) return { type: 'noop' }

  const overlaps = findOverlappingAnnotations(pageAnnotations, rects)
  if (overlaps.length > 0) {
    if (openSidebar) {
      if (overlaps[0].ratioOfSelection >= 0.5 && overlaps[0].ratioOfAnnotation >= 0.5) {
        return { type: 'focus', id: overlaps[0].annotation.id }
      }
    } else {
      const significantOverlaps = overlaps.filter(o => o.ratioOfSelection >= 0.5)
      const targetsForColor = significantOverlaps.length > 0 ? significantOverlaps : overlaps
      if (targetsForColor.length > 0 && targetsForColor.every(o => o.annotation.color === color)) {
        const superseded = targetsForColor.filter(o => o.ratioOfAnnotation >= 0.5)
        const deleteTargets = superseded.length > 0 ? superseded : targetsForColor
        return { type: 'delete', ids: deleteTargets.map(o => o.annotation.id) }
      }
      if (overlaps.length === 1 && overlaps[0].ratioOfSelection >= 0.5 && overlaps[0].ratioOfAnnotation >= 0.5) {
        return { type: 'recolor', id: overlaps[0].annotation.id, color }
      }
    }
  }

  const superseded = overlaps
    .filter(o => o.ratioOfAnnotation >= 0.5)
    .map(o => o.annotation)
  const replaceIds = superseded.map(a => a.id)
  const preservedComment = superseded
    .map(a => a.comment.trim())
    .filter(Boolean)
    .join('\n\n')

  return {
    type: 'create',
    color,
    replaceIds,
    ...(preservedComment ? { preservedComment } : {}),
  }
}

export interface HighlightOverlapMatch {
  annotation: PdfAnnotation
  ratioOfSelection: number
  ratioOfAnnotation: number
}

function rectArea(rect: PdfHighlightRect): number {
  return Math.max(0, rect.width) * Math.max(0, rect.height)
}

function unionRect(a: PdfHighlightRect, b: PdfHighlightRect): PdfHighlightRect {
  const left = Math.min(a.x, b.x)
  const top = Math.min(a.y, b.y)
  const right = Math.max(a.x + a.width, b.x + b.width)
  const bottom = Math.max(a.y + a.height, b.y + b.height)
  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  }
}

function canMergeSameLine(a: PdfHighlightRect, b: PdfHighlightRect): boolean {
  const minHeight = Math.min(a.height, b.height)
  if (minHeight <= 0) return false
  const verticalOverlap = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  if (verticalOverlap < 0.6 * minHeight) return false

  const horizontalGap = Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width)
  return horizontalGap <= 0.004
}

/**
 * Merges overlapping or adjacent same-line normalized highlight rects to prevent
 * alpha stacking across fragmented pdf.js text-layer spans.
 */
export function mergeHighlightRects(rects: PdfHighlightRect[]): PdfHighlightRect[] {
  let current = rects
    .filter(r => r.width > 0 && r.height > 0)
    .map(r => ({ ...r }))
    .sort((a, b) => a.y - b.y || a.x - b.x)

  let mergedAny = true
  while (mergedAny) {
    mergedAny = false
    const next: PdfHighlightRect[] = []
    for (const rect of current) {
      let didMerge = false
      for (let i = 0; i < next.length; i += 1) {
        if (canMergeSameLine(next[i], rect)) {
          next[i] = unionRect(next[i], rect)
          didMerge = true
          mergedAny = true
          break
        }
      }
      if (!didMerge) {
        next.push(rect)
      }
    }
    current = next.sort((a, b) => a.y - b.y || a.x - b.x)
  }

  return current
}

export function rectIntersectionArea(a: PdfHighlightRect, b: PdfHighlightRect): number {
  const overlapWidth = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  if (overlapWidth <= 0) return 0
  const overlapHeight = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  if (overlapHeight <= 0) return 0
  return overlapWidth * overlapHeight
}

export function rectsOverlapMetrics(
  aRects: PdfHighlightRect[],
  bRects: PdfHighlightRect[],
): { overlapArea: number; ratioOfA: number; ratioOfB: number } {
  const cleanA = mergeHighlightRects(aRects)
  const cleanB = mergeHighlightRects(bRects)
  const areaA = cleanA.reduce((sum, r) => sum + rectArea(r), 0)
  const areaB = cleanB.reduce((sum, r) => sum + rectArea(r), 0)
  if (areaA <= 0 || areaB <= 0) {
    return { overlapArea: 0, ratioOfA: 0, ratioOfB: 0 }
  }

  let rawOverlap = 0
  for (const rectA of cleanA) {
    for (const rectB of cleanB) {
      rawOverlap += rectIntersectionArea(rectA, rectB)
    }
  }
  const overlapArea = Math.min(rawOverlap, areaA, areaB)
  return {
    overlapArea,
    ratioOfA: overlapArea / areaA,
    ratioOfB: overlapArea / areaB,
  }
}

export function findOverlappingAnnotations(
  pageAnnotations: PdfAnnotation[],
  selectionRects: PdfHighlightRect[],
  minRatio = 0.25,
): HighlightOverlapMatch[] {
  const matches: HighlightOverlapMatch[] = []
  for (const annotation of pageAnnotations) {
    const { ratioOfA, ratioOfB } = rectsOverlapMetrics(selectionRects, annotation.rects)
    if (ratioOfA >= minRatio || ratioOfB >= minRatio) {
      matches.push({
        annotation,
        ratioOfSelection: ratioOfA,
        ratioOfAnnotation: ratioOfB,
      })
    }
  }
  return matches.sort(
    (a, b) =>
      Math.max(b.ratioOfSelection, b.ratioOfAnnotation) -
      Math.max(a.ratioOfSelection, a.ratioOfAnnotation),
  )
}

export function hitTestAnnotationsAtPoint(
  pageAnnotations: PdfAnnotation[],
  relX: number,
  relY: number,
  padding = 0.002,
): PdfAnnotation[] {
  const hits: PdfAnnotation[] = []
  for (let i = pageAnnotations.length - 1; i >= 0; i -= 1) {
    const ann = pageAnnotations[i]
    const matched = ann.rects.some(
      r =>
        r.width > 0 &&
        r.height > 0 &&
        relX >= r.x - padding &&
        relX <= r.x + r.width + padding &&
        relY >= r.y - padding &&
        relY <= r.y + r.height + padding,
    )
    if (matched) {
      hits.push(ann)
    }
  }
  return hits
}

export function getRectsBoundingBox(rects: PdfHighlightRect[]): PdfHighlightRect | null {
  const valid = rects.filter(r => r.width > 0 && r.height > 0)
  if (valid.length === 0) return null
  let box = { ...valid[0] }
  for (let i = 1; i < valid.length; i += 1) {
    box = unionRect(box, valid[i])
  }
  return box
}
