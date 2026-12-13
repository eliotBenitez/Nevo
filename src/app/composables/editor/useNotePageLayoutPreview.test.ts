import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import type { NoteDocument } from '../../../types/note'
import { i18n } from '../../../i18n'
import { useNotePageLayoutPreview } from './useNotePageLayoutPreview'

const previewMocks = vi.hoisted(() => ({
  build: vi.fn(),
  prepare: vi.fn(),
  exportCached: vi.fn(),
  exportNote: vi.fn(),
}))

vi.mock('../../../utils/noteExport/buildTypstExport', () => ({
  buildTypstExport: previewMocks.build,
}))

vi.mock('../../../tauri/commands', () => ({
  noteCommands: {
    prepareNotePdfPreview: previewMocks.prepare,
    exportCachedPdfPreview: previewMocks.exportCached,
    exportNotePdf: previewMocks.exportNote,
  },
}))

const wrappers: ReturnType<typeof mount>[] = []

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('useNotePageLayoutPreview', () => {
  it('flushes pending editor content before compiling the latest sheet', async () => {
    vi.useFakeTimers()
    const note = ref({
      id: 'note-1',
      title: 'Draft',
      pageLayout: { enabled: true, profile: 'academic', margins: 'normal' },
      content: { type: 'doc', content: [] },
    } as unknown as NoteDocument)
    const flushedContent = { type: 'doc', content: [{ type: 'paragraph', content: [] }] }
    const events: string[] = []
    const flushPendingContentUpdate = vi.fn(() => {
      events.push('flush')
      return flushedContent
    })
    previewMocks.build.mockImplementation(async (compiledNote: NoteDocument) => {
      events.push('build')
      expect(compiledNote.content).toBe(flushedContent)
      return { source: 'typst', assets: [] }
    })
    previewMocks.prepare.mockResolvedValue({ token: 4, totalPages: 2, anchors: [] })

    const component = defineComponent({
      setup() {
        return useNotePageLayoutPreview({
          getNote: () => note.value,
          getWorkspacePath: () => '/workspace',
          getViewMode: () => 'document',
          getEditorView: () => null,
          flushPendingContentUpdate,
        })
      },
      template: '<div />',
    })
    const wrapper = mount(component, { global: { plugins: [i18n] } })
    wrappers.push(wrapper)

    await nextTick()
    expect(flushPendingContentUpdate).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250)

    expect(events).toEqual(['flush', 'build'])
    expect(previewMocks.prepare).toHaveBeenCalledWith('/workspace', 'typst', [])
  })

  it('flushes once when leaving document mode for proof and does not compile in proof', async () => {
    vi.useFakeTimers()
    const mode = ref<'document' | 'proof'>('document')
    const revision = ref(0)
    const flushPendingContentUpdate = vi.fn(() => null)
    const component = defineComponent({
      setup() {
        return useNotePageLayoutPreview({
          getNote: () => ({
            id: 'note-1',
            title: 'Draft',
            pageLayout: { enabled: true, profile: 'academic', margins: 'normal' },
            content: { type: 'doc', content: [] },
          } as unknown as NoteDocument),
          getWorkspacePath: () => '/workspace',
          getViewMode: () => mode.value,
          getEditorView: () => null,
          getDirtyRevision: () => revision.value,
          flushPendingContentUpdate,
        })
      },
      template: '<div />',
    })
    const wrapper = mount(component, { global: { plugins: [i18n] } })
    wrappers.push(wrapper)

    mode.value = 'proof'
    await nextTick()
    revision.value += 1
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)

    expect(flushPendingContentUpdate).toHaveBeenCalledTimes(1)
    expect(previewMocks.build).not.toHaveBeenCalled()
  })

  it('exports flushed content after its dirty revision watcher advances the generation', async () => {
    vi.useFakeTimers()
    const note = ref({
      id: 'note-1',
      title: 'Draft',
      pageLayout: { enabled: true, profile: 'academic', margins: 'normal' },
      content: { type: 'doc', content: [] },
    } as unknown as NoteDocument)
    const dirtyRevision = ref(0)
    const lastContent = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Newest text' }] }],
    }
    const flushPendingContentUpdate = vi.fn(() => {
      dirtyRevision.value += 1
      return lastContent
    })
    previewMocks.build.mockImplementation(async (compiledNote: NoteDocument) => {
      expect(compiledNote.content).toBe(lastContent)
      return { source: 'latest typst', assets: [] }
    })
    previewMocks.exportNote.mockResolvedValue(true)
    let exportSheetPdf = async () => false
    const component = defineComponent({
      setup() {
        const preview = useNotePageLayoutPreview({
          getNote: () => note.value,
          getWorkspacePath: () => '/workspace',
          getViewMode: () => 'document',
          getEditorView: () => null,
          getDirtyRevision: () => dirtyRevision.value,
          flushPendingContentUpdate,
        })
        exportSheetPdf = preview.exportSheetPdf
        return preview
      },
      template: '<div />',
    })
    const wrapper = mount(component, { global: { plugins: [i18n] } })
    wrappers.push(wrapper)

    await nextTick()
    await expect(exportSheetPdf()).resolves.toBe(true)

    expect(flushPendingContentUpdate).toHaveBeenCalledTimes(1)
    expect(previewMocks.build).toHaveBeenCalledTimes(1)
    expect(previewMocks.exportNote).toHaveBeenCalledWith('/workspace', 'Draft.pdf', 'latest typst', [])
  })
})
