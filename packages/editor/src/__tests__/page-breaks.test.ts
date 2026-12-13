// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { EditorView } from 'prosemirror-view'
import { nevoBaseSchema } from '../schema'
import { createNevoEditorState } from '../state'
import { pageBreaksPluginKey, setPageBreaksState } from '../plugins/page-breaks'

describe('page-breaks plugin', () => {
  it('renders break spacer widgets for anchored blocks and clears when disabled', () => {
    const setup = createNevoEditorState({
      schema: nevoBaseSchema,
      content: {
        type: 'doc',
        content: [
          { type: 'paragraph', attrs: { id: 'b1' }, content: [{ type: 'text', text: 'First page' }] },
          { type: 'heading', attrs: { id: 'b2', level: 2 }, content: [{ type: 'text', text: 'Second page' }] },
        ],
      },
    })

    const host = document.createElement('div')
    document.body.appendChild(host)
    const view = new EditorView(host, { state: setup.state })

    setPageBreaksState(view, {
      enabled: true,
      totalPages: 2,
      title: 'Note',
      profileLabel: 'academic',
      breaksByBlockId: new Map([
        ['b2', { blockId: 'b2', page: 2, guardText: 'heading kept with next block' }],
      ]),
      guardsByBlockId: new Map([['b2', 'heading kept with next block']]),
    })

    expect(host.querySelector('.nv-page-break-spacer')).not.toBeNull()
    expect(host.querySelector('.nv-page-guard-badge')?.textContent).toBe('heading kept with next block')

    setPageBreaksState(view, {
      enabled: true,
      totalPages: 3,
      title: 'Renamed note',
      profileLabel: 'TUFTE',
      breaksByBlockId: new Map([['b2', { blockId: 'b2', page: 2 }]]),
      guardsByBlockId: new Map(),
    })
    expect(host.querySelector('.nv-page-break-foot')?.textContent).toContain('1 / 3')
    expect(host.querySelector('.nv-page-break-head')?.textContent).toContain('TUFTE')

    // Typing preserves decorations via mapping without breaking plugin state
    const tr = view.state.tr.insertText(' updated', 2)
    view.dispatch(tr)
    expect(pageBreaksPluginKey.getState(view.state)?.enabled).toBe(true)
    expect(host.querySelector('.nv-page-break-spacer')).not.toBeNull()

    // Disabling clears widgets
    setPageBreaksState(view, {
      enabled: false,
      totalPages: 1,
      title: 'Note',
      profileLabel: 'academic',
      breaksByBlockId: new Map(),
      guardsByBlockId: new Map(),
    })
    expect(host.querySelector('.nv-page-break-spacer')).toBeNull()

    view.destroy()
    host.remove()
  })

  it('supports top-level blocks without explicit attrs.id using nevo-top-{index}', () => {
    const setup = createNevoEditorState({
      schema: nevoBaseSchema,
      content: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'First page' }] },
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Second page' }] },
        ],
      },
    })

    const host = document.createElement('div')
    document.body.appendChild(host)
    const view = new EditorView(host, { state: setup.state })

    setPageBreaksState(view, {
      enabled: true,
      totalPages: 2,
      title: 'Note',
      profileLabel: 'academic',
      breaksByBlockId: new Map([
        ['nevo-top-1', { blockId: 'nevo-top-1', page: 2 }],
      ]),
      guardsByBlockId: new Map(),
    })
    expect(host.querySelector('.nv-page-break-spacer')).not.toBeNull()

    view.destroy()
    host.remove()
  })

  it('removes its inline sheet height when the page layout is disabled', () => {
    const callbacks: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callbacks.push(callback)
      return callbacks.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined)
    const setup = createNevoEditorState({
      schema: nevoBaseSchema,
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    })
    const sheet = document.createElement('div')
    sheet.className = 'doc-content--page-sheet'
    vi.spyOn(sheet, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, top: 0, left: 0, right: 210, bottom: 297, width: 210, height: 297,
      toJSON: () => ({}),
    } as DOMRect)
    const host = document.createElement('div')
    sheet.appendChild(host)
    document.body.appendChild(sheet)
    const view = new EditorView(host, { state: setup.state })

    setPageBreaksState(view, {
      enabled: true,
      totalPages: 2,
      title: 'Note',
      profileLabel: 'academic',
      breaksByBlockId: new Map(),
      guardsByBlockId: new Map(),
    })
    callbacks.splice(0).forEach(callback => callback(0))
    expect(sheet.style.minHeight).toBeTruthy()

    setPageBreaksState(view, {
      enabled: false,
      totalPages: 1,
      title: 'Note',
      profileLabel: 'academic',
      breaksByBlockId: new Map(),
      guardsByBlockId: new Map(),
    })
    expect(sheet.style.minHeight).toBe('')
    expect(callbacks).toHaveLength(0)

    view.destroy()
    sheet.remove()
    vi.restoreAllMocks()
  })

  it('fills only to the footer and following page header', () => {
    const callbacks: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callbacks.push(callback)
      return callbacks.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined)
    const setup = createNevoEditorState({
      schema: nevoBaseSchema,
      content: { type: 'doc', content: [{ type: 'paragraph' }, { type: 'paragraph', attrs: { id: 'next' } }] },
    })
    const sheet = document.createElement('div')
    sheet.className = 'doc-content--page-sheet'
    vi.spyOn(sheet, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, top: 0, left: 0, right: 210, bottom: 594, width: 210, height: 594,
      toJSON: () => ({}),
    } as DOMRect)
    const host = document.createElement('div')
    sheet.appendChild(host)
    document.body.appendChild(sheet)
    const view = new EditorView(host, { state: setup.state })

    setPageBreaksState(view, {
      enabled: true,
      totalPages: 2,
      title: 'Note',
      profileLabel: 'academic',
      breaksByBlockId: new Map([['next', { blockId: 'next', page: 2 }]]),
      guardsByBlockId: new Map(),
    })
    const spacer = host.querySelector<HTMLElement>('.nv-page-break-spacer')!
    vi.spyOn(spacer, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 100, top: 100, left: 0, right: 210, bottom: 100, width: 210, height: 0,
      toJSON: () => ({}),
    } as DOMRect)
    vi.spyOn(spacer.querySelector('.nv-page-break-foot')!, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, top: 0, left: 0, right: 210, bottom: 20, width: 210, height: 20,
      toJSON: () => ({}),
    } as DOMRect)
    vi.spyOn(spacer.querySelector('.nv-page-break-gap')!, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, top: 0, left: 0, right: 210, bottom: 18, width: 210, height: 18,
      toJSON: () => ({}),
    } as DOMRect)
    vi.spyOn(spacer.querySelector('.nv-page-break-head')!, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, top: 0, left: 0, right: 210, bottom: 10, width: 210, height: 10,
      toJSON: () => ({}),
    } as DOMRect)
    callbacks.splice(0).forEach(callback => callback(0))
    expect(spacer.querySelector<HTMLElement>('.nv-page-break-fill')?.style.height).toBe('177px')
    expect(sheet.style.minHeight).toBe('612px')

    view.destroy()
    sheet.remove()
    vi.restoreAllMocks()
  })
})
