import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteDocument } from '../../../types/note'
import { createEdition, decodeEdition } from '../codec'
import { buildEditionTypstExport } from '../buildEditionTypstExport'
import { clearTypstSvgCache } from '../../../utils/noteExport/buildTypstExport'
import { renderVegaToSvg } from '../../../utils/noteExport/vegaToSvg'

vi.mock('../../../utils/noteExport/vegaToSvg', () => ({
  renderVegaToSvg: vi.fn(async () => '<svg><rect width="10" height="10"/></svg>'),
}))

function makeNote(id: string, title: string, content: NoteDocument['content']): NoteDocument {
  return {
    id,
    title,
    icon: '📄',
    folderId: null,
    createdAt: '2026-05-01T00:00:00.000Z',
    updatedAt: '2026-05-01T00:00:00.000Z',
    content,
  }
}

describe('edition codec', () => {
  it('validates created edition and preserves unknown extra keys', () => {
    const edition = createEdition('book')
    edition.futureField = { kept: true }
    edition.chapters.push({
      id: 'c1',
      noteId: 'n1',
      startOnOddPage: false,
      excluded: false,
      customTag: 'ok',
    })

    const decoded = decodeEdition(edition)
    expect(decoded.status).toBe('valid')
    if (decoded.status === 'valid') {
      expect(decoded.snapshot.futureField).toEqual({ kept: true })
      expect(decoded.snapshot.chapters[0].customTag).toBe('ok')
    }
  })

  it('rejects unsupported version and duplicate chapter ids', () => {
    expect(decodeEdition({ version: 2, profile: 'book', cover: { enabled: true }, chapters: [] }).status).toBe(
      'unsupported-version',
    )
    const dup = decodeEdition({
      version: 1,
      profile: 'book',
      cover: { enabled: true },
      chapters: [
        { id: 'c1', noteId: 'n1', startOnOddPage: false, excluded: false },
        { id: 'c1', noteId: 'n2', startOnOddPage: false, excluded: false },
      ],
    })
    expect(dup.status).toBe('invalid')
  })

  it('rejects non-string cover metadata', () => {
    const invalid = decodeEdition({
      version: 1,
      profile: 'book',
      cover: { enabled: true, year: 2026 },
      chapters: [],
    })
    expect(invalid.status).toBe('invalid')
  })
})

describe('buildEditionTypstExport', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clearTypstSvgCache()
  })

  it('assembles cover, outline, odd pagebreak, chapter anchors, and prefixed assets', async () => {
    const edition = createEdition('book')
    edition.cover.subtitle = 'A subtitle'
    edition.cover.year = '2026'
    const editionNote = makeNote('ed-1', 'Nevo Book', { type: 'doc', content: [] })
    const ch1 = makeNote('n1', 'First Chapter', {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Chapter section' }] },
        { type: 'code_block', attrs: { language: 'text' }, content: [{ type: 'text', text: '= Literal heading text' }] },
        { type: 'paragraph', attrs: { id: 'b1' }, content: [{ type: 'text', text: 'Alpha' }] },
        { type: 'vega_block', attrs: { spec: '{"mark":"bar"}' } },
      ],
    })
    const ch2 = makeNote('n2', 'Second Chapter', {
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { id: 'b2' }, content: [{ type: 'text', text: 'Beta' }] },
        { type: 'vega_block', attrs: { spec: '{"mark":"line"}' } },
      ],
    })
    const chExcluded = makeNote('n3', 'Hidden Chapter', {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Secret' }] }],
    })

    const payload = await buildEditionTypstExport(
      editionNote,
      edition,
      [
        { ref: { id: 'c1', noteId: 'n1', startOnOddPage: false, excluded: false }, note: ch1 },
        { ref: { id: 'c2', noteId: 'n3', startOnOddPage: false, excluded: true }, note: chExcluded },
        { ref: { id: 'c3', noteId: 'missing', startOnOddPage: false, excluded: true }, note: null },
        { ref: { id: 'c4', noteId: 'n2', startOnOddPage: true, excluded: false }, note: ch2 },
      ],
      { tocTitle: 'Содержание', coverEyebrow: 'Книга · Nevo' },
    )

    expect(renderVegaToSvg).toHaveBeenCalledTimes(2)
    expect(payload.source).toContain('#align(left)[#set par(justify: false)\n#text(12pt, font: ("Geist", "Libertinus Serif"), fill: luma(75))[Книга · Nevo]')
    expect(payload.source).toContain('#text(46pt, font: ("Times New Roman", "Libertinus Serif"))[Nevo Book]')
    expect(payload.source).toContain('#text(18pt, fill: luma(90))[A subtitle]')
    expect(payload.source).toContain('#text(16pt, font: ("Geist Mono", "Libertinus Serif"), fill: luma(80))[2026]')
    expect(payload.source).toContain('#v(1fr)')
    expect(payload.source).toContain('#set text(size: 20pt)')
    expect(payload.source).toContain('#show outline.entry: it => { v(0.45em); it }')
    expect(payload.source).toContain('#outline(title: [Содержание], depth: 1)')
    expect(payload.source).toContain('#set heading(numbering: "1.")')
    expect(payload.source).toContain('#show heading.where(level: 2): set heading(numbering: none)')
    expect(payload.source).toContain('#pagebreak(to: "odd")')
    expect(payload.source).toContain('= First Chapter')
    expect(payload.source).toContain('#block[\n#set heading(offset: 1)\n#metadata')
    expect(payload.source).toContain('= Chapter section')
    expect(payload.source).toContain('#raw(block: true, lang: "text", "= Literal heading text")')
    expect(payload.source).toContain('= Second Chapter')
    expect(payload.source).not.toContain('Hidden Chapter')
    expect(payload.source).toContain('#metadata((noteId: "n1", blockId: "__chapter_start__:c1")) <nevo-block>')
    expect(payload.source).toContain('#metadata((noteId: "n2", blockId: "__chapter_start__:c4")) <nevo-block>')
    expect(payload.source).toContain('image("ch1-vega-1.svg")')
    expect(payload.source).toContain('image("ch2-vega-1.svg")')
    expect(payload.assets.map(a => a.name)).toEqual(['ch1-vega-1.svg', 'ch2-vega-1.svg'])
  })

  it('omits cover when cover.enabled is false', async () => {
    const edition = createEdition('report')
    edition.cover.enabled = false
    const editionNote = makeNote('ed-1', 'Quarterly Report', { type: 'doc', content: [] })
    const ch1 = makeNote('n1', 'Summary', {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Done' }] }],
    })

    const payload = await buildEditionTypstExport(editionNote, edition, [
      { ref: { id: 'c1', noteId: 'n1', startOnOddPage: false, excluded: false }, note: ch1 },
    ])

    expect(payload.source).not.toContain('#align(center + horizon)')
    expect(payload.source).toContain('= Summary')
  })

  it('starts the first odd-page chapter on an odd page after front matter', async () => {
    const edition = createEdition('book')
    edition.cover.enabled = false
    const payload = await buildEditionTypstExport(
      makeNote('ed-1', 'Book', { type: 'doc', content: [] }),
      edition,
      [{ ref: { id: 'chapter-1', noteId: 'n1', startOnOddPage: true, excluded: false }, note: makeNote('n1', 'One', { type: 'doc', content: [] }) }],
    )
    expect(payload.source).toContain('#pagebreak(to: "odd")')
    expect(payload.source).toContain('blockId: "__chapter_start__:chapter-1"')
  })

  it('fails instead of silently omitting an unavailable included chapter', async () => {
    await expect(buildEditionTypstExport(
      makeNote('ed-1', 'Book', { type: 'doc', content: [] }),
      createEdition(),
      [{ ref: { id: 'chapter-1', noteId: 'missing', startOnOddPage: false, excluded: false }, note: null }],
    )).rejects.toThrow('unavailable chapter')
  })
})
