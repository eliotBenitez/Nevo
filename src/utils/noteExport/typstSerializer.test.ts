import { describe, expect, it } from 'vitest'
import type { NoteDocument } from '../../types/note'
import { serializeNoteToTypst } from './typstSerializer'

function note(content: NoteDocument['content']): NoteDocument {
  return {
    id: 'n1', title: 'Doc', icon: '', folderId: null,
    createdAt: '', updatedAt: '', content,
  }
}

describe('serializeNoteToTypst', () => {
  it('exports audio transcripts as timestamped escaped text', () => {
    const { source } = serializeNoteToTypst(note({ type: 'doc', content: [
      { type: 'media_block', attrs: { kind: 'audio', name: 'Track',
        transcript: [{ start: 1, end: 2, text: 'Hello #world' }] } },
    ] }))
    expect(source).toContain('Transcript')
    expect(source).toContain('0:01 — Hello \\#world')
  })

  it('emits a page preamble and title', () => {
    const { source } = serializeNoteToTypst(note({ type: 'doc', content: [] }))
    expect(source).toContain('#set page(paper: "a4"')
    expect(source).toContain('#heading(level: 1, numbering: none, outlined: false)[Doc]')
    expect(source).not.toContain('#set heading(numbering')
    expect(source).not.toContain('#outline()')
  })

  it('uses the centered proof title and italic lead only for proof previews', () => {
    const doc = note({ type: 'doc', content: [{
      type: 'paragraph',
      content: [{ type: 'text', text: 'Introductory lead.' }],
    }] })
    const { source: regular } = serializeNoteToTypst(doc)
    const { source: proof } = serializeNoteToTypst(doc, undefined, { proofEdition: true })
    expect(regular).toContain('#heading(level: 1, numbering: none, outlined: false)[Doc]')
    expect(proof).toContain('#align(center)[#text(23.5pt, weight: "bold")[Doc]]')
    expect(proof).toContain('#align(center)[#text(13.5pt, style: "italic", fill: luma(95))[Introductory lead.]]')
    expect(proof).toContain('footer: context [#align(right)[#counter(page).display("1 / 1", both: true)]]')
  })

  it('does not add automatic heading numbers on top of proof headings', () => {
    const { source } = serializeNoteToTypst(note({ type: 'doc', content: [] }), {
      paperFormat: 'A4', orientation: 'portrait', fontSize: 11, fontFamily: '',
      marginPreset: 'narrow', lineSpacing: 'normal', pageNumbers: false,
      headingNumbers: true, tableOfContents: false, titlePage: false, runningHeader: false,
    }, { proofEdition: true })
    expect(source).not.toContain('#set heading(numbering: "1.1.")')
  })

  it('reflects document options in the preamble', () => {
    const { source } = serializeNoteToTypst(note({ type: 'doc', content: [] }), {
      paperFormat: 'A4', orientation: 'portrait', fontSize: 11, fontFamily: 'Times New Roman',
      marginPreset: 'normal', lineSpacing: 'relaxed', pageNumbers: true,
      headingNumbers: true, tableOfContents: true, titlePage: true, runningHeader: true,
    })
    expect(source).toContain('numbering: "1"')
    expect(source).toContain('font: ("Times New Roman", "Libertinus Serif")')
    expect(source).toContain('leading: 0.9em')
    expect(source).toContain('#set heading(numbering: "1.1.")')
    expect(source).toContain('#outline()\n#pagebreak()')
    expect(source).toContain('#align(center + horizon)')
    expect(source).toContain('header: [')
  })

  it('uses the embedded fallback font when none is selected', () => {
    const { source } = serializeNoteToTypst(note({ type: 'doc', content: [] }))
    expect(source).toContain('font: "Libertinus Serif"')
  })

  it('renders internal links as clickable deep links', () => {
    const { source } = serializeNoteToTypst(note({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{ type: 'text', text: 'see note', marks: [{ type: 'internal_link', attrs: { noteId: 'abc-123' } }] }],
      }],
    }))
    expect(source).toContain('#link("nevo://note/abc-123")[see note]')
  })

  it('maps headings, marks and code blocks', () => {
    const { source } = serializeNoteToTypst(note({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'bold', marks: [{ type: 'strong' }] }] },
        { type: 'code_block', attrs: { language: 'rust' }, content: [{ type: 'text', text: 'fn main() {}' }] },
      ],
    }))
    expect(source).toContain('== Title')
    expect(source).toContain('#strong[bold]')
    expect(source).toContain('#raw(block: true, lang: "rust", "fn main() {}")')
  })

  it('terminates inline calls so following text is not parsed as a field access', () => {
    const { source } = serializeNoteToTypst(note({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Важно', marks: [{ type: 'strong' }] },
          { type: 'text', text: '.При этом' },
          { type: 'hard_break' },
          { type: 'text', text: 'x', marks: [{ type: 'code' }] },
          { type: 'text', text: '.len' },
        ],
      }],
    }))
    expect(source).toContain('#strong[Важно];.При этом#linebreak();#raw("x");.len')
  })

  it('escapes typst special characters in text', () => {
    const { source } = serializeNoteToTypst(note({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a #b $c* _d' }] }],
    }))
    expect(source).toContain('a \\#b \\$c\\* \\_d')
  })

  it('escapes slash-led text so typst does not parse it as a term list', () => {
    const { source } = serializeNoteToTypst(note({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '/ first line' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '/ second line' }] },
      ],
    }))
    expect(source).toContain('\\/ first line')
    expect(source).toContain('\\/ second line')
  })

  it('exports date mentions as ISO text', () => {
    const { source } = serializeNoteToTypst(note({ type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'Due ' },
      { type: 'date_mention', attrs: { date: '2026-11-15' } },
    ] }] }))
    expect(source).toContain('Due 2026-11-15')
  })

  it('converts math to native typst markup', () => {
    const { source } = serializeNoteToTypst(note({
      type: 'doc',
      content: [
        { type: 'math_block', attrs: { latex: '\\frac{1}{2}' } },
        {
          type: 'paragraph',
          content: [
            { type: 'math_inline', attrs: { latex: 'x^2' } },
            { type: 'text', text: ' ' },
            { type: 'math_inline', attrs: { latex: '^2' } },
            { type: 'text', text: ' ' },
            { type: 'math_inline', attrs: { latex: '\\frac{1}' } },
            { type: 'text', text: ' ' },
            { type: 'math_inline', attrs: { latex: '\\partial f' } },
            { type: 'text', text: ' ' },
            { type: 'math_inline', attrs: { latex: 'A\\Longrightarrow B' } },
            { type: 'text', text: ' ' },
            { type: 'math_inline', attrs: { latex: '\\bar{x}+\\hat{y}' } },
            { type: 'text', text: ' ' },
            { type: 'math_inline', attrs: { latex: '\\binom{n}{k}' } },
            { type: 'text', text: ' ' },
            { type: 'math_inline', attrs: { latex: '\\lim\\limits_{x\\to0} f(x)' } },
          ],
        },
      ],
    }))
    expect(source).toContain('$ frac(1, 2) $')
    expect(source).toContain('$x^(2)$')
    expect(source).toContain('$""^(2)$')
    expect(source).toContain('$frac(1, "")$')
    expect(source).toContain('$∂ f$')
    expect(source).toContain('$A ⟹ B$')
    expect(source).toContain('$macron(x)+hat(y)$')
    expect(source).toContain('$binom(n, k)$')
    expect(source).toContain('$limits(lim) _(x → 0) f(x)$')
  })

  it('collects image and mermaid assets', () => {
    const { source, images, mermaid } = serializeNoteToTypst(note({
      type: 'doc',
      content: [
        { type: 'image_block', attrs: { src: 'assets/pic.png' } },
        { type: 'mermaid_block', attrs: { code: 'graph TD; A-->B' } },
      ],
    }))
    expect(images).toEqual([{ name: 'img-1.png', src: 'assets/pic.png' }])
    expect(mermaid).toEqual([{ name: 'mermaid-1.svg', code: 'graph TD; A-->B' }])
    expect(source).toContain('image("img-1.png"')
    expect(source).toContain('image("mermaid-1.svg")')
  })

  it('collects mind maps as SVG assets', () => {
    const { source, markmap } = serializeNoteToTypst(note({
      type: 'doc',
      content: [
        { type: 'markmap_block', attrs: { markdown: '# Topic\n## Idea' } },
      ],
    }))
    expect(markmap).toEqual([{ name: 'markmap-1.svg', markdown: '# Topic\n## Idea' }])
    expect(source).toContain('image("markmap-1.svg")')
  })

  it('collects Vega charts as SVG assets', () => {
    const spec = '{"$schema":"https://vega.github.io/schema/vega-lite/v6.json","mark":"bar"}'
    const { source, vega } = serializeNoteToTypst(note({
      type: 'doc',
      content: [
        { type: 'vega_block', attrs: { spec } },
      ],
    }))
    expect(vega).toEqual([{ name: 'vega-1.svg', spec }])
    expect(source).toContain('image("vega-1.svg")')
  })

  it('collects drawings as SVG assets from svgPreview', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" width="100%"><path d="M0 0"/></svg>'
    const { source, draw } = serializeNoteToTypst(note({
      type: 'doc',
      content: [
        { type: 'draw_block', attrs: { drawId: 'd1', src: '.nevo/assets/draw-d1-x.draw.json', svgPreview: svg } },
      ],
    }))
    expect(draw).toEqual([{ name: 'draw-1.svg', svg }])
    expect(source).toContain('image("draw-1.svg", width: 70%)')
  })

  it('skips empty drawings (no svgPreview)', () => {
    const { source, draw } = serializeNoteToTypst(note({
      type: 'doc',
      content: [
        { type: 'draw_block', attrs: { drawId: 'd1', src: '', svgPreview: '' } },
      ],
    }))
    expect(draw).toEqual([])
    expect(source).not.toContain('image("draw-1.svg"')
  })

  it('references assets through the archive assets folder when a prefix is provided', () => {
    const spec = '{"mark":"bar"}'
    const { source, images, mermaid, vega } = serializeNoteToTypst(note({
      type: 'doc',
      content: [
        { type: 'image_block', attrs: { src: 'assets/pic.png' } },
        { type: 'mermaid_block', attrs: { code: 'graph TD; A-->B' } },
        { type: 'vega_block', attrs: { spec } },
      ],
    }), undefined, { assetPathPrefix: 'Doc-typst_assets/' })
    expect(images).toEqual([{ name: 'img-1.png', src: 'assets/pic.png' }])
    expect(mermaid).toEqual([{ name: 'mermaid-1.svg', code: 'graph TD; A-->B' }])
    expect(vega).toEqual([{ name: 'vega-1.svg', spec }])
    expect(source).toContain('image("Doc-typst_assets/img-1.png"')
    expect(source).toContain('image("Doc-typst_assets/mermaid-1.svg")')
    expect(source).toContain('image("Doc-typst_assets/vega-1.svg")')
  })

  it('centers tables in the document', () => {
    const { source } = serializeNoteToTypst(note({
      type: 'doc',
      content: [{
        type: 'table',
        content: [
          { type: 'table_row', content: [
            { type: 'table_cell', content: [{ type: 'text', text: 'a' }] },
            { type: 'table_cell', content: [{ type: 'text', text: 'b' }] },
          ] },
        ],
      }],
    }))
    expect(source).toContain('#align(center)[#table(')
    expect(source).toContain('columns: 2')
  })

  it('renders note embeds, media, embeds and toggles', () => {
    const { source } = serializeNoteToTypst(note({
      type: 'doc',
      content: [
        { type: 'note_embed', attrs: { noteId: 'n2', title: 'Other', previewText: 'Preview' } },
        { type: 'media_block', attrs: { kind: 'audio', src: '.nevo/assets/a.mp3', name: 'Track' } },
        { type: 'embed_block', attrs: { url: 'https://youtu.be/x', title: 'Clip' } },
        {
          type: 'toggle',
          content: [
            { type: 'toggle_title', content: [{ type: 'text', text: 'Summary' }] },
            { type: 'paragraph', content: [{ type: 'text', text: 'Hidden body' }] },
          ],
        },
      ],
    }))
    expect(source).toContain('#strong[Other]')
    expect(source).toContain('Preview')
    expect(source).toContain('#emph[🔊 Track]')
    expect(source).toContain('#link("https://youtu.be/x")[Clip]')
    expect(source).toContain('#strong[Summary]')
    expect(source).toContain('Hidden body')
  })

  it('includes audio bookmarks as escaped readable timestamp labels and leaves video bookmarks out', () => {
    const { source } = serializeNoteToTypst(note({
      type: 'doc',
      content: [
        { type: 'media_block', attrs: { kind: 'audio', name: 'Track', bookmarks: [
          { id: 'b1', time: 65, label: 'Part #1 [start]\n#show: evil' },
        ] } },
        { type: 'media_block', attrs: { kind: 'video', name: 'Clip', bookmarks: [{ id: 'v', time: 5, label: 'ignored' }] } },
      ],
    }))

    expect(source).toContain('1:05')
    expect(source).toContain('Part \\#1 \\[start\\]')
    expect(source).toContain('\\#show: evil')
    expect(source).not.toContain('ignored')
  })

  it('renders bullet and ordered lists with items', () => {
    const { source } = serializeNoteToTypst(note({
      type: 'doc',
      content: [{
        type: 'bullet_list',
        content: [
          { type: 'list_item', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] },
          { type: 'list_item', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'two' }] }] },
        ],
      }],
    }))
    expect(source).toContain('#list(')
    expect(source).toContain('[one]')
    expect(source).toContain('[two]')
  })
})

describe('serializeNoteToTypst — html_block', () => {
  it('renders the source as an html code block', () => {
    const { source } = serializeNoteToTypst(note({
      type: 'doc',
      content: [{ type: 'html_block', attrs: { code: '<p>Hi</p>' } }],
    }))
    expect(source).toContain('#raw(block: true, lang: "html", "<p>Hi</p>")')
  })
})

describe('serializeNoteToTypst — flashcard_block', () => {
  it('renders Q&A block and escapes Typst characters', () => {
    const { source } = serializeNoteToTypst(note({
      type: 'doc',
      content: [{
        type: 'flashcard_block',
        attrs: { cardId: 'c1', front: 'What is #1?', back: 'Answer [here]', reversed: false },
      }],
    }))
    expect(source).toContain('#strong[Q:]')
    expect(source).toContain('#strong[A:]')
    expect(source).toContain('\\#1?')
  })
})

describe('serializeNoteToTypst — block anchors', () => {
  it('emits #metadata <nevo-block> anchors for explicit and indexed top-level blocks only when emitBlockAnchors is true', () => {
    const doc: NoteDocument['content'] = {
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { id: 'blk-1' }, content: [{ type: 'text', text: 'Anchored' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Indexed' }] },
      ],
    }

    const defaultOut = serializeNoteToTypst(note(doc))
    expect(defaultOut.source).not.toContain('<nevo-block>')

    const anchoredOut = serializeNoteToTypst(note(doc), undefined, { emitBlockAnchors: true })
    expect(anchoredOut.source).toContain('#metadata((noteId: "n1", blockId: "blk-1")) <nevo-block>\nAnchored')
    expect(anchoredOut.source).toContain('#metadata((noteId: "n1", blockId: "nevo-top-1")) <nevo-block>\nIndexed')
    expect(anchoredOut.source.match(/<nevo-block>/g)).toHaveLength(2)

    const withEnds = serializeNoteToTypst(note(doc), undefined, {
      emitBlockAnchors: true,
      emitBlockEnds: true,
    })
    expect(withEnds.source).toContain('blockId: "__nevo_end__:blk-1"')
    expect(withEnds.source).toContain('blockId: "__nevo_end__:nevo-top-1"')
  })
})
