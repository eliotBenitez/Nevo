import { describe, expect, it, vi } from 'vitest'
import type { DbField, DbTimelineConfig } from '../../../../../types/database-block'
import { dayFromDateOnly, layoutTimeline } from './timelineLayout'
import { useTimelineDrag, type TimelineDates } from './useTimelineDrag'

const fields: DbField[] = [
  { id: 'start', name: 'S', type: 'date' },
  { id: 'end', name: 'E', type: 'date' },
]
const d = (s: string) => dayFromDateOnly(s)!

function setup(over: Partial<DbTimelineConfig> = {}, withEnd = true) {
  const config: DbTimelineConfig = { startField: 'start', endField: withEnd ? 'end' : undefined, order: 'asc', scale: 'month', ...over }
  const layout = layoutTimeline({
    records: [
      { id: 'a', cells: { start: '2024-01-10', end: '2024-01-20' } },
      { id: 'b', cells: { start: '2024-02-10', end: null } },
    ],
    fields,
    config,
  })
  const commits: Array<[string, TimelineDates]> = []
  const drag = useTimelineDrag({
    layout: () => layout,
    config: () => config,
    toLayoutY: y => y,
    onCommit: (id, dates) => commits.push([id, dates]),
  })
  return { layout, drag, commits, item: (id: string) => layout.items.find(i => i.recordId === id)! }
}

function ptr(type: string, clientY: number) {
  const e = new MouseEvent(type, { clientY, bubbles: true, cancelable: true })
  Object.defineProperty(e, 'pointerId', { value: 1 })
  return e as PointerEvent
}

describe('useTimelineDrag pointer', () => {
  it('moves start and end by the same delta and commits once', () => {
    const { layout, drag, commits, item } = setup()
    const a = item('a')
    const y0 = layout.yForDay(a.startDay)
    drag.begin(ptr('pointerdown', y0), a, 'move')
    const target = layout.yForDay(d('2024-02-10'))
    window.dispatchEvent(ptr('pointermove', target))
    expect(drag.dragState.value?.previewStartDay).toBe(d('2024-02-10'))
    expect(drag.dragState.value?.previewEndDay).toBe(d('2024-02-20'))
    window.dispatchEvent(ptr('pointerup', target))
    expect(commits).toEqual([['a', { startDay: d('2024-02-10'), endDay: d('2024-02-20') }]])
    expect(drag.dragState.value).toBeNull()
    expect(drag.consumeDragged()).toBe(true)
  })

  it('treats tiny movement as a click', () => {
    const { layout, drag, commits, item } = setup()
    const y0 = layout.yForDay(item('a').startDay)
    drag.begin(ptr('pointerdown', y0), item('a'), 'move')
    window.dispatchEvent(ptr('pointermove', y0 + 2))
    window.dispatchEvent(ptr('pointerup', y0 + 2))
    expect(commits).toEqual([])
    expect(drag.consumeDragged()).toBe(false)
  })

  it('cancels on Escape', () => {
    const { layout, drag, commits, item } = setup()
    const y0 = layout.yForDay(item('a').startDay)
    drag.begin(ptr('pointerdown', y0), item('a'), 'move')
    window.dispatchEvent(ptr('pointermove', y0 + 40))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    window.dispatchEvent(ptr('pointerup', y0 + 40))
    expect(commits).toEqual([])
    expect(drag.dragState.value).toBeNull()
  })

  it('moves only the end and never before the start', () => {
    const { layout, drag, commits, item } = setup()
    const a = item('a')
    const yEnd = layout.yForDay(a.endDay!)
    drag.begin(ptr('pointerdown', yEnd), a, 'end')
    window.dispatchEvent(ptr('pointermove', -500))
    expect(drag.dragState.value?.previewEndDay).toBe(a.startDay + 1)
    window.dispatchEvent(ptr('pointerup', -500))
    expect(commits[0][1]).toEqual({ startDay: a.startDay, endDay: a.startDay + 1 })
  })
})

describe('useTimelineDrag keyboard', () => {
  const key = (k: string, mods: KeyboardEventInit = {}) =>
    new KeyboardEvent('keydown', { key: k, cancelable: true, ...mods })

  it('shifts by one scale step with Alt+Arrow', () => {
    const { drag, commits, item } = setup()
    const event = key('ArrowDown', { altKey: true })
    expect(drag.shiftByKeyboard(item('a'), event)).toBe(true)
    expect(event.defaultPrevented).toBe(true)
    expect(commits[0][1]).toEqual({ startDay: d('2024-02-10'), endDay: d('2024-02-20') })
  })

  it('inverts direction in desc order', () => {
    const { drag, commits, item } = setup({ order: 'desc' })
    drag.shiftByKeyboard(item('b'), key('ArrowUp', { altKey: true }))
    expect(commits[0][1].startDay).toBe(d('2024-03-10'))
  })

  it('changes the end with Alt+Shift and creates one when absent', () => {
    const { drag, commits, item } = setup()
    drag.shiftByKeyboard(item('a'), key('ArrowDown', { altKey: true, shiftKey: true }))
    expect(commits[0][1]).toEqual({ startDay: d('2024-01-10'), endDay: d('2024-02-20') })
    drag.shiftByKeyboard(item('b'), key('ArrowUp', { altKey: true, shiftKey: true }))
    expect(commits[1][1]).toEqual({ startDay: d('2024-02-10'), endDay: d('2024-03-10') })
  })

  it('does nothing for the end without endField and ignores plain arrows', () => {
    const { drag, commits, item } = setup({}, false)
    drag.shiftByKeyboard(item('a'), key('ArrowDown', { altKey: true, shiftKey: true }))
    expect(commits).toEqual([])
    const spy = vi.fn()
    const plain = key('ArrowDown')
    plain.preventDefault = spy
    expect(drag.shiftByKeyboard(item('a'), plain)).toBe(false)
    expect(spy).not.toHaveBeenCalled()
  })
})
