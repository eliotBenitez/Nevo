import { describe, expect, it } from 'vitest'
import type { DbField, DbRecord, DbTimelineConfig, DbTimelineScale } from '../../../../../types/database-block'
import {
  TIMELINE_METRICS,
  dateOnlyFromDay,
  dayFromDateOnly,
  layoutTimeline,
  shiftDay,
} from './timelineLayout'

const fields: DbField[] = [
  { id: 'start', name: 'Start', type: 'date' },
  { id: 'end', name: 'End', type: 'date' },
  { id: 'title', name: 'Title', type: 'text' },
  { id: 'grp', name: 'Group', type: 'select', options: [{ id: 'o1', name: 'Alpha' }] },
]

function cfg(over: Partial<DbTimelineConfig> = {}): DbTimelineConfig {
  return { startField: 'start', endField: 'end', titleField: 'title', groupField: 'grp', order: 'asc', scale: 'month', ...over }
}

function rec(id: string, start: string | null, end?: string, extra: DbRecord['cells'] = {}): DbRecord {
  return { id, cells: { start, end: end ?? null, ...extra } }
}

const d = (s: string) => dayFromDateOnly(s)!

describe('date helpers', () => {
  it('round-trips date-only strings', () => {
    expect(dateOnlyFromDay(d('2024-02-29'))).toBe('2024-02-29')
    expect(dayFromDateOnly('2024-13-01')).toBeNull()
  })
  it('clamps month-end shifts and handles leap years', () => {
    expect(dateOnlyFromDay(shiftDay(d('2023-01-31'), 'month', 1))).toBe('2023-02-28')
    expect(dateOnlyFromDay(shiftDay(d('2024-01-31'), 'month', 1))).toBe('2024-02-29')
    expect(dateOnlyFromDay(shiftDay(d('2024-02-29'), 'year', 1))).toBe('2025-02-28')
    expect(dateOnlyFromDay(shiftDay(d('2024-03-31'), 'month', -1))).toBe('2024-02-29')
    expect(dateOnlyFromDay(shiftDay(d('2024-01-15'), 'month', -2))).toBe('2023-11-15')
    expect(dateOnlyFromDay(shiftDay(d('2024-01-01'), 'week', 1))).toBe('2024-01-08')
    expect(dateOnlyFromDay(shiftDay(d('2024-01-01'), 'day', -1))).toBe('2023-12-31')
  })
})

describe('layoutTimeline mapping', () => {
  const records = [rec('a', '2024-01-01'), rec('b', '2024-01-05'), rec('c', '2024-01-20')]

  it('is monotonic and inverts on anchor days', () => {
    const layout = layoutTimeline({ records, fields, config: cfg() })
    const days = ['2024-01-01', '2024-01-05', '2024-01-20'].map(d)
    const ys = days.map(layout.yForDay)
    expect(ys[0]).toBeLessThan(ys[1])
    expect(ys[1]).toBeLessThan(ys[2])
    for (const day of days) expect(layout.dayForY(layout.yForDay(day))).toBe(day)
    expect(layout.dayForY(layout.yForDay(d('2024-01-03')))).toBe(d('2024-01-03'))
    expect(layout.dayForY(-100)).toBe(days[0])
    expect(layout.dayForY(1e6)).toBe(days[2])
  })

  it('mirrors for desc order', () => {
    const layout = layoutTimeline({ records, fields, config: cfg({ order: 'desc' }) })
    const latest = layout.yForDay(d('2024-01-20'))
    const earliest = layout.yForDay(d('2024-01-01'))
    expect(latest).toBeLessThan(earliest)
    for (const s of ['2024-01-01', '2024-01-05', '2024-01-20']) {
      expect(layout.dayForY(layout.yForDay(d(s)))).toBe(d(s))
    }
    expect(layout.items[0].recordId).toBe('c')
  })

  it('skips invalid start dates and treats end <= start as a point', () => {
    const layout = layoutTimeline({
      records: [rec('a', 'nope'), rec('b', null), rec('c', '2024-03-10', '2024-03-01'), rec('d', '2024-03-10', '2024-03-10')],
      fields,
      config: cfg(),
    })
    expect(layout.skipped).toBe(2)
    expect(layout.items.map(i => i.endDay)).toEqual([null, null])
    expect(layout.ranges).toHaveLength(0)
  })
})

describe('folding', () => {
  const thresholds: [DbTimelineScale, number][] = [['day', 21], ['week', 56], ['month', 183], ['year', 1826]]
  for (const [scale, days] of thresholds) {
    it(`folds ${scale} gaps only above ${days} days`, () => {
      const start = d('2020-01-01')
      const mk = (n: number) => layoutTimeline({
        records: [rec('a', dateOnlyFromDay(start)), rec('b', dateOnlyFromDay(start + n))],
        fields,
        config: cfg({ scale }),
      })
      expect(mk(days).gaps).toHaveLength(0)
      const folded = mk(days + 1)
      expect(folded.gaps).toHaveLength(1)
      expect(folded.gaps[0]).toMatchObject({ unit: scale, expanded: false, height: TIMELINE_METRICS.gapMarkerHeight })
      expect(folded.gaps[0].units).toBeGreaterThanOrEqual(1)
    })
  }

  it('keeps the fold marker band between the surrounding cards', () => {
    const layout = layoutTimeline({ records: [rec('a', '2020-01-01'), rec('b', '2021-01-01')], fields, config: cfg() })
    const [first, second] = layout.items
    const gap = layout.gaps[0]
    expect(second.y - first.y).toBeGreaterThanOrEqual(TIMELINE_METRICS.cardMinGap + TIMELINE_METRICS.gapMarkerHeight)
    expect(gap.y).toBeGreaterThanOrEqual(first.y + TIMELINE_METRICS.cardMinGap)
    expect(gap.y + gap.height).toBeLessThan(second.y)
    expect(layout.dayForY(layout.yForDay(d('2021-01-01')))).toBe(d('2021-01-01'))
  })

  it('lays an expanded gap out linearly', () => {
    const records = [rec('a', '2020-01-01'), rec('b', '2021-01-01')]
    const folded = layoutTimeline({ records, fields, config: cfg() })
    const id = folded.gaps[0].id
    const open = layoutTimeline({ records, fields, config: cfg(), expandedGaps: new Set([id]) })
    expect(open.gaps[0].expanded).toBe(true)
    expect(open.gaps[0].id).toBe(id)
    expect(open.height).toBeGreaterThan(folded.height)
    expect(open.yForDay(d('2021-01-01')) - open.yForDay(d('2020-01-01'))).toBeCloseTo((366 / 30.4375) * 36, 5)
  })

  it('keeps gap ids in real days for desc order', () => {
    const layout = layoutTimeline({ records: [rec('a', '2020-01-01'), rec('b', '2021-01-01')], fields, config: cfg({ order: 'desc' }) })
    expect(layout.gaps[0]).toMatchObject({ fromDay: d('2020-01-01'), toDay: d('2021-01-01') })
  })
})

describe('items', () => {
  it('stacks same-day cards and resolves title, description and group', () => {
    const layout = layoutTimeline({
      records: [
        rec('a', '2024-05-01', undefined, { title: 'One', grp: 'o1' }),
        rec('b', '2024-05-01', undefined, { title: 'Two' }),
        rec('c', '2024-05-02'),
      ],
      fields,
      config: cfg(),
    })
    const [a, b, c] = layout.items
    expect(b.y - a.y).toBe(TIMELINE_METRICS.cardMinGap)
    expect(c.y - b.y).toBeGreaterThanOrEqual(TIMELINE_METRICS.cardMinGap)
    expect(a).toMatchObject({ title: 'One', groupOptionId: 'o1' })
    expect(b.groupOptionId).toBeNull()
  })

  it('reads select option names as description', () => {
    const layout = layoutTimeline({
      records: [rec('a', '2024-05-01', undefined, { grp: 'o1' })],
      fields,
      config: cfg({ descriptionField: 'grp' }),
    })
    expect(layout.items[0].description).toBe('Alpha')
  })

  it('emits a period header per month for day scale and per year for month scale', () => {
    const records = [rec('a', '2024-01-01'), rec('b', '2024-01-02'), rec('c', '2024-02-01'), rec('d', '2025-02-01')]
    expect(layoutTimeline({ records, fields, config: cfg({ scale: 'day' }) }).periods.map(p => p.key))
      .toEqual(['2024-01', '2024-02', '2025-02'])
    expect(layoutTimeline({ records, fields, config: cfg({ scale: 'month' }) }).periods.map(p => p.key))
      .toEqual(['2024', '2025'])
  })
})

describe('ranges', () => {
  it('assigns lanes and reports overflow beyond max lanes', () => {
    const records = [
      rec('a', '2024-01-01', '2024-01-20'),
      rec('b', '2024-01-02', '2024-01-20'),
      rec('c', '2024-01-03', '2024-01-20'),
      rec('d', '2024-01-04', '2024-01-20'),
    ]
    const layout = layoutTimeline({ records, fields, config: cfg() })
    expect(layout.ranges.map(r => r.lane)).toEqual([0, 1, 2])
    expect(layout.overflow).toHaveLength(1)
    expect(layout.overflow[0].count).toBe(1)
    expect(layout.overflow[0].y).toBe(layout.yForDay(d('2024-01-04')))
  })

  it('reuses a lane once the previous range ended', () => {
    const layout = layoutTimeline({
      records: [rec('a', '2024-01-01', '2024-01-05'), rec('b', '2024-01-05', '2024-01-09')],
      fields,
      config: cfg(),
    })
    expect(layout.ranges.map(r => r.lane)).toEqual([0, 0])
  })

  it('marks a range crossing a folded gap as broken, unless expanded', () => {
    const records = [rec('a', '2020-01-01', '2021-01-01')]
    const layout = layoutTimeline({ records, fields, config: cfg() })
    expect(layout.ranges[0].broken).toBe(true)
    const short = layoutTimeline({ records: [rec('a', '2020-01-01', '2020-02-01')], fields, config: cfg() })
    expect(short.ranges[0].broken).toBe(false)
    const withMid = layoutTimeline({ records: [...records, rec('m', '2020-01-02'), rec('n', '2020-12-30')], fields, config: cfg() })
    expect(withMid.ranges[0].broken).toBe(true)
    const id = withMid.gaps[0].id
    const expanded = layoutTimeline({ records: [...records, rec('m', '2020-01-02'), rec('n', '2020-12-30')], fields, config: cfg(), expandedGaps: new Set([id]) })
    expect(expanded.ranges[0].broken).toBe(false)
  })
})
