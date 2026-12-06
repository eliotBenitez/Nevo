import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import GraphCanvas from './GraphCanvas.vue'
import type { SimNode } from '../composables/useGraphSimulation'

describe('GraphCanvas', () => {
  it('redraws when onTick fires after initial render settles', async () => {
    let tickListener: (() => void) | null = null
    const onTick = (fn: () => void) => {
      tickListener = fn
      return () => {
        if (tickListener === fn) tickListener = null
      }
    }

    const rafCallbacks: FrameRequestCallback[] = []
    const origRaf = globalThis.requestAnimationFrame
    const origCancelRaf = globalThis.cancelAnimationFrame
    const origRo = globalThis.ResizeObserver

    globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    })
    globalThis.cancelAnimationFrame = vi.fn()
    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver

    const ctxMock = {
      save: vi.fn(),
      restore: vi.fn(),
      clearRect: vi.fn(),
      setTransform: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn(() => ({ width: 20 })),
    }

    const origGetContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => ctxMock as unknown as CanvasRenderingContext2D,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext

    try {
      const nodes: SimNode[] = [
        { id: 'n1', title: 'One', icon: '📄', folderId: null, degree: 0, x: 10, y: 20 },
      ]
      const wrapper = mount(GraphCanvas, {
        props: {
          nodes,
          edges: [],
          camera: { scale: 1, tx: 0, ty: 0 },
          showLabels: false,
          filters: new Set<'link' | 'embed' | 'mention' | 'parent'>(['link']),
          onTick,
        },
      })

      expect(tickListener).not.toBeNull()
      // Drain initial draw frame.
      while (rafCallbacks.length) {
        rafCallbacks.shift()!(0)
      }
      const drawsAfterSettle = ctxMock.clearRect.mock.calls.length
      expect(drawsAfterSettle).toBeGreaterThan(0)

      // Simulate dragging a settled node: d3 fires tick without changing prop references.
      nodes[0].x = 55
      nodes[0].y = 65
      tickListener!()
      expect(rafCallbacks.length).toBeGreaterThan(0)
      while (rafCallbacks.length) {
        rafCallbacks.shift()!(0)
      }
      expect(ctxMock.clearRect.mock.calls.length).toBeGreaterThan(drawsAfterSettle)

      wrapper.unmount()
      expect(tickListener).toBeNull()
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext
      globalThis.requestAnimationFrame = origRaf
      globalThis.cancelAnimationFrame = origCancelRaf
      globalThis.ResizeObserver = origRo
    }
  })
})
