import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, nextTick } from 'vue'
import NotePropertiesLedger from './NotePropertiesLedger.vue'
import en from '../../locales/en.json'
import type { NoteDocument } from '../../types/note'
import { useNoteStore } from '../../stores/note'
import { useTreeStore } from '../../stores/tree'
import { useUiStore } from '../../stores/ui'
import { useWorkspaceStore } from '../../stores/workspace'

const SelectStub = defineComponent({
  name: 'NvSelect',
  props: {
    modelValue: { type: String, default: '' },
    options: { type: Array, required: true },
    disabled: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  template: `
    <select class="select-stub" :value="modelValue" :disabled="disabled" @change="$emit('update:modelValue', $event.target.value)">
      <option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option>
    </select>
  `,
})

const DatePickerStub = defineComponent({
  name: 'NvDatePicker',
  props: {
    modelValue: { type: String, default: null },
    disabled: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  template: `
    <input class="date-picker-stub" type="date" :value="modelValue ?? ''" :disabled="disabled" @input="$emit('update:modelValue', $event.target.value || null)">
  `,
})

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })

function makeNote(overrides: Partial<NoteDocument> = {}): NoteDocument {
  return {
    id: 'note-1',
    title: 'Test Note',
    icon: '📄',
    folderId: null,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-10T10:00:00Z',
    properties: {
      type: null,
      tags: [],
      date: null,
      status: null,
    },
    content: { type: 'doc', content: [] },
    ...overrides,
  }
}

describe('NotePropertiesLedger', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  function mountLedger(note: NoteDocument) {
    const noteStore = useNoteStore()
    noteStore.activeNote = note
    return mount(NotePropertiesLedger, {
      props: { note },
      global: {
        plugins: [i18n],
        stubs: {
          NvSelect: SelectStub,
          NvDatePicker: DatePickerStub,
        },
      },
    })
  }

  it('renders only a quiet "+ Properties" button when empty', () => {
    const wrapper = mountLedger(makeNote())
    expect(wrapper.find('[data-testid="note-properties-empty-add"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="note-properties-toggle"]').exists()).toBe(false)
  })

  it('adds a custom property and updates noteStore', async () => {
    const noteStore = useNoteStore()
    const note = makeNote()
    noteStore.activeNote = note
    const spy = vi.spyOn(noteStore, 'setPropertiesPatch')
    const wrapper = mount(NotePropertiesLedger, {
      props: { note },
      global: {
        plugins: [i18n],
        stubs: { NvSelect: SelectStub, NvDatePicker: DatePickerStub },
      },
    })

    await wrapper.get('[data-testid="note-properties-empty-add"]').trigger('click')
    await wrapper.get('[data-testid="note-properties-new-key"]').setValue('owner')
    await wrapper.get('[data-testid="note-properties-new-value"]').setValue('Alice')
    await wrapper.get('[data-testid="note-properties-add-form"]').trigger('submit')

    expect(spy).toHaveBeenCalledTimes(1)
    expect(noteStore.activeNote?.properties?.custom).toHaveLength(1)
    expect(noteStore.activeNote?.properties?.custom?.[0]).toMatchObject({
      key: 'owner',
      type: 'text',
      value: 'Alice',
    })
  })

  it('collapses and persists state in uiStore', async () => {
    const uiStore = useUiStore()
    const wrapper = mountLedger(makeNote({
      properties: {
        type: null,
        tags: [],
        date: null,
        status: null,
        custom: [{ id: 'c1', key: 'priority', type: 'text', value: 'high', hue: 'rose' }],
      },
    }))

    expect(wrapper.find('[data-testid="note-prop-row-c1"]').exists()).toBe(true)
    await wrapper.get('[data-testid="note-properties-toggle"]').trigger('click')

    expect(uiStore.notePropertiesCollapsed).toBe(true)
    expect(wrapper.find('[data-testid="note-prop-row-c1"]').exists()).toBe(false)
  })

  it('removes a custom property and emits open-note for note_link', async () => {
    const noteStore = useNoteStore()
    const treeStore = useTreeStore()
    treeStore.noteById.set('note-2', {
      id: 'note-2',
      title: 'Linked Target',
      icon: '🔗',
      folderId: null,
      updatedAt: '2026-12-10T10:00:00Z',
    })

    const note = makeNote({
      properties: {
        type: null,
        tags: [],
        date: null,
        status: null,
        custom: [
          { id: 'c1', key: 'related', type: 'note_link', value: 'note-2' },
          { id: 'c2', key: 'estimate', type: 'number', value: 5 },
        ],
      },
    })
    noteStore.activeNote = note

    const wrapper = mount(NotePropertiesLedger, {
      props: { note },
      global: {
        plugins: [i18n],
        stubs: { NvSelect: SelectStub, NvDatePicker: DatePickerStub },
      },
    })

    await wrapper.get('[data-testid="note-prop-link-c1"]').trigger('click')
    expect(wrapper.emitted('open-note')).toEqual([['note-2']])

    await wrapper.get('[data-testid="note-prop-remove-c2"]').trigger('click')
    expect(noteStore.activeNote?.properties?.custom).toHaveLength(1)
    expect(noteStore.activeNote?.properties?.custom?.[0].id).toBe('c1')
  })

  it('renames a key, restores empty key on blur, and does not query facets on every text keystroke', async () => {
    const workspaceStore = useWorkspaceStore()
    const listFacets = vi.fn().mockResolvedValue([])
    Object.defineProperty(workspaceStore, 'backend', {
      configurable: true,
      get: () => ({ listWorkspacePropertyFacets: listFacets }),
    })

    const noteStore = useNoteStore()
    const note = makeNote({
      properties: {
        type: null,
        tags: [],
        date: null,
        status: null,
        custom: [{ id: 'c1', key: 'status_note', type: 'text', value: 'draft' }],
      },
    })
    noteStore.activeNote = note

    const wrapper = mount(NotePropertiesLedger, {
      props: { note },
      global: {
        plugins: [i18n],
        stubs: { NvSelect: SelectStub, NvDatePicker: DatePickerStub },
      },
    })

    const row = wrapper.get('[data-testid="note-prop-row-c1"]')
    const inputs = row.findAll('input')
    const keyInput = inputs[0]
    const valueInput = inputs[1]

    await keyInput.setValue('   ')
    await keyInput.trigger('blur')
    expect((keyInput.element as HTMLInputElement).value).toBe('status_note')
    expect(noteStore.activeNote?.properties?.custom?.[0].key).toBe('status_note')

    // Regression: when focused first, blurring with empty key must keep reverted key after nextTick.
    await keyInput.trigger('focus')
    await keyInput.setValue('')
    await keyInput.trigger('blur')
    await nextTick()
    expect((keyInput.element as HTMLInputElement).value).toBe('status_note')

    await keyInput.setValue('stage')
    await keyInput.trigger('blur')
    expect(noteStore.activeNote?.properties?.custom?.[0].key).toBe('stage')

    listFacets.mockClear()
    await valueInput.setValue('a')
    await valueInput.setValue('ab')
    await valueInput.setValue('abc')
    expect(listFacets).not.toHaveBeenCalled()
  })

  it('adds and removes chips in multi_select custom property', async () => {
    const noteStore = useNoteStore()
    const note = makeNote({
      properties: {
        type: null,
        tags: [],
        date: null,
        status: null,
        custom: [{ id: 'm1', key: 'stack', type: 'multi_select', value: ['Vue'] }],
      },
    })
    noteStore.activeNote = note

    const wrapper = mount(NotePropertiesLedger, {
      props: { note },
      global: {
        plugins: [i18n],
        stubs: { NvSelect: SelectStub, NvDatePicker: DatePickerStub },
      },
    })

    const row = wrapper.get('[data-testid="note-prop-row-m1"]')
    const chipInput = row.findAll('input')[1]
    await chipInput.setValue('Rust')
    await chipInput.trigger('keydown', { key: 'Enter' })

    expect(noteStore.activeNote?.properties?.custom?.[0].value).toEqual(['Vue', 'Rust'])
  })

  it('supports decimal numbers and resets newValue when switching type in add form', async () => {
    const noteStore = useNoteStore()
    const note = makeNote()
    noteStore.activeNote = note

    const wrapper = mount(NotePropertiesLedger, {
      props: { note },
      global: {
        plugins: [i18n],
        stubs: { NvSelect: SelectStub, NvDatePicker: DatePickerStub },
      },
    })

    await wrapper.get('[data-testid="note-properties-empty-add"]').trigger('click')
    await wrapper.get('[data-testid="note-properties-new-key"]').setValue('score')
    await wrapper.get('select.select-stub').setValue('number')
    const numInput = wrapper.get('[data-testid="note-properties-new-value"]')
    expect(numInput.attributes('step')).toBe('any')
    await numInput.setValue('3.5')
    await wrapper.get('form').trigger('submit')

    expect(noteStore.activeNote?.properties?.custom?.[0]).toMatchObject({
      key: 'score',
      type: 'number',
      value: 3.5,
    })

    await wrapper.setProps({ note: noteStore.activeNote! })
    await wrapper.get('[data-testid="note-properties-add-row"]').trigger('click')
    await wrapper.get('[data-testid="note-properties-new-key"]').setValue('done')
    await wrapper.get('[data-testid="note-properties-new-value"]').setValue('true')
    await wrapper.get('select.select-stub').setValue('checkbox')
    await wrapper.get('form').trigger('submit')

    expect(noteStore.activeNote?.properties?.custom?.[1]).toMatchObject({
      key: 'done',
      type: 'checkbox',
      value: false,
    })
  })

  it('clears multi_select input after picking a suggestion from an empty input', async () => {
    const workspaceStore = useWorkspaceStore()
    const listFacets = vi.fn().mockResolvedValue([
      { key: 'stack', propType: 'multi_select', values: ['Rust', 'TypeScript'], count: 1 },
    ])
    Object.defineProperty(workspaceStore, 'backend', {
      configurable: true,
      get: () => ({ listWorkspacePropertyFacets: listFacets }),
    })

    const noteStore = useNoteStore()
    const note = makeNote({
      properties: {
        type: null,
        tags: [],
        date: null,
        status: null,
        custom: [{ id: 'm1', key: 'stack', type: 'multi_select', value: ['Vue'] }],
      },
    })
    noteStore.activeNote = note

    const wrapper = mount(NotePropertiesLedger, {
      props: { note },
      global: {
        plugins: [i18n],
        stubs: { NvSelect: SelectStub, NvDatePicker: DatePickerStub, teleport: true },
      },
    })

    const row = wrapper.get('[data-testid="note-prop-row-m1"]')
    const chipInput = row.findAll('input')[1]
    await chipInput.trigger('focus')
    await flushPromises()
    await nextTick()

    await wrapper.get('[role="option"]').trigger('mousedown')
    await nextTick()

    expect(noteStore.activeNote?.properties?.custom?.[0].value).toEqual(['Vue', 'Rust'])
    expect((chipInput.element as HTMLInputElement).value).toBe('')
  })

  it('resets open add-form and draft inputs when switching to another note', async () => {
    const noteStore = useNoteStore()
    const noteA = makeNote({ id: 'note-a' })
    const noteB = makeNote({ id: 'note-b' })
    noteStore.activeNote = noteA

    const wrapper = mount(NotePropertiesLedger, {
      props: { note: noteA },
      global: {
        plugins: [i18n],
        stubs: { NvSelect: SelectStub, NvDatePicker: DatePickerStub, teleport: true },
      },
    })

    await wrapper.get('[data-testid="note-properties-empty-add"]').trigger('click')
    await nextTick()
    const keyInput = wrapper.get('[data-testid="note-properties-new-key"]')
    await keyInput.setValue('DraftKey')

    noteStore.activeNote = noteB
    await wrapper.setProps({ note: noteB })
    await nextTick()

    expect(wrapper.find('[data-testid="note-properties-new-key"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="note-properties-empty-add"]').exists()).toBe(true)
  })
})
