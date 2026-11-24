import { describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { useTabStripOverflow } from './useTabStripOverflow'

function mockScrollMetrics(
  el: HTMLElement,
  metrics: { scrollLeft: number; scrollWidth: number; clientWidth: number },
) {
  let scrollLeft = metrics.scrollLeft
  Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => metrics.scrollWidth })
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => metrics.clientWidth })
  Object.defineProperty(el, 'scrollLeft', {
    configurable: true,
    get: () => scrollLeft,
    set: (val: number) => {
      scrollLeft = val
    },
  })
}

function mountComposable() {
  const stripRef = ref<HTMLElement | null>(null)
  let api!: ReturnType<typeof useTabStripOverflow>
  const Host = defineComponent({
    setup() {
      api = useTabStripOverflow(stripRef)
      return () => null
    },
  })
  const wrapper = mount(Host)
  return { stripRef, api, wrapper }
}

describe('useTabStripOverflow', () => {
  it('tracks hasOverflow, canScrollLeft, and canScrollRight from element scroll metrics', async () => {
    const { stripRef, api, wrapper } = mountComposable()
    const el = document.createElement('div')
    const metrics = { scrollLeft: 0, scrollWidth: 300, clientWidth: 300 }
    mockScrollMetrics(el, metrics)

    stripRef.value = el
    await wrapper.vm.$nextTick()

    expect(api.hasOverflow.value).toBe(false)
    expect(api.canScrollLeft.value).toBe(false)
    expect(api.canScrollRight.value).toBe(false)

    metrics.scrollWidth = 600
    api.updateOverflow()
    expect(api.hasOverflow.value).toBe(true)
    expect(api.canScrollLeft.value).toBe(false)
    expect(api.canScrollRight.value).toBe(true)

    el.scrollLeft = 120
    el.dispatchEvent(new Event('scroll'))
    expect(api.canScrollLeft.value).toBe(true)
    expect(api.canScrollRight.value).toBe(true)

    el.scrollLeft = 300
    el.dispatchEvent(new Event('scroll'))
    expect(api.canScrollLeft.value).toBe(true)
    expect(api.canScrollRight.value).toBe(false)

    wrapper.unmount()
  })

  it('converts vertical wheel delta into horizontal scroll only when overflowing', async () => {
    const { stripRef, api, wrapper } = mountComposable()
    const el = document.createElement('div')
    const metrics = { scrollLeft: 0, scrollWidth: 300, clientWidth: 300 }
    mockScrollMetrics(el, metrics)

    stripRef.value = el
    await wrapper.vm.$nextTick()

    const noOverflowEvent = new WheelEvent('wheel', { deltaY: 40, cancelable: true })
    api.onStripWheel(noOverflowEvent)
    expect(noOverflowEvent.defaultPrevented).toBe(false)
    expect(el.scrollLeft).toBe(0)

    metrics.scrollWidth = 600
    api.updateOverflow()

    const overflowEvent = new WheelEvent('wheel', { deltaY: 50, cancelable: true })
    api.onStripWheel(overflowEvent)
    expect(overflowEvent.defaultPrevented).toBe(true)
    expect(el.scrollLeft).toBe(50)

    wrapper.unmount()
  })

  it('scrolls the matching tab element into view', async () => {
    const { stripRef, api, wrapper } = mountComposable()
    const el = document.createElement('div')
    const tabEl = document.createElement('button')
    tabEl.dataset.tabId = 'note-2'
    const scrollIntoView = vi.fn()
    tabEl.scrollIntoView = scrollIntoView
    el.appendChild(tabEl)

    stripRef.value = el
    await wrapper.vm.$nextTick()

    api.scrollTabIntoView('note-2')
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: 'nearest',
      inline: 'nearest',
      behavior: expect.stringMatching(/^(auto|smooth)$/),
    })

    wrapper.unmount()
  })
})
