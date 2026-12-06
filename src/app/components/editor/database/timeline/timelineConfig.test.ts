import { describe, expect, it } from 'vitest'
import type { DbField, DbTimelineConfig, DbView } from '../../../../../types/database-block'
import { defaultTimelineConfig, resolveTimelineConfig, timelineQuery, undatedQuery } from './timelineConfig'

const text: DbField = { id: 't', name: 'T', type: 'text' }
const date1: DbField = { id: 'd1', name: 'D1', type: 'date' }
const date2: DbField = { id: 'd2', name: 'D2', type: 'date' }
const sel: DbField = { id: 's', name: 'S', type: 'select', options: [] }
const num: DbField = { id: 'n', name: 'N', type: 'number' }

describe('defaultTimelineConfig', () => {
  it('picks the only date field, first text and first select', () => {
    expect(defaultTimelineConfig([text, date1, sel])).toEqual({
      startField: 'd1', titleField: 't', groupField: 's', order: 'asc', scale: 'month',
    })
  })
  it('uses the second date as end when there are exactly two', () => {
    expect(defaultTimelineConfig([date1, date2]).endField).toBe('d2')
    expect(defaultTimelineConfig([date1, date2, { ...date2, id: 'd3' }]).endField).toBeUndefined()
  })
  it('leaves start empty without date fields', () => {
    expect(defaultTimelineConfig([text]).startField).toBe('')
  })
})

describe('resolveTimelineConfig', () => {
  it('returns defaults when undefined', () => {
    expect(resolveTimelineConfig(undefined, [date1])).toEqual(defaultTimelineConfig([date1]))
  })
  it('drops stale or mistyped ids without mutating input', () => {
    const cfg: DbTimelineConfig = {
      startField: 'gone', endField: 't', groupField: 'n', titleField: 'n', descriptionField: 'gone',
      order: 'desc', scale: 'year',
    }
    const copy = structuredClone(cfg)
    expect(resolveTimelineConfig(cfg, [text, date1, num])).toEqual({
      startField: '', titleField: 'n', order: 'desc', scale: 'year',
    })
    expect(cfg).toEqual(copy)
  })
})

describe('timeline queries', () => {
  const view: DbView = {
    id: 'v', name: 'v', type: 'timeline',
    filters: [{ id: 'f', fieldId: 't', operator: 'contains', value: 'x' }],
    sorts: [{ id: 's', fieldId: 't', direction: 'asc' }],
  }
  const cfg: DbTimelineConfig = { startField: 'd1', order: 'desc', scale: 'month' }
  it('builds the dated query', () => {
    const q = timelineQuery(view, [date1], cfg)
    expect(q.limit).toBe(500)
    expect(q.filters).toHaveLength(2)
    expect(q.filters![1]).toMatchObject({ fieldId: 'd1', operator: 'is_not_empty' })
    expect(q.sorts).toEqual([{ id: 'timeline-sort', fieldId: 'd1', direction: 'desc' }])
  })
  it('builds the undated query keeping view sorts', () => {
    const q = undatedQuery(view, [date1], cfg)
    expect(q.limit).toBe(50)
    expect(q.filters![1]).toMatchObject({ operator: 'is_empty' })
    expect(q.sorts).toEqual(view.sorts)
  })
})
