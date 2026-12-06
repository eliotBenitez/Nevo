import { describe, expect, it, vi } from 'vitest'
import { EditorView } from 'prosemirror-view'
import { createNevoEditorState } from '../state'
import { nevoBaseSchema } from '../schema'
import { createFileNodeView } from '../node-views/file'
import type { EditorUiHost } from '../node-views/uiHost'
import type { BlockNode } from '../types/content'

function createFileEditor(attrs: Record<string, unknown>, ui?: EditorUiHost) {
  const onRequestFileAsset = vi.fn()
  const onOpenFileAsset = vi.fn()
  const resolveMediaSrc = vi.fn((src: string) => `http://127.0.0.1:1/media?path=${src}`)
  const content: BlockNode = {
    type: 'doc',
    content: [
      {
        type: 'file_block',
        attrs,
      },
    ],
  }

  const setup = createNevoEditorState({
    schema: nevoBaseSchema,
    content,
    nodeViewOptions: { onRequestFileAsset, onOpenFileAsset, resolveMediaSrc, ui },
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

  return {
    mount,
    view,
    onRequestFileAsset,
    onOpenFileAsset,
    destroy: () => {
      view.destroy()
      mount.remove()
    },
  }
}

function clickFileCard(mount: HTMLElement) {
  const card = mount.querySelector<HTMLElement>('.nv-file-card')
  expect(card).toBeTruthy()
  card!.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }))
}

describe('file node view', () => {
  it('opens an existing file attachment when the card is clicked', () => {
    const editor = createFileEditor({
      src: '.nevo/assets/file.pdf',
      filename: 'file.pdf',
      mime: 'application/pdf',
      size: 1000,
    })

    try {
      clickFileCard(editor.mount)

      expect(editor.onOpenFileAsset).toHaveBeenCalledTimes(1)
      expect(editor.onOpenFileAsset).toHaveBeenCalledWith(expect.objectContaining({
        view: editor.view,
        position: 0,
        src: '.nevo/assets/file.pdf',
        attrs: expect.objectContaining({ filename: 'file.pdf' }),
      }))
      expect(editor.onRequestFileAsset).not.toHaveBeenCalled()
    } finally {
      editor.destroy()
    }
  })

  it('requests a file picker when an empty file card is clicked', () => {
    const editor = createFileEditor({
      src: '',
      filename: '',
      mime: '',
      size: 0,
    })

    try {
      clickFileCard(editor.mount)

      expect(editor.onRequestFileAsset).toHaveBeenCalledTimes(1)
      expect(editor.onRequestFileAsset).toHaveBeenCalledWith(expect.objectContaining({
        view: editor.view,
        position: 0,
      }))
      expect(editor.onOpenFileAsset).not.toHaveBeenCalled()
    } finally {
      editor.destroy()
    }
  })

  it('renders an inline preview for a PDF with preview enabled and hides it when disabled', () => {
    const editor = createFileEditor({
      src: '.nevo/assets/file.pdf',
      filename: 'file.pdf',
      mime: 'application/pdf',
      size: 1000,
      preview: true,
    })

    try {
      const iframe = editor.mount.querySelector<HTMLIFrameElement>('iframe.nv-file-preview')
      expect(iframe?.getAttribute('src')).toBe('http://127.0.0.1:1/media?path=.nevo/assets/file.pdf')

      editor.view.dispatch(editor.view.state.tr.setNodeAttribute(0, 'preview', false))
      expect(editor.mount.querySelector('iframe.nv-file-preview')).toBeNull()
    } finally {
      editor.destroy()
    }
  })

  it('does not render a preview for non-PDF files', () => {
    const editor = createFileEditor({
      src: '.nevo/assets/file.zip',
      filename: 'file.zip',
      mime: 'application/zip',
      size: 1000,
      preview: true,
    })

    try {
      expect(editor.mount.querySelector('iframe.nv-file-preview')).toBeNull()
    } finally {
      editor.destroy()
    }
  })

  it('mounts ui.pdfPreview widget instead of iframe, stops events inside it, updates props, and destroys on hide', () => {
    const update = vi.fn()
    const destroy = vi.fn()
    const pdfPreview = vi.fn((target: HTMLElement) => {
      const inner = document.createElement('div')
      inner.className = 'mock-pdf-viewer'
      target.append(inner)
      return { update, destroy }
    })
    const ui: EditorUiHost = {
      icon: () => () => {},
      select: () => ({ update: () => {}, destroy: () => {} }),
      popupMenu: () => ({ update: () => {}, destroy: () => {} }),
      databaseBlock: () => ({ update: () => {}, destroy: () => {} }),
      queryBlock: () => ({ update: () => {}, destroy: () => {} }),
      pdfPreview,
    }

    const editor = createFileEditor(
      {
        src: '.nevo/assets/file.pdf',
        filename: 'file.pdf',
        mime: 'application/pdf',
        size: 1000,
        preview: true,
      },
      ui,
    )

    try {
      expect(editor.mount.querySelector('iframe.nv-file-preview')).toBeNull()
      const container = editor.mount.querySelector<HTMLElement>('.nv-file-preview--pdf')
      expect(container).toBeTruthy()
      expect(container!.contentEditable).toBe('false')
      expect(container!.tabIndex).toBe(-1)
      expect(container!.draggable).toBe(false)

      const dragEv = new Event('dragstart', { bubbles: true, cancelable: true })
      container!.dispatchEvent(dragEv)
      expect(dragEv.defaultPrevented).toBe(true)

      expect(pdfPreview).toHaveBeenCalledTimes(1)
      expect(pdfPreview).toHaveBeenCalledWith(container, {
        src: '.nevo/assets/file.pdf',
        filename: 'file.pdf',
      })

      const inner = container!.querySelector('.mock-pdf-viewer')!
      const fileBlockEl = editor.mount.querySelector<HTMLElement>('.nv-file-block')!
      inner.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      expect(fileBlockEl.draggable).toBe(false)

      const domDragEv = new Event('dragstart', { bubbles: true, cancelable: true })
      fileBlockEl.dispatchEvent(domDragEv)
      expect(domDragEv.defaultPrevented).toBe(true)

      const cardEl = editor.mount.querySelector<HTMLElement>('.nv-file-card')!
      cardEl.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      expect(fileBlockEl.draggable).toBe(true)

      const nodeView = createFileNodeView(editor.view.state.doc.child(0), editor.view, () => 0, { ui })
      const previewChild = nodeView.dom.querySelector('.mock-pdf-viewer')!
      expect(nodeView.stopEvent!(new MouseEvent('mousedown', { bubbles: true }))).toBe(false)
      const ev = new MouseEvent('mousedown', { bubbles: true })
      Object.defineProperty(ev, 'target', { value: previewChild })
      expect(nodeView.stopEvent!(ev)).toBe(true)
      expect(inner).toBeTruthy()
      nodeView.destroy?.()

      editor.view.dispatch(editor.view.state.tr.setNodeAttribute(0, 'filename', 'renamed.pdf'))
      expect(update).toHaveBeenCalledWith({
        src: '.nevo/assets/file.pdf',
        filename: 'renamed.pdf',
      })

      editor.view.dispatch(editor.view.state.tr.setNodeAttribute(0, 'preview', false))
      expect(destroy).toHaveBeenCalledTimes(2)
      expect(editor.mount.querySelector('.nv-file-preview--pdf')).toBeNull()
    } finally {
      editor.destroy()
    }
  })
})
