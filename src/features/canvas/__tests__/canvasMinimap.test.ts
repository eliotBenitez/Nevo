import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { CANVAS_SNAPSHOT_VERSION, createDefaultCanvasFrame, type CanvasSnapshotV1 } from '../../../core/canvas'
import CanvasMinimap from '../components/CanvasMinimap.vue'

describe('CanvasMinimap', () => {
  it('renders colored shapes, diamonds, freehand strokes, sticky notes, connectors, and non-clipped viewport indicator', () => {
    const snapshot: CanvasSnapshotV1 = {
      version: CANVAS_SNAPSHOT_VERSION,
      frame: createDefaultCanvasFrame(),
      elements: {
        box: {
          id: 'box',
          kind: 'shape',
          shape: 'rectangle',
          x: 1050,
          y: 120,
          width: 240,
          height: 160,
          zIndex: 1,
          style: { fill: '#3b82f6', stroke: '#1d4ed8' },
        },
        circle: {
          id: 'circle',
          kind: 'shape',
          shape: 'ellipse',
          x: 1080,
          y: 360,
          width: 180,
          height: 180,
          zIndex: 2,
          style: { fill: '#10b981', stroke: '#047857' },
        },
        diamond: {
          id: 'diamond',
          kind: 'shape',
          shape: 'diamond',
          x: 1350,
          y: 120,
          width: 160,
          height: 160,
          zIndex: 3,
          style: { fill: '#f97316', stroke: '#c2410c' },
        },
        sticky: {
          id: 'sticky',
          kind: 'note',
          x: 1350,
          y: 340,
          width: 220,
          height: 180,
          zIndex: 4,
          content: { blocks: [] },
        },
        stroke: {
          id: 'stroke',
          kind: 'freehand',
          x: 1000,
          y: 600,
          width: 200,
          height: 80,
          zIndex: 5,
          points: [
            { x: 1000, y: 600 },
            { x: 1100, y: 640 },
            { x: 1200, y: 680 },
          ],
          style: { stroke: '#ec4899' },
        },
      },
      connectors: {
        link: {
          id: 'link',
          from: { x: 900, y: 200 },
          to: { x: 1050, y: 200 },
          routing: 'straight',
          zIndex: 6,
          color: '#ef4444',
        },
      },
      order: [],
    }

    const wrapper = mount(CanvasMinimap, {
      props: {
        snapshot,
        effectiveFrame: { x: 0, y: 0, width: 900, height: 1200 },
        camera: { x: -240, y: -80, zoom: 1 },
        viewportWidth: 1400,
        viewportHeight: 900,
      },
    })

    const frameEl = wrapper.get('.canvas-minimap__block')
    const elementEls = wrapper.findAll('.canvas-minimap__element')
    const connectorLines = wrapper.findAll('.canvas-minimap__connectors line')
    const viewportEl = wrapper.get('.canvas-minimap__viewport')

    expect(elementEls).toHaveLength(5)
    expect(connectorLines).toHaveLength(1)
    expect(connectorLines[0].attributes('stroke')).toBe('#ef4444')

    expect(wrapper.find('.canvas-minimap__element rect[fill="#3b82f6"]').exists()).toBe(true)
    expect(wrapper.find('.canvas-minimap__element ellipse[fill="#10b981"]').exists()).toBe(true)
    expect(wrapper.find('.canvas-minimap__element polygon[fill="#f97316"]').exists()).toBe(true)
    expect(wrapper.find('.canvas-minimap__element rect[fill="#fff8c5"]').exists()).toBe(true)
    expect(wrapper.find('.canvas-minimap__element polyline[stroke="#ec4899"]').exists()).toBe(true)

    const viewportLeft = Number.parseFloat((viewportEl.element as HTMLElement).style.left)
    const viewportTop = Number.parseFloat((viewportEl.element as HTMLElement).style.top)
    const frameX = Number.parseFloat(frameEl.attributes('x') ?? 'NaN')

    expect(viewportLeft).toBeGreaterThanOrEqual(0)
    expect(viewportTop).toBeGreaterThanOrEqual(0)
    expect(frameX).toBeGreaterThan(viewportLeft)
  })
})
