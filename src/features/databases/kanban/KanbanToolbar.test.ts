import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { describe, expect, it } from 'vitest'
import KanbanToolbar from './KanbanToolbar.vue'
import NvCheckbox from '../../../ui/primitives/NvCheckbox.vue'
import en from '../../../locales/en.json'

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })

function mountToolbar() {
  return mount(KanbanToolbar, {
    props: {
      view: 'board',
      groupBy: 'status',
      searchQuery: '',
      boardSettings: {
        showCardPreview: true,
        cardDensity: 'comfortable',
        visiblePropertyIds: ['priority'],
      },
      cardPropertyOptions: [
        { id: 'priority', name: 'Priority' },
        { id: 'owner', name: 'Owner' },
      ],
    },
    global: {
      plugins: [i18n],
      stubs: { teleport: true },
    },
  })
}

describe('KanbanToolbar display menu', () => {
  it('uses NvCheckbox for show preview and card properties and emits updated board settings', async () => {
    const wrapper = mountToolbar()

    await wrapper.get('.kb-toolbar__display-trigger').trigger('click')
    await nextTick()

    const displayContent = wrapper.get('.kb-toolbar__display-content')
    const checkboxes = displayContent.findAllComponents(NvCheckbox)
    expect(checkboxes).toHaveLength(3)

    const inputs = displayContent.findAll('input[type="checkbox"]')
    expect(inputs).toHaveLength(3)
    for (const input of inputs) {
      expect(input.classes()).toContain('nv-checkbox__input')
    }

    await checkboxes[0].get('input').setValue(false)
    await checkboxes[2].get('input').setValue(true)
    await checkboxes[1].get('input').setValue(false)

    const emitted = wrapper.emitted('update:boardSettings')
    expect(emitted).toHaveLength(3)
    expect(emitted?.[0]?.[0]).toMatchObject({ showCardPreview: false })
    expect(emitted?.[1]?.[0]).toMatchObject({ visiblePropertyIds: ['priority', 'owner'] })
    expect(emitted?.[2]?.[0]).toMatchObject({ visiblePropertyIds: [] })
  })
})
