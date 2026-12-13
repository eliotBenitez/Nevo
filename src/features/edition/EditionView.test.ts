import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import en from '../../locales/en.json'
import type { NoteDocument } from '../../types/note'
import type { EditionSnapshotV1 } from '../../core/edition/types'
import { noteCommands } from '../../tauri/commands'

const treeNoteById = new Map<string, { id: string; title: string; icon: string; folderId: string | null; updatedAt: string }>([
  ['n1', { id: 'n1', title: 'Chapter One', icon: '📄', folderId: null, updatedAt: '2026-05-05T10:00:00.000Z' }],
  ['n2', { id: 'n2', title: 'Chapter Two', icon: '📄', folderId: null, updatedAt: '2026-05-02T10:00:00.000Z' }],
])

const loadedNotesMap = new Map<string, NoteDocument>([
  ['n1', {
    id: 'n1', title: 'Chapter One', icon: '📄', folderId: null,
    createdAt: '2026-05-01T00:00:00.000Z', updatedAt: '2026-05-05T10:00:00.000Z',
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One' }] }] },
  }],
  ['n2', {
    id: 'n2', title: 'Chapter Two', icon: '📄', folderId: null,
    createdAt: '2026-05-01T00:00:00.000Z', updatedAt: '2026-05-02T10:00:00.000Z',
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Two' }] }] },
  }],
])
const loadNoteWithContent = vi.fn(async (id: string) => {
  const found = loadedNotesMap.get(id)
  if (!found) throw new Error('missing')
  return found
})

vi.mock('../../stores/tree', () => ({
  useTreeStore: () => ({
    noteById: treeNoteById,
  }),
}))

vi.mock('../../stores/workspace', () => ({
  useWorkspaceStore: () => ({
    sidebarNotePreviews: [
      { noteId: 'n1', title: 'Chapter One', icon: '📄', folderPath: '', updatedAt: '2026-05-05T10:00:00.000Z', tags: [], previewText: '' },
      { noteId: 'n2', title: 'Chapter Two', icon: '📄', folderPath: '', updatedAt: '2026-05-02T10:00:00.000Z', tags: [], previewText: '' },
      { noteId: 'ed-1', title: 'My Book', icon: '📚', folderPath: '', updatedAt: '2026-05-05T10:00:00.000Z', tags: [], previewText: '', documentKind: 'edition' },
    ],
    backend: { loadNoteWithContent },
  }),
}))

vi.mock('../../tauri/commands', () => ({
  noteCommands: {
    prepareNotePdfPreview: vi.fn(async () => ({
      token: 11,
      totalPages: 4,
      anchors: [
        { noteId: 'n1', blockId: '__chapter_start__:c1', page: 2, xPt: 0, yPt: 0 },
        { noteId: 'n1', blockId: 'b1', page: 4, xPt: 0, yPt: 0 },
      ],
    })),
    renderNotePdfPreviewPages: vi.fn(async () => ['cGFnZTE=', 'cGFnZTI=']),
    exportCachedPdfPreview: vi.fn(async () => true),
    exportNotePdf: vi.fn(async () => true),
  },
}))

import EditionView from './EditionView.vue'

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })

function makeEditionNote(): NoteDocument {
  return {
    id: 'ed-1',
    title: 'My Book',
    icon: '📚',
    folderId: null,
    createdAt: '2026-05-01T00:00:00.000Z',
    updatedAt: '2026-05-01T00:00:00.000Z',
    documentKind: 'edition',
    content: { type: 'doc', content: [] },
    edition: {
      version: 1,
      profile: 'book',
      cover: { enabled: true, subtitle: '', year: '2026' },
      chapters: [
        {
          id: 'c1',
          noteId: 'n1',
          startOnOddPage: false,
          excluded: false,
          lastBuiltUpdatedAt: '2026-05-01T00:00:00.000Z',
        },
      ],
    },
  }
}

async function flushEdition() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 140))
  await nextTick()
}

describe('EditionView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    treeNoteById.set('n1', { id: 'n1', title: 'Chapter One', icon: '📄', folderId: null, updatedAt: '2026-05-05T10:00:00.000Z' })
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('compiles edition spread, shows chapter page range and stale badge, and exports cached PDF', async () => {
    const wrapper = mount(EditionView, {
      props: {
        note: makeEditionNote(),
        workspacePath: '/workspace',
        saveStatus: 'saved',
      },
      global: { plugins: [i18n] },
    })

    await flushEdition()

    expect(noteCommands.prepareNotePdfPreview).toHaveBeenCalledOnce()
    expect(noteCommands.renderNotePdfPreviewPages).toHaveBeenCalledWith(11, 0, 2)
    expect(wrapper.text()).toContain('1–2 / 4')
    expect(wrapper.text()).toContain('Chapter One')
    expect(wrapper.text()).toContain('2–4')
    expect(wrapper.text()).toContain('Edited after build')

    // Add second chapter via + Add note popover
    await wrapper.get('.edition-add-btn').trigger('click')
    expect(wrapper.text()).toContain('Chapter Two')
    await wrapper.get('.edition-add-item').trigger('click')
    await flushEdition()

    const editionUpdates = wrapper.emitted('update:edition') as [EditionSnapshotV1][] | undefined
    expect(editionUpdates).toBeTruthy()
    expect(editionUpdates![0][0].chapters).toHaveLength(2)

    await wrapper.findAll('.edition-tile')[1].trigger('click')
    expect(wrapper.text()).toContain('1–2 / 4')
    await wrapper.findAll('.edition-tile')[3].trigger('click')
    expect(wrapper.text()).toContain('3–4 / 4')
    await wrapper.get('[aria-label="Previous spread"]').trigger('click')
    expect(wrapper.text()).toContain('1–2 / 4')
    await wrapper.get('[aria-label="Next spread"]').trigger('click')
    await flushEdition()
    expect(noteCommands.renderNotePdfPreviewPages).toHaveBeenLastCalledWith(11, 2, 2)
    expect(wrapper.text()).toContain('3–4 / 4')

    // Export cached PDF and stamp lastBuiltUpdatedAt
    await wrapper.get('.nv-btn--primary').trigger('click')
    await flushEdition()

    expect(noteCommands.exportCachedPdfPreview).toHaveBeenCalledWith(11, 'My Book.pdf')
    const lastEmit = (wrapper.emitted('update:edition') as [EditionSnapshotV1][]).at(-1)![0]
    expect(lastEmit.chapters[0].lastBuiltUpdatedAt).toBe('2026-05-05T10:00:00.000Z')
    wrapper.unmount()
  })

  it('shows a single page number for a one-page chapter', async () => {
    vi.mocked(noteCommands.prepareNotePdfPreview).mockResolvedValueOnce({
      token: 11,
      totalPages: 2,
      anchors: [
        { noteId: 'n1', blockId: '__chapter_start__:c1', page: 2, xPt: 0, yPt: 0 },
        { noteId: 'n1', blockId: '__chapter_end__:c1', page: 2, xPt: 0, yPt: 0 },
      ],
    })
    const wrapper = mount(EditionView, {
      props: { note: makeEditionNote(), workspacePath: '/workspace', saveStatus: 'saved' },
      global: { plugins: [i18n] },
    })

    await flushEdition()

    expect(wrapper.get('.edition-range').text()).toBe('2')
  })

  it('debounces title and cover edits and reuses the loaded chapter', async () => {
    const wrapper = mount(EditionView, {
      props: { note: makeEditionNote(), workspacePath: '/workspace', saveStatus: 'saved' },
      global: { plugins: [i18n] },
    })
    await flushEdition()
    expect(loadNoteWithContent).toHaveBeenCalledTimes(1)

    const title = wrapper.get('.edition-title-input')
    await title.setValue('New')
    await title.setValue('New title')
    const subtitle = wrapper.get('.edition-cover-field input')
    await subtitle.setValue('A')
    await subtitle.setValue('A subtitle')
    await flushEdition()

    expect(loadNoteWithContent).toHaveBeenCalledTimes(1)
    expect(noteCommands.prepareNotePdfPreview).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('keeps build dates from the preview snapshot while the export is pending', async () => {
    let finishExport!: (value: boolean) => void
    vi.mocked(noteCommands.exportCachedPdfPreview).mockImplementationOnce(() => new Promise(resolve => {
      finishExport = resolve
    }))
    const wrapper = mount(EditionView, {
      props: { note: makeEditionNote(), workspacePath: '/workspace', saveStatus: 'saved' },
      global: { plugins: [i18n] },
    })
    await flushEdition()
    await wrapper.get('.nv-btn--primary').trigger('click')
    treeNoteById.set('n1', { ...treeNoteById.get('n1')!, updatedAt: '2026-05-06T10:00:00.000Z' })
    finishExport(true)
    await flushEdition()

    const lastEmit = (wrapper.emitted('update:edition') as [EditionSnapshotV1][]).at(-1)![0]
    expect(lastEmit.chapters[0].lastBuiltUpdatedAt).toBe('2026-05-05T10:00:00.000Z')
    wrapper.unmount()
  })

  it('does not let a stale chapter resolution replace the current generation', async () => {
    let rejectOldLoad!: (error: Error) => void
    loadNoteWithContent
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOldLoad = reject }))
      .mockImplementationOnce(async () => loadedNotesMap.get('n1')!)
    const wrapper = mount(EditionView, {
      props: { note: makeEditionNote(), workspacePath: '/workspace', saveStatus: 'saved' },
      global: { plugins: [i18n] },
    })
    await new Promise(resolve => setTimeout(resolve, 140))
    await wrapper.findAll('.nv-seg__btn')[1].trigger('click')
    await flushEdition()
    rejectOldLoad(new Error('old generation failed'))
    await flushEdition()

    expect(wrapper.get('[title="Open note"]').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('renders a one-page preview without zero or null page labels', async () => {
    vi.mocked(noteCommands.prepareNotePdfPreview).mockResolvedValueOnce({ token: 12, totalPages: 1, anchors: [] })
    const wrapper = mount(EditionView, {
      props: { note: makeEditionNote(), workspacePath: '/workspace', saveStatus: 'saved' },
      global: { plugins: [i18n] },
    })
    await flushEdition()

    expect(wrapper.text()).toContain('1 / 1')
    expect(wrapper.text()).not.toMatch(/\b(?:0|null)\b/i)
    expect(wrapper.findAll('.edition-tile')).toHaveLength(1)
    wrapper.unmount()
  })

  it('renders an odd final page alone and requests no missing page', async () => {
    vi.mocked(noteCommands.prepareNotePdfPreview).mockResolvedValueOnce({ token: 13, totalPages: 3, anchors: [] })
    const wrapper = mount(EditionView, {
      props: { note: makeEditionNote(), workspacePath: '/workspace', saveStatus: 'saved' },
      global: { plugins: [i18n] },
    })
    await flushEdition()
    await wrapper.get('[aria-label="Next spread"]').trigger('click')
    await flushEdition()

    expect(noteCommands.renderNotePdfPreviewPages).toHaveBeenLastCalledWith(13, 2, 1)
    expect(wrapper.text()).toContain('3 / 3')
    expect(wrapper.findAll('.edition-page-frame')).toHaveLength(1)
    wrapper.unmount()
  })

  it('does not mark an excluded chapter as missing', async () => {
    const wrapper = mount(EditionView, {
      props: { note: makeEditionNote(), workspacePath: '/workspace', saveStatus: 'saved' },
      global: { plugins: [i18n] },
    })
    await flushEdition()
    await wrapper.get('[title="Exclude"]').trigger('click')
    await flushEdition()

    expect(wrapper.get('[title="Open note"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[title="Retry chapter"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
