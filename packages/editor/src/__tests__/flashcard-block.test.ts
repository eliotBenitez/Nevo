// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { NodeSelection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { nevoBaseSchema } from '../schema'
import { createCoreCommands } from '../commands'
import { createNevoEditorState } from '../state'
import { parseNoteContentToDoc, serializeDocToNoteContent } from '../serialization'
import { clozeDecorationPluginKey } from '../plugins/cloze-decoration'
import { createFlashcardNodeView } from '../node-views/flashcard'

describe('flashcard_block & cloze decorations', () => {
  it('round-trips flashcard_block JSON and defaults legacy missing attrs', () => {
    const content = {
      type: 'doc',
      content: [
        {
          type: 'flashcard_block',
          attrs: {
            cardId: 'card-1',
            front: 'What is FSRS?',
            back: 'Spaced repetition scheduler',
            reversed: true,
          },
        },
        {
          type: 'flashcard_block',
          attrs: {},
        },
      ],
    }

    const doc = parseNoteContentToDoc(nevoBaseSchema, content)
    expect(doc.childCount).toBe(2)
    expect(doc.child(0).type.name).toBe('flashcard_block')
    expect(doc.child(0).attrs).toMatchObject({
      cardId: 'card-1',
      front: 'What is FSRS?',
      back: 'Spaced repetition scheduler',
      reversed: true,
    })
    expect(doc.child(1).attrs).toMatchObject({
      cardId: '',
      front: '',
      back: '',
      reversed: false,
    })

    const serialized = serializeDocToNoteContent(doc)
    expect(serialized.content?.[0]?.attrs).toMatchObject({
      cardId: 'card-1',
      front: 'What is FSRS?',
      back: 'Spaced repetition scheduler',
      reversed: true,
    })
  })

  it('inserts, updates, and removes flashcard_block via core commands', () => {
    const { state } = createNevoEditorState({
      schema: nevoBaseSchema,
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    })
    const core = createCoreCommands(nevoBaseSchema)

    let nextState = state
    const applied = core.insertFlashcard({
      cardId: 'c-42',
      front: 'Q',
      back: 'A',
      reversed: false,
    })(nextState, (tr) => {
      nextState = nextState.apply(tr)
    })
    expect(applied).toBe(true)

    let blockPos = -1
    nextState.doc.descendants((node, pos) => {
      if (node.type.name === 'flashcard_block') {
        blockPos = pos
        return false
      }
      return true
    })
    expect(blockPos).toBeGreaterThanOrEqual(0)

    nextState = nextState.apply(nextState.tr.setSelection(NodeSelection.create(nextState.doc, blockPos)))
    const updated = core.updateFlashcardAtSelection({ front: 'Updated Q', reversed: true })(
      nextState,
      (tr) => {
        nextState = nextState.apply(tr)
      },
    )
    expect(updated).toBe(true)
    expect(nextState.doc.nodeAt(blockPos)?.attrs.front).toBe('Updated Q')
    expect(nextState.doc.nodeAt(blockPos)?.attrs.reversed).toBe(true)

    const removed = core.removeFlashcardAtSelection(nextState, (tr) => {
      nextState = nextState.apply(tr)
    })
    expect(removed).toBe(true)
    let remaining = 0
    nextState.doc.descendants((node) => {
      if (node.type.name === 'flashcard_block') remaining += 1
    })
    expect(remaining).toBe(0)
  })

  it('decorates inline cloze syntax outside code blocks and inline code', () => {
    const { state } = createNevoEditorState({
      schema: nevoBaseSchema,
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Mitochondria produces {{c1::ATP::energy}} and ' },
              { type: 'text', text: '{{code_ignored}}', marks: [{ type: 'code' }] },
              { type: 'text', text: ' {{NADH}}.' },
            ],
          },
          {
            type: 'code_block',
            content: [{ type: 'text', text: '{{ignored_in_code_block}}' }],
          },
        ],
      },
    })

    const decos = clozeDecorationPluginKey.getState(state)
    expect(decos).toBeTruthy()
    const found = decos!.find()
    expect(found).toHaveLength(2)
  })

  it('renders flashcard node view and cleans up on destroy', () => {
    const { state } = createNevoEditorState({
      schema: nevoBaseSchema,
      content: {
        type: 'doc',
        content: [
          {
            type: 'flashcard_block',
            attrs: { cardId: 'nv-1', front: 'Front', back: 'Back', reversed: false },
          },
        ],
      },
    })
    const host = document.createElement('div')
    const view = new EditorView(host, { state })
    const node = state.doc.child(0)
    const nv = createFlashcardNodeView(node, view, () => 0)
    const inputs = nv.dom.querySelectorAll('textarea')
    expect(inputs).toHaveLength(2)
    expect(inputs[0]?.value).toBe('Front')
    expect(inputs[1]?.value).toBe('Back')
    nv.destroy?.()
    view.destroy()
  })

  it('re-keys duplicate flashcard_block cardId on paste/duplication', () => {
    const { state } = createNevoEditorState({
      schema: nevoBaseSchema,
      content: {
        type: 'doc',
        content: [
          {
            type: 'flashcard_block',
            attrs: { cardId: 'dup-card-1', front: 'Q1', back: 'A1', reversed: false },
          },
          { type: 'paragraph' },
        ],
      },
    })

    const duplicateNode = nevoBaseSchema.nodes.flashcard_block!.create({
      cardId: 'dup-card-1',
      front: 'Q1 copy',
      back: 'A1 copy',
      reversed: false,
    })
    const nextState = state.apply(state.tr.insert(state.doc.content.size, duplicateNode))

    expect(nextState.doc.child(0).attrs.cardId).toBe('dup-card-1')
    const secondCardId = nextState.doc.child(2).attrs.cardId
    expect(typeof secondCardId).toBe('string')
    expect(secondCardId.length).toBeGreaterThan(0)
    expect(secondCardId).not.toBe('dup-card-1')
  })
})
