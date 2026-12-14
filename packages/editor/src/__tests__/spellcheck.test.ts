import { describe, expect, it, vi } from 'vitest'
import { EditorView } from 'prosemirror-view'
import { undo } from 'prosemirror-history'
import { nevoBaseSchema } from '../schema'
import { createNevoEditorState } from '../state'
import {
  extractCheckableBlocks,
  mapUtf16SpanToPmRange,
} from '../plugins/spellcheck-extract'
import {
  getSpellErrorAtPos,
  ignoreSpellWord,
  refreshSpellcheck,
  replaceSpellRange,
  spellcheckPluginKey,
} from '../plugins/spellcheck'
import type { BlockNode } from '../types/content'

function makeDoc(content: BlockNode['content']): BlockNode {
  return {
    type: 'doc',
    content,
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
}

describe('spellcheck-extract', () => {
  it('skips code_block, inline code marks, links, and inline atoms while keeping UTF-16 offsets', () => {
    const setup = createNevoEditorState({
      schema: nevoBaseSchema,
      content: makeDoc([
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '😀 превет ' },
            { type: 'text', text: 'badCode', marks: [{ type: 'code' }] },
            { type: 'text', text: ' wrld' },
          ],
        },
        {
          type: 'code_block',
          content: [{ type: 'text', text: 'const x = badVarName' }],
        },
      ]),
    })

    const blocks = extractCheckableBlocks(setup.state.doc)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('😀 превет   wrld')

    const ruRange = mapUtf16SpanToPmRange(blocks[0].segments, 3, 9)
    expect(ruRange).not.toBeNull()
    expect(setup.state.doc.textBetween(ruRange!.from, ruRange!.to)).toBe('превет')

    const enRange = mapUtf16SpanToPmRange(blocks[0].segments, 12, 16)
    expect(enRange).not.toBeNull()
    expect(setup.state.doc.textBetween(enRange!.from, enRange!.to)).toBe('wrld')
  })
})

describe('spellcheck plugin', () => {
  it('decorates misspelled words, supports ignore, replaceSpellRange + undo, and refresh', async () => {
    let enabled = true
    const checkBlocks = vi.fn(async (blocks: Array<{ id: string; text: string }>) =>
      blocks.map((block) => {
        const idx = block.text.indexOf('wrld')
        return {
          id: block.id,
          errors: idx >= 0 ? [{ from: idx, to: idx + 4, word: 'wrld' }] : [],
        }
      }),
    )

    const root = document.createElement('div')
    document.body.appendChild(root)

    const setup = createNevoEditorState({
      schema: nevoBaseSchema,
      content: makeDoc([
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Hello wrld' }],
        },
      ]),
      spellcheck: {
        enabled: () => enabled,
        checkBlocks,
        debounceMs: 20,
      },
    })

    const view = new EditorView(root, { state: setup.state })
    await flushMicrotasks()

    expect(checkBlocks).toHaveBeenCalledTimes(1)
    const decoAtError = getSpellErrorAtPos(view.state, 8)
    expect(decoAtError).not.toBeNull()
    expect(decoAtError?.word).toBe('wrld')
    expect(view.state.doc.textBetween(decoAtError!.from, decoAtError!.to)).toBe('wrld')

    // Replace + Undo preserves prosemirror-history.
    expect(replaceSpellRange(view, decoAtError!.from, decoAtError!.to, 'world')).toBe(true)
    expect(view.state.doc.textContent).toBe('Hello world')
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(view.state.doc.textContent).toBe('Hello wrld')

    // Ignore word clears its decoration in current session.
    refreshSpellcheck(view, false)
    await flushMicrotasks()
    expect(getSpellErrorAtPos(view.state, 8)).not.toBeNull()
    ignoreSpellWord(view, 'wrld')
    expect(getSpellErrorAtPos(view.state, 8)).toBeNull()

    // Disabling clears decorations.
    enabled = false
    refreshSpellcheck(view, true)
    expect(spellcheckPluginKey.getState(view.state)?.decorations.find()).toHaveLength(0)

    view.destroy()
    root.remove()
  })

  it('reuses a shared block cache across note switches without re-invoking checkBlocks', async () => {
    const sharedCache = new Map()
    const checkBlocks = vi.fn(async (blocks: Array<{ id: string; text: string }>) =>
      blocks.map((block) => ({
        id: block.id,
        errors: block.text.includes('wrld')
          ? [{ from: block.text.indexOf('wrld'), to: block.text.indexOf('wrld') + 4, word: 'wrld' }]
          : [],
      })),
    )

    const root1 = document.createElement('div')
    document.body.appendChild(root1)
    const setup1 = createNevoEditorState({
      schema: nevoBaseSchema,
      content: makeDoc([{ type: 'paragraph', content: [{ type: 'text', text: 'Hello wrld' }] }]),
      spellcheck: { enabled: () => true, checkBlocks, cache: sharedCache, debounceMs: 20 },
    })
    const view1 = new EditorView(root1, { state: setup1.state })
    await flushMicrotasks()
    expect(checkBlocks).toHaveBeenCalledTimes(1)
    view1.destroy()
    root1.remove()

    const root2 = document.createElement('div')
    document.body.appendChild(root2)
    const setup2 = createNevoEditorState({
      schema: nevoBaseSchema,
      content: makeDoc([{ type: 'paragraph', content: [{ type: 'text', text: 'Hello wrld' }] }]),
      spellcheck: { enabled: () => true, checkBlocks, cache: sharedCache, initialDelayMs: 150 },
    })
    let view2: EditorView
    // Closing over `view2` in dispatchTransaction must not throw a TDZ ReferenceError
    // during EditorView construction on cache hit.
    // eslint-disable-next-line prefer-const
    view2 = new EditorView(root2, {
      state: setup2.state,
      dispatchTransaction(tr) {
        view2.updateState(view2.state.apply(tr))
      },
    })
    await flushMicrotasks()
    expect(checkBlocks).toHaveBeenCalledTimes(1)
    expect(getSpellErrorAtPos(view2.state, 8)?.word).toBe('wrld')
    view2.destroy()
    root2.remove()
  })
})
