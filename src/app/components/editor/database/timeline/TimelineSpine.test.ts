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
})
