import { invokeCommand } from './commands'
import type { PdfAnnotationsDocument, WorkspacePdfSearchResult } from '../types/pdf'

export const pdfCommands = {
  loadAnnotations: (workspacePath: string, assetSrc: string) =>
    invokeCommand<PdfAnnotationsDocument>('load_pdf_annotations', { workspacePath, assetSrc }),
  saveAnnotations: (workspacePath: string, assetSrc: string, document: PdfAnnotationsDocument) =>
    invokeCommand<void>('save_pdf_annotations', { workspacePath, assetSrc, document }),
  searchWorkspacePdfs: (workspacePath: string, query: string) =>
    invokeCommand<WorkspacePdfSearchResult[]>('search_workspace_pdfs', { workspacePath, query }),
}
