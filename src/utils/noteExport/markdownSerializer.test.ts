import { describe, expect, it } from 'vitest'
import { serializeNoteToMarkdown } from './markdownSerializer'
import { parseMarkdownToBlockNode } from '../noteImport/markdownParser'
import type { NoteDocument } from '../../types/note'

function noteWith(content: unknown): NoteDocument {
  return {
    id: 'n1',
    title: 'Test',
    icon: '📄',
    folderId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    content: { type: 'doc', content: content as any } as any,
  }
}

describe('serializeNoteToMarkdown — date_mention', () => {
  it('emits the ISO date as plain text', () => {
    const note = noteWith([{
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Due ' },
        { type: 'date_mention', attrs: { date: '2026-11-15' } },
      ],
    }])
    expect(serializeNoteToMarkdown(note, 'assets').markdown).toContain('Due 2026-11-15')
  })
})

describe('serializeNoteToMarkdown — internal_link', () => {
  it('emits [[Title]] when there is no alias', () => {
    const note = noteWith([{
      type: 'paragraph',
      content: [{
        type: 'text',
        text: 'Ideas',
        marks: [{ type: 'internal_link', attrs: { noteId: 'id-1', title: 'Ideas', anchor: null, alias: null } }],
      }],
    }])
    expect(serializeNoteToMarkdown(note, 'assets').markdown).toContain('[[Ideas]]')
  })

  it('emits [[Title|Alias]] when an alias differs from the visible text', () => {
    const note = noteWith([{
      type: 'paragraph',
      content: [{
        type: 'text',
        text: 'my note',
        marks: [{ type: 'internal_link', attrs: { noteId: 'id-1', title: 'Ideas', anchor: null, alias: 'my note' } }],
      }],
    }])
    expect(serializeNoteToMarkdown(note, 'assets').markdown).toContain('[[Ideas|my note]]')
  })

  it('falls back to visible text when title is missing (legacy links)', () => {
    const note = noteWith([{
      type: 'paragraph',
      content: [{
        type: 'text',
        text: 'Visible',
        marks: [{ type: 'internal_link', attrs: { noteId: 'id-1', anchor: null, title: null, alias: null } }],
      }],
    }])
    expect(serializeNoteToMarkdown(note, 'assets').markdown).toContain('[[Visible]]')
  })

  it('omits the alias form when the alias equals the target title', () => {
    const note = noteWith([{
      type: 'paragraph',
      content: [{
        type: 'text',
        text: 'Ideas',
        marks: [{ type: 'internal_link', attrs: { noteId: 'id-1', title: 'Ideas', anchor: null, alias: 'Ideas' } }],
      }],
    }])
    // alias === title → no `|alias` suffix, just [[Ideas]]
    expect(serializeNoteToMarkdown(note, 'assets').markdown).toContain('[[Ideas]]')
    expect(serializeNoteToMarkdown(note, 'assets').markdown).not.toContain('[[Ideas|')
  })
})

describe('serializeNoteToMarkdown — block types', () => {
  it('embeds a drawing svgPreview as a data-uri image', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>'
    const note = noteWith([{ type: 'draw_block', attrs: { drawId: 'd1', svgPreview: svg, title: 'Sketch' } }])
    const md = serializeNoteToMarkdown(note, 'assets').markdown
    expect(md).toContain('![Sketch](data:image/svg+xml;charset=utf-8,')
    expect(md).toContain(encodeURIComponent(svg))
  })

  it('skips an empty drawing but keeps its title', () => {
    const note = noteWith([{ type: 'draw_block', attrs: { drawId: 'd1', svgPreview: '', title: 'Empty' } }])
    expect(serializeNoteToMarkdown(note, 'assets').markdown).toContain('_Empty_')
  })

  it('emits a fenced block for vega charts', () => {
    const note = noteWith([{ type: 'vega_block', attrs: { spec: '{"mark":"bar"}' } }])
    expect(serializeNoteToMarkdown(note, 'assets').markdown).toContain('```vega-lite\n{"mark":"bar"}\n```')
  })

  it('uses the basename of a backslash asset src', () => {
    const note = noteWith([{ type: 'image_block', attrs: { src: 'C:\\ws\\assets\\a.png', alt: 'A' } }])
    const { markdown, assetSrcs } = serializeNoteToMarkdown(note, 'assets')
    expect(markdown).toContain('![A](assets/a.png)')
    expect(assetSrcs).toEqual(['C:\\ws\\assets\\a.png'])
  })

  it('links media assets through the assets folder', () => {
    const note = noteWith([{ type: 'media_block', attrs: { kind: 'audio', src: '.nevo/assets/a.mp3', name: 'Track' } }])
    const { markdown, assetSrcs } = serializeNoteToMarkdown(note, 'assets')
    expect(markdown).toContain('[Track](assets/a.mp3)')
    expect(assetSrcs).toEqual(['.nevo/assets/a.mp3'])
  })

  it('exports audio transcripts with timestamps and escaped text', () => {
    const note = noteWith([{ type: 'media_block', attrs: {
      kind: 'audio', src: '.nevo/assets/a.mp3', name: 'Track',
      transcript: [{ start: 1, end: 3, text: 'Hello **world**\n<bad>' }],
    } }])
    const { markdown } = serializeNoteToMarkdown(note, 'assets')
    expect(markdown).toContain('Transcript:')
    expect(markdown).toContain('0:01 — Hello \\*\\*world\\*\\* \\<bad\\>')
  })

  it('renders valid audio bookmarks as escaped readable Markdown without changing asset collection', () => {
    const note = noteWith([{
      type: 'media_block',
      attrs: {
        kind: 'audio', src: '.nevo/assets/a.mp3', name: 'Track',
        bookmarks: [
          { id: 'later', time: 65, label: 'Later **chapter**\nnext line' },
          { id: 'first', time: 2, label: 'Intro [start]' },
        ],
      },
    }])
    const { markdown, assetSrcs } = serializeNoteToMarkdown(note, 'assets')

    expect(markdown).toContain('[Track](assets/a.mp3)')
    expect(markdown).toContain('0:02 — Intro \\[start\\]')
    expect(markdown).toContain('1:05 — Later \\*\\*chapter\\*\\* next line')
    expect(assetSrcs).toEqual(['.nevo/assets/a.mp3'])
  })

  it('omits invalid and empty audio bookmarks and leaves video output unchanged', () => {
    const note = noteWith([
      { type: 'media_block', attrs: { kind: 'audio', src: '.nevo/assets/a.mp3', bookmarks: [{ id: 'bad', time: Infinity, label: 'bad' }] } },
      { type: 'media_block', attrs: { kind: 'video', src: '.nevo/assets/v.mp4', name: 'Clip', bookmarks: [{ id: 'ok', time: 1, label: 'ignored' }] } },
    ])
    const { markdown } = serializeNoteToMarkdown(note, 'assets')

    expect(markdown).not.toContain('bad')
    expect(markdown).not.toContain('ignored')
  })

  it('keeps the legacy Markdown output and deduplicated assets for audio without usable bookmarks', () => {
    const note = noteWith([
      { type: 'media_block', attrs: { kind: 'audio', src: '.nevo/assets/a.mp3', name: 'Track', bookmarks: [] } },
      { type: 'media_block', attrs: { kind: 'audio', src: '.nevo/assets/a.mp3', name: 'Track', bookmarks: [{ id: '', time: 1, label: 'ignored' }] } },
    ])
    const { markdown, assetSrcs } = serializeNoteToMarkdown(note, 'assets')

    expect(markdown).toBe('# Test\n\n[Track](assets/a.mp3)\n\n[Track](assets/a.mp3)')
    expect(assetSrcs).toEqual(['.nevo/assets/a.mp3'])
  })

  it('renders note embeds, external embeds and toggles', () => {
    const note = noteWith([
      { type: 'note_embed', attrs: { noteId: 'n2', title: 'Other', previewText: 'Preview' } },
      { type: 'embed_block', attrs: { url: 'https://youtu.be/x', title: 'Clip' } },
      {
        type: 'toggle',
        content: [
          { type: 'toggle_title', content: [{ type: 'text', text: 'Summary' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'Hidden body' }] },
        ],
      },
    ])
    const md = serializeNoteToMarkdown(note, 'assets').markdown
    expect(md).toContain('> **Other**')
    expect(md).toContain('> Preview')
    expect(md).toContain('[Clip](https://youtu.be/x)')
    expect(md).toContain('<summary>Summary</summary>')
    expect(md).toContain('Hidden body')
  })
})

describe('serializeNoteToMarkdown — html_block', () => {
  it('round-trips through the Markdown importer, blank lines and backticks included', () => {
    const code = '<div style="color:red">Hi</div>\n\n<p>```x```</p>'
    const note = noteWith([
      { type: 'paragraph', content: [{ type: 'text', text: 'before' }] },
      { type: 'html_block', attrs: { code, height: 300 } },
      { type: 'paragraph', content: [{ type: 'text', text: 'after' }] },
    ])
    const { markdown } = serializeNoteToMarkdown(note, 'assets')
    expect(markdown).toContain('````html nevo-html-block height=300\n')
    const parsed = parseMarkdownToBlockNode(markdown, 'Test')
    expect(parsed.content.content).toContainEqual({ type: 'html_block', attrs: { code, height: 300 } })
  })
})

describe('serializeNoteToMarkdown — flashcard_block', () => {
  it('renders Q&A blockquote', () => {
    const note = noteWith([
      {
        type: 'flashcard_block',
        attrs: { cardId: 'c1', front: 'What is FSRS?', back: 'Spaced repetition', reversed: false },
      },
    ])
    const { markdown } = serializeNoteToMarkdown(note, 'assets')
    expect(markdown).toContain('> **Q:** What is FSRS?\n>\n> **A:** Spaced repetition')
  })

  it('preserves backslashes in inline math and inline code inside table cells', () => {
    const note = noteWith([
      {
        type: 'table',
        content: [
          {
            type: 'table_row',
            content: [
              { type: 'table_header', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Formula' }] }] },
              { type: 'table_header', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Path' }] }] },
            ],
          },
          {
            type: 'table_row',
            content: [
              {
                type: 'table_cell',
                content: [{ type: 'paragraph', content: [{ type: 'math_inline', attrs: { latex: '\\alpha + \\beta | \\gamma' } }] }],
              },
              {
                type: 'table_cell',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'C:\\path|file', marks: [{ type: 'code' }] }] }],
              },
            ],
          },
        ],
      },
    ])
    const { markdown } = serializeNoteToMarkdown(note, 'assets')
    expect(markdown).toContain('$\\alpha + \\beta \\| \\gamma$')
    expect(markdown).toContain('`C:\\path\\|file`')
  })
})
