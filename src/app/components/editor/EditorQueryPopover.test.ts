import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import EditorQueryPopover from './EditorQueryPopover.vue'
import NvCheckbox from '../../../ui/primitives/NvCheckbox.vue'
import NvDatePicker from '../../../ui/primitives/NvDatePicker.vue'
import NvSelect from '../../../ui/primitives/NvSelect.vue'
import NvTextInput from '../../../ui/primitives/NvTextInput.vue'
import { emptyQueryBlockData } from '@nevo/editor/schema/queryBlockData'
import en from '../../../locales/en.json'
import { useTreeStore } from '../../../stores/tree'
import { useWorkspaceStore } from '../../../stores/workspace'
import type { FolderMeta, SidebarNotePreview } from '../../../types/note'
import type { WorkspaceManifest } from '../../../types/workspace'

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })

function mountPopover(
  onUpdateData?: (value: ReturnType<typeof emptyQueryBlockData>) => void,
  options: { teleport?: boolean; data?: ReturnType<typeof emptyQueryBlockData> } = {},
) {
  return mount(EditorQueryPopover, {
    attachTo: document.body,
    props: {
      open: true,
      data: options.data ?? emptyQueryBlockData(),
      popoverStyle: { top: '100px', left: '200px' },
      'onUpdate:data': onUpdateData,
    },
    global: {
      plugins: [i18n],
      stubs: { teleport: options.teleport ?? true },
    },
  })
}

function folder(id: string, title: string, children: FolderMeta[] = []): FolderMeta {
  return { id, title, icon: '📁', parentId: null, order: 0, children, notes: [] }
}

function preview(noteId: string, tags: string[]): SidebarNotePreview {
  return { noteId, title: noteId, icon: '', folderPath: '', updatedAt: '', tags, previewText: '' }
}

function findSelectByAriaLabel(wrapper: ReturnType<typeof mountPopover>, label: string) {
  return wrapper.findAllComponents(NvSelect).find((select) => select.props('ariaLabel') === label)!
}

describe('EditorQueryPopover', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('composes the query form from shared input primitives', () => {
    const wrapper = mountPopover()

    expect(wrapper.findAllComponents(NvTextInput)).toHaveLength(0)
    expect(wrapper.findAllComponents(NvDatePicker)).toHaveLength(2)
    expect(wrapper.findAllComponents(NvCheckbox)).toHaveLength(1)
    expect(wrapper.findAllComponents(NvSelect)).toHaveLength(6)
    expect(wrapper.find('.nv-db-filter__input').exists()).toBe(false)
    expect(wrapper.findAll('.query-popover__control')).toHaveLength(8)
    wrapper.unmount()
  })

  it('maps shared control values back to query filters', async () => {
    useWorkspaceStore().sidebarNotePreviews = [preview('n1', ['red', 'urgent'])]
    const onUpdateData = vi.fn()
    const wrapper = mountPopover(onUpdateData)

    const tagsAnySelect = findSelectByAriaLabel(wrapper, en.editor.queryBlock.filters.tagsAny)
    const tagsAllSelect = findSelectByAriaLabel(wrapper, en.editor.queryBlock.filters.tagsAll)
    tagsAnySelect.vm.$emit('update:selectedValues', ['red', 'urgent'])
    tagsAllSelect.vm.$emit('update:selectedValues', ['urgent'])
    await wrapper.findComponent(NvCheckbox).get('input').setValue(true)

    expect(onUpdateData.mock.calls[0]?.[0]).toMatchObject({ filters: { tagsAny: ['red', 'urgent'] } })
    expect(onUpdateData.mock.calls[1]?.[0]).toMatchObject({ filters: { tagsAll: ['urgent'] } })
    expect(onUpdateData.mock.calls[2]?.[0]).toMatchObject({ filters: { includeSubtree: true } })
    wrapper.unmount()
  })

  it('lists all unique workspace tags in both tag selects and toggles multi-selection', async () => {
    useWorkspaceStore().sidebarNotePreviews = [
      preview('n1', ['zebra', 'alpha']),
      preview('n2', ['alpha', 'beta']),
    ]
    const data = emptyQueryBlockData()
    const onUpdateData = vi.fn((next) => {
      void wrapper.setProps({ data: next })
    })
    const wrapper = mountPopover(onUpdateData, { teleport: false, data })

    const tagsAnySelect = findSelectByAriaLabel(wrapper, en.editor.queryBlock.filters.tagsAny)
    const tagsAllSelect = findSelectByAriaLabel(wrapper, en.editor.queryBlock.filters.tagsAll)

    expect(tagsAnySelect.props('options').map((option) => option.value)).toEqual(['alpha', 'beta', 'zebra'])
    expect(tagsAllSelect.props('options').map((option) => option.value)).toEqual(['alpha', 'beta', 'zebra'])

    await tagsAnySelect.get('.nv-select__trigger').trigger('click')
    const optionButtons = document.querySelectorAll<HTMLButtonElement>('.nv-select__option')
    optionButtons[0].click()
    await nextTick()
    optionButtons[2].click()
    await nextTick()

    expect(onUpdateData.mock.calls[0]?.[0].filters.tagsAny).toEqual(['alpha'])
    expect(onUpdateData.mock.calls[1]?.[0].filters.tagsAny).toEqual(['alpha', 'zebra'])
    // Menu stays open after choosing tags in multi-select mode.
    expect(document.querySelector('.nv-select__menu')).not.toBeNull()
    wrapper.unmount()
  })

  it('opens tag selects with a "No tags" message when the workspace has no tags', async () => {
    useWorkspaceStore().sidebarNotePreviews = [preview('n1', [])]
    const wrapper = mountPopover(undefined, { teleport: false })

    for (const label of [en.editor.queryBlock.filters.tagsAny, en.editor.queryBlock.filters.tagsAll]) {
      const tagSelect = findSelectByAriaLabel(wrapper, label)
      await tagSelect.get('.nv-select__trigger').trigger('click')
      const menu = document.body.querySelector<HTMLElement>('.nv-select__menu')
      expect(menu).not.toBeNull()
      expect(menu?.querySelector('.nv-select__empty')?.textContent?.trim()).toBe(en.editor.queryBlock.filters.noTags)
      menu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await nextTick()
    }

    wrapper.unmount()
  })

  it('keeps saved filter tags that are no longer in the workspace selectable', () => {
    useWorkspaceStore().sidebarNotePreviews = [preview('n1', ['active'])]
    const data = emptyQueryBlockData()
    data.filters.tagsAny = ['legacy']
    const wrapper = mountPopover(undefined, { data })

    const tagsAnySelect = findSelectByAriaLabel(wrapper, en.editor.queryBlock.filters.tagsAny)
    expect(tagsAnySelect.props('selectedValues')).toEqual(['legacy'])
    expect(tagsAnySelect.props('options').map((option) => option.value)).toEqual(['legacy', 'active'])
    wrapper.unmount()
  })

  it('opens the date picker and maps a selected day back to the query filters', async () => {
    const onUpdateData = vi.fn()
    const data = emptyQueryBlockData()
    data.filters.dateFrom = '2026-08-06'
    const wrapper = mountPopover(onUpdateData, { teleport: false, data })
    const datePicker = wrapper.findAllComponents(NvDatePicker)[0]

    await datePicker.get('.ndp-trigger').trigger('click')
    expect(datePicker.get('.ndp-trigger').classes()).toContain('ndp-trigger--open')
    const calendar = document.body.querySelector<HTMLElement>('.ndp-popover')
    expect(calendar).not.toBeNull()

    const selectedDay = Array.from(calendar?.querySelectorAll<HTMLButtonElement>('.ndp-day') ?? [])
      .find((day) => day.textContent?.trim() === '6' && !day.classList.contains('ndp-day--muted'))
    selectedDay?.click()
    await nextTick()

    expect(onUpdateData).toHaveBeenCalledOnce()
    expect(onUpdateData.mock.calls[0]?.[0].filters.dateFrom).toBe('2026-08-06')
    // The panel is an .editor-overlay (z-index 1300); the calendar must stack above it.
    expect(calendar?.className).toContain('tw:z-[2000]')
    wrapper.unmount()
  })

  it('adds a sort rule without submitting the popover form', async () => {
    const onUpdateData = vi.fn()
    const wrapper = mountPopover(onUpdateData)

    await wrapper.get('.nv-menu-item').trigger('click')

    expect(wrapper.emitted('apply')).toBeUndefined()
    expect(onUpdateData.mock.calls[0]?.[0].sorts).toEqual([{ field: 'title', direction: 'asc' }])
    wrapper.unmount()
  })

  it('picks the folder filter from the workspace folder list', async () => {
    useWorkspaceStore().manifest = {
      tree: [folder('w', 'Work', [folder('p', 'Projects')]), folder('h', 'Home')],
    } as unknown as WorkspaceManifest
    const onUpdateData = vi.fn()
    const wrapper = mountPopover(onUpdateData)
    const folderSelect = wrapper.findAllComponents(NvSelect)
      .find((select) => select.props('ariaLabel') === en.editor.queryBlock.filters.folder)!

    expect(folderSelect.props('options').map((option) => option.value))
      .toEqual(['', 'Work', 'Work / Projects', 'Home'])
    folderSelect.vm.$emit('update:modelValue', 'Work / Projects')
    folderSelect.vm.$emit('update:modelValue', '')

    expect(onUpdateData.mock.calls[0]?.[0].filters.folderPathPrefix).toBe('Work / Projects')
    expect(onUpdateData.mock.calls[1]?.[0].filters.folderPathPrefix).toBeNull()
    wrapper.unmount()
  })

  it('keeps a saved folder path that is no longer in the tree selectable', () => {
    const data = emptyQueryBlockData()
    data.filters.folderPathPrefix = 'Archive'
    const wrapper = mountPopover(undefined, { data })
    const folderSelect = wrapper.findAllComponents(NvSelect)
      .find((select) => select.props('ariaLabel') === en.editor.queryBlock.filters.folder)!

    expect(folderSelect.props('modelValue')).toBe('Archive')
    expect(folderSelect.props('options').map((option) => option.value)).toEqual(['', 'Archive'])
    wrapper.unmount()
  })

  it('preserves the order of multiple legacy tags that are no longer in the workspace', () => {
    const data = emptyQueryBlockData()
    data.filters.tagsAny = ['legacy-a', 'legacy-b']
    const wrapper = mountPopover(undefined, { data })
    const tagsAnySelect = wrapper.findAllComponents(NvSelect)
      .find((select) => select.props('ariaLabel') === en.editor.queryBlock.filters.tagsAny)!

    expect(tagsAnySelect.props('options').map((option) => option.value)).toEqual(['legacy-a', 'legacy-b'])
    wrapper.unmount()
  })

  it('adds and updates custom property filters', async () => {
    const onUpdateData = vi.fn()
    const wrapper = mountPopover(onUpdateData)

    await wrapper.get('[data-testid="query-prop-add-rule"]').trigger('click')
    expect(onUpdateData.mock.calls[0]?.[0].filters.propertyFilters).toEqual([
      { key: '', op: 'eq', value: '' },
    ])

    await wrapper.setProps({ data: onUpdateData.mock.calls[0][0] })
    await wrapper.get('[data-testid="query-prop-key-0"]').setValue('priority')
    await wrapper.setProps({ data: onUpdateData.mock.calls[1][0] })
    await wrapper.get('[data-testid="query-prop-value-0"]').setValue('high')

    expect(onUpdateData.mock.calls[2]?.[0].filters.propertyFilters).toEqual([
      { key: 'priority', op: 'eq', value: 'high' },
    ])
    wrapper.unmount()
  })

  it('keeps the property key input mounted when rule.key changes', async () => {
    let latestData = emptyQueryBlockData()
    latestData.filters.propertyFilters = [{ key: 'p', op: 'eq', value: '' }]
    const wrapper = mountPopover((next) => {
      latestData = next
    }, { data: latestData })

    const inputEl = wrapper.get('[data-testid="query-prop-key-0"]').element as HTMLInputElement
    await wrapper.get('[data-testid="query-prop-key-0"]').setValue('pr')
    await wrapper.setProps({ data: latestData })

    expect(wrapper.get('[data-testid="query-prop-key-0"]').element).toBe(inputEl)
    wrapper.unmount()
  })

  it('includes workspace property facets as key: value options in tagsAny and resolves note titles', async () => {
    const treeStore = useTreeStore()
    treeStore.noteById.set('b9c5d44d-f299-4c91-a406-1d9ad9958fde', {
      id: 'b9c5d44d-f299-4c91-a406-1d9ad9958fde',
      title: '00. Карта подготовки и навигация',
      icon: '🗺️',
      folderId: null,
      updatedAt: '2026-12-10T10:00:00Z',
    })

    const workspaceStore = useWorkspaceStore()
    const listFacets = vi.fn().mockResolvedValue([
      { key: 'Приоритет', propType: 'text', values: ['высокий'], count: 1 },
      { key: '1', propType: 'note_link', values: ['b9c5d44d-f299-4c91-a406-1d9ad9958fde'], count: 1 },
    ])
    Object.defineProperty(workspaceStore, 'backend', {
      configurable: true,
      get: () => ({ listWorkspacePropertyFacets: listFacets }),
    })

    const wrapper = mountPopover()
    await flushPromises()

    const tagsAnySelect = wrapper.findAllComponents(NvSelect)
      .find((select) => select.props('ariaLabel') === en.editor.queryBlock.filters.tagsAny)!
    const options = tagsAnySelect.props('options')
    expect(options).toContainEqual({ value: 'Приоритет: высокий', label: 'Приоритет: высокий' })
    expect(options).toContainEqual({
      value: '1: b9c5d44d-f299-4c91-a406-1d9ad9958fde',
      label: '1: 00. Карта подготовки и навигация',
    })
    wrapper.unmount()
  })
})
