import { describe, expect, it } from 'vitest'
import type { PdfAnnotation, PdfHighlightRect } from '../../types/pdf'
import {
  findOverlappingAnnotations,
  getRectsBoundingBox,
  hitTestAnnotationsAtPoint,
  mergeHighlightRects,
  rectIntersectionArea,
  rectsOverlapMetrics,
  resolveHighlightAction,
} from './pdfHighlightGeometry'

function makeAnnotation(id: string, rects: PdfHighlightRect[], color = 'yellow'): PdfAnnotation {
  return {
    id,
    page: 1,
    color,
    quote: `quote-${id}`,
    comment: '',
    rects,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

describe('pdfHighlightGeometry', () => {
  it('merges overlapping and adjacent same-line rects while keeping separate lines distinct', () => {
    const merged = mergeHighlightRects([
      { x: 0.1, y: 0.2, width: 0.2, height: 0.03 },
      { x: 0.28, y: 0.201, width: 0.15, height: 0.029 },
      { x: 0.432, y: 0.2, width: 0.1, height: 0.03 },
      { x: 0.1, y: 0.26, width: 0.3, height: 0.03 },
      { x: 0, y: 0, width: 0, height: 0.02 },
    ])

    expect(merged).toHaveLength(2)
    expect(merged[0].x).toBeCloseTo(0.1)
    expect(merged[0].width).toBeCloseTo(0.432)
    expect(merged[1]).toEqual({ x: 0.1, y: 0.26, width: 0.3, height: 0.03 })
  })

  it('computes rect intersection area and overlap metrics', () => {
    const a: PdfHighlightRect = { x: 0.1, y: 0.1, width: 0.4, height: 0.1 }
    const b: PdfHighlightRect = { x: 0.3, y: 0.1, width: 0.4, height: 0.1 }
    expect(rectIntersectionArea(a, b)).toBeCloseTo(0.02)

    const metrics = rectsOverlapMetrics([a], [b])
    expect(metrics.overlapArea).toBeCloseTo(0.02)
    expect(metrics.ratioOfA).toBeCloseTo(0.5)
    expect(metrics.ratioOfB).toBeCloseTo(0.5)
  })

  it('finds overlapping annotations sorted by highest overlap ratio', () => {
    const smallOverlap = makeAnnotation('small', [{ x: 0.3, y: 0.2, width: 0.4, height: 0.05 }])
    const fullOverlap = makeAnnotation('full', [{ x: 0.1, y: 0.2, width: 0.3, height: 0.05 }], 'purple')
    const farAway = makeAnnotation('far', [{ x: 0.1, y: 0.8, width: 0.2, height: 0.05 }])

    const matches = findOverlappingAnnotations(
      [smallOverlap, farAway, fullOverlap],
      [{ x: 0.1, y: 0.2, width: 0.3, height: 0.05 }],
    )

    expect(matches.map(m => m.annotation.id)).toEqual(['full', 'small'])
  })

  it('hit-tests annotations at point returning topmost match first', () => {
    const first = makeAnnotation('a1', [{ x: 0.1, y: 0.2, width: 0.4, height: 0.05 }])
    const second = makeAnnotation('a2', [{ x: 0.2, y: 0.2, width: 0.2, height: 0.05 }], 'blue')

    const hits = hitTestAnnotationsAtPoint([first, second], 0.25, 0.22)
    expect(hits.map(h => h.id)).toEqual(['a2', 'a1'])
    expect(hitTestAnnotationsAtPoint([first, second], 0.8, 0.8)).toEqual([])
  })

  it('computes union bounding box for rects', () => {
    expect(getRectsBoundingBox([])).toBeNull()
    const box = getRectsBoundingBox([
      { x: 0.2, y: 0.3, width: 0.3, height: 0.04 },
      { x: 0.1, y: 0.35, width: 0.25, height: 0.04 },
    ])
    expect(box).not.toBeNull()
    expect(box!.x).toBeCloseTo(0.1)
    expect(box!.y).toBeCloseTo(0.3)
    expect(box!.width).toBeCloseTo(0.4)
    expect(box!.height).toBeCloseTo(0.09)
  })

  it('targets only editingAnnotationId without deleting overlapping neighbors', () => {
    const primary = makeAnnotation('a1', [{ x: 0.1, y: 0.2, width: 0.3, height: 0.05 }], 'yellow')
    const neighbor = makeAnnotation('a2', [{ x: 0.15, y: 0.2, width: 0.25, height: 0.05 }], 'blue')
    neighbor.comment = 'Important note'

    expect(
      resolveHighlightAction({
        color: 'green',
        openSidebar: false,
        editingAnnotationId: 'a1',
        quote: primary.quote,
        rects: primary.rects,
        pageAnnotations: [primary, neighbor],
      }),
    ).toEqual({ type: 'recolor', id: 'a1', color: 'green' })

    expect(
      resolveHighlightAction({
        color: 'yellow',
        openSidebar: false,
        editingAnnotationId: 'a1',
        quote: primary.quote,
        rects: primary.rects,
        pageAnnotations: [primary, neighbor],
      }),
    ).toEqual({ type: 'delete', ids: ['a1'] })
  })

  it('preserves comments when drag-replacing superseded annotations', () => {
    const first = makeAnnotation('a1', [{ x: 0.1, y: 0.2, width: 0.15, height: 0.05 }], 'yellow')
    first.comment = 'Keep this comment'
    const second = makeAnnotation('a2', [{ x: 0.25, y: 0.2, width: 0.15, height: 0.05 }], 'blue')

    const action = resolveHighlightAction({
      color: 'pink',
      openSidebar: false,
      editingAnnotationId: null,
      quote: 'combined quote',
      rects: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.05 }],
      pageAnnotations: [first, second],
    })

    expect(action.type).toBe('create')
    if (action.type === 'create') {
      expect(action.color).toBe('pink')
      expect(new Set(action.replaceIds)).toEqual(new Set(['a1', 'a2']))
      expect(action.preservedComment).toBe('Keep this comment')
    }
  })
})
