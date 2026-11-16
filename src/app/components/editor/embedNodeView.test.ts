import { describe, expect, it, vi } from 'vitest'
import { EditorView } from 'prosemirror-view'
import { createNevoEditorState } from '@nevo/editor/state'
import { nevoBaseSchema } from '@nevo/editor/schema/index'
import type { CoreNodeViewOptions } from '@nevo/editor/node-views/index'
import type { BlockNode } from '@nevo/editor/types/content'
import { createEditorUiHost } from './editorUiHost'
import { extractEmbedIframeAttrs } from '@nevo/editor/node-views/embed'

function createEmbedEditor(attrs: Record<string, unknown>, nodeViewOptions: CoreNodeViewOptions = {}) {
  const setup = createNevoEditorState({
    schema: nevoBaseSchema,
    content: { type: 'doc', content: [{ type: 'embed_block', attrs }] } as BlockNode,
    nodeViewOptions,
  })
  const mount = document.createElement('div')
  document.body.appendChild(mount)
  const view = new EditorView(mount, {
    state: setup.state,
    nodeViews: setup.nodeViews,
    dispatchTransaction(transaction) {
      view.updateState(view.state.apply(transaction))
    },
  })
  return { mount, view, destroy() { view.destroy(); mount.remove() } }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const generic = { url: 'https://example.com/page', embedType: 'generic', title: 'Example' }
const youtube = { url: 'https://www.youtube.com/watch?v=abcdefghijk', embedType: 'youtube', title: 'Video' }

describe('embed node view', () => {
  it('extracts iframe attrs for direct provider rendering', () => {
    const attrs = extractEmbedIframeAttrs('<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" allow="autoplay; web-share; fullscreen" title="Video" referrerpolicy="strict-origin-when-cross-origin"></iframe>')

    expect(attrs).toEqual({
      src: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
      title: 'Video',
      allow: 'autoplay; web-share; fullscreen',
      referrerPolicy: 'strict-origin-when-cross-origin',
    })
  })

  it('rejects non-http iframe sources', () => {
    expect(extractEmbedIframeAttrs('<iframe src="javascript:alert(1)"></iframe>')).toBeNull()
    expect(extractEmbedIframeAttrs('<iframe src="/local/embed"></iframe>')).toBeNull()
  })

  it('renders the overflow trigger through the UI host and removes it on destroy', async () => {
    const editor = createEmbedEditor(generic, { ui: createEditorUiHost() })
    await tick()
    const container = editor.mount.querySelector<HTMLElement>('.nv-embed-more-container')!
    expect(container.querySelector('button.nv-embed-more-btn')).not.toBeNull()
    editor.destroy()
    expect(container.childElementCount).toBe(0)
  })

  it('opens the url externally from the generic card and the menu action', async () => {
    const onOpenExternalUrl = vi.fn()
    const editor = createEmbedEditor(generic, { ui: createEditorUiHost(), onOpenExternalUrl })
    try {
      await tick()
      editor.mount.querySelector<HTMLElement>('.nv-embed-generic-card')!.click()
      expect(onOpenExternalUrl).toHaveBeenCalledWith(generic.url)

      onOpenExternalUrl.mockClear()
      editor.mount.querySelector<HTMLButtonElement>('button.nv-embed-more-btn')!.click()
      await tick()
      const open = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent?.includes('embed.open'))!
      open.click()
      expect(onOpenExternalUrl).toHaveBeenCalledWith(generic.url)
    } finally {
      editor.destroy()
    }
  })

  it('plays YouTube through the proxy url when available, else shows the generic card', async () => {
    const proxied = createEmbedEditor(youtube, { youTubeEmbedUrl: () => 'http://127.0.0.1:1/youtube?id=x' })
    try {
      await tick()
      expect(proxied.mount.querySelector('iframe')?.getAttribute('src')).toBe('http://127.0.0.1:1/youtube?id=x')
    } finally {
      proxied.destroy()
    }

    const plain = createEmbedEditor(youtube)
    try {
      await tick()
      expect(plain.mount.querySelector('iframe')).toBeNull()
      expect(plain.mount.querySelector('.nv-embed-generic-card')).not.toBeNull()
    } finally {
      plain.destroy()
    }
  })

  it('renders and destroys without a UI host', async () => {
    const editor = createEmbedEditor(generic)
    await tick()
    expect(editor.mount.querySelector('.nv-embed-generic-card')).not.toBeNull()
    expect(editor.mount.querySelector('button.nv-embed-more-btn')).toBeNull()
    expect(() => editor.destroy()).not.toThrow()
  })
})
