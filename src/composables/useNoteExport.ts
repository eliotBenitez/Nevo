import { reactive, toRaw } from 'vue'
import type { NoteDocument } from '../types/note'
import { noteCommands, type InlineExportAsset } from '../tauri/commands'
import type { DocxExportOptions } from '../utils/noteExport/docxOptions'
import { DEFAULT_PDF_OPTIONS } from '../utils/noteExport/pdfOptions'
import { i18n } from '../i18n'
import { normalizeDatabaseData, type DatabaseBlockDataV1 } from '../types/database-block'
import { createDatabaseRepository } from '../features/database/databaseRepository'
import { useWorkspaceStore } from '../stores/workspace'
import { assertDocumentExportSupported } from '../core/notebook/documentExport'

interface PreparedExportAssets {
  note: NoteDocument
  inlineAssets: InlineExportAsset[]
  bytesByName: Map<string, Uint8Array>
}

function sanitizeFilename(title: string, fallback: string): string {
  const safe = title.replace(/[/\\?%*:|"<>]/g, '-').trim()
  return safe || fallback
}

function cloneNote(note: NoteDocument): NoteDocument {
  const raw = toRaw(note)
  try {
    if (typeof structuredClone === 'function') return structuredClone(raw)
  } catch {
    // Vue/Tauri can attach non-cloneable values to nested reactive objects.
  }
  return JSON.parse(JSON.stringify(raw)) as NoteDocument
}

/**
 * Everything the serializers need that they cannot do themselves, on a
 * disposable clone: v2 database references hydrated into v1 shape (the
 * serializers are synchronous).
 */
async function prepareNoteForExport(note: NoteDocument, workspacePath: string | null): Promise<PreparedExportAssets> {
  const hydrated = await hydrateDatabasesForExport(note, workspacePath)
  return { note: hydrated, inlineAssets: [], bytesByName: new Map() }
}

/** Export serializers are synchronous, so hydrate v2 database references into
 * a disposable v1-shaped clone before passing the note to them. */
async function hydrateDatabasesForExport(note: NoteDocument, workspacePath: string | null): Promise<NoteDocument> {
  const hydrated = cloneNote(note)
  // The row store is backend-owned (SQLite locally).
  const repository = useWorkspaceStore().backend?.databaseRepository()
    ?? createDatabaseRepository(workspacePath)
  const visit = async (node: NoteDocument['content']): Promise<void> => {
    if (node.type === 'database_block') {
      const data = normalizeDatabaseData(node.attrs?.data)
      if (data.version === 2) {
        const legacy: DatabaseBlockDataV1 = {
          version: 1,
          title: data.title,
          fields: data.fields,
          records: await repository.readAllRecords(data.databaseId),
          activeView: data.activeView,
          views: data.views,
        }
        node.attrs = { ...node.attrs, data: legacy }
      }
    }
    for (const child of node.content ?? []) await visit(child)
  }
  await visit(hydrated.content)
  return hydrated
}

export function useNoteExport() {
  const pdfPreview = reactive({
    open: false,
    note: null as NoteDocument | null,
    workspacePath: '',
    assetBytes: new Map<string, Uint8Array>(),
  })

  const docxPreview = reactive({
    open: false,
    note: null as NoteDocument | null,
    workspacePath: '',
  })

  async function exportAsMarkdown(note: NoteDocument, workspacePath: string | null): Promise<void> {
    assertDocumentExportSupported(note)
    const { note: exportNote, inlineAssets } = await prepareNoteForExport(note, workspacePath)
    const safeName = sanitizeFilename(note.title, `note-${note.id}`)
    const assetsSubfolderName = `${safeName}_assets`
    const [{ loadHyperformula }, { serializeNoteToMarkdownAsync }] = await Promise.all([
      import('@nevo/editor/tableFormula'),
      import('../utils/noteExport/markdownSerializer'),
    ])
    await loadHyperformula()
    const { markdown, assetSrcs } = await serializeNoteToMarkdownAsync(exportNote, assetsSubfolderName, i18n.global.t('media.transcript'))

    await noteCommands.exportNoteMarkdown(
      workspacePath,
      `${safeName}.md`,
      markdown,
      workspacePath ? assetSrcs : [],
      assetsSubfolderName,
      inlineAssets,
    )
  }

  async function exportAsDocx(note: NoteDocument, workspacePath: string | null): Promise<void> {
    assertDocumentExportSupported(note)
    const hydrated = await hydrateDatabasesForExport(note, workspacePath)
    const { expandPluginDocxNodes } = await import('../utils/noteExport/pluginDocxNodes')
    docxPreview.note = await expandPluginDocxNodes(hydrated)
    docxPreview.workspacePath = workspacePath ?? ''
    docxPreview.open = true
  }

  function closeDocxPreview(): void {
    docxPreview.open = false
    docxPreview.note = null
  }

  async function saveDocxWithOptions(note: NoteDocument, workspacePath: string, options: DocxExportOptions): Promise<void> {
    assertDocumentExportSupported(note)
    const safeName = sanitizeFilename(note.title, `note-${note.id}`)

    const [{ loadHyperformula }, { serializeNoteToDocx }, { createDocxExportHelpers }, { Packer }] = await Promise.all([
      import('@nevo/editor/tableFormula'),
      import('../utils/noteExport/docxSerializer'),
      import('../utils/noteExport/docxAssets'),
      import('docx'),
    ])
    await loadHyperformula()
    const helpers = createDocxExportHelpers(workspacePath)
    const doc = await serializeNoteToDocx(note, helpers, options)
    const blob = await Packer.toBlob(doc)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    await noteCommands.exportNoteDocx(`${safeName}.docx`, bytes)
  }

  async function exportAsHtml(note: NoteDocument, workspacePath: string | null): Promise<void> {
    assertDocumentExportSupported(note)
    const { note: exportNote, inlineAssets } = await prepareNoteForExport(note, workspacePath)
    const safeName = sanitizeFilename(note.title, `note-${note.id}`)

    const assetsSubfolderName = `${safeName}_assets`
    const [{ loadHyperformula }, { serializeNoteToHtml }] = await Promise.all([
      import('@nevo/editor/tableFormula'),
      import('../utils/noteExport/htmlSerializer'),
    ])
    await loadHyperformula()
    const { html, assetSrcs } = await serializeNoteToHtml(exportNote, assetsSubfolderName, i18n.global.t('media.transcript'))
    await noteCommands.exportNoteHtml(
      workspacePath,
      `${safeName}.html`,
      html,
      workspacePath ? assetSrcs : [],
      assetsSubfolderName,
      inlineAssets,
    )
  }

  async function exportAsTypst(note: NoteDocument, workspacePath: string | null): Promise<void> {
    assertDocumentExportSupported(note)
    const { note: exportNote, bytesByName } = await prepareNoteForExport(note, workspacePath)
    const safeName = sanitizeFilename(note.title, `note-${note.id}`)

    const stem = `${safeName}-typst`
    const [{ loadHyperformula }, { buildTypstExport }] = await Promise.all([
      import('@nevo/editor/tableFormula'),
      import('../utils/noteExport/buildTypstExport'),
    ])
    await loadHyperformula()
    const { source, assets } = await buildTypstExport(exportNote, { ...DEFAULT_PDF_OPTIONS, transcriptLabel: i18n.global.t('media.transcript') }, {
      assetPathPrefix: `${stem}_assets/`,
      assetBytes: bytesByName,
    })
    await noteCommands.exportNoteTypstArchive(
      workspacePath ?? '',
      `${safeName}-typst.zip`,
      source,
      assets,
    )
  }

  async function exportAsPdf(note: NoteDocument, workspacePath: string | null): Promise<void> {
    assertDocumentExportSupported(note)
    // The preview modal builds the Typst source itself, so it needs the
    // asset bytes alongside the note.
    const prepared = await prepareNoteForExport(note, workspacePath)
    pdfPreview.note = prepared.note
    pdfPreview.assetBytes = prepared.bytesByName
    pdfPreview.workspacePath = workspacePath ?? ''
    pdfPreview.open = true
  }

  function closePdfPreview(): void {
    pdfPreview.open = false
    pdfPreview.note = null
  }

  return {
    exportAsMarkdown,
    exportAsHtml,
    exportAsDocx,
    exportAsTypst,
    exportAsPdf,
    pdfPreview,
    closePdfPreview,
    docxPreview,
    closeDocxPreview,
    saveDocxWithOptions,
  }
}
