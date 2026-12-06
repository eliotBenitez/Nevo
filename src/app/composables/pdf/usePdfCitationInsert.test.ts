import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { EditorState } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { nevoBaseSchema, parseNoteContentToDoc } from '@nevo/editor'
import { registerActiveEditor, clearActiveEditor } from '../editor/activeEditorRegistry'

const showToastMock = vi.fn()
const mockNote = {
  id: 'note-1',
  title: 'Study Note',
  icon: '📄',
  folderId: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Existing' }] }] },
}

const loadNoteWithContentMock = vi.fn()
const saveNoteMock = vi.fn()

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('../../../ui/composables/useToast', () => ({
  useToast: () => ({ showToast: showToastMock }),
}))

vi.mock('../../../stores/workspace', () => ({
  useWorkspaceStore: () => ({
    backend: {
      handle: { kind: 'local', path: '/ws' },
      loadNoteWithContent: loadNoteWithContentMock,
      saveNote: saveNoteMock,
    },
  }),
}))

vi.mock('../../../stores/tree', () => ({
  useTreeStore: () => ({
    noteById: new Map([['note-1', { id: 'note-1', title: 'Study Note', icon: '📄', folderId: null }]]),
  }),
}))

const writeNoteExternallyMock = vi.fn(async (_id: string, fn: () => Promise<unknown>) => fn())
const loadNoteMock = vi.fn()
let activeNoteValue: typeof mockNote | null = null

vi.mock('../../../stores/note', () => ({
  useNoteStore: () => ({
    get activeNote() { return activeNoteValue },
    writeNoteExternally: writeNoteExternallyMock,
    loadNote: loadNoteMock,
  }),
}))

import { usePdfCitationInsert } from './usePdfCitationInsert'

describe('usePdfCitationInsert', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    clearActiveEditor()
    activeNoteValue = null
    showToastMock.mockReset()
    loadNoteWithContentMock.mockReset()
    saveNoteMock.mockReset()
    writeNoteExternallyMock.mockClear()
    loadNoteMock.mockReset()
  })

  it('writes through writeNoteExternally and force-reloads activeNote when editor is unmounted', async () => {
    loadNoteWithContentMock.mockResolvedValue(structuredClone(mockNote))
    saveNoteMock.mockResolvedValue(undefined)
    activeNoteValue = structuredClone(mockNote)

    const { insertCitationIntoNote } = usePdfCitationInsert()
    const ok = await insertCitationIntoNote('note-1', {
      assetSrc: '.nevo/assets/paper.pdf',
      filename: 'Paper.pdf',
      page: 12,
      quote: 'Quoted sentence',
    })

    expect(ok).toBe(true)
    expect(writeNoteExternallyMock).toHaveBeenCalledWith('note-1', expect.any(Function))
    expect(saveNoteMock).toHaveBeenCalledTimes(1)
    const saved = saveNoteMock.mock.calls[0][0]
    expect(saved.content.content).toHaveLength(2)
    expect(saved.content.content[1].type).toBe('blockquote')
    expect(loadNoteMock).toHaveBeenCalledWith('note-1', { force: true })
  })

  it('dispatches a ProseMirror transaction when target note is mounted in activeEditorRegistry', async () => {
    const doc = parseNoteContentToDoc(nevoBaseSchema, mockNote.content)
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({ schema: nevoBaseSchema, doc }),
    })
    registerActiveEditor(view, 'note-1')

    const { insertCitationIntoNote } = usePdfCitationInsert()
    const ok = await insertCitationIntoNote('note-1', {
      assetSrc: '.nevo/assets/paper.pdf',
      filename: 'Paper.pdf',
      page: 5,
      quote: 'Live editor quote',
    })

    expect(ok).toBe(true)
    expect(writeNoteExternallyMock).not.toHaveBeenCalled()
    expect(view.state.doc.textContent).toContain('Live editor quote')
    expect(view.state.doc.textContent).toContain('#page=5')

    clearActiveEditor(view)
    view.destroy()
  })
})
