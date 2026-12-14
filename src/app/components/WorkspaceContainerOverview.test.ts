import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, setActivePinia } from 'pinia'
import WorkspaceContainerOverview from './WorkspaceContainerOverview.vue'
import en from '../../locales/en.json'
import ru from '../../locales/ru.json'
import { useWorkspaceStore } from '../../stores/workspace'
import { useTreeStore } from '../../stores/tree'
import type { FolderMeta, NoteMeta, TreeNode } from '../../types/note'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en, ru },
})

function makeFolder(id: string, title: string, parentId: string | null = null, notesCount = 0): FolderMeta {
  return {
    id,
    title,
    icon: '📁',
    parentId,
    order: 0,
    children: [],
    notes: Array.from({ length: notesCount }, (_, idx) => ({
      id: `${id}-n-${idx}`,
      title: `Note ${idx}`,
      icon: '📄',
      folderId: id,
      updatedAt: '2026-12-01T10:00:00.000Z',
    })),
  }
}

function makeNote(id: string, title: string, updatedAt = '2026-12-05T10:00:00.000Z', folderId: string | null = 'f-research'): NoteMeta {
  return {
    id,
    title,
    icon: '📄',
    folderId,
    updatedAt,
  }
}

describe('WorkspaceContainerOverview', () => {
  const wrappers: VueWrapper[] = []

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    while (wrappers.length) {
      wrappers.pop()?.unmount()
    }
  })

  it('renders title, subfolders before notes, and item counts', () => {
    const items: TreeNode[] = [
      { kind: 'note', meta: makeNote('n-1', 'Alpha Note') },
      { kind: 'folder', meta: makeFolder('f-sub', 'Specs', 'f-research', 3) },
    ]

    const wrapper = mount(WorkspaceContainerOverview, {
      global: { plugins: [i18n] },
      props: {
        title: 'Research',
        kind: 'folder',
        folderId: 'f-research',
        workspaceName: 'Knowledge Base',
        items,
      },
    })
    wrappers.push(wrapper)

    expect(wrapper.get('.container-overview__title').text()).toBe('Research')
    expect(wrapper.text()).toContain('1 folder · 1 note')

    const renderedItems = wrapper.findAll('.container-overview__item')
    expect(renderedItems).toHaveLength(2)
    expect(renderedItems[0].classes()).toContain('container-overview__item--folder')
    expect(renderedItems[0].text()).toContain('Specs')
    expect(renderedItems[0].text()).toContain('3 notes')
    expect(renderedItems[0].text()).toContain('Folder')
    expect(renderedItems[1].classes()).toContain('container-overview__item--note')
    expect(renderedItems[1].text()).toContain('Alpha Note')
    expect(renderedItems[1].text()).toContain('n-1.nevo')
    expect(renderedItems[1].text()).not.toContain('📄')
  })

  it('uses valid tw:sm: responsive prefixes without sm:tw: typos', () => {
    const source = readFileSync(
      resolve(__dirname, 'WorkspaceContainerOverview.vue'),
      'utf8',
    )
    expect(source).not.toContain('sm:tw:')
    expect(source).toContain('tw:sm:grid-cols-')
  })

  it('filters folders and notes by query, shows empty-filter message, and resets filter', async () => {
    const items: TreeNode[] = [
      { kind: 'folder', meta: makeFolder('f-sub', 'Architecture', 'f-research', 1) },
      { kind: 'note', meta: makeNote('n-1', 'Local Storage') },
      { kind: 'note', meta: makeNote('n-2', 'Embeddings Benchmark') },
    ]

    const wrapper = mount(WorkspaceContainerOverview, {
      global: { plugins: [i18n] },
      props: {
        title: 'Research',
        kind: 'folder',
        folderId: 'f-research',
        items,
      },
    })
    wrappers.push(wrapper)

    const input = wrapper.get('.container-overview__filter')
    await input.setValue('Embed')

    expect(wrapper.findAll('.container-overview__item')).toHaveLength(1)
    expect(wrapper.text()).toContain('Embeddings Benchmark')

    await input.setValue('nonexistent-xyz')
    expect(wrapper.findAll('.container-overview__item')).toHaveLength(0)
    expect(wrapper.text()).toContain('No items match “nonexistent-xyz”')

    await wrapper.get('button').trigger('click')
    // Specifically click the reset filter button inside the empty state
    const resetBtn = wrapper.findAll('button').find(btn => btn.text() === 'Clear filter')
    expect(resetBtn).toBeDefined()
    await resetBtn!.trigger('click')

    expect(wrapper.findAll('.container-overview__item')).toHaveLength(3)
  })

  it('sorts notes by title and by updatedAt via NvSelect', async () => {
    const items: TreeNode[] = [
      { kind: 'note', meta: makeNote('n-1', 'Zebra', '2026-12-01T10:00:00.000Z') },
      { kind: 'note', meta: makeNote('n-2', 'Alpha', '2026-12-05T10:00:00.000Z') },
      { kind: 'note', meta: makeNote('n-3', 'Middle', '2026-12-03T10:00:00.000Z') },
    ]

    const wrapper = mount(WorkspaceContainerOverview, {
      attachTo: document.body,
      global: { plugins: [i18n] },
      props: {
        title: 'Research',
        kind: 'folder',
        folderId: 'f-research',
        items,
      },
    })
    wrappers.push(wrapper)

    const trigger = wrapper.get('.container-overview__sort .nv-select__trigger')
    expect(trigger.text()).toBe('Default order')

    await trigger.trigger('click')
    let options = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.nv-select__option'))
    expect(options.map(option => option.textContent?.trim())).toEqual([
      'Default order',
      'Recently updated',
      'Name (A→Z)',
    ])

    options[2].click()
    await wrapper.vm.$nextTick()
    let titles = wrapper.findAll('.container-overview__item--note').map(el => el.text())
    expect(titles[0]).toContain('Alpha')
    expect(titles[1]).toContain('Middle')
    expect(titles[2]).toContain('Zebra')

    await trigger.trigger('click')
    options = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.nv-select__option'))
    options[1].click()
    await wrapper.vm.$nextTick()
    titles = wrapper.findAll('.container-overview__item--note').map(el => el.text())
    expect(titles[0]).toContain('Alpha')
    expect(titles[1]).toContain('Middle')
    expect(titles[2]).toContain('Zebra')
  })

  it('displays tags and notebook page count from workspaceStore.sidebarNotePreviews', () => {
    const workspaceStore = useWorkspaceStore()
    workspaceStore.sidebarNotePreviews = [
      {
        noteId: 'n-1',
        title: 'Sketchbook',
        icon: '📓',
        folderPath: 'Research',
        updatedAt: '2026-12-05T10:00:00.000Z',
        tags: ['graph', 'draft', 'extra'],
        previewText: '',
        documentKind: 'notebook',
        notebookPageCount: 14,
      },
    ]

    const wrapper = mount(WorkspaceContainerOverview, {
      global: { plugins: [i18n] },
      props: {
        title: 'Research',
        kind: 'folder',
        folderId: 'f-research',
        items: [{ kind: 'note', meta: makeNote('n-1', 'Sketchbook') }],
      },
    })
    wrappers.push(wrapper)

    const rowText = wrapper.get('.container-overview__item--note').text()
    expect(rowText).toContain('#graph')
    expect(rowText).toContain('#draft')
    expect(rowText).not.toContain('#extra')
    expect(rowText).toContain('14 p.')
  })

  it('emits open-folder, open-note, create-note, create-folder, and breadcrumb events', async () => {
    const parentFolder = makeFolder('f-parent', 'Projects', null)
    const currentFolder = makeFolder('f-research', 'Research', 'f-parent')
    const treeStore = useTreeStore()
    treeStore.folderById.set(parentFolder.id, parentFolder)
    treeStore.folderById.set(currentFolder.id, currentFolder)

    const wrapper = mount(WorkspaceContainerOverview, {
      global: { plugins: [i18n] },
      props: {
        title: 'Research',
        kind: 'folder',
        folderId: 'f-research',
        workspaceName: 'My Vault',
        items: [
          { kind: 'folder', meta: makeFolder('f-sub', 'Specs', 'f-research') },
          { kind: 'note', meta: makeNote('n-9', 'Inbox') },
        ],
      },
    })
    wrappers.push(wrapper)

    await wrapper.get('.container-overview__item--folder').trigger('click')
    expect(wrapper.emitted('open-folder')).toEqual([['f-sub']])

    await wrapper.get('.container-overview__item--note').trigger('click')
    expect(wrapper.emitted('open-note')).toEqual([['n-9']])

    const buttons = wrapper.findAll('button')
    const rootCrumb = buttons.find(b => b.text() === 'My Vault')
    const parentCrumb = buttons.find(b => b.text() === 'Projects')
    const newFolderBtn = buttons.find(b => b.text().includes('Subfolder'))
    const newNoteBtn = buttons.find(b => b.text().includes('New note'))

    await rootCrumb!.trigger('click')
    expect(wrapper.emitted('open-home')).toEqual([[]])

    await parentCrumb!.trigger('click')
    expect(wrapper.emitted('open-folder')).toEqual([['f-sub'], ['f-parent']])

    await newFolderBtn!.trigger('click')
    expect(wrapper.emitted('create-folder')).toEqual([[]])

    await newNoteBtn!.trigger('click')
    expect(wrapper.emitted('create-note')).toEqual([[]])
  })

  it('uses singular and few Russian plural forms for folder and note counts', () => {
    const ruI18n = createI18n({
      legacy: false,
      locale: 'ru',
      messages: { ru },
    })
    const items: TreeNode[] = [
      { kind: 'note', meta: makeNote('n-1', 'Заметка') },
      { kind: 'folder', meta: makeFolder('f-sub', 'Папка', 'f-research', 1) },
    ]

    const wrapper = mount(WorkspaceContainerOverview, {
      global: { plugins: [ruI18n] },
      props: {
        title: 'Исследования',
        kind: 'folder',
        folderId: 'f-research',
        items,
      },
    })
    wrappers.push(wrapper)

    expect(wrapper.text()).toContain('1 папка · 1 заметка')
    expect(wrapper.get('.container-overview__item--folder').text()).toContain('1 заметка')
    expect(wrapper.text()).not.toContain('1 заметки')
  })
})
