import { afterEach, describe, expect, it } from 'vitest'
import { DOMParser as PMDOMParser, DOMSerializer } from 'prosemirror-model'
import { EditorState, NodeSelection, TextSelection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { nevoBaseSchema } from '../schema'
import { createCoreCommands } from '../commands'
import { createDateSuggestPlugin, acceptDateSuggestion, getDateSuggestState } from '../date-suggest'
import { parseNoteContentToDoc, serializeDocToNoteContent } from '../serialization'
import { formatDateOnly } from '../../utils/dateOnly'

const schema = nevoBaseSchema
const commands = createCoreCommands(schema)

function paragraphState(text: string, plugins = [createDateSuggestPlugin()]): EditorState {
  const doc = schema.node('doc', null, [schema.node('paragraph', null, text ? [schema.text(text)] : [])])
  const state = EditorState.create({ schema, doc, plugins })
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1 + text.length)))
}

function isoOffset(days: number): string {
  const now = new Date()
  return formatDateOnly(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days))
}

describe('date_mention schema node', () => {
  it('is registered as an inline atom', () => {
    const spec = schema.nodes.date_mention
    expect(spec).toBeDefined()
    expect(spec.isInline).toBe(true)
    expect(spec.isAtom).toBe(true)
  })

  it('round-trips through JSON and through the note content serializer', () => {
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [schema.text('Due '), schema.node('date_mention', { date: '2026-11-15' })]),
    ])
    const restored = schema.nodeFromJSON(JSON.parse(JSON.stringify(doc.toJSON())))
    expect(restored.eq(doc)).toBe(true)

    const reparsed = parseNoteContentToDoc(schema, serializeDocToNoteContent(doc))
    expect(reparsed.firstChild?.lastChild?.type.name).toBe('date_mention')
    expect(reparsed.firstChild?.lastChild?.attrs.date).toBe('2026-11-15')
  })

  it('round-trips through toDOM/parseDOM', () => {
    const node = schema.node('date_mention', { date: '2026-11-15' })
    const dom = DOMSerializer.fromSchema(schema).serializeNode(node) as HTMLElement
    expect(dom.tagName).toBe('TIME')
    expect(dom.getAttribute('datetime')).toBe('2026-11-15')

    const wrapper = document.createElement('p')
    wrapper.append(dom)
    const parsed = PMDOMParser.fromSchema(schema).parse(wrapper)
    expect(parsed.firstChild?.firstChild?.attrs.date).toBe('2026-11-15')
  })

  it('leaves documents without the node untouched', () => {
    const legacy = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Plain @ text' }] }] }
    const doc = schema.nodeFromJSON(legacy)
    expect(doc.textContent).toBe('Plain @ text')
    expect(JSON.stringify(doc.toJSON())).not.toContain('date_mention')
  })
})

describe('date mention commands', () => {
  it('inserts a chip at the selection with the given date', () => {
    const state = paragraphState('ab', [])
    let next = state
    expect(commands.insertDateMention('2026-11-15')(state, tr => { next = state.apply(tr) })).toBe(true)
    // leafText: the chip reads as its ISO date in plain text.
    expect(next.doc.firstChild?.textContent).toBe('ab2026-11-15')
    const chip = next.doc.firstChild?.lastChild
    expect(chip?.type.name).toBe('date_mention')
    expect(chip?.attrs.date).toBe('2026-11-15')
    expect(next.selection).toBeInstanceOf(NodeSelection)
  })

  it('selects the chip even when a block selection makes it land in a new paragraph', () => {
    const doc = schema.node('doc', null, [schema.node('horizontal_rule'), schema.node('paragraph')])
    const state = EditorState.create({ schema, doc, selection: NodeSelection.create(doc, 0) })
    let next = state
    commands.insertDateMention('2026-11-15')(state, tr => { next = state.apply(tr) })
    expect(next.selection).toBeInstanceOf(NodeSelection)
    expect((next.selection as NodeSelection).node.type.name).toBe('date_mention')
  })

  it('defaults to today when no date is given', () => {
    const state = paragraphState('', [])
    let next = state
    commands.commands.get('core.dateMention.insert')?.(state, tr => { next = state.apply(tr) })
    expect(next.doc.firstChild?.firstChild?.attrs.date).toBe(isoOffset(0))
  })

  it('updates and removes a chip by position', () => {
    const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.node('date_mention', { date: '2026-11-15' })])])
    const state = EditorState.create({ schema, doc })

    let updated = state
    expect(commands.updateDateMention(1, '2026-12-01')(state, tr => { updated = state.apply(tr) })).toBe(true)
    expect(updated.doc.firstChild?.firstChild?.attrs.date).toBe('2026-12-01')

    let removed = state
    expect(commands.removeDateMention(1)(state, tr => { removed = state.apply(tr) })).toBe(true)
    expect(removed.doc.firstChild?.childCount).toBe(0)

    expect(commands.updateDateMention(0, '2026-12-01')(state)).toBe(false)
  })
})

describe('date suggest trigger', () => {
  it('opens for @ at the start of text and after whitespace', () => {
    // A bare `@` stays plain text so `@` + Enter is still a line break.
    expect(getDateSuggestState(paragraphState('@')).open).toBe(false)
    expect(getDateSuggestState(paragraphState('@t')).open).toBe(true)
    const state = paragraphState('meet @tom')
    const suggest = getDateSuggestState(state)
    expect(suggest.open).toBe(true)
    expect(suggest.query).toBe('tom')
    expect(suggest.range).toEqual({ from: 6, to: 10 })
  })

  it('keeps Enter as a line break after a bare @', () => {
    const editor = new EditorView(document.createElement('div'), { state: paragraphState('ping @') })
    const handled = editor.someProp('handleKeyDown', handler => handler(editor, new KeyboardEvent('keydown', { key: 'Enter' })))
    expect(handled).toBeFalsy()
    editor.destroy()
  })

  it('does not open after letters, e.g. inside an e-mail address', () => {
    expect(getDateSuggestState(paragraphState('a@b.c')).open).toBe(false)
    expect(getDateSuggestState(paragraphState('mail me@')).open).toBe(false)
  })

  it('stays closed when nothing matches the query', () => {
    expect(getDateSuggestState(paragraphState('@xyzzy')).open).toBe(false)
  })

  it('stays closed without a date_mention node in the schema-registered plugin state', () => {
    expect(getDateSuggestState(paragraphState('@', [])).open).toBe(false)
  })
})

describe('accepting a date suggestion', () => {
  let view: EditorView | null = null
  afterEach(() => {
    view?.destroy()
    view = null
  })

  it('replaces the typed @query with the chip and keeps the caret after it', () => {
    view = new EditorView(document.createElement('div'), { state: paragraphState('meet @tom') })
    expect(acceptDateSuggestion(view)).toBe(true)

    const paragraph = view.state.doc.firstChild
    expect(paragraph?.textContent).toBe(`meet ${isoOffset(1)}`)
    expect(paragraph?.lastChild?.type.name).toBe('date_mention')
    expect(paragraph?.lastChild?.attrs.date).toBe(isoOffset(1))
    expect(view.state.selection.from).toBe(view.state.doc.firstChild!.nodeSize - 1)
    expect(getDateSuggestState(view.state).open).toBe(false)
  })

  it('does nothing when the popup is closed', () => {
    view = new EditorView(document.createElement('div'), { state: paragraphState('plain') })
    expect(acceptDateSuggestion(view)).toBe(false)
  })

  it('stays dismissed after Escape until the trigger goes away', () => {
    view = new EditorView(document.createElement('div'), { state: paragraphState('@t') })
    const event = new KeyboardEvent('keydown', { key: 'Escape' })
    view.someProp('handleKeyDown', handler => handler(view!, event))
    expect(getDateSuggestState(view.state).open).toBe(false)

    view.dispatch(view.state.tr.insertText('o'))
    expect(getDateSuggestState(view.state).open).toBe(false)
  })
})
