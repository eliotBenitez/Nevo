import type { NoteDocument } from '../../types/note'
import type { TypstAsset } from '../../tauri/commands'
import { DEFAULT_PDF_OPTIONS, FALLBACK_FONT, type PdfExportOptions } from '../../utils/noteExport/pdfOptions'
import { serializeNoteBodyToTypstAsync } from '../../utils/noteExport/typstSerializer'
import { collectTypstAssets, type TypstExportPayload } from '../../utils/noteExport/buildTypstExport'
import type { EditionChapterRef, EditionProfile, EditionSnapshotV1 } from './types'

export interface ResolvedEditionChapter {
  ref: EditionChapterRef
  note: NoteDocument | null
}

export interface BuildEditionTypstOptions {
  tocTitle?: string
  coverEyebrow?: string
  assetBytes?: Map<string, Uint8Array>
  emitBlockAnchors?: boolean
}

function quote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function escapeText(value: string): string {
  return value.replace(/([\\/#$*_`<>@[\]()])/g, '\\$1')
}

function chapterHeadingNumbering(): string[] {
  return [
    '#set heading(numbering: "1.")',
    ...Array.from({ length: 5 }, (_, index) => `#show heading.where(level: ${index + 2}): set heading(numbering: none)`),
  ]
}

function buildEditionPreamble(title: string, profile: EditionProfile): string {
  const safeTitle = title.trim() || 'Edition'
  if (profile === 'report') {
    return [
      `#set document(title: ${quote(safeTitle)})`,
      `#set page(paper: "a4", margin: (top: 22mm, right: 20mm, bottom: 22mm, left: 20mm), numbering: "1")`,
      `#set text(size: 10.5pt, font: ("Geist", ${quote(FALLBACK_FONT)}))`,
      '#set par(justify: false, leading: 0.65em, spacing: 0.9em)',
      '#show heading.where(level: 1): set text(fill: rgb("#206a6e"))',
      '#show link: set text(fill: rgb("#2f6fdb"))',
      ...chapterHeadingNumbering(),
    ].join('\n')
  }
  if (profile === 'article') {
    return [
      `#set document(title: ${quote(safeTitle)})`,
      `#set page(paper: "a4", margin: (top: 20mm, right: 18mm, bottom: 20mm, left: 18mm), numbering: "1")`,
      `#set text(size: 10.5pt, font: ("Times New Roman", ${quote(FALLBACK_FONT)}))`,
      '#set par(justify: true, leading: 0.6em, spacing: 0.85em)',
      '#show link: set text(fill: rgb("#2f6fdb"))',
      ...chapterHeadingNumbering(),
    ].join('\n')
  }
  return [
    `#set document(title: ${quote(safeTitle)})`,
    `#set page(paper: "a4", margin: (top: 25mm, right: 22mm, bottom: 25mm, left: 24mm), numbering: "1")`,
    `#set text(size: 11pt, font: ("Times New Roman", ${quote(FALLBACK_FONT)}))`,
    '#set par(justify: true, leading: 0.68em, spacing: 1em)',
    '#show link: set text(fill: rgb("#2f6fdb"))',
    ...chapterHeadingNumbering(),
  ].join('\n')
}

export async function buildEditionTypstExport(
  editionNote: NoteDocument,
  edition: EditionSnapshotV1,
  chapters: ResolvedEditionChapter[],
  options: BuildEditionTypstOptions = {},
): Promise<TypstExportPayload> {
  const missing = chapters.filter(item => !item.ref.excluded && item.note === null)
  if (missing.length > 0) {
    throw new Error(`Edition has ${missing.length} unavailable chapter${missing.length === 1 ? '' : 's'}`)
  }
  const title = editionNote.title.trim() || 'Edition'
  const parts: string[] = [buildEditionPreamble(title, edition.profile)]

  if (edition.cover.enabled) {
    const subtitle = (edition.cover.subtitle ?? '').trim()
    const year = (edition.cover.year ?? '').trim() || String(new Date().getFullYear())
    const eyebrow = options.coverEyebrow?.trim()
    const eyebrowLine = eyebrow ? `#text(12pt, font: ("Geist", ${quote(FALLBACK_FONT)}), fill: luma(75))[${escapeText(eyebrow)}]\n#v(0.7em)\n` : ''
    const subLine = subtitle ? `\n#v(0.6em)\n#text(18pt, fill: luma(90))[${escapeText(subtitle)}]` : ''
    parts.push(
      `#align(left)[#set par(justify: false)\n${eyebrowLine}#text(46pt, font: ("Times New Roman", ${quote(FALLBACK_FONT)}))[${escapeText(title)}]${subLine}]\n#v(1fr)\n#text(16pt, font: ("Geist Mono", ${quote(FALLBACK_FONT)}), fill: luma(80))[${escapeText(year)}]`,
      '#pagebreak()',
    )
  }

  const activeChapters = chapters.filter(
    (item): item is { ref: EditionChapterRef; note: NoteDocument } => !item.ref.excluded && item.note !== null,
  )

  if (activeChapters.length > 0) {
    const tocTitle = options.tocTitle ? `title: [${escapeText(options.tocTitle)}]` : ''
    const firstChapterBreak = activeChapters[0].ref.startOnOddPage
      ? '#pagebreak(to: "odd")'
      : '#pagebreak()'
    parts.push(`#block[\n#set text(size: 20pt)\n#show outline.entry: it => { v(0.45em); it }\n#outline(${tocTitle}${tocTitle ? ', ' : ''}depth: 1)\n]`, firstChapterBreak)
  }

  const allAssets: TypstAsset[] = []
  const chapterPdfOptions: PdfExportOptions = {
    ...DEFAULT_PDF_OPTIONS,
    headingNumbers: true,
  }
  const emitAnchors = options.emitBlockAnchors ?? true

  for (let idx = 0; idx < activeChapters.length; idx += 1) {
    const { ref, note } = activeChapters[idx]
    const prefix = `ch${idx + 1}-`
    if (idx > 0 && ref.startOnOddPage) {
      parts.push('#pagebreak(to: "odd")')
    } else if (idx > 0) {
      parts.push('#pagebreak()')
    }

    if (emitAnchors) {
      parts.push(`#metadata((noteId: ${quote(note.id)}, blockId: ${quote(`__chapter_start__:${ref.id}`)})) <nevo-block>`)
    }
    const chapterTitle = note.title.trim() || 'Untitled'
    parts.push(`= ${escapeText(chapterTitle)}`)

    const serialized = await serializeNoteBodyToTypstAsync(note, chapterPdfOptions, {
      assetPathPrefix: prefix,
      emitBlockAnchors: emitAnchors,
    })

    if (serialized.body.trim()) {
      parts.push(`#block[\n#set heading(offset: 1)\n${serialized.body}\n]`)
    }
    if (emitAnchors) {
      parts.push(`#metadata((noteId: ${quote(note.id)}, blockId: ${quote(`__chapter_end__:${ref.id}`)})) <nevo-block>`)
    }

    const chapterAssets = await collectTypstAssets(
      {
        images: serialized.images.map(a => ({ ...a, name: `${prefix}${a.name}` })),
        mermaid: serialized.mermaid.map(a => ({ ...a, name: `${prefix}${a.name}` })),
        markmap: serialized.markmap.map(a => ({ ...a, name: `${prefix}${a.name}` })),
        vega: serialized.vega.map(a => ({ ...a, name: `${prefix}${a.name}` })),
        draw: serialized.draw.map(a => ({ ...a, name: `${prefix}${a.name}` })),
      },
      options.assetBytes,
    )
    allAssets.push(...chapterAssets)
  }

  return {
    source: `${parts.join('\n\n')}\n`,
    assets: allAssets,
  }
}
