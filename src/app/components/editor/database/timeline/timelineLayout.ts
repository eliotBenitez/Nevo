import type { DbCellValue, DbField, DbRecord, DbTimelineConfig, DbTimelineScale } from '../../../../../types/database-block'
import { formatDateOnly, parseDateOnly } from '../../../../../editor-core/utils/dateOnly'

export const TIMELINE_METRICS = {
  cardMinGap: 64,
  noCardGap: 8,
  gapMarkerHeight: 32,
  /** Card top sits this far above its anchor, so a folded gap reserves it below the marker. */
  cardTopInset: 12,
  padding: 24,
  maxLanes: 3,
  pxPerUnit: { day: 24, week: 28, month: 36, year: 48 } as Record<DbTimelineScale, number>,
  /** Gaps longer than this many days fold into a marker. */
  foldDays: { day: 21, week: 56, month: 183, year: 1826 } as Record<DbTimelineScale, number>,
  unitDays: { day: 1, week: 7, month: 30.4375, year: 365.25 } as Record<DbTimelineScale, number>,
}

const DAY_MS = 86400000

export function dayFromDateOnly(value: string): number | null {
  const date = parseDateOnly(value)
  return date ? Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS : null
}

export function dateOnlyFromDay(day: number): string {
  const utc = new Date(day * DAY_MS)
  return formatDateOnly(new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate()))
}

/** Shifts by one scale step, clamping the day of month (Jan 31 + 1 month -> Feb 28/29). */
export function shiftDay(day: number, scale: DbTimelineScale, delta: number): number {
  if (scale === 'day') return day + delta
  if (scale === 'week') return day + delta * 7
  const d = new Date(day * DAY_MS)
  const months = d.getUTCFullYear() * 12 + d.getUTCMonth() + delta * (scale === 'year' ? 12 : 1)
  const year = Math.floor(months / 12)
  const month = months - year * 12
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return Date.UTC(year, month, Math.min(d.getUTCDate(), daysInMonth)) / DAY_MS
}

export interface TimelineItem {
  recordId: string
  startDay: number
  endDay: number | null
  y: number
  groupOptionId: string | null
  title: string
  description: string
}

export interface TimelineRange {
  recordId: string
  y1: number
  y2: number
  lane: number
  broken: boolean
}

export interface TimelineGap {
  id: string
  fromDay: number
  toDay: number
  y: number
  height: number
  units: number
  unit: DbTimelineScale
  expanded: boolean
}

export interface TimelinePeriod {
  key: string
  label: { year: number; month?: number }
  y: number
}

export interface TimelineLayout {
  items: TimelineItem[]
  ranges: TimelineRange[]
  overflow: { y: number; count: number }[]
  gaps: TimelineGap[]
  periods: TimelinePeriod[]
  height: number
  skipped: number
  yForDay(day: number): number
  dayForY(y: number): number
}

export interface TimelineLayoutInput {
  records: DbRecord[]
  fields: DbField[]
  config: DbTimelineConfig
  expandedGaps?: ReadonlySet<string>
}

function cellText(value: DbCellValue | undefined, field: DbField | undefined): string {
  if (value === null || value === undefined || value === '') return ''
  if (Array.isArray(value)) return value.join(', ')
  if (field?.type === 'select') return field.options?.find(o => o.id === value)?.name ?? ''
  return String(value)
}

function dayOf(record: DbRecord, fieldId: string | undefined): number | null {
  const value = fieldId ? record.cells[fieldId] : null
  return typeof value === 'string' ? dayFromDateOnly(value) : null
}

export function layoutTimeline(input: TimelineLayoutInput): TimelineLayout {
  const { records, fields, config, expandedGaps } = input
  const m = TIMELINE_METRICS
  const sign = config.order === 'desc' ? -1 : 1
  const key = (day: number) => day * sign
  const fieldById = (id?: string) => (id ? fields.find(f => f.id === id) : undefined)
  const titleField = fieldById(config.titleField)
  const descField = fieldById(config.descriptionField)

  interface Parsed { record: DbRecord; start: number; end: number | null }
  const parsed: Parsed[] = []
  let skipped = 0
  for (const record of records) {
    const start = dayOf(record, config.startField)
    if (start === null) { skipped++; continue }
    const end = dayOf(record, config.endField)
    parsed.push({ record, start, end: end !== null && end > start ? end : null })
  }

  const cardCount = new Map<number, number>()
  for (const p of parsed) cardCount.set(key(p.start), (cardCount.get(key(p.start)) ?? 0) + 1)
  const anchorSet = new Set<number>(cardCount.keys())
  for (const p of parsed) if (p.end !== null) anchorSet.add(key(p.end))
  const keys = [...anchorSet].sort((a, b) => a - b)

  const ys: number[] = []
  const gaps: TimelineGap[] = []
  let y = m.padding
  keys.forEach((k, i) => {
    if (i > 0) {
      const prev = keys[i - 1]
      const extent = ((cardCount.get(prev) ?? 1) - 1) * m.cardMinGap
      const deltaDays = k - prev
      const fromDay = Math.min(prev * sign, k * sign)
      const toDay = Math.max(prev * sign, k * sign)
      const id = `${fromDay}-${toDay}`
      const folded = deltaDays > m.foldDays[config.scale]
      const expanded = folded && !!expandedGaps?.has(id)
      const linear = Math.max(
        cardCount.has(k) ? m.cardMinGap : m.noCardGap,
        (deltaDays / m.unitDays[config.scale]) * m.pxPerUnit[config.scale],
      )
      const foldedClosed = folded && !expanded
      // A closed fold first clears the previous card's slot, then holds the marker, then the next card's top inset.
      const clear = cardCount.has(prev) ? m.cardMinGap : m.noCardGap
      const spacing = foldedClosed ? clear + m.gapMarkerHeight + m.cardTopInset : linear
      if (folded) {
        gaps.push({
          id,
          fromDay,
          toDay,
          y: y + extent + (foldedClosed ? clear : 0),
          height: foldedClosed ? m.gapMarkerHeight : spacing,
          units: Math.max(1, Math.floor(deltaDays / m.unitDays[config.scale])),
          unit: config.scale,
          expanded,
        })
      }
      y += extent + spacing
    }
    ys.push(y)
  })
  const lastExtent = keys.length ? ((cardCount.get(keys[keys.length - 1]) ?? 1) - 1) * m.cardMinGap : 0
  const height = y + lastExtent + (keys.length ? m.cardMinGap : 0) + m.padding

  const yForKey = (k: number): number => {
    if (!keys.length) return m.padding
    if (k <= keys[0]) return ys[0]
    if (k >= keys[keys.length - 1]) return ys[ys.length - 1]
    let lo = 0
    let hi = keys.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (keys[mid] <= k) lo = mid
      else hi = mid
    }
    return ys[lo] + ((k - keys[lo]) / (keys[hi] - keys[lo])) * (ys[hi] - ys[lo])
  }
  const yForDay = (day: number) => yForKey(key(day))
  const dayForY = (py: number): number => {
    if (!keys.length) return 0
    let k: number
    if (py <= ys[0]) k = keys[0]
    else if (py >= ys[ys.length - 1]) k = keys[keys.length - 1]
    else {
      let lo = 0
      let hi = keys.length - 1
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1
        if (ys[mid] <= py) lo = mid
        else hi = mid
      }
      k = keys[lo] + ((py - ys[lo]) / (ys[hi] - ys[lo])) * (keys[hi] - keys[lo])
    }
    return Math.round(k * sign) || 0
  }

  const slot = new Map<number, number>()
  const items: TimelineItem[] = parsed
    .map((p, order) => ({ p, order }))
    .sort((a, b) => key(a.p.start) - key(b.p.start) || a.order - b.order)
    .map(({ p }) => {
      const j = slot.get(p.start) ?? 0
      slot.set(p.start, j + 1)
      const group = fieldById(config.groupField) ? p.record.cells[config.groupField!] : null
      return {
        recordId: p.record.id,
        startDay: p.start,
        endDay: p.end,
        y: yForDay(p.start) + j * m.cardMinGap,
        groupOptionId: typeof group === 'string' && group ? group : null,
        title: cellText(titleField ? p.record.cells[titleField.id] : null, titleField),
        description: cellText(descField ? p.record.cells[descField.id] : null, descField),
      }
    })

  const foldedGaps = gaps.filter(g => !g.expanded)
  const spans = items
    .filter(i => i.endDay !== null)
    .map(i => ({ item: i, a: Math.min(key(i.startDay), key(i.endDay!)), b: Math.max(key(i.startDay), key(i.endDay!)) }))
    .sort((p, q) => p.a - q.a)
  const laneEnds: number[] = []
  const ranges: TimelineRange[] = []
  const overflow: { y: number; count: number }[] = []
  let cluster: { end: number; entry: { y: number; count: number } } | null = null
  for (const { item, a, b } of spans) {
    const y1 = Math.min(yForDay(item.startDay), yForDay(item.endDay!))
    const y2 = Math.max(yForDay(item.startDay), yForDay(item.endDay!))
    let lane = laneEnds.findIndex(end => end <= a)
    if (lane === -1 && laneEnds.length < m.maxLanes) lane = laneEnds.length
    if (lane === -1) {
      if (cluster && a < cluster.end) {
        cluster.entry.count++
        cluster.end = Math.max(cluster.end, b)
      } else {
        const entry = { y: y1, count: 1 }
        overflow.push(entry)
        cluster = { end: b, entry }
      }
      continue
    }
    laneEnds[lane] = b
    const lo = Math.min(item.startDay, item.endDay!)
    const hi = Math.max(item.startDay, item.endDay!)
    ranges.push({
      recordId: item.recordId,
      y1,
      y2,
      lane,
      broken: foldedGaps.some(g => lo <= g.fromDay && hi >= g.toDay),
    })
  }

  const periods: TimelinePeriod[] = []
  const seen = new Set<string>()
  const byMonth = config.scale === 'day' || config.scale === 'week'
  for (const item of items) {
    const d = new Date(item.startDay * DAY_MS)
    const year = d.getUTCFullYear()
    const month = d.getUTCMonth() + 1
    const periodKey = byMonth ? `${year}-${String(month).padStart(2, '0')}` : `${year}`
    if (seen.has(periodKey)) continue
    seen.add(periodKey)
    periods.push({ key: periodKey, label: byMonth ? { year, month } : { year }, y: item.y })
  }

  return { items, ranges, overflow, gaps, periods, height, skipped, yForDay, dayForY }
}
