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

function ptr(type: string, clientY: number, pointerType = 'mouse', clientX = 0) {
  const e = new MouseEvent(type, { clientY, clientX, bubbles: true, cancelable: true })
  Object.defineProperty(e, 'pointerId', { value: 1 })
  Object.defineProperty(e, 'pointerType', { value: pointerType })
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

describe('useTimelineDrag touch long-press', () => {
  const touch = (type: string, y: number, x = 0) => ptr(type, y, 'touch', x)
  const holdSetup = () => {
    const ctx = setup()
    const a = ctx.item('a')
    const y0 = ctx.layout.yForDay(a.startDay)
    ctx.drag.begin(touch('pointerdown', y0), a, 'move')
    return { ...ctx, a, y0 }
  }

  it('activates after 400ms and commits once on release', () => {
    vi.useFakeTimers()
    try {
      const { layout, drag, commits, y0 } = holdSetup()
      expect(drag.dragState.value).toBeNull()
      vi.advanceTimersByTime(400)
      expect(drag.dragState.value?.recordId).toBe('a')
      const target = layout.yForDay(d('2024-02-10'))
      window.dispatchEvent(touch('pointermove', target))
      expect(drag.dragState.value?.previewStartDay).toBe(d('2024-02-10'))
      window.dispatchEvent(touch('pointerup', target))
      expect(commits).toEqual([['a', { startDay: d('2024-02-10'), endDay: d('2024-02-20') }]])
      expect(drag.consumeDragged()).toBe(true)
      expect(y0).toBeLessThan(target)
    } finally { vi.useRealTimers() }
  })

  it('abandons when moved more than 8px before the timer fires', () => {
    vi.useFakeTimers()
    try {
      const { drag, commits, y0 } = holdSetup()
      window.dispatchEvent(touch('pointermove', y0 + 20))
      vi.advanceTimersByTime(500)
      expect(drag.dragState.value).toBeNull()
      window.dispatchEvent(touch('pointerup', y0 + 20))
      expect(commits).toEqual([])
    } finally { vi.useRealTimers() }
  })

  it('treats a release before 400ms as a plain tap', () => {
    vi.useFakeTimers()
    try {
      const { drag, commits, y0 } = holdSetup()
      vi.advanceTimersByTime(200)
      window.dispatchEvent(touch('pointerup', y0))
      vi.advanceTimersByTime(500)
      expect(drag.dragState.value).toBeNull()
      expect(commits).toEqual([])
      expect(drag.consumeDragged()).toBe(false)
    } finally { vi.useRealTimers() }
  })

  it('prevents touchmove scrolling only while the drag is active', () => {
    vi.useFakeTimers()
    try {
      const { drag, y0 } = holdSetup()
      const before = new Event('touchmove', { cancelable: true })
      window.dispatchEvent(before)
      expect(before.defaultPrevented).toBe(false)
      vi.advanceTimersByTime(400)
      const during = new Event('touchmove', { cancelable: true })
      window.dispatchEvent(during)
      expect(during.defaultPrevented).toBe(true)
      window.dispatchEvent(touch('pointerup', y0))
      const after = new Event('touchmove', { cancelable: true })
      window.dispatchEvent(after)
      expect(after.defaultPrevented).toBe(false)
      expect(drag.dragState.value).toBeNull()
    } finally { vi.useRealTimers() }
  })

  it('blocks the context menu while pending', () => {
    vi.useFakeTimers()
    try {
      const { y0 } = holdSetup()
      const menu = new Event('contextmenu', { cancelable: true })
      window.dispatchEvent(menu)
      expect(menu.defaultPrevented).toBe(true)
      window.dispatchEvent(touch('pointerup', y0))
      const after = new Event('contextmenu', { cancelable: true })
      window.dispatchEvent(after)
      expect(after.defaultPrevented).toBe(false)
    } finally { vi.useRealTimers() }
  })

  it('leaves mouse drags immediate', () => {
    const { layout, drag, item } = setup()
    const y0 = layout.yForDay(item('a').startDay)
    drag.begin(ptr('pointerdown', y0), item('a'), 'move')
    window.dispatchEvent(ptr('pointermove', y0 + 40))
    expect(drag.dragState.value).not.toBeNull()
    window.dispatchEvent(ptr('pointerup', y0 + 40))
  })
})
