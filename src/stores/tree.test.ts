import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { FolderMeta, NoteMeta } from '../types/note'
import type { WorkspaceManifest } from '../types/workspace'
import { useTreeStore } from './tree'
import { useWorkspaceStore } from './workspace'
import { useGraphStore } from './graph'

const mockBackend = vi.hoisted(() => ({
  deleteFolder: vi.fn(async () => {}),
  moveFolder: vi.fn(async () => {}),
  saveManifest: vi.fn(async () => {}),
  listSidebarNotePreviews: vi.fn(async () => []),
  createNotebook: vi.fn(async (_folderId: string | null, _title: string, _icon: string, _paper: 'plain' | 'grid' | 'ruled') => ({
    id: 'created-notebook', title: 'Notebook', icon: '📓', folderId: null,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
    documentKind: 'notebook' as const,
    notebook: { version: 1 as const, pages: [] },
  })),
}))

vi.mock('../core/workspace-backend', async () => {
  const actual = await vi.importActual<typeof import('../core/workspace-backend')>('../core/workspace-backend')
  return {
    ...actual,
    resolveBackend: () => mockBackend,
  }
})

function note(id: string, folderId: string | null = null): NoteMeta {
  return { id, title: id.toUpperCase(), icon: '📄', folderId, updatedAt: '2026-01-01T00:00:00.000Z' }
}

function folder(id: string, partial: Partial<FolderMeta> = {}): FolderMeta {
  return { id, title: id.toUpperCase(), icon: '📁', parentId: null, order: 0, children: [], notes: [], ...partial }
}

function buildManifest(): WorkspaceManifest {
  // rootOrder interleaves a note, a folder, and another note to exercise the
  // map-based resolution (folders/notes resolved by id, order preserved).
  const child = folder('child', { parentId: 'f1', notes: [note('n-child', 'child')] })
  const f1 = folder('f1', { children: [child], notes: [note('n-f1', 'f1')] })
  return {
    id: 'ws',
    name: 'WS',
    glyph: 'N',
    gradient: '',
    schemaVersion: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    rootOrder: ['rn1', 'f1', 'rn2'],
    tree: [f1],
    rootNotes: [note('rn1'), note('rn2')],
  }
}

describe('useTreeStore computeds', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockBackend.deleteFolder.mockClear()
    mockBackend.moveFolder.mockClear()
    mockBackend.saveManifest.mockClear()
  })

  it('resolves the root tree in rootOrder, interleaving folders and notes', () => {
    const workspaceStore = useWorkspaceStore()
    workspaceStore.manifest = buildManifest()
    const treeStore = useTreeStore()

    expect(treeStore.tree.map(n => `${n.kind}:${n.meta.id}`)).toEqual([
      'note:rn1',
      'folder:f1',
      'note:rn2',
    ])
  })

  it('indexes every folder and note (including nested) by id', () => {
    const workspaceStore = useWorkspaceStore()
    workspaceStore.manifest = buildManifest()
    const treeStore = useTreeStore()

    expect([...treeStore.folderById.keys()].sort()).toEqual(['child', 'f1'])
    expect([...treeStore.noteById.keys()].sort()).toEqual(['n-child', 'n-f1', 'rn1', 'rn2'])
  })

  it('returns an empty tree when no manifest is loaded', () => {
    const treeStore = useTreeStore()
    expect(treeStore.tree).toEqual([])
    expect(treeStore.folderById.size).toBe(0)
    expect(treeStore.noteById.size).toBe(0)
  })

  it('refreshes the full manifest after gated notebook creation', async () => {
    const workspaceStore = useWorkspaceStore()
    workspaceStore.activeHandle = { kind: 'local', path: '/workspace-notebook-create' }
    workspaceStore.manifest = buildManifest()
    const refreshManifest = vi.spyOn(workspaceStore, 'refreshManifest').mockResolvedValue(undefined)
    const treeStore = useTreeStore()

    const created = await treeStore.createNotebook(null, 'Journal', '📓', 'ruled')

    expect(mockBackend.createNotebook).toHaveBeenCalledWith(null, 'Journal', '📓', 'ruled')
    expect(refreshManifest).toHaveBeenCalledOnce()
    expect(created?.documentKind).toBe('notebook')
  })

  it('replaces note metadata so a renamed title invalidates the tree view', () => {
    const workspaceStore = useWorkspaceStore()
    workspaceStore.manifest = buildManifest()
    const treeStore = useTreeStore()
    const previousRootMeta = treeStore.noteById.get('rn1')
    const previousNestedMeta = treeStore.noteById.get('n-child')

    treeStore.syncNoteMeta('rn1', { title: 'Renamed root note' })
    treeStore.syncNoteMeta('n-child', { title: 'Renamed nested note' })

    expect(treeStore.noteById.get('rn1')).toMatchObject({ title: 'Renamed root note' })
    expect(treeStore.noteById.get('n-child')).toMatchObject({ title: 'Renamed nested note' })
    expect(treeStore.noteById.get('rn1')).not.toBe(previousRootMeta)
    expect(treeStore.noteById.get('n-child')).not.toBe(previousNestedMeta)
  })

  it('mirrors recursively deleted folder notes into the visible trash', async () => {
    const workspaceStore = useWorkspaceStore()
    workspaceStore.activeHandle = { kind: 'local', path: '/workspace' }
    workspaceStore.manifest = buildManifest()
    const treeStore = useTreeStore()

    await treeStore.deleteFolder('f1', true)

    expect(mockBackend.deleteFolder).toHaveBeenCalledWith('f1', true)
    expect(workspaceStore.manifest.trash).toEqual([
      expect.objectContaining({ id: 'n-f1', type: 'note', originalParentId: null }),
      expect.objectContaining({ id: 'n-child', type: 'note', originalParentId: null }),
    ])
    expect(treeStore.folderById.has('f1')).toBe(false)
  })

  it('refreshes the open note graph after a cascade, unless the open note was deleted', async () => {
    const workspaceStore = useWorkspaceStore()
    workspaceStore.activeHandle = { kind: 'local', path: '/workspace' }
    workspaceStore.manifest = buildManifest()
    const graphStore = useGraphStore()
    const refresh = vi.spyOn(graphStore, 'refreshActiveNote').mockResolvedValue(true)
    const treeStore = useTreeStore()

    graphStore.activeNoteId = 'n-child'
    await treeStore.deleteFolder('f1', true)
    expect(refresh).not.toHaveBeenCalled()

    workspaceStore.manifest = buildManifest()
    graphStore.activeNoteId = 'rn1'
    await treeStore.deleteFolder('f1', true)
    expect(refresh).toHaveBeenCalledOnce()
  })

  describe('resolveNoteIdByTitle (wiki-link resolution)', () => {
    it('resolves a note id by exact title (case-insensitive)', () => {
      const workspaceStore = useWorkspaceStore()
      workspaceStore.manifest = buildManifest()
      const treeStore = useTreeStore()

      // NoteMeta title is the uppercased id ("RN1"); resolution is case-insensitive.
      expect(treeStore.resolveNoteIdByTitle('rn1')).toBe('rn1')
      expect(treeStore.resolveNoteIdByTitle('  RN1  ')).toBe('rn1')
    })

    it('resolves a note nested inside a folder', () => {
      const workspaceStore = useWorkspaceStore()
      workspaceStore.manifest = buildManifest()
      const treeStore = useTreeStore()

      expect(treeStore.resolveNoteIdByTitle('N-CHILD')).toBe('n-child')
    })

    it('returns null for an unknown title and for empty/blank input', () => {
      const workspaceStore = useWorkspaceStore()
      workspaceStore.manifest = buildManifest()
      const treeStore = useTreeStore()

      expect(treeStore.resolveNoteIdByTitle('nope')).toBeNull()
      expect(treeStore.resolveNoteIdByTitle('')).toBeNull()
      expect(treeStore.resolveNoteIdByTitle('   ')).toBeNull()
    })
  })

  describe('folder move and reorder', () => {
    it('moves a folder with its nested subfolder and notes into another folder', async () => {
      const workspaceStore = useWorkspaceStore()
      workspaceStore.activeHandle = { kind: 'local', path: '/workspace' }
      const manifest = buildManifest()
      const f2 = folder('f2', { notes: [note('n-f2', 'f2')] })
      manifest.tree.push(f2)
      manifest.rootOrder.push('f2')
      workspaceStore.manifest = manifest
      const treeStore = useTreeStore()

      await treeStore.moveFolder('f1', 'f2')

      expect(mockBackend.moveFolder).toHaveBeenCalledWith('f1', 'f2')
      expect(manifest.rootOrder).toEqual(['rn1', 'rn2', 'f2'])
      expect(manifest.tree.map(f => f.id)).toEqual(['f2'])
      expect(f2.children.map(f => f.id)).toEqual(['f1'])
      expect(f2.children[0].parentId).toBe('f2')
      expect(f2.children[0].children.map(f => f.id)).toEqual(['child'])
      expect(f2.children[0].notes.map(n => n.id)).toEqual(['n-f1'])
    })

    it('moves a subfolder back to root', async () => {
      const workspaceStore = useWorkspaceStore()
      workspaceStore.activeHandle = { kind: 'local', path: '/workspace' }
      const manifest = buildManifest()
      workspaceStore.manifest = manifest
      const treeStore = useTreeStore()

      await treeStore.moveFolder('child', null)

      expect(mockBackend.moveFolder).toHaveBeenCalledWith('child', null)
      expect(manifest.rootOrder).toEqual(['rn1', 'f1', 'rn2', 'child'])
      expect(manifest.tree.map(f => f.id)).toEqual(['f1', 'child'])
      expect(treeStore.folderById.get('child')?.parentId).toBeNull()
      expect(treeStore.folderById.get('f1')?.children).toEqual([])
    })

    it('rejects moving a folder into itself or its descendant', async () => {
      const workspaceStore = useWorkspaceStore()
      workspaceStore.activeHandle = { kind: 'local', path: '/workspace' }
      workspaceStore.manifest = buildManifest()
      const treeStore = useTreeStore()

      await treeStore.moveFolder('f1', 'f1')
      await treeStore.moveFolder('f1', 'child')

      expect(mockBackend.moveFolder).not.toHaveBeenCalled()
    })

    it('moves a subfolder to a specific root position and saves manifest', async () => {
      const workspaceStore = useWorkspaceStore()
      workspaceStore.activeHandle = { kind: 'local', path: '/workspace' }
      const manifest = buildManifest()
      workspaceStore.manifest = manifest
      const treeStore = useTreeStore()

      await treeStore.moveFolderToPosition('child', 'rn1', 'before', null)

      expect(mockBackend.moveFolder).toHaveBeenCalledWith('child', null)
      expect(mockBackend.saveManifest).toHaveBeenCalledWith(manifest)
      expect(manifest.rootOrder).toEqual(['child', 'rn1', 'f1', 'rn2'])
      expect(treeStore.folderById.get('child')?.parentId).toBeNull()
    })

    it('moves a folder before a subfolder inside another parent', async () => {
      const workspaceStore = useWorkspaceStore()
      workspaceStore.activeHandle = { kind: 'local', path: '/workspace' }
      const manifest = buildManifest()
      const f2 = folder('f2')
      manifest.tree.push(f2)
      manifest.rootOrder.push('f2')
      workspaceStore.manifest = manifest
      const treeStore = useTreeStore()

      await treeStore.moveFolderToPosition('f2', 'child', 'before', 'f1')

      expect(mockBackend.moveFolder).toHaveBeenCalledWith('f2', 'f1')
      expect(mockBackend.saveManifest).toHaveBeenCalledWith(manifest)
      expect(manifest.rootOrder).toEqual(['rn1', 'f1', 'rn2'])
      expect(treeStore.folderById.get('f1')?.children.map(f => f.id)).toEqual(['f2', 'child'])
      expect(treeStore.folderById.get('f2')?.parentId).toBe('f1')
    })

    it('reorders sibling subfolders inside a parent folder', async () => {
      const workspaceStore = useWorkspaceStore()
      workspaceStore.activeHandle = { kind: 'local', path: '/workspace' }
      const manifest = buildManifest()
      const f1 = manifest.tree[0]
      f1.children.push(folder('child-2', { parentId: 'f1' }))
      workspaceStore.manifest = manifest
      const treeStore = useTreeStore()

      await treeStore.reorderItem('child-2', 'child', 'before', 'f1')

      expect(mockBackend.saveManifest).toHaveBeenCalledWith(manifest)
      expect(f1.children.map(f => f.id)).toEqual(['child-2', 'child'])
    })
  })
})
