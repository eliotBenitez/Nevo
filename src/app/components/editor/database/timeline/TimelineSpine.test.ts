import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { DbField, DbTimelineConfig } from '../../../../../types/database-block'
import TimelineSpine from './TimelineSpine.vue'
import { layoutTimeline } from './timelineLayout'

const fields: DbField[] = [
  { id: 'start', name: 'S', type: 'date' },
  { id: 'title', name: 'T', type: 'text' },
]
const config: DbTimelineConfig = { startField: 'start', titleField: 'title', order: 'asc', scale: 'month' }

describe('TimelineSpine', () => {
  it('renders cards as list items and a fold marker as an expandable button', async () => {
    const layout = layoutTimeline({
      records: [
        { id: 'a', cells: { start: '2020-01-01', title: 'Alpha' } },
        { id: 'b', cells: { start: '2021-06-01', title: 'Beta' } },
      ],
      fields,
      config,
    })
    const wrapper = mount(TimelineSpine, {
      props: { t: (key: string) => key, layout, config, fields, focusGroup: null, dragState: null },
    })
    expect(wrapper.findAll('[role="listitem"]')).toHaveLength(2)
    expect(wrapper.find('[data-record-id="a"]').attributes('aria-label')).toContain('Alpha')
    const gap = wrapper.find('button[aria-expanded]')
    expect(gap.attributes('aria-expanded')).toBe('false')
    await gap.trigger('click')
    expect(wrapper.emitted('toggle-gap')?.[0]).toEqual([layout.gaps[0].id])
  })

  it('blocks the native drag of the database node only while a press started in the spine', () => {
    const layout = layoutTimeline({ records: [{ id: 'a', cells: { start: '2020-01-01', title: 'Alpha' } }], fields, config })
    const wrapper = mount(TimelineSpine, {
      attachTo: document.body,
      props: { t: (key: string) => key, layout, config, fields, focusGroup: null, dragState: null },
    })
    const drag = () => {
      const event = new Event('dragstart', { bubbles: true, cancelable: true })
      document.body.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(drag()).toBe(false)
    wrapper.element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    expect(drag()).toBe(true)
    window.dispatchEvent(new MouseEvent('pointerup'))
    expect(drag()).toBe(false)
    wrapper.unmount()
  })

  it('pins the add button on a touch tap and creates on click', async () => {
    const layout = layoutTimeline({
      records: [{ id: 'a', cells: { start: '2020-01-01', title: 'Alpha' } }],
      fields,
      config,
    })
    const wrapper = mount(TimelineSpine, {
      attachTo: document.body,
      props: { t: (key: string) => key, layout, config, fields, focusGroup: null, dragState: null },
    })
    const hit = wrapper.find('[data-timeline-axis-hit]')
    const down = new MouseEvent('pointerdown', { clientX: 5, clientY: 40, bubbles: true })
    Object.defineProperty(down, 'pointerType', { value: 'touch' })
    hit.element.dispatchEvent(down)
    hit.element.dispatchEvent(new MouseEvent('click', { clientX: 5, clientY: 42, bubbles: true }))
    await wrapper.vm.$nextTick()
    // The pinning tap itself must not create a record.
    expect(wrapper.emitted('create')).toBeUndefined()
    const add = wrapper.find('[data-timeline-add]')
    expect(add.exists()).toBe(true)
    await add.trigger('click')
    expect(wrapper.emitted('create')).toHaveLength(1)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-timeline-add]').exists()).toBe(false)
    wrapper.unmount()
  })
})
