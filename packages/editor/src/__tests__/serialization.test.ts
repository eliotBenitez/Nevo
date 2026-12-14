import { describe, expect, it } from 'vitest'
import { nevoBaseSchema } from '../schema'
import { parseNoteContentToDoc, parseNoteContentToDocSafe, serializeDocToNoteContent } from '../serialization'
import type { BlockNode } from '../types/content'
import { DOMParser as ProseMirrorDOMParser, DOMSerializer } from 'prosemirror-model'

describe('serialization compatibility', () => {
  it('round-trips timestamped audio transcripts in JSON and clipboard HTML', () => {
    const transcript = [{ start: 1.2, end: 3.4, text: 'Hello <world>' }]
    const content: BlockNode = {
      type: 'doc',
      content: [{ type: 'media_block', attrs: { kind: 'audio', src: '.nevo/assets/speech.wav', transcript } }],
    }
    const doc = parseNoteContentToDoc(nevoBaseSchema, content)
    expect(serializeDocToNoteContent(doc).content?.[0].attrs?.transcript).toEqual(transcript)
    const wrapper = document.createElement('div')
    wrapper.append(DOMSerializer.fromSchema(nevoBaseSchema).serializeFragment(doc.content))
    const parsed = ProseMirrorDOMParser.fromSchema(nevoBaseSchema).parse(wrapper)
    expect(serializeDocToNoteContent(parsed).content?.[0].attrs?.transcript).toEqual(transcript)
  })

  it('round-trips raw audio bookmarks through JSON and clipboard DOM', () => {
    const bookmarks = [
      { id: 'b2', time: 20, label: 'Later', privateField: { keep: true } },
      { malformed: true },
    ]
    const content: BlockNode = {
      type: 'doc',
      content: [{ type: 'media_block', attrs: { kind: 'audio', src: 'lecture.mp3', bookmarks } }],
    }
    const doc = parseNoteContentToDoc(nevoBaseSchema, content)
    expect(serializeDocToNoteContent(doc).content?.[0]).toMatchObject({
      type: 'media_block',
      attrs: { src: 'lecture.mp3', bookmarks },
    })

    const fragment = DOMSerializer.fromSchema(nevoBaseSchema).serializeFragment(doc.content)
    const wrapper = document.createElement('div')
    wrapper.append(fragment)
    const reparsed = ProseMirrorDOMParser.fromSchema(nevoBaseSchema).parse(wrapper)
    expect(serializeDocToNoteContent(reparsed).content?.[0]).toMatchObject({
      type: 'media_block',
      attrs: { src: 'lecture.mp3', bookmarks },
    })
  })

  it('defaults legacy and malformed clipboard bookmark attributes safely', () => {
    const legacy = ProseMirrorDOMParser.fromSchema(nevoBaseSchema).parse(
      document.createElement('div'),
    )
    const malformed = document.createElement('div')
    malformed.innerHTML = '<div data-nevo-media-block="true" data-bookmarks="{bad"></div>'
    const parsed = ProseMirrorDOMParser.fromSchema(nevoBaseSchema).parse(malformed)
    expect(legacy.firstChild?.type.name).toBe('paragraph')
    expect(parsed.firstChild?.attrs.bookmarks).toEqual([])
  })

  it('round-trips an explicit audio layout and defaults legacy blocks to auto', () => {
    const content: BlockNode = {
      type: 'doc',
      content: [{ type: 'media_block', attrs: { kind: 'audio', src: 'podcast.mp3', audioLayout: 'player' } }],
    }
    const doc = parseNoteContentToDoc(nevoBaseSchema, content)
    expect(serializeDocToNoteContent(doc).content?.[0]).toMatchObject({
      type: 'media_block',
      attrs: { audioLayout: 'player' },
    })

    const fragment = DOMSerializer.fromSchema(nevoBaseSchema).serializeFragment(doc.content)
    const wrapper = document.createElement('div')
    wrapper.append(fragment)
    expect(wrapper.querySelector('[data-audio-layout]')?.getAttribute('data-audio-layout')).toBe('player')
    const reparsed = ProseMirrorDOMParser.fromSchema(nevoBaseSchema).parse(wrapper)
    expect(serializeDocToNoteContent(reparsed).content?.[0]).toMatchObject({
      type: 'media_block',
      attrs: { audioLayout: 'player' },
    })

    // A legacy block without the attribute parses to the `auto` default.
    const legacy = ProseMirrorDOMParser.fromSchema(nevoBaseSchema).parse(
      (() => {
        const div = document.createElement('div')
        div.innerHTML = '<div data-nevo-media-block="true" data-kind="audio" data-src="a.mp3"></div>'
        return div
      })(),
    )
    expect(legacy.firstChild?.attrs.audioLayout).toBe('auto')
  })

  it('round-trips rich block content and links', () => {
    const content: BlockNode = {
      type: 'doc',
      content: [
        {
          type: 'callout',
          attrs: { variant: 'info', icon: '💡' },
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Remember this' }] },
            { type: 'bullet_list', content: [{ type: 'list_item', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nested point' }] }] }] },
          ],
        },
        {
          type: 'checklist_item',
          attrs: { checked: true },
          content: [{ type: 'text', text: 'Done task' }],
        },
        {
          type: 'divider',
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Nevo',
              marks: [{ type: 'link', attrs: { href: 'https://nevo.app', title: null } }],
            },
          ],
        },
        {
          type: 'math_block',
          attrs: { latex: '\\\\int_0^1 x^2 dx', displayMode: true },
        },
        {
          type: 'paragraph',
          content: [{ type: 'math_inline', attrs: { latex: 'x^2 + y^2', displayMode: false } }],
        },
        {
          type: 'table',
          content: [
            {
              type: 'table_row',
              content: [
                {
                  type: 'table_header',
                  attrs: {
                    colspan: 1,
                    rowspan: 1,
                    colwidth: null,
                    formula: null,
                    align: 'center',
                    background: 'oklch(0.95 0.04 90)',
                    borderColor: null,
                    textColor: null,
                    padding: null,
                  },
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Head' }] }],
                },
              ],
            },
          ],
        },
        {
          type: 'image_block',
          attrs: { src: '.nevo/assets/image.png', alt: 'sample', caption: 'caption', sizePreset: 'medium', width: null, align: 'center' },
        },
        {
          type: 'code_block',
          attrs: { language: 'typescript' },
          content: [{ type: 'text', text: 'const value = 42' }],
        },
        {
          type: 'block_embed',
          attrs: { noteId: 'note-123', blockId: 'block-abc' },
        },
      ],
    }

    const doc = parseNoteContentToDoc(nevoBaseSchema, content)
    const serialized = serializeDocToNoteContent(doc)
    expect(serialized).toEqual(content)
  })

  it('keeps compatibility with old plain-text payloads', () => {
    const doc = parseNoteContentToDoc(nevoBaseSchema, 'legacy line')
    const serialized = serializeDocToNoteContent(doc)

    expect(serialized.type).toBe('doc')
    expect(serialized.content?.[0]?.type).toBe('paragraph')
  })

  it('normalizes legacy callouts with inline or empty content', () => {
    const legacyContent: BlockNode = {
      type: 'doc',
      content: [
        {
          type: 'callout',
          attrs: { variant: 'info', icon: '💡', text: 'legacy' },
          content: [{ type: 'text', text: 'Legacy callout' }],
        },
        {
          type: 'callout',
          attrs: { variant: 'warning', icon: '⚠️', text: '' },
          content: [],
        },
      ],
    }

    const serialized = serializeDocToNoteContent(parseNoteContentToDoc(nevoBaseSchema, legacyContent))

    expect(serialized).toEqual({
      type: 'doc',
      content: [
        {
          type: 'callout',
          attrs: { variant: 'info', icon: '💡' },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Legacy callout' }] }],
        },
        {
          type: 'callout',
          attrs: { variant: 'warning', icon: '⚠️' },
          content: [{ type: 'paragraph' }],
        },
      ],
    })
  })
})

describe('parseNoteContentToDocSafe', () => {
  it('reports degraded: false and the real doc for content the schema can parse', () => {
    const content: BlockNode = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello' }] }],
    }

    const result = parseNoteContentToDocSafe(nevoBaseSchema, content)

    expect(result.degraded).toBe(false)
    expect(serializeDocToNoteContent(result.doc)).toEqual(content)
  })

  it('reports degraded: false for legitimate legacy shapes normalizeNoteContent fixes up', () => {
    const legacyContent: BlockNode = {
      type: 'doc',
      content: [
        {
          type: 'callout',
          attrs: { variant: 'info', icon: '💡', text: 'legacy' },
          content: [{ type: 'text', text: 'Legacy callout' }],
        },
      ],
    }

    const result = parseNoteContentToDocSafe(nevoBaseSchema, legacyContent)

    expect(result.degraded).toBe(false)
  })

  it('reports degraded: true and a plain-text fallback doc for an unknown node type', () => {
    const content = {
      type: 'doc',
      content: [{ type: 'totally_unknown_block_type', attrs: { foo: 'bar' } }],
    }

    const result = parseNoteContentToDocSafe(nevoBaseSchema, content)

    expect(result.degraded).toBe(true)
    expect(result.doc.type.name).toBe('doc')
  })

  it('parseNoteContentToDoc keeps returning just the doc, matching prior behavior', () => {
    const content: BlockNode = { type: 'doc', content: [{ type: 'paragraph' }] }
    const doc = parseNoteContentToDoc(nevoBaseSchema, content)
    const safe = parseNoteContentToDocSafe(nevoBaseSchema, content)

    expect(serializeDocToNoteContent(doc)).toEqual(serializeDocToNoteContent(safe.doc))
  })

  it('strips legacy flashcard_block nodes without degrading the note', () => {
    const mixed: BlockNode = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Keep me' }] },
        { type: 'flashcard_block', attrs: { cardId: 'c1', front: 'Q', back: 'A', reversed: false } },
      ],
    }
    const mixedResult = parseNoteContentToDocSafe(nevoBaseSchema, mixed)
    expect(mixedResult.degraded).toBe(false)
    expect(serializeDocToNoteContent(mixedResult.doc)).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Keep me' }] }],
    })

    const onlyFlashcard: BlockNode = {
      type: 'doc',
      content: [{ type: 'flashcard_block', attrs: { cardId: 'c2', front: 'Q', back: 'A' } }],
    }
    const onlyResult = parseNoteContentToDocSafe(nevoBaseSchema, onlyFlashcard)
    expect(onlyResult.degraded).toBe(false)
    expect(serializeDocToNoteContent(onlyResult.doc)).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph' }],
    })
  })
})
