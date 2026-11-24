import { describe, expect, it } from 'vitest'
import {
  CANVAS_SNAPSHOT_VERSION,
  MINIMAP_INNER_HEIGHT,
  MINIMAP_INNER_WIDTH,
  MINIMAP_PADDING,
  computeMinimapLayout,
  computeMinimapTransform,
  createDefaultCanvasFrame,
  prepareMinimapScene,
  type CanvasSnapshotV1,
} from '..'

function makeSnapshot(overrides: Partial<CanvasSnapshotV1> = {}): CanvasSnapshotV1 {
  return {
    version: CANVAS_SNAPSHOT_VERSION,
    frame: createDefaultCanvasFrame(),
    elements: {},
    connectors: {},
    order: [],
    ...overrides,
  }
}

describe('computeMinimapLayout', () => {
  it('keeps both the document frame and viewport inside padded bounds when the card is centered with negative camera coordinates', () => {
    const frame = { x: 0, y: 0, width: 900, height: 1200 }
    // Viewport 1400x900 centered horizontally on the 900px card => camera.x = -250
    const camera = { x: -250, y: -80, zoom: 1 }
    const layout = computeMinimapLayout({
      snapshot: makeSnapshot(),
      effectiveFrame: frame,
      camera,
      viewportWidth: 1400,
      viewportHeight: 900,
    })

    expect(layout.viewport.x).toBeGreaterThanOrEqual(MINIMAP_PADDING)
    expect(layout.viewport.y).toBeGreaterThanOrEqual(MINIMAP_PADDING)
    expect(layout.viewport.x + layout.viewport.width).toBeLessThanOrEqual(MINIMAP_INNER_WIDTH - MINIMAP_PADDING + 1e-6)
    expect(layout.viewport.y + layout.viewport.height).toBeLessThanOrEqual(MINIMAP_INNER_HEIGHT - MINIMAP_PADDING + 1e-6)

    expect(layout.frame.x).toBeGreaterThan(layout.viewport.x)
    expect(layout.frame.x + layout.frame.width).toBeLessThan(layout.viewport.x + layout.viewport.width)

    // Frame should be horizontally centered inside the viewport indicator
    const leftMargin = layout.frame.x - layout.viewport.x
    const rightMargin = (layout.viewport.x + layout.viewport.width) - (layout.frame.x + layout.frame.width)
    expect(leftMargin).toBeCloseTo(rightMargin, 4)
  })

  it('keeps both distant content and viewport within minimap bounds when panned far away', () => {
    const layout = computeMinimapLayout({
      snapshot: makeSnapshot(),
      effectiveFrame: { x: 0, y: 0, width: 900, height: 1200 },
      camera: { x: 4200, y: -1800, zoom: 1 },
      viewportWidth: 1200,
      viewportHeight: 800,
    })

    for (const rect of [layout.frame, layout.viewport]) {
      expect(rect.x).toBeGreaterThanOrEqual(MINIMAP_PADDING - 2)
      expect(rect.y).toBeGreaterThanOrEqual(MINIMAP_PADDING - 2)
      expect(rect.x + rect.width).toBeLessThanOrEqual(MINIMAP_INNER_WIDTH - MINIMAP_PADDING + 2)
      expect(rect.y + rect.height).toBeLessThanOrEqual(MINIMAP_INNER_HEIGHT - MINIMAP_PADDING + 2)
    }
    expect(layout.viewport.x).toBeGreaterThan(layout.frame.x + layout.frame.width)
    expect(layout.viewport.y).toBeLessThan(layout.frame.y)
  })

  it('projects elements sorted by zIndex, resolves colors, and applies live element and connector drafts', () => {
    const snapshot = makeSnapshot({
      elements: {
        top: {
          id: 'top',
          kind: 'shape',
          shape: 'ellipse',
          x: 1100,
          y: 100,
          width: 200,
          height: 120,
          zIndex: 5,
          rotation: 15,
          style: {
            fill: '#3b82f6',
            stroke: '#1d4ed8',
            opacity: 0.8,
          },
        },
        bottom: {
          id: 'bottom',
          kind: 'frame',
          title: 'Slide',
          presentationOrder: 1,
          x: 1000,
          y: 300,
          width: 400,
          height: 300,
          zIndex: 1,
        },
      },
      connectors: {
        c1: {
          id: 'c1',
          from: { x: 900, y: 200 },
          to: { x: 1100, y: 160 },
          routing: 'straight',
          zIndex: 2,
          color: '#ef4444',
        },
      },
    })

    const layout = computeMinimapLayout({
      snapshot,
      effectiveFrame: { x: 0, y: 0, width: 900, height: 1200 },
      camera: { x: -100, y: -100, zoom: 1 },
      viewportWidth: 1200,
      viewportHeight: 800,
      drafts: {
        top: { x: 1500 },
      },
      connectorDrafts: {
        c1: { to: { x: 1500, y: 160 } },
      },
    })

    expect(layout.elements.map(item => item.id)).toEqual(['bottom', 'top'])
    expect(layout.elements[0].dashed).toBe(true)
    expect(layout.elements[0].fill).toBe('none')
    expect(layout.elements[1].shape).toBe('ellipse')
    expect(layout.elements[1].rotation).toBe(15)
    expect(layout.elements[1].fill).toBe('#3b82f6')
    expect(layout.elements[1].stroke).toBe('#1d4ed8')
    expect(layout.elements[1].opacity).toBe(0.8)
    expect(layout.elements[1].x).toBeGreaterThan(layout.elements[0].x)
    expect(layout.connectors).toHaveLength(1)
    expect(layout.connectors[0].color).toBe('#ef4444')
    expect(layout.connectors[0].x2).toBeCloseTo(layout.elements[1].x, 4)
  })

  it('projects freehand/highlighter stroke points and shifts them with live drag drafts', () => {
    const snapshot = makeSnapshot({
      elements: {
        stroke1: {
          id: 'stroke1',
          kind: 'freehand',
          x: 100,
          y: 100,
          width: 200,
          height: 100,
          zIndex: 1,
          points: [
            { x: 100, y: 100 },
            { x: 200, y: 150 },
            { x: 300, y: 200 },
          ],
          style: { stroke: '#22c55e' },
        },
      },
    })

    const withoutDraft = computeMinimapLayout({
      snapshot,
      effectiveFrame: { x: 0, y: 0, width: 900, height: 1200 },
      camera: { x: 0, y: 0, zoom: 1 },
      viewportWidth: 1200,
      viewportHeight: 800,
    })

    const withDraft = computeMinimapLayout({
      snapshot,
      effectiveFrame: { x: 0, y: 0, width: 900, height: 1200 },
      camera: { x: 0, y: 0, zoom: 1 },
      viewportWidth: 1200,
      viewportHeight: 800,
      drafts: {
        stroke1: { x: 400, y: 200 },
      },
    })

    expect(withoutDraft.elements[0].stroke).toBe('#22c55e')
    expect(withoutDraft.elements[0].points).toBeTruthy()
    expect(withDraft.elements[0].points).toBeTruthy()
    const firstXBefore = Number.parseFloat(withoutDraft.elements[0].points!.split(' ')[0].split(',')[0])
    const firstXAfter = Number.parseFloat(withDraft.elements[0].points!.split(' ')[0].split(',')[0])
    expect(firstXAfter).toBeGreaterThan(firstXBefore)
  })

  it('shrinks the projected viewport rectangle relative to the frame when zooming in', () => {
    const frame = { x: 0, y: 0, width: 900, height: 1200 }
    const snapshot = makeSnapshot()

    const zoomedOut = computeMinimapLayout({
      snapshot,
      effectiveFrame: frame,
      camera: { x: 0, y: 0, zoom: 1 },
      viewportWidth: 900,
      viewportHeight: 600,
    })
    const zoomedIn = computeMinimapLayout({
      snapshot,
      effectiveFrame: frame,
      camera: { x: 0, y: 0, zoom: 2 },
      viewportWidth: 900,
      viewportHeight: 600,
    })

    expect(zoomedIn.viewport.width / zoomedIn.frame.width)
      .toBeLessThan(zoomedOut.viewport.width / zoomedOut.frame.width)
    expect(zoomedIn.viewport.height / zoomedIn.frame.height)
      .toBeLessThan(zoomedOut.viewport.height / zoomedOut.frame.height)
  })

  it('guards non-finite camera values and keeps prepared scene independent of pan/zoom', () => {
    const frame = { x: 0, y: 0, width: 900, height: 1200 }
    const snapshot = makeSnapshot()

    const scene = prepareMinimapScene({ snapshot, effectiveFrame: frame })
    const t1 = computeMinimapTransform(scene.contentBounds, { x: Number.NaN, y: Number.POSITIVE_INFINITY, zoom: Number.NaN }, 0, Number.NaN)
    expect(Number.isFinite(t1.scale)).toBe(true)
    expect(Number.isFinite(t1.viewport.x)).toBe(true)
    expect(Number.isFinite(t1.viewport.y)).toBe(true)

    const t2 = computeMinimapTransform(scene.contentBounds, { x: 100, y: 100, zoom: 2 }, 400, 300)
    const t3 = computeMinimapTransform(scene.contentBounds, { x: 200, y: 200, zoom: 2 }, 400, 300)
    expect(t2.worldBounds).toEqual(t3.worldBounds)
    expect(t2.scale).toBe(t3.scale)
  })
})
