import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick, ref } from 'vue'
import { useWorkspaceSearch } from './useWorkspaceSearch'
import { useWorkspaceStore } from '../../stores/workspace'

describe('useWorkspaceSearch property filters', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
  })

  it('intersects block results with propertyMatches for mixed key:value + freeText queries', async () => {
    const workspaceStore = useWorkspaceStore()
    const mockBackend = {
      searchWorkspaceBlocks: vi.fn().mockResolvedValue([
        {
          type: 'block',
          id: 'n1:0',
          noteId: 'n1',
          noteTitle: 'Matching Note',
          folderId: null,
          blockIndex: 0,
          snippet: 'index architecture',
          blockText: 'index architecture',
        },
        {
          type: 'block',
          id: 'n2:0',
          noteId: 'n2',
          noteTitle: 'Unrelated Note',
          folderId: null,
          blockIndex: 0,
          snippet: 'index unrelated',
          blockText: 'index unrelated',
        },
      ]),
      searchWorkspacePdfs: vi.fn().mockResolvedValue([]),
      searchNotesByProperties: vi.fn().mockResolvedValue([
        {
          noteId: 'n1',
          title: 'Matching Index Note',
          icon: '📄',
          folderPath: 'Projects',
          matchedPairs: ['приоритет: высокий'],
        },
      ]),
    }
    Object.defineProperty(workspaceStore, 'backend', {
      configurable: true,
      get: () => mockBackend,
    })

    const search = useWorkspaceSearch({
      manifest: ref(null),
      workspacePath: ref('/ws'),
      settingsItems: ref([]),
      onSelect: vi.fn(),
    })

    search.query.value = 'приоритет:высокий index'
    await nextTick()
    await vi.advanceTimersByTimeAsync(150)
    await nextTick()

    const entityIds = search.visibleGroups.value.find(g => g.id === 'entities')?.items.map(i => i.id)
    const blockIds = search.visibleGroups.value.find(g => g.id === 'blocks')?.items.map(i => i.id)

    expect(entityIds).toEqual(['n1'])
    expect(blockIds).toEqual(['n1:0'])

    vi.useRealTimers()
  })
})
