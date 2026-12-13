// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import en from '../../../locales/en.json'
import ru from '../../../locales/ru.json'
import PageLayoutPopover from './PageLayoutPopover.vue'
import { DEFAULT_NOTE_PAGE_LAYOUT, type NotePageLayout } from '../../../core/pageLayout'

function createTestI18n() {
  return createI18n({
    legacy: false,
    locale: 'en',
    messages: { en, ru },
  })
}

function mountPopover(layout: NotePageLayout = DEFAULT_NOTE_PAGE_LAYOUT, overrides: Partial<{
  totalPages: number
  compiling: boolean
  exporting: boolean
}> = {}) {
  return mount(PageLayoutPopover, {
    props: {
      layout,
      totalPages: overrides.totalPages ?? 1,
      compiling: overrides.compiling ?? false,
      exporting: overrides.exporting ?? false,
    },
    global: {
      plugins: [createTestI18n()],
    },
  })
}

describe('PageLayoutPopover', () => {
  it('toggles enabled state when clicking switch', async () => {
    const wrapper = mountPopover({ enabled: false, profile: 'brief', margins: 'normal' })
    await wrapper.get('[data-page-layout-toggle]').trigger('click')
    expect(wrapper.emitted('update:layout')).toEqual([
      [{ enabled: true, profile: 'brief', margins: 'normal' }],
    ])
  })

  it('switches profile to gost and automatically enables sheet mode', async () => {
    const wrapper = mountPopover({ enabled: false, profile: 'brief', margins: 'normal' })
    await wrapper.get('[data-page-layout-profile="gost"]').trigger('click')
    expect(wrapper.emitted('update:layout')).toEqual([
      [{ enabled: true, profile: 'gost', margins: 'normal' }],
    ])
  })

  it('switches margins to wide and preserves selected profile', async () => {
    const wrapper = mountPopover({ enabled: true, profile: 'academic', margins: 'normal' })
    await wrapper.get('[data-page-layout-margin="wide"]').trigger('click')
    expect(wrapper.emitted('update:layout')).toEqual([
      [{ enabled: true, profile: 'academic', margins: 'wide' }],
    ])
  })

  it('shows profile choices with their compact typography descriptions', () => {
    const wrapper = mountPopover()
    expect(wrapper.get('[data-page-layout-profile="academic"]').text()).toContain('Serif')
    expect(wrapper.get('[data-page-layout-profile="brief"]').text()).toContain('Geist sans')
  })

  it('emits export-pdf and disables button while compiling or exporting', async () => {
    const idleWrapper = mountPopover({ enabled: true, profile: 'brief', margins: 'normal' }, { totalPages: 3 })
    expect(idleWrapper.find('.page-layout-pages').text()).toBe('3 pp.')
    const exportBtn = idleWrapper.get('[data-page-layout-export]')
    expect(exportBtn.attributes('disabled')).toBeUndefined()
    await exportBtn.trigger('click')
    expect(idleWrapper.emitted('export-pdf')).toEqual([[]])

    const compilingWrapper = mountPopover({ enabled: true, profile: 'brief', margins: 'normal' }, { compiling: true, totalPages: 3 })
    expect(compilingWrapper.find('.page-layout-pages').text()).toBe('3 pp.')
    expect(compilingWrapper.get('[data-page-layout-export]').attributes('disabled')).toBeDefined()

    const exportingWrapper = mountPopover({ enabled: true, profile: 'brief', margins: 'normal' }, { exporting: true })
    expect(exportingWrapper.get('[data-page-layout-export]').attributes('disabled')).toBeDefined()
  })
})
