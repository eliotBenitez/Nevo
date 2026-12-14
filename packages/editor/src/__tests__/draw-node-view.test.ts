import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorView } from 'prosemirror-view'
import { nevoBaseSchema } from '../schema'
import { createDrawNodeView } from '../node-views/draw'

describe('createDrawNodeView localization', () => {
  beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', undefined)
    vi.stubGlobal('ResizeObserver', undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('uses translated strings from options.t for header and empty state', async () => {
    const messages: Record<string, string> = {
      'editor.draw.label': 'Рисунок',
      'editor.draw.openHint': 'Нажмите, чтобы открыть холст',
      'editor.draw.empty': 'Пустой рисунок — нажмите, чтобы открыть холст',
    }
    const node = nevoBaseSchema.nodes.draw_block!.create({ svgPreview: '' })
    const nodeView = createDrawNodeView(node, {} as EditorView, false, {
      t: (key) => messages[key] ?? key,
    })
    document.body.append(nodeView.dom)
    await Promise.resolve()

    expect(nodeView.dom.querySelector('.nv-draw-header-left span')?.textContent).toBe('Рисунок')
    expect(nodeView.dom.querySelector('.nv-draw-open-hint')?.textContent).toBe('Нажмите, чтобы открыть холст')
    await vi.waitFor(() => {
      expect(nodeView.dom.querySelector('.nv-draw-empty')?.textContent).toBe('Пустой рисунок — нажмите, чтобы открыть холст')
    })
    nodeView.destroy?.()
  })

  it('falls back to English defaults when options.t is omitted', async () => {
    const node = nevoBaseSchema.nodes.draw_block!.create({ svgPreview: '' })
    const nodeView = createDrawNodeView(node, {} as EditorView, false)
    document.body.append(nodeView.dom)

    expect(nodeView.dom.querySelector('.nv-draw-header-left span')?.textContent).toBe('Drawing')
    expect(nodeView.dom.querySelector('.nv-draw-open-hint')?.textContent).toBe('Click to open canvas')
    await vi.waitFor(() => {
      expect(nodeView.dom.querySelector('.nv-draw-empty')?.textContent).toBe('Empty drawing — click to open the canvas')
    })
    nodeView.destroy?.()
  })
})
