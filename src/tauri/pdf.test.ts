import { beforeEach, describe, expect, it, vi } from 'vitest'

const invokeCommandMock = vi.hoisted(() => vi.fn())

vi.mock('./commands', () => ({
  invokeCommand: invokeCommandMock,
}))

import { pdfCommands } from './pdf'

describe('pdfCommands', () => {
  beforeEach(() => {
    invokeCommandMock.mockReset()
  })

  it('calls load_pdf_annotations with camelCase arguments', async () => {
    invokeCommandMock.mockResolvedValue({ version: 1, assetSrc: '.nevo/assets/a.pdf', annotations: [] })
    const result = await pdfCommands.loadAnnotations('/ws', '.nevo/assets/a.pdf')
    expect(invokeCommandMock).toHaveBeenCalledWith('load_pdf_annotations', {
      workspacePath: '/ws',
      assetSrc: '.nevo/assets/a.pdf',
    })
    expect(result.assetSrc).toBe('.nevo/assets/a.pdf')
  })

  it('calls save_pdf_annotations with document payload', async () => {
    invokeCommandMock.mockResolvedValue(undefined)
    const doc = { version: 1, assetSrc: '.nevo/assets/a.pdf', annotations: [] }
    await pdfCommands.saveAnnotations('/ws', '.nevo/assets/a.pdf', doc)
    expect(invokeCommandMock).toHaveBeenCalledWith('save_pdf_annotations', {
      workspacePath: '/ws',
      assetSrc: '.nevo/assets/a.pdf',
      document: doc,
    })
  })

  it('calls search_workspace_pdfs', async () => {
    invokeCommandMock.mockResolvedValue([])
    await pdfCommands.searchWorkspacePdfs('/ws', 'theorem')
    expect(invokeCommandMock).toHaveBeenCalledWith('search_workspace_pdfs', {
      workspacePath: '/ws',
      query: 'theorem',
    })
  })
})
