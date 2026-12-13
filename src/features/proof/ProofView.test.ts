import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import en from '../../locales/en.json'
import type { NoteDocument } from '../../types/note'
import { noteCommands } from '../../tauri/commands'
import { EditorState } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { nevoBaseSchema, parseNoteContentToDoc } from '@nevo/editor'

const loadNoteSnapshotMock = vi.fn(async () => ({
  id: 'n1',
  title: 'Proof Note',
  icon: '📄',
  folderId: null,
  createdAt: '2026-05-01T00:00:00.000Z',
  updatedAt: '2026-05-01T00:00:00.000Z',
  content: {
    type: 'doc',
    content: [
      { type: 'paragraph', attrs: { id: 'b1' }, content: [{ type: 'text', text: 'Old cache text.' }] },
    ],
  },
}))

vi.mock('../../stores/note', () => ({
  useNoteStore: () => ({
    snapshots: [{ id: 'snap-1', noteId: 'n1', createdAt: '2026-05-01T00:00:00.000Z', updatedAt: '2026-05-01T00:00:00.000Z' }],
    flushDurably: vi.fn(async () => ({ ok: true })),
  }),
}))

vi.mock('../../stores/workspace', () => ({
  useWorkspaceStore: () => ({
    backend: {
      listNoteSnapshots: vi.fn(async () => []),
      loadNoteSnapshot: loadNoteSnapshotMock,
    },
  }),
}))

let prepareCount = 0
let previewSource = ''
vi.mock('../../tauri/commands', () => ({
  noteCommands: {
    loadProofMarks: vi.fn(async () => ({
      version: 1,
      noteId: 'n1',
      marks: [
        {
          id: 'm1',
          type: 'strike',
          blockId: 'b1',
          quote: 'cache ',
          prefix: 'Fast ',
          suffix: 'cache',
          note: 'remove duplicate',
          resolved: false,
          createdAt: '2026-05-02T00:00:00.000Z',
          updatedAt: '2026-05-02T00:00:00.000Z',
        },
      ],
    })),
    saveProofMarks: vi.fn(async () => undefined),
    createProofRecoverySnapshot: vi.fn(async () => 'snapshot-1'),
    prepareNotePdfPreview: vi.fn(async (_workspacePath: string, source: string) => {
      previewSource = source
      prepareCount += 1
      return {
        token: prepareCount,
        totalPages: 2,
        anchors: [
          { noteId: 'n1', blockId: 'b1', page: prepareCount === 2 ? 1 : 2, xPt: 20, yPt: 40 },
        ],
      }
    }),
    renderNotePdfPreviewPages: vi.fn(async () => ['cGFnZTE=', 'cGFnZTI=']),
    exportCachedPdfPreview: vi.fn(async () => true),
    exportNotePdf: vi.fn(async () => true),
  },
}))

import ProofView from './ProofView.vue'

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })

function makeNote(): NoteDocument {
  return {
    id: 'n1',
    title: 'Proof Note',
    icon: '📄',
    folderId: null,
    createdAt: '2026-05-02T00:00:00.000Z',
    updatedAt: '2026-05-02T00:00:00.000Z',
    content: {
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { id: 'b1' }, content: [{ type: 'text', text: 'Fast cache cache text.' }] },
      ],
    },
  }
}

async function flushProof() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
}

describe('ProofView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    prepareCount = 0
    previewSource = ''
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('loads proof marks, applies a context-matched strike transaction, and requires selection to add a mark', async () => {
    const root = document.createElement('div')
    const doc = parseNoteContentToDoc(nevoBaseSchema, makeNote().content)
    const editorView = new EditorView(root, { state: EditorState.create({ schema: nevoBaseSchema, doc }) })
    const wrapper = mount(ProofView, {
      props: { note: makeNote(), workspacePath: '/workspace', getEditorView: () => editorView },
      global: { plugins: [i18n] },
    })

    await flushProof()

    expect(noteCommands.loadProofMarks).toHaveBeenCalledWith('/workspace', 'n1')
    expect(previewSource).toContain('margin: (top: 16mm, right: 16mm, bottom: 16mm, left: 16mm)')
    expect(previewSource).toContain('#set text(size: 13.5pt')
    expect(previewSource).toContain('#text(23.5pt, weight: "bold")')
    expect(wrapper.text()).toContain('1 open · 0 resolved')

    await wrapper.get('[data-proof-apply]').trigger('click')
    await flushProof()

    expect(editorView.state.doc.textContent).toBe('Fast cache text.')
    expect(noteCommands.saveProofMarks).toHaveBeenCalled()
    expect(noteCommands.createProofRecoverySnapshot).toHaveBeenCalledWith('/workspace', 'n1')

    // Activate comment tool and click block
    await wrapper.get('[data-proof-tool="comment"]').trigger('click')
    await wrapper.get('[data-proof-block="b1"]').trigger('click')
    await flushProof()

    const savedArgs = vi.mocked(noteCommands.saveProofMarks).mock.calls.at(-1)!
    expect(savedArgs[2].marks).toHaveLength(1)
    editorView.destroy()
  })

  it('compares against previous snapshot and detects moved pages', async () => {
    const wrapper = mount(ProofView, {
      props: { note: makeNote(), workspacePath: '/workspace', getEditorView: () => null },
      global: { plugins: [i18n] },
    })
    await flushProof()

    await wrapper.get('[data-proof-compare]').trigger('click')
    await flushProof()

    expect(loadNoteSnapshotMock).toHaveBeenCalledWith('n1', 'snap-1')
    expect(wrapper.find('.proof-diff-del').text()).toBe('Old')
    expect(wrapper.text()).toContain('Moved from p. 1')
  })
})
