import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import NvSelect from './NvSelect.vue'

const options = [
  { value: '1', label: '1×' },
  { value: '1.5', label: '1.5×' },
  { value: '2', label: '2×' },
]

describe('NvSelect', () => {
  const wrappers: VueWrapper[] = []

  afterEach(() => {
    for (const wrapper of wrappers.splice(0)) {
      wrapper.unmount()
    }
  })

  it('exposes an optional accessible name on the trigger', () => {
    const wrapper = mount(NvSelect, { props: { modelValue: '1', options, ariaLabel: 'Playback speed' } })
    wrappers.push(wrapper)
    expect(wrapper.get('.nv-select__trigger').attributes('aria-label')).toBe('Playback speed')
  })

  it('emits the chosen value and reflects it on the trigger', async () => {
    const onUpdate = vi.fn()
    const wrapper = mount(NvSelect, {
      props: { modelValue: '1', options, 'onUpdate:modelValue': onUpdate },
    })
    wrappers.push(wrapper)

    await wrapper.get('.nv-select__trigger').trigger('click')
    const optionButtons = document.querySelectorAll<HTMLButtonElement>('.nv-select__option')
    optionButtons[1].click()

    expect(onUpdate).toHaveBeenLastCalledWith('1.5')
  })

  it('supports multi-select without closing the menu and formats selected labels', async () => {
    const onUpdateSelected = vi.fn()
    const wrapper = mount(NvSelect, {
      props: {
        multiple: true,
        selectedValues: ['1'],
        options,
        placeholder: 'Select…',
        'onUpdate:selectedValues': onUpdateSelected,
      },
    })
    wrappers.push(wrapper)

    expect(wrapper.get('.nv-select__value').text()).toBe('1×')

    await wrapper.get('.nv-select__trigger').trigger('click')
    const menu = document.querySelector('.nv-select__menu')
    expect(menu?.getAttribute('aria-multiselectable')).toBe('true')

    const optionButtons = document.querySelectorAll<HTMLButtonElement>('.nv-select__option')
    expect(optionButtons[0].getAttribute('aria-selected')).toBe('true')
    expect(optionButtons[0].querySelector('.nv-select__check')).not.toBeNull()

    optionButtons[2].click()
    expect(onUpdateSelected).toHaveBeenLastCalledWith(['1', '2'])
    expect(document.querySelector('.nv-select__menu')).not.toBeNull()

    await wrapper.setProps({ selectedValues: ['1', '2'] })
    expect(wrapper.get('.nv-select__value').text()).toBe('1×, 2×')

    document.querySelectorAll<HTMLButtonElement>('.nv-select__option')[0].click()
    expect(onUpdateSelected).toHaveBeenLastCalledWith(['2'])
  })

  it('opens an empty-state menu when emptyText is provided and closes on Escape', async () => {
    const wrapper = mount(NvSelect, {
      attachTo: document.body,
      props: {
        multiple: true,
        selectedValues: [],
        options: [],
        placeholder: 'Select tags',
        emptyText: 'No tags',
      },
    })
    wrappers.push(wrapper)

    await wrapper.get('.nv-select__trigger').trigger('click')
    const menu = document.querySelector<HTMLElement>('.nv-select__menu')
    expect(menu).not.toBeNull()
    expect(menu?.querySelector('.nv-select__empty')?.textContent?.trim()).toBe('No tags')

    menu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(document.querySelector('.nv-select__menu')).toBeNull()
  })

  it('does not open when options are empty and emptyText is omitted', async () => {
    const wrapper = mount(NvSelect, {
      props: {
        modelValue: '',
        options: [],
      },
    })
    wrappers.push(wrapper)

    await wrapper.get('.nv-select__trigger').trigger('click')
    expect(document.querySelector('.nv-select__menu')).toBeNull()
  })

  it('keeps focus on listbox in multiple mode and still closes on Escape when deselected option unmounts', async () => {
    const wrapper = mount(NvSelect, {
      attachTo: document.body,
      props: {
        multiple: true,
        selectedValues: ['legacy', 'a'],
        options: [
          { value: 'legacy', label: 'Legacy' },
          { value: 'a', label: 'Alpha' },
        ],
      },
    })
    wrappers.push(wrapper)

    await wrapper.get('.nv-select__trigger').trigger('click')
    const menu = document.querySelector<HTMLElement>('.nv-select__menu')!
    expect(document.activeElement).toBe(menu)

    const options = menu.querySelectorAll<HTMLButtonElement>('.nv-select__option')
    expect(options[0].getAttribute('tabindex')).toBe('-1')
    options[0].click()
    await wrapper.vm.$nextTick()

    expect(wrapper.emitted('update:selectedValues')).toEqual([[['a']]])
    // Simulate parent removing the deselected legacy option while menu stays open
    await wrapper.setProps({
      selectedValues: ['a'],
      options: [{ value: 'a', label: 'Alpha' }],
    })
    await wrapper.vm.$nextTick()

    expect(document.activeElement).toBe(menu)
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(document.querySelector('.nv-select__menu')).toBeNull()
  })
})
