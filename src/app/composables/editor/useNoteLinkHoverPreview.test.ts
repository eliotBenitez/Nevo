import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  NOTE_LINK_PREVIEW_CLOSE_DELAY_MS,
  NOTE_LINK_PREVIEW_OPEN_DELAY_MS,
  useNoteLinkHoverPreview,
} from './useNoteLinkHoverPreview'

function setup(overrides: { canHover?: () => boolean; loadHtml?: (id: string) => Promise<string>; updatedAt?: () => string } = {}) {
  const root = document.createElement('div')
  root.innerHTML = '<p><a data-note-id="n1" href="#">one</a> <a data-note-id="n2" href="#">two</a> <a data-note-id="gone" href="#">gone</a> <span id="plain">x</span></p>'
  document.body.append(root)

  const loadHtml = vi.fn(overrides.loadHtml ?? (async (id: string) => `<p>body of ${id}</p>`))
  const onOpenNote = vi.fn()
  const preview = useNoteLinkHoverPreview({
    getNoteMeta: id => (id === 'gone' ? null : { title: `Note ${id}`, icon: '📄', updatedAt: overrides.updatedAt?.() }),
    loadHtml,
    onOpenNote,
    canHover: overrides.canHover ?? (() => true),
  })
  preview.mount(root)

  const link = (id: string) => root.querySelector<HTMLAnchorElement>(`a[data-note-id="${id}"]`)!
  const over = (el: Element) => el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
  const out = (el: Element, relatedTarget: Element | null = null) =>
    el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget }))

  return { root, preview, loadHtml, onOpenNote, link, over, out }
}

describe('useNoteLinkHoverPreview', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('opens only after the hover delay and loads sanitized content', async () => {
    const { preview, over, link, loadHtml } = setup({ loadHtml: async () => '<p>hi</p><script>alert(1)</script>' })
    over(link('n1'))

    vi.advanceTimersByTime(NOTE_LINK_PREVIEW_OPEN_DELAY_MS - 1)
    expect(preview.state.open).toBe(false)

    vi.advanceTimersByTime(1)
    expect(preview.state.open).toBe(true)
    expect(preview.state.title).toBe('Note n1')
    expect(preview.state.status).toBe('loading')
    expect(loadHtml).toHaveBeenCalledWith('n1')

    await vi.advanceTimersByTimeAsync(0)
    expect(preview.state.status).toBe('ready')
    expect(preview.state.html).toBe('<p>hi</p>')
    preview.unmount()
  })

  it('reuses a cached preview only while the note is unchanged', async () => {
    let updatedAt = 't1'
    const { preview, over, out, link, loadHtml } = setup({ updatedAt: () => updatedAt })
    const hover = async () => {
      over(link('n1'))
      await vi.advanceTimersByTimeAsync(NOTE_LINK_PREVIEW_OPEN_DELAY_MS)
      out(link('n1'))
      await vi.advanceTimersByTimeAsync(NOTE_LINK_PREVIEW_CLOSE_DELAY_MS)
    }
    await hover()
    await hover()
    expect(loadHtml).toHaveBeenCalledTimes(1)

    updatedAt = 't2'
    await hover()
    expect(loadHtml).toHaveBeenCalledTimes(2)
    preview.unmount()
  })

  it('never opens for unknown note ids or on non-hover pointers', () => {
    const unknown = setup()
    unknown.over(unknown.link('gone'))
    vi.advanceTimersByTime(NOTE_LINK_PREVIEW_OPEN_DELAY_MS * 2)
    expect(unknown.preview.state.open).toBe(false)
    expect(unknown.loadHtml).not.toHaveBeenCalled()
    unknown.preview.unmount()

    const touch = setup({ canHover: () => false })
    touch.over(touch.link('n1'))
    vi.advanceTimersByTime(NOTE_LINK_PREVIEW_OPEN_DELAY_MS * 2)
    expect(touch.preview.state.open).toBe(false)
    touch.preview.unmount()
  })

  it('cancels a pending open when the pointer leaves early', () => {
    const { preview, over, out, link, loadHtml } = setup()
    over(link('n1'))
    vi.advanceTimersByTime(100)
    out(link('n1'))
    vi.advanceTimersByTime(NOTE_LINK_PREVIEW_OPEN_DELAY_MS * 2)
    expect(preview.state.open).toBe(false)
    expect(loadHtml).not.toHaveBeenCalled()
    preview.unmount()
  })

  it('closes after the grace period unless the pointer reaches the card', () => {
    const { preview, over, out, link } = setup()
    over(link('n1'))
    vi.advanceTimersByTime(NOTE_LINK_PREVIEW_OPEN_DELAY_MS)
    expect(preview.state.open).toBe(true)

    out(link('n1'))
    vi.advanceTimersByTime(NOTE_LINK_PREVIEW_CLOSE_DELAY_MS - 1)
    preview.cancelClose()
    vi.advanceTimersByTime(NOTE_LINK_PREVIEW_CLOSE_DELAY_MS * 2)
    expect(preview.state.open).toBe(true)

    preview.scheduleClose()
    vi.advanceTimersByTime(NOTE_LINK_PREVIEW_CLOSE_DELAY_MS)
    expect(preview.state.open).toBe(false)
    preview.unmount()
  })

  it('drops a stale response when another link was hovered meanwhile', async () => {
    const resolvers = new Map<string, (html: string) => void>()
    const { preview, over, link } = setup({
      loadHtml: id => new Promise<string>(resolve => resolvers.set(id, resolve)),
    })

    over(link('n1'))
    vi.advanceTimersByTime(NOTE_LINK_PREVIEW_OPEN_DELAY_MS)
    over(link('n2'))
    vi.advanceTimersByTime(NOTE_LINK_PREVIEW_OPEN_DELAY_MS)
    expect(preview.state.noteId).toBe('n2')

    resolvers.get('n1')?.('<p>stale</p>')
    await vi.advanceTimersByTimeAsync(0)
    expect(preview.state.status).toBe('loading')
    expect(preview.state.html).toBe('')

    resolvers.get('n2')?.('<p>fresh</p>')
    await vi.advanceTimersByTimeAsync(0)
    expect(preview.state.html).toBe('<p>fresh</p>')
    preview.unmount()
  })

  it('reports empty and error states', async () => {
    const empty = setup({ loadHtml: async () => '' })
    empty.over(empty.link('n1'))
    await vi.advanceTimersByTimeAsync(NOTE_LINK_PREVIEW_OPEN_DELAY_MS)
    expect(empty.preview.state.status).toBe('empty')
    empty.preview.unmount()

    const failing = setup({ loadHtml: async () => { throw new Error('boom') } })
    failing.over(failing.link('n1'))
    await vi.advanceTimersByTimeAsync(NOTE_LINK_PREVIEW_OPEN_DELAY_MS)
    expect(failing.preview.state.status).toBe('error')
    failing.preview.unmount()
  })

  it('closes on Escape and opens the note on card click', () => {
    const { preview, over, link, onOpenNote } = setup()
    over(link('n1'))
    vi.advanceTimersByTime(NOTE_LINK_PREVIEW_OPEN_DELAY_MS)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(preview.state.open).toBe(false)

    over(link('n2'))
    vi.advanceTimersByTime(NOTE_LINK_PREVIEW_OPEN_DELAY_MS)
    preview.openNote()
    expect(onOpenNote).toHaveBeenCalledWith('n2')
    expect(preview.state.open).toBe(false)
    preview.unmount()
  })
})
