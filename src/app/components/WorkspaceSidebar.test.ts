import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { nextTick } from 'vue'
import WorkspaceSidebar from './WorkspaceSidebar.vue'
import en from '../../locales/en.json'
import type { SidebarNotePreview, TreeNode } from '../../types/note'
import type { KanbanBoardMeta } from '../../types/kanban'
import type { SidebarContentMode } from '../../types/workspace'
import type { NevoSandboxSidebarItem } from '../../types/editor-plugin'
import type { SortMode } from '../composables/useSidebarTree'
import { useWorkspaceStore } from '../../stores/workspace'
import { useTreeStore } from '../../stores/tree'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en },
})

const tree: TreeNode[] = [
  {
    kind: 'note',
    meta: {
      id: 'note-1',
      title: 'First note',
      icon: '📄',
      folderId: null,
      updatedAt: '2026-05-14T10:00:00.000Z',
    },
  },
]

function mountSidebar(options: { boards?: KanbanBoardMeta[]; kanbanEnabled?: boolean; tree?: TreeNode[]; sidebarMode?: SidebarContentMode; notePreviews?: SidebarNotePreview[]; sidebarSortMode?: SortMode; pluginItems?: NevoSandboxSidebarItem[]; homeFavoriteKeys?: string[] } = {}) {
  const history = createMemoryHistory()
  history.push('/workspace')
  const router = createRouter({
    history,
    routes: [{ path: '/workspace', component: { template: '<div />' } }],
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  if (options.sidebarSortMode) {
    const workspaceStore = useWorkspaceStore()
    workspaceStore.settings = {
      ...workspaceStore.settings,
      workspace: {
        ...workspaceStore.settings.workspace,
        sidebarSortMode: options.sidebarSortMode,
      },
    }
  }

  return mount(WorkspaceSidebar, {
    attachTo: document.body,
    global: {
      plugins: [i18n, pinia, router],
    },
    props: {
      workspaceName: 'Workspace',
      workspaceGlyph: 'N',
      tree: options.tree ?? tree,
      activeNoteId: 'note-1',
      activeFolderId: null,
      boards: options.boards,
      kanbanEnabled: options.kanbanEnabled,
      sidebarMode: options.sidebarMode,
      notePreviews: options.notePreviews,
      pluginItems: options.pluginItems,
      homeFavoriteKeys: options.homeFavoriteKeys,
    },
  })
}

async function openNoteContextMenu(wrapper: VueWrapper) {
  await wrapper.get('.tree-row').trigger('contextmenu', {
    clientX: 40,
    clientY: 50,
  })
}

async function flushUi() {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
}

/** jsdom не реализует DataTransfer; минимальный стаб для HTML5 DnD-тестов. */
function makeDataTransfer() {
  const store = new Map<string, string>()
  return {
    effectAllowed: 'uninitialized',
    dropEffect: 'uninitialized',
    setData(type: string, value: string) { store.set(type, value) },
    getData(type: string) { return store.get(type) ?? '' },
  }
}

async function activateMenuButton(label: string) {
  const button = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.nv-menu-item'))
    .find(candidate => candidate.textContent?.includes(label))
  expect(button).toBeTruthy()
  button!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  button!.click()
  await flushUi()
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('WorkspaceSidebar workspace subtitle', () => {
  it('falls back to the generic label until the manifest has loaded', async () => {
    const wrapper = mountSidebar()
    await flushUi()
    expect(wrapper.get('.workspace-subtitle').text()).toBe('Local workspace')
    wrapper.unmount()
  })

  it('renders the live note count and updates it when a note is added', async () => {
    const wrapper = mountSidebar()
    const workspaceStore = useWorkspaceStore()
    const note = (id: string) => ({ id, title: id, icon: '📄', folderId: null, updatedAt: '2026-09-27T00:00:00.000Z' })
    workspaceStore.manifest = {
      id: 'ws',
      name: 'Workspace',
      glyph: 'W',
      gradient: 'linear-gradient(red, blue)',
      schemaVersion: 1,
      createdAt: '2026-09-27T00:00:00.000Z',
      rootOrder: ['a', 'b'],
      tree: [{ id: 'f', title: 'Folder', icon: '📁', parentId: null, order: 0, children: [], notes: [{ ...note('c'), folderId: 'f' }] }],
      rootNotes: [note('a'), note('b')],
    }
    await flushUi()
    expect(wrapper.get('.workspace-subtitle').text()).toBe('3 notes · locally')

    workspaceStore.manifest.rootNotes.push(note('d'))
    await flushUi()
    expect(wrapper.get('.workspace-subtitle').text()).toBe('4 notes · locally')
    wrapper.unmount()
  })
})

describe('WorkspaceSidebar', () => {
  it('renders Home as the first active system destination', async () => {
    const wrapper = mountSidebar()
    await flushUi()
    const systemItems = wrapper.findAll('.sidebar-system .sidebar-system__item')

    expect(systemItems[0].text()).toContain('Home')
    expect(systemItems[0].classes()).toContain('sidebar-system__item--active')
    await systemItems[0].trigger('click')
    expect(wrapper.emitted('open-home')).toEqual([[]])
    wrapper.unmount()
  })

  it('renders sandboxed plugin contributions and emits the selected descriptor', async () => {
    const pluginItem: NevoSandboxSidebarItem = {
      id: 'plugin.frame.dashboard',
      pluginId: 'plugin.frame',
      title: 'Plugin dashboard',
      route: '/workspace/plugin/plugin.frame/dashboard',
      icon: 'lucide:blocks',
    }
    const wrapper = mountSidebar({ pluginItems: [pluginItem] })

    const button = wrapper.get('.sidebar-plugin-items .sidebar-system__item')
    expect(button.text()).toContain('Plugin dashboard')
    await button.trigger('click')

    expect(wrapper.emitted('open-plugin-item')).toEqual([[pluginItem]])
    wrapper.unmount()
  })

  it('emits open-history when the sidebar history button is clicked', async () => {
    const wrapper = mountSidebar()

    const historyButton = wrapper.findAll('.sidebar-system__item')
      .find(button => button.text().includes('History'))

    expect(historyButton).toBeTruthy()

    await historyButton!.trigger('click')

    expect(wrapper.emitted('open-history')).toEqual([[]])
    wrapper.unmount()
  })

  it('offers a History action for note context menus', async () => {
    const wrapper = mountSidebar()

    await openNoteContextMenu(wrapper)

    const historyAction = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.nv-menu-item'))
      .find(button => button.textContent?.includes('History'))

    expect(historyAction).toBeTruthy()

    historyAction!.click()

    expect(wrapper.emitted('tree-action')).toEqual([
      [{ action: 'history', target: expect.objectContaining({ kind: 'note', id: 'note-1' }) }],
    ])
    wrapper.unmount()
  })

  it('toggles a note favorite from its context menu', async () => {
    const wrapper = mountSidebar()
    await openNoteContextMenu(wrapper)
    await activateMenuButton('Add to Home')

    expect(wrapper.emitted('toggle-home')).toEqual([[{ kind: 'note', id: 'note-1' }]])
    wrapper.unmount()
  })

  it('toggles board and plugin-view favorites from their context menus', async () => {
    const pluginItem: NevoSandboxSidebarItem = {
      id: 'dashboard',
      pluginId: 'plugin.frame',
      title: 'Plugin dashboard',
      route: '/workspace/plugin/plugin.frame/dashboard',
    }
    const wrapper = mountSidebar({
      boards: [{ id: 'board-1', title: 'Roadmap', icon: '🗂️', updatedAt: '2026-07-19T10:00:00.000Z' }],
      pluginItems: [pluginItem],
    })

    await wrapper.get('.sidebar-board-item').trigger('contextmenu', { clientX: 30, clientY: 40 })
    await activateMenuButton('Add to Home')
    await wrapper.get('.sidebar-plugin-items .sidebar-system__item').trigger('contextmenu', { clientX: 50, clientY: 60 })
    await activateMenuButton('Add to Home')

    expect(wrapper.emitted('toggle-home')).toEqual([
      [{ kind: 'board', id: 'board-1' }],
      [{ kind: 'pluginView', pluginId: 'plugin.frame', contributionId: 'dashboard' }],
    ])
    wrapper.unmount()
  })

  it('offers export formats in a submenu for note context menus', async () => {
    const wrapper = mountSidebar()

    await openNoteContextMenu(wrapper)

    await activateMenuButton('Export')
    expect(Array.from(document.body.querySelectorAll<HTMLButtonElement>('.nv-menu-item'))
      .some(button => button.textContent?.includes('Typst archive (.zip)'))).toBe(true)
    await activateMenuButton('Typst archive (.zip)')

    expect(wrapper.emitted('tree-action')).toEqual([
      [{
        action: 'export',
        format: 'typst',
        target: expect.objectContaining({ kind: 'note', id: 'note-1' }),
      }],
    ])
    wrapper.unmount()
  })

  it('renders localized board actions only when Kanban is enabled', async () => {
    const wrapper = mountSidebar({ boards: [] })

    expect(wrapper.find('.sidebar-boards__label').text()).toBe('Boards')
    expect(wrapper.get('.sidebar-boards__add').attributes('title')).toBe('New board')
    expect(wrapper.text()).toContain('No boards yet')

    await wrapper.get('.sidebar-board-empty').trigger('click')
    expect(wrapper.emitted('create-board')).toEqual([[]])

    await wrapper.setProps({ kanbanEnabled: false })
    expect(wrapper.find('.sidebar-boards').exists()).toBe(false)

    wrapper.unmount()
  })

  it('offers note and folder actions in the empty tree state', async () => {
    const wrapper = mountSidebar({ tree: [] })

    expect(wrapper.text()).toContain('No pages yet')
    await wrapper.get('.tree-empty .nv-btn--primary').trigger('click')

    expect(wrapper.emitted('create-note')).toEqual([[]])
    wrapper.unmount()
  })

  it('renders tag preview mode and filters selected tags with OR logic', async () => {
    const wrapper = mountSidebar({
      sidebarMode: 'tag-preview',
      notePreviews: [
        { noteId: 'note-1', title: 'First note', icon: '📄', folderPath: 'Projects', updatedAt: '2026-05-14T10:00:00.000Z', tags: ['alpha'], previewText: 'Alpha body' },
        { noteId: 'note-2', title: 'Second note', icon: '🧭', folderPath: 'Research', updatedAt: '2026-05-15T10:00:00.000Z', tags: ['beta'], previewText: 'Beta body' },
      ],
    })

    expect(wrapper.find('.tree-wrap').exists()).toBe(false)
    expect(wrapper.findAll('.tag-preview-tag')).toHaveLength(2)
    expect(wrapper.text()).toContain('First note')
    expect(wrapper.text()).toContain('Second note')

    await wrapper.findAll('.tag-preview-tag')[0].trigger('click')
    expect(wrapper.text()).toContain('First note')
    expect(wrapper.text()).not.toContain('Second note')

    await wrapper.find('.tag-preview-card__open').trigger('click')
    expect(wrapper.emitted('open-note')).toEqual([['note-1']])
    wrapper.unmount()
  })

  it('applies the sidebar sort mode to tag preview cards before filtering', async () => {
    const wrapper = mountSidebar({
      sidebarMode: 'tag-preview',
      sidebarSortMode: 'name-asc',
      notePreviews: [
        { noteId: 'note-1', title: 'Zulu', icon: '📄', folderPath: '', updatedAt: '2026-05-14T10:00:00.000Z', tags: ['work'], previewText: '' },
        { noteId: 'note-2', title: 'Alpha', icon: '🧭', folderPath: '', updatedAt: '2026-05-16T10:00:00.000Z', tags: ['work'], previewText: '' },
        { noteId: 'note-3', title: 'Middle', icon: '📌', folderPath: '', updatedAt: '2026-05-15T10:00:00.000Z', tags: ['other'], previewText: '' },
      ],
    })

    expect(wrapper.findAll('.tag-preview-card__title').map(item => item.text())).toEqual(['Alpha', 'Middle', 'Zulu'])

    await wrapper.findAll('.tag-preview-tag')
      .find(tag => tag.text().includes('work'))!
      .trigger('click')

    expect(wrapper.findAll('.tag-preview-card__title').map(item => item.text())).toEqual(['Alpha', 'Zulu'])
    wrapper.unmount()
  })

  it('opens the note context menu from tag preview cards', async () => {
    const wrapper = mountSidebar({
      sidebarMode: 'tag-preview',
      notePreviews: [
        { noteId: 'note-1', title: 'First note', icon: '📄', folderPath: 'Projects', updatedAt: '2026-05-14T10:00:00.000Z', tags: ['alpha'], previewText: 'Alpha body' },
      ],
    })

    await wrapper.get('.tag-preview-card__menu').trigger('click')
    await activateMenuButton('History')

    expect(wrapper.emitted('tree-action')).toEqual([
      [{ action: 'history', target: expect.objectContaining({ kind: 'note', id: 'note-1', title: 'First note' }) }],
    ])
    wrapper.unmount()
  })
})

const treeWithFolder: TreeNode[] = [
  {
    kind: 'folder',
    meta: {
      id: 'folder-1',
      title: 'Projects',
      icon: '📁',
      parentId: null,
      order: 0,
      children: [],
      notes: [],
    },
  },
  {
    kind: 'note',
    meta: {
      id: 'note-1',
      title: 'First note',
      icon: '📄',
      folderId: null,
      updatedAt: '2026-05-14T10:00:00.000Z',
    },
  },
  {
    kind: 'note',
    meta: {
      id: 'note-2',
      title: 'Second note',
      icon: '📄',
      folderId: null,
      updatedAt: '2026-05-14T11:00:00.000Z',
    },
  },
]

const treeWithNestedNotes: TreeNode[] = [
  {
    kind: 'note',
    meta: {
      id: 'root-note',
      title: 'Root note',
      icon: '📄',
      folderId: null,
      updatedAt: '2026-05-14T10:00:00.000Z',
    },
  },
  {
    kind: 'folder',
    meta: {
      id: 'folder-1',
      title: 'Projects',
      icon: '📁',
      parentId: null,
      order: 0,
      children: [],
      notes: [
        {
          id: 'folder-note',
          title: 'Folder note',
          icon: '📄',
          folderId: 'folder-1',
          updatedAt: '2026-05-14T11:00:00.000Z',
        },
      ],
    },
  },
]

describe('WorkspaceSidebar folder note counts', () => {
  it('hides the count on an empty folder row', async () => {
    const wrapper = mountSidebar({ tree: treeWithFolder })
    await flushUi()
    const folderRow = wrapper.findAll('.tree-row').find(row => row.text().includes('Projects'))!
    expect(folderRow.find('.tree-folder-count').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows notes-in-folder-plus-descendants on a folder row', async () => {
    const wrapper = mountSidebar({ tree: treeWithNestedNotes })
    await flushUi()
    const folderRow = wrapper.findAll('.tree-row').find(row => row.text().includes('Projects'))!
    expect(folderRow.get('.tree-folder-count').text()).toBe('1')
    wrapper.unmount()
  })

  it('never renders a count on a note row', async () => {
    const wrapper = mountSidebar({ tree: treeWithNestedNotes })
    await flushUi()
    const noteRow = wrapper.findAll('.tree-row').find(row => row.text().includes('Root note'))!
    expect(noteRow.find('.tree-folder-count').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('WorkspaceSidebar folder actions', () => {
  it('renders a Plus icon button with an accessible label on folder rows and triggers create-note-in-folder', async () => {
    const wrapper = mountSidebar({ tree: treeWithFolder })
    await flushUi()
    const folderRow = wrapper.findAll('.tree-row').find(row => row.text().includes('Projects'))!
    const addBtn = folderRow.find('.tree-folder-add')
    expect(addBtn.exists()).toBe(true)
    expect(addBtn.attributes('aria-label')).toBe('New note')
    expect(addBtn.find('svg').exists()).toBe(true)

    await addBtn.trigger('click')
    expect(wrapper.emitted('create-note-in-folder')).toEqual([['folder-1']])
    wrapper.unmount()
  })

  it('creates a subfolder from the folder context menu', async () => {
    const wrapper = mountSidebar({ tree: treeWithFolder })
    await flushUi()
    const folderRow = wrapper.findAll('.tree-row').find(row => row.text().includes('Projects'))!
    await folderRow.trigger('contextmenu', { clientX: 40, clientY: 50 })
    await activateMenuButton('New subfolder')
    expect(wrapper.emitted('create-folder')).toEqual([['folder-1']])
    wrapper.unmount()
  })

  it('toggles folder collapse on single click without emitting open-folder', async () => {
    const wrapper = mountSidebar({ tree: treeWithNestedNotes })
    await flushUi()
    const folderRow = wrapper.findAll('.tree-row').find(row => row.text().includes('Projects'))!

    expect(wrapper.findAll('.tree-row').some(row => row.text().includes('Folder note'))).toBe(true)

    await folderRow.trigger('click')
    expect(wrapper.findAll('.tree-row').some(row => row.text().includes('Folder note'))).toBe(false)
    expect(wrapper.emitted('open-folder')).toBeUndefined()

    await folderRow.trigger('click')
    expect(wrapper.findAll('.tree-row').some(row => row.text().includes('Folder note'))).toBe(true)
    expect(wrapper.emitted('open-folder')).toBeUndefined()
    wrapper.unmount()
  })

  it('emits open-folder on folder double click', async () => {
    const wrapper = mountSidebar({ tree: treeWithFolder })
    await flushUi()
    const folderRow = wrapper.findAll('.tree-row').find(row => row.text().includes('Projects'))!

    await folderRow.trigger('dblclick')
    expect(wrapper.emitted('open-folder')).toEqual([['folder-1']])
    wrapper.unmount()
  })

  it('does not emit open-folder when double-clicking the folder chevron or add button', async () => {
    const wrapper = mountSidebar({ tree: treeWithFolder })
    await flushUi()
    const folderRow = wrapper.findAll('.tree-row').find(row => row.text().includes('Projects'))!

    await folderRow.get('.tree-arrow').trigger('dblclick')
    await folderRow.get('.tree-folder-add').trigger('dblclick')
    expect(wrapper.emitted('open-folder')).toBeUndefined()
    wrapper.unmount()
  })

  it('toggles folder on Space and opens folder on Enter', async () => {
    const wrapper = mountSidebar({ tree: treeWithNestedNotes })
    await flushUi()
    const folderRow = wrapper.findAll('.tree-row').find(row => row.text().includes('Projects'))!

    await folderRow.trigger('keydown.space')
    expect(wrapper.findAll('.tree-row').some(row => row.text().includes('Folder note'))).toBe(false)
    expect(wrapper.emitted('open-folder')).toBeUndefined()

    await folderRow.trigger('keydown.enter')
    expect(wrapper.emitted('open-folder')).toEqual([['folder-1']])
    wrapper.unmount()
  })
})

/** Pointer drag: pointerdown on `from`, move past the threshold, release over `over` at clientY `y`; the nearest .tree-row is a 30px row at top 100. */
async function pointerDrag(from: Element, over: Element, y: number) {
  const rowEl = (over.closest('.tree-row') ?? over) as HTMLElement
  rowEl.getBoundingClientRect = vi.fn(() => ({
    x: 0, y: 100, top: 100, left: 0, right: 240, bottom: 130, width: 240, height: 30, toJSON: () => ({}),
  }))
  document.elementFromPoint = vi.fn(() => over)
  const init = { bubbles: true, pointerId: 1, isPrimary: true, button: 0 }
  from.dispatchEvent(new PointerEvent('pointerdown', { ...init, clientX: 10, clientY: 10 }))
  window.dispatchEvent(new PointerEvent('pointermove', { ...init, clientX: 10, clientY: 30 }))
  window.dispatchEvent(new PointerEvent('pointermove', { ...init, clientX: 10, clientY: y }))
  await flushUi()
  window.dispatchEvent(new PointerEvent('pointerup', { ...init, clientX: 10, clientY: y }))
  await flushUi()
}

describe('WorkspaceSidebar drag-and-drop', () => {
  it('exposes tree rows as pointer drag sources, not HTML5 draggable', async () => {
    const wrapper = mountSidebar({ tree: treeWithFolder })

    const rows = wrapper.findAll('.tree-row')
    expect(rows.length).toBeGreaterThanOrEqual(2)
    for (const row of rows) {
      expect(row.attributes('draggable')).toBeUndefined()
      expect(row.attributes('data-tree-row-id')).toBeTruthy()
    }
    wrapper.unmount()
  })

  it('does not start a drag below the movement threshold', async () => {
    const wrapper = mountSidebar({ tree: treeWithFolder })
    const treeStore = useTreeStore()
    const moveSpy = vi.spyOn(treeStore, 'moveNote').mockResolvedValue(undefined)
    const rows = wrapper.findAll('.tree-row')
    const noteRow = rows.find((r) => r.text().includes('First note'))!

    const init = { bubbles: true, pointerId: 1, isPrimary: true, button: 0 }
    noteRow.element.dispatchEvent(new PointerEvent('pointerdown', { ...init, clientX: 10, clientY: 10 }))
    window.dispatchEvent(new PointerEvent('pointermove', { ...init, clientX: 12, clientY: 11 }))
    await flushUi()
    expect(noteRow.classes()).not.toContain('tree-row--dragging')
    window.dispatchEvent(new PointerEvent('pointerup', { ...init, clientX: 12, clientY: 11 }))
    expect(moveSpy).not.toHaveBeenCalled()
    moveSpy.mockRestore()
    wrapper.unmount()
  })

  it('aborts the drag on Escape without moving anything', async () => {
    const wrapper = mountSidebar({ tree: treeWithFolder })
    const treeStore = useTreeStore()
    const moveSpy = vi.spyOn(treeStore, 'moveNote').mockResolvedValue(undefined)
    const rows = wrapper.findAll('.tree-row')
    const folderRow = rows.find((r) => r.text().includes('Projects'))!
    const noteRow = rows.find((r) => r.text().includes('First note'))!
    document.elementFromPoint = vi.fn(() => folderRow.element)

    const init = { bubbles: true, pointerId: 1, isPrimary: true, button: 0 }
    noteRow.element.dispatchEvent(new PointerEvent('pointerdown', { ...init, clientX: 10, clientY: 10 }))
    window.dispatchEvent(new PointerEvent('pointermove', { ...init, clientX: 10, clientY: 40 }))
    await flushUi()
    expect(noteRow.classes()).toContain('tree-row--dragging')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushUi()
    expect(noteRow.classes()).not.toContain('tree-row--dragging')
    window.dispatchEvent(new PointerEvent('pointerup', { ...init, clientX: 10, clientY: 40 }))
    expect(moveSpy).not.toHaveBeenCalled()
    moveSpy.mockRestore()
    wrapper.unmount()
  })

  it('moves a note into a folder when released over child text in the middle of the folder row', async () => {
    const wrapper = mountSidebar({ tree: treeWithFolder })
    const treeStore = useTreeStore()
    const moveSpy = vi.spyOn(treeStore, 'moveNote').mockResolvedValue(undefined)

    const rows = wrapper.findAll('.tree-row')
    const folderRow = rows.find((r) => r.text().includes('Projects'))!
    const noteRow = rows.find((r) => r.text().includes('First note'))!

    await pointerDrag(noteRow.element, folderRow.get('.tree-title').element, 115)

    expect(moveSpy).toHaveBeenCalledWith('note-1', 'folder-1')
    moveSpy.mockRestore()
    wrapper.unmount()
  })

  it('reorders root notes when dropped before another root note', async () => {
    const wrapper = mountSidebar({ tree: treeWithFolder })
    const treeStore = useTreeStore()
    const reorderSpy = vi.spyOn(treeStore, 'reorderItem').mockResolvedValue(undefined)

    const rows = wrapper.findAll('.tree-row')
    const firstNote = rows.find((r) => r.text().includes('First note'))!
    const secondNote = rows.find((r) => r.text().includes('Second note'))!

    await pointerDrag(secondNote.element, firstNote.element, 102)

    expect(reorderSpy).toHaveBeenCalledWith('note-2', 'note-1', 'before', null)
    reorderSpy.mockRestore()
    wrapper.unmount()
  })

  it('moves a note before a note in another parent when dropped in tree mode', async () => {
    const wrapper = mountSidebar({ tree: treeWithNestedNotes })
    const treeStore = useTreeStore()
    const movePositionSpy = vi.spyOn(treeStore, 'moveNoteToPosition').mockResolvedValue(undefined)

    const rows = wrapper.findAll('.tree-row')
    const rootNote = rows.find((r) => r.text().includes('Root note'))!
    const folderNote = rows.find((r) => r.text().includes('Folder note'))!

    await pointerDrag(rootNote.element, folderNote.element, 102)

    expect(movePositionSpy).toHaveBeenCalledWith('root-note', 'folder-note', 'before', 'folder-1')
    movePositionSpy.mockRestore()
    wrapper.unmount()
  })

  it('moves a folder note before a root folder when dropped on the folder edge', async () => {
    const wrapper = mountSidebar({ tree: treeWithNestedNotes })
    const treeStore = useTreeStore()
    const movePositionSpy = vi.spyOn(treeStore, 'moveNoteToPosition').mockResolvedValue(undefined)

    const rows = wrapper.findAll('.tree-row')
    const folderRow = rows.find((r) => r.text().includes('Projects'))!
    const folderNote = rows.find((r) => r.text().includes('Folder note'))!

    await pointerDrag(folderNote.element, folderRow.element, 101)

    expect(movePositionSpy).toHaveBeenCalledWith('folder-note', 'folder-1', 'before', null)
    movePositionSpy.mockRestore()
    wrapper.unmount()
  })

  it('moves a folder note to the root when dropped on the tree empty area', async () => {
    const wrapper = mountSidebar({ tree: treeWithNestedNotes })
    const treeStore = useTreeStore()
    const moveSpy = vi.spyOn(treeStore, 'moveNote').mockResolvedValue(undefined)

    const rows = wrapper.findAll('.tree-row')
    const folderNote = rows.find((r) => r.text().includes('Folder note'))!
    const rootDropZone = wrapper.get('.tree-root-drop-zone')

    await pointerDrag(folderNote.element, rootDropZone.element, 300)

    expect(moveSpy).toHaveBeenCalledWith('folder-note', null)
    moveSpy.mockRestore()
    wrapper.unmount()
  })

  it('reorders tag-preview cards and persists the order', async () => {
    const wrapper = mountSidebar({
      sidebarMode: 'tag-preview',
      notePreviews: [
        { noteId: 'note-1', title: 'First', icon: '📄', folderPath: '', updatedAt: '2026-05-14T10:00:00.000Z', tags: ['a'], previewText: 'x' },
        { noteId: 'note-2', title: 'Second', icon: '📄', folderPath: '', updatedAt: '2026-05-14T11:00:00.000Z', tags: ['b'], previewText: 'y' },
      ],
    })
    const treeStore = useTreeStore()
    const orderSpy = vi.spyOn(treeStore, 'setSidebarNoteOrder').mockResolvedValue(undefined)

    const cards = wrapper.findAll('.tag-preview-card')
    expect(cards.length).toBe(2)
    expect(cards[0].attributes('draggable')).toBe('true')

    await cards[1].trigger('dragstart', { dataTransfer: makeDataTransfer() })
    await cards[0].trigger('dragover', {
      dataTransfer: makeDataTransfer(),
      offsetY: 10,
      currentTarget: { offsetHeight: 80 },
    })
    await flushUi()
    await cards[0].trigger('drop', { dataTransfer: makeDataTransfer() })

    expect(orderSpy).toHaveBeenCalledWith(['note-2', 'note-1'])
    orderSpy.mockRestore()
    wrapper.unmount()
  })

  it('moves a folder into another folder when dropped in the middle', async () => {
    const twoFoldersTree: TreeNode[] = [
      {
        kind: 'folder',
        meta: {
          id: 'folder-a',
          title: 'Alpha',
          icon: '📁',
          parentId: null,
          order: 0,
          children: [],
          notes: [],
        },
      },
      {
        kind: 'folder',
        meta: {
          id: 'folder-b',
          title: 'Beta',
          icon: '📁',
          parentId: null,
          order: 1,
          children: [],
          notes: [],
        },
      },
    ]
    const wrapper = mountSidebar({ tree: twoFoldersTree })
    await flushUi()
    const treeStore = useTreeStore()
    const moveFolderSpy = vi.spyOn(treeStore, 'moveFolder').mockResolvedValue(undefined)

    const rows = wrapper.findAll('.tree-row')
    const folderA = rows.find((r) => r.text().includes('Alpha'))!
    const folderB = rows.find((r) => r.text().includes('Beta'))!

    await pointerDrag(folderA.element, folderB.get('.tree-title').element, 115)

    expect(moveFolderSpy).toHaveBeenCalledWith('folder-a', 'folder-b')
    moveFolderSpy.mockRestore()
    wrapper.unmount()
  })

  it('moves a subfolder to root when dropped on the tree empty area', async () => {
    const nestedFoldersTree: TreeNode[] = [
      {
        kind: 'folder',
        meta: {
          id: 'parent-f',
          title: 'Parent',
          icon: '📁',
          parentId: null,
          order: 0,
          children: [
            {
              id: 'child-f',
              title: 'Child',
              icon: '📁',
              parentId: 'parent-f',
              order: 0,
              children: [],
              notes: [],
            },
          ],
          notes: [],
        },
      },
    ]
    const wrapper = mountSidebar({ tree: nestedFoldersTree })
    const treeStore = useTreeStore()
    const moveFolderSpy = vi.spyOn(treeStore, 'moveFolder').mockResolvedValue(undefined)

    const childRow = wrapper.findAll('.tree-row').find((r) => r.text().includes('Child'))!
    const rootDropZone = wrapper.get('.tree-root-drop-zone')

    await pointerDrag(childRow.element, rootDropZone.element, 300)

    expect(moveFolderSpy).toHaveBeenCalledWith('child-f', null)
    moveFolderSpy.mockRestore()
    wrapper.unmount()
  })

  it('moves a subfolder before a root item when dropped on its top edge', async () => {
    const nestedFoldersTree: TreeNode[] = [
      {
        kind: 'note',
        meta: {
          id: 'root-note',
          title: 'Root note',
          icon: '📄',
          folderId: null,
          updatedAt: '2026-05-14T10:00:00.000Z',
        },
      },
      {
        kind: 'folder',
        meta: {
          id: 'parent-f',
          title: 'Parent',
          icon: '📁',
          parentId: null,
          order: 1,
          children: [
            {
              id: 'child-f',
              title: 'Child',
              icon: '📁',
              parentId: 'parent-f',
              order: 0,
              children: [],
              notes: [],
            },
          ],
          notes: [],
        },
      },
    ]
    const wrapper = mountSidebar({ tree: nestedFoldersTree })
    const treeStore = useTreeStore()
    const moveFolderPosSpy = vi.spyOn(treeStore, 'moveFolderToPosition').mockResolvedValue(undefined)

    const rows = wrapper.findAll('.tree-row')
    const rootNote = rows.find((r) => r.text().includes('Root note'))!
    const childRow = rows.find((r) => r.text().includes('Child'))!

    await pointerDrag(childRow.element, rootNote.element, 102)

    expect(moveFolderPosSpy).toHaveBeenCalledWith('child-f', 'root-note', 'before', null)
    moveFolderPosSpy.mockRestore()
    wrapper.unmount()
  })

  it('prevents dropping a folder into its own descendant and does not highlight it', async () => {
    const nestedFoldersTree: TreeNode[] = [
      {
        kind: 'folder',
        meta: {
          id: 'parent-f',
          title: 'Parent',
          icon: '📁',
          parentId: null,
          order: 0,
          children: [
            {
              id: 'child-f',
              title: 'Child',
              icon: '📁',
              parentId: 'parent-f',
              order: 0,
              children: [
                {
                  id: 'grandchild-f',
                  title: 'Grandchild',
                  icon: '📁',
                  parentId: 'child-f',
                  order: 0,
                  children: [],
                  notes: [
                    {
                      id: 'grandchild-note',
                      title: 'Grandchild note',
                      icon: '📄',
                      folderId: 'grandchild-f',
                      updatedAt: '2026-05-14T10:00:00.000Z',
                    },
                  ],
                },
              ],
              notes: [],
            },
          ],
          notes: [],
        },
      },
    ]
    const wrapper = mountSidebar({ tree: nestedFoldersTree })
    const treeStore = useTreeStore()
    const moveFolderSpy = vi.spyOn(treeStore, 'moveFolder').mockResolvedValue(undefined)
    const moveFolderPosSpy = vi.spyOn(treeStore, 'moveFolderToPosition').mockResolvedValue(undefined)
    const reorderSpy = vi.spyOn(treeStore, 'reorderItem').mockResolvedValue(undefined)

    const rows = wrapper.findAll('.tree-row')
    const parentRow = rows.find((r) => r.text().includes('Parent'))!
    const grandchildRow = rows.find((r) => r.text().includes('Grandchild'))!
    const grandchildNoteRow = rows.find((r) => r.text().includes('Grandchild note'))!

    for (const targetRow of [grandchildRow, grandchildNoteRow]) {
      targetRow.element.getBoundingClientRect = vi.fn(() => ({
        x: 0, y: 100, top: 100, left: 0, right: 240, bottom: 130, width: 240, height: 30, toJSON: () => ({}),
      }))
      document.elementFromPoint = vi.fn(() => targetRow.element)
      const init = { bubbles: true, pointerId: 1, isPrimary: true, button: 0 }
      parentRow.element.dispatchEvent(new PointerEvent('pointerdown', { ...init, clientX: 10, clientY: 10 }))
      window.dispatchEvent(new PointerEvent('pointermove', { ...init, clientX: 10, clientY: 30 }))
      window.dispatchEvent(new PointerEvent('pointermove', { ...init, clientX: 10, clientY: 115 }))
      await flushUi()

      expect(targetRow.classes()).not.toContain('tree-row--drop-into')
      expect(targetRow.classes()).not.toContain('tree-row--drop-before')

      window.dispatchEvent(new PointerEvent('pointerup', { ...init, clientX: 10, clientY: 115 }))
      await flushUi()
    }

    expect(moveFolderSpy).not.toHaveBeenCalled()
    expect(moveFolderPosSpy).not.toHaveBeenCalled()
    expect(reorderSpy).not.toHaveBeenCalled()
    moveFolderSpy.mockRestore()
    moveFolderPosSpy.mockRestore()
    reorderSpy.mockRestore()
    wrapper.unmount()
  })

  it('does not drop a note into a nested subfolder when released on its top edge', async () => {
    const nestedFoldersTree: TreeNode[] = [
      {
        kind: 'note',
        meta: {
          id: 'root-note',
          title: 'Root note',
          icon: '📄',
          folderId: null,
          updatedAt: '2026-05-14T10:00:00.000Z',
        },
      },
      {
        kind: 'folder',
        meta: {
          id: 'parent-f',
          title: 'Parent',
          icon: '📁',
          parentId: null,
          order: 1,
          children: [
            {
              id: 'child-f',
              title: 'Child',
              icon: '📁',
              parentId: 'parent-f',
              order: 0,
              children: [],
              notes: [],
            },
          ],
          notes: [],
        },
      },
    ]
    const wrapper = mountSidebar({ tree: nestedFoldersTree })
    const treeStore = useTreeStore()
    const moveNoteSpy = vi.spyOn(treeStore, 'moveNote').mockResolvedValue(undefined)

    const rows = wrapper.findAll('.tree-row')
    const rootNote = rows.find((r) => r.text().includes('Root note'))!
    const childRow = rows.find((r) => r.text().includes('Child'))!

    await pointerDrag(rootNote.element, childRow.element, 102)

    expect(moveNoteSpy).not.toHaveBeenCalled()
    moveNoteSpy.mockRestore()
    wrapper.unmount()
  })

  it('reorders sibling subfolders inside a parent folder', async () => {
    const siblingSubfoldersTree: TreeNode[] = [
      {
        kind: 'folder',
        meta: {
          id: 'parent-f',
          title: 'Parent',
          icon: '📁',
          parentId: null,
          order: 0,
          children: [
            {
              id: 'sub-1',
              title: 'Sub 1',
              icon: '📁',
              parentId: 'parent-f',
              order: 0,
              children: [],
              notes: [],
            },
            {
              id: 'sub-2',
              title: 'Sub 2',
              icon: '📁',
              parentId: 'parent-f',
              order: 1,
              children: [],
              notes: [],
            },
          ],
          notes: [],
        },
      },
    ]
    const wrapper = mountSidebar({ tree: siblingSubfoldersTree })
    const treeStore = useTreeStore()
    const reorderSpy = vi.spyOn(treeStore, 'reorderItem').mockResolvedValue(undefined)

    const rows = wrapper.findAll('.tree-row')
    const sub1 = rows.find((r) => r.text().includes('Sub 1'))!
    const sub2 = rows.find((r) => r.text().includes('Sub 2'))!

    await pointerDrag(sub2.element, sub1.element, 102)

    expect(reorderSpy).toHaveBeenCalledWith('sub-2', 'sub-1', 'before', 'parent-f')
    reorderSpy.mockRestore()
    wrapper.unmount()
  })
})
