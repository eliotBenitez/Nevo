import { afterEach, describe, expect, it, vi } from 'vitest'
import { closeHistory } from 'prosemirror-history'
import { TextSelection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { EditorView as CMView } from '@codemirror/view'
import { nevoBaseSchema } from '../schema'
import { createNevoEditorState } from '../state'
import type { BlockNode } from '../types/content'
import type { EditorUiHost } from '../node-views/uiHost'
import { computeTextDiff } from '../node-views/code-block/sync'
import { formatLanguageLabel, loadCodeMirrorLanguage, normalizeCodeLanguage } from '../node-views/code-block/languages'

function mountEditor(content: BlockNode, ui?: EditorUiHost) {
  const setup = createNevoEditorState({
    schema: nevoBaseSchema,
    content,
    nodeViewOptions: ui ? { ui } : {},
  })
  const mount = document.createElement('div')
  document.body.appendChild(mount)

  const view = new EditorView(mount, {
    state: setup.state,
    nodeViews: setup.nodeViews,
    dispatchTransaction(tr) {
      view.updateState(view.state.apply(tr))
    },
  })

  return {
    view,
    mount,
    commands: setup.commands,
    destroy: () => {
      view.destroy()
      mount.remove()
    },
  }
}

function getCmView(mount: HTMLElement): CMView {
  const cmEditorEl = mount.querySelector('.cm-editor')
  expect(cmEditorEl).not.toBeNull()
  const cm = CMView.findFromDOM(cmEditorEl as HTMLElement)
  expect(cm).not.toBeNull()
  return cm!
}

describe('code-block utilities', () => {
  it('computes minimal text diffs for insert, delete, replace, identical, and empty strings', () => {
    expect(computeTextDiff('abc', 'abc')).toBeNull()
    expect(computeTextDiff('', '')).toBeNull()
    expect(computeTextDiff('', 'hello')).toEqual({ from: 0, to: 0, insert: 'hello' })
    expect(computeTextDiff('hello', '')).toEqual({ from: 0, to: 5, insert: '' })
    expect(computeTextDiff('const a = 1', 'const ab = 1')).toEqual({ from: 7, to: 7, insert: 'b' })
    expect(computeTextDiff('const ab = 1', 'const a = 1')).toEqual({ from: 7, to: 8, insert: '' })
    expect(computeTextDiff('let x = 1', 'let y = 1')).toEqual({ from: 4, to: 5, insert: 'y' })
  })

  it('normalizes language aliases and formats labels', () => {
    expect(normalizeCodeLanguage('TS')).toBe('typescript')
    expect(normalizeCodeLanguage('tsx')).toBe('typescript')
    expect(normalizeCodeLanguage('js')).toBe('javascript')
    expect(normalizeCodeLanguage('py')).toBe('python')
    expect(normalizeCodeLanguage('rs')).toBe('rust')
    expect(normalizeCodeLanguage('md')).toBe('markdown')
    expect(normalizeCodeLanguage('  ')).toBe('')

    expect(formatLanguageLabel(null)).toBe('Plain text')
    expect(formatLanguageLabel('ts')).toBe('TypeScript')
    expect(formatLanguageLabel('json')).toBe('JSON')
    expect(formatLanguageLabel('rust')).toBe('Rust')
    expect(formatLanguageLabel('yaml')).toBe('Yaml')
  })

  it('loads lazy CodeMirror language extensions and returns null for unknown languages', async () => {
    const tsExt = await loadCodeMirrorLanguage('ts')
    expect(tsExt).not.toBeNull()
    const unknownExt = await loadCodeMirrorLanguage('unknown-lang-xyz')
    expect(unknownExt).toBeNull()
    const emptyExt = await loadCodeMirrorLanguage('')
    expect(emptyExt).toBeNull()
  })
})

describe('code-block CodeMirror 6 node view', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('mounts CodeMirror with line numbers and fold gutter without EditorUiHost', () => {
    const { mount, destroy } = mountEditor({
      type: 'doc',
      content: [{ type: 'code_block', attrs: { language: 'typescript' }, content: [{ type: 'text', text: 'const x = 1\nconst y = 2' }] }],
    })

    try {
      const block = mount.querySelector('.nv-code-block') as HTMLElement
      expect(block).not.toBeNull()
      expect(block.dataset.language).toBe('typescript')
      expect(mount.querySelector('.cm-editor')).not.toBeNull()
      expect(mount.querySelector('.cm-lineNumbers')).not.toBeNull()
      expect(mount.querySelector('.cm-foldGutter')).not.toBeNull()
      expect(getCmView(mount).state.doc.toString()).toBe('const x = 1\nconst y = 2')
    } finally {
      destroy()
    }
  })

  it('syncs edits from CodeMirror to ProseMirror and external ProseMirror updates (including undo/redo) to CodeMirror', () => {
    const { view, mount, commands, destroy } = mountEditor({
      type: 'doc',
      content: [{ type: 'code_block', attrs: { language: 'javascript' }, content: [{ type: 'text', text: 'let a = 1' }] }],
    })

    try {
      const cm = getCmView(mount)
      cm.dispatch({ changes: { from: 9, to: 9, insert: '\nlet b = 2' } })
      expect(view.state.doc.firstChild?.textContent).toBe('let a = 1\nlet b = 2')

      // Separate history group before applying an external ProseMirror edit
      view.dispatch(closeHistory(view.state.tr).insertText('let c = 3', 1, 10))
      expect(cm.state.doc.toString()).toBe('let c = 3\nlet b = 2')

      // Undo/redo via ProseMirror history syncs back into CodeMirror
      expect(commands.get('core.undo')?.(view.state, view.dispatch)).toBe(true)
      expect(cm.state.doc.toString()).toBe('let a = 1\nlet b = 2')
      expect(commands.get('core.redo')?.(view.state, view.dispatch)).toBe(true)
      expect(cm.state.doc.toString()).toBe('let c = 3\nlet b = 2')
    } finally {
      destroy()
    }
  })

  it('positions CodeMirror selection when ProseMirror enters the code block', () => {
    const { view, mount, destroy } = mountEditor({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'intro' }] },
        { type: 'code_block', content: [{ type: 'text', text: 'hello world' }] },
      ],
    })

    try {
      const cm = getCmView(mount)
      const codeStart = view.state.doc.child(0).nodeSize + 1
      view.focus()
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, codeStart + 3, codeStart + 7)))
      expect(cm.state.selection.main.anchor).toBe(3)
      expect(cm.state.selection.main.head).toBe(7)
    } finally {
      destroy()
    }
  })

  it('escapes code block on ArrowUp/ArrowDown at boundaries and exits on Mod-Enter', () => {
    const { view, mount, destroy } = mountEditor({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'before' }] },
        { type: 'code_block', content: [{ type: 'text', text: 'line1\nline2' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'after' }] },
      ],
    })

    try {
      const cm = getCmView(mount)
      const contentEl = cm.contentDOM

      // ArrowUp at first line moves selection into previous paragraph
      cm.dispatch({ selection: { anchor: 2, head: 2 } })
      contentEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
      expect(view.state.selection.$from.parent.textContent).toBe('before')

      // ArrowDown at last line moves selection into next paragraph
      cm.dispatch({ selection: { anchor: cm.state.doc.length, head: cm.state.doc.length } })
      contentEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
      expect(view.state.selection.$from.parent.textContent).toBe('after')

      // Mod-Enter inserts a new paragraph after code_block
      cm.dispatch({ selection: { anchor: 0, head: 0 } })
      contentEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))
      expect(view.state.doc.childCount).toBe(4)
      expect(view.state.doc.child(2).type.name).toBe('paragraph')
    } finally {
      destroy()
    }
  })

  it('converts an empty code block to a paragraph on Backspace', () => {
    const { view, mount, destroy } = mountEditor({
      type: 'doc',
      content: [{ type: 'code_block' }],
    })

    try {
      const cm = getCmView(mount)
      cm.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }))
      expect(view.state.doc.firstChild?.type.name).toBe('paragraph')
    } finally {
      destroy()
    }
  })

  it('switches language via UI select, copies code to clipboard, and destroys cleanly', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    let latestOnChange: (val: string) => void = () => {}
    const selectDestroy = vi.fn()
    const ui: EditorUiHost = {
      icon: (target, name) => {
        target.dataset.icon = name
        return () => {
          delete target.dataset.icon
        }
      },
      select: (_target, props) => {
        latestOnChange = props.onChange
        return {
          update: (next) => {
            latestOnChange = next.onChange
          },
          destroy: selectDestroy,
        }
      },
      popupMenu: () => ({ update: () => {}, destroy: () => {} }),
      databaseBlock: () => ({ update: () => {}, destroy: () => {} }),
      queryBlock: () => ({ update: () => {}, destroy: () => {} }),
    }

    const { view, mount, destroy } = mountEditor({
      type: 'doc',
      content: [{ type: 'code_block', attrs: { language: 'javascript' }, content: [{ type: 'text', text: 'const z = 42' }] }],
    }, ui)

    try {
      latestOnChange('rust')
      expect(view.state.doc.firstChild?.attrs.language).toBe('rust')

      const copyBtn = mount.querySelector('.nv-code-copy-btn') as HTMLButtonElement
      expect(copyBtn).not.toBeNull()
      copyBtn.click()
      expect(writeText).toHaveBeenCalledWith('const z = 42')
      expect(copyBtn.dataset.copied).toBe('true')
    } finally {
      destroy()
      expect(selectDestroy).toHaveBeenCalled()
    }
  })

  it('does not blur CodeMirror on boundary escape and blocks mutations in read-only mode', () => {
    const { view, mount, destroy } = mountEditor({
      type: 'doc',
      content: [{ type: 'code_block' }],
    })

    try {
      const cm = getCmView(mount)
      cm.focus()
      const focusSpy = vi.spyOn(view, 'focus')

      // At start/end of document with no neighbor blocks, ArrowUp/ArrowDown should not steal focus
      cm.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
      cm.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
      expect(focusSpy).not.toHaveBeenCalled()

      // Switch to read-only via setProps({ editable }) without a doc change
      view.setProps({ editable: () => false })
      cm.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }))
      cm.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))
      expect(view.state.doc.childCount).toBe(1)
      expect(view.state.doc.firstChild?.type.name).toBe('code_block')

      // setSelection with matching anchor/head does not dispatch a redundant CM transaction
      const dispatchSpy = vi.spyOn(cm, 'dispatch')
      view.dispatch(view.state.tr)
      expect(dispatchSpy).not.toHaveBeenCalled()
    } finally {
      destroy()
    }
  })

  it('scopes active-line and active-line-gutter highlights to focused CodeMirror views', () => {
    const { mount, destroy } = mountEditor({
      type: 'doc',
      content: [{ type: 'code_block', content: [{ type: 'text', text: 'const a = 1' }] }],
    })

    try {
      expect(mount.querySelector('.cm-editor')).not.toBeNull()
      const styles = Array.from(document.querySelectorAll('style'))
        .map((el) => el.textContent ?? '')
        .join('\n')

      expect(styles).toMatch(/\.cm-activeLine\s*\{[^}]*background-color:\s*transparent/i)
      expect(styles).toMatch(/\.cm-focused\s+\.cm-activeLine\s*\{[^}]*color-mix\(in oklab,\s*var\(--accent\)\s+8%,\s*transparent\)/i)
      expect(styles).toMatch(/\.cm-focused\s+\.cm-activeLineGutter\s*\{[^}]*color:\s*var\(--text-secondary\)/i)
    } finally {
      destroy()
    }
  })

  it('lazy-mounts placeholder, activates on viewport intersection, and syncs state on setSelection', async () => {
    vi.useFakeTimers()
    const callbacks: IntersectionObserverCallback[] = []
    const origIo = globalThis.IntersectionObserver
    const origGetRect = HTMLElement.prototype.getBoundingClientRect

    HTMLElement.prototype.getBoundingClientRect = () =>
      ({ top: 5000, bottom: 5200, left: 0, right: 400, width: 400, height: 200, x: 0, y: 5000, toJSON: () => ({}) }) as DOMRect

    class MockIntersectionObserver {
      callback: IntersectionObserverCallback
      constructor(cb: IntersectionObserverCallback) {
        this.callback = cb
        callbacks.push(cb)
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    }

    globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver

    const codeBlocks = Array.from({ length: 9 }, (_, i) => ({
      type: 'code_block',
      attrs: { language: 'ts' },
      content: [{ type: 'text', text: `const x${i} = ${i}` }],
    }))
    const { view, mount, destroy } = mountEditor({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'intro' }] },
        ...codeBlocks,
      ],
    })

    try {
      await Promise.resolve()
      const doms = Array.from(mount.querySelectorAll('.nv-code-block')) as HTMLElement[]
      const dom = doms[0]
      expect(dom).not.toBeNull()
      expect(dom.dataset.viewportRenderState).toBe('suspended')
      expect(mount.querySelector('.cm-editor')).toBeNull()
      expect(dom.querySelector('.nv-code-placeholder')?.textContent).toContain('const x0 = 0')

      // update() while suspended updates placeholder
      view.dispatch(view.state.tr.insertText('2', 19))
      expect(dom.querySelector('.nv-code-placeholder')?.textContent).toContain('const x0 = 20')

      // setSelection() while suspended mounts CodeMirror AND marks viewport controller active
      view.focus()
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 9)))
      expect(dom.querySelector('.cm-editor')).not.toBeNull()
      expect(dom.dataset.viewportRenderState).toBe('active')
      expect(dom.style.minHeight).toBe('')

      // Activate remaining 8 code blocks, then move selection/focus outside and scroll all offscreen
      // so the LRU viewportRenderBudget (size 8) evicts and suspends the first block.
      for (let i = 1; i < doms.length; i += 1) {
        callbacks[i](
          [{ isIntersecting: true, intersectionRatio: 1, target: doms[i] } as unknown as IntersectionObserverEntry],
          {} as IntersectionObserver,
        )
      }
      await Promise.resolve()

      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)))
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      window.getSelection()?.removeAllRanges()
      for (let i = 0; i < doms.length; i += 1) {
        callbacks[i](
          [{ isIntersecting: false, intersectionRatio: 0, target: doms[i] } as unknown as IntersectionObserverEntry],
          {} as IntersectionObserver,
        )
      }
      await vi.advanceTimersByTimeAsync(6_500)
      expect(dom.dataset.viewportRenderState).toBe('suspended')
      expect(dom.querySelector('.cm-editor')).toBeNull()

      // Scrolling back into view re-mounts CodeMirror
      callbacks[0](
        [{ isIntersecting: true, intersectionRatio: 1, target: dom } as unknown as IntersectionObserverEntry],
        {} as IntersectionObserver,
      )
      await Promise.resolve()
      expect(dom.querySelector('.cm-editor')).not.toBeNull()
    } finally {
      destroy()
      HTMLElement.prototype.getBoundingClientRect = origGetRect
      globalThis.IntersectionObserver = origIo
      vi.useRealTimers()
    }
  })
})
