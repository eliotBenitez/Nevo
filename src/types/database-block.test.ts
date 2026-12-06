import { describe, expect, it } from 'vitest'
import {
  createDefaultDatabaseData,
  parseDatabaseData,
  serializeDatabaseData,
  type DatabaseBlockData,
  type DbTimelineConfig,
} from './database-block'

function withViews(views: unknown[]): DatabaseBlockData {
  return { ...createDefaultDatabaseData(), views } as DatabaseBlockData
}

describe('timeline view serialization', () => {
  it('round-trips a timeline view', () => {
    const timeline: DbTimelineConfig = {
      startField: 'f1', endField: 'f2', groupField: 'f3', titleField: 'f4', descriptionField: 'f5',
      order: 'desc', scale: 'week',
    }
    const data = withViews([{ id: 'v1', name: 'TL', type: 'timeline', filters: [], sorts: [], timeline }])
    const parsed = parseDatabaseData(serializeDatabaseData(data))
    expect(parsed.views[0].type).toBe('timeline')
    expect(parsed.views[0].timeline).toEqual(timeline)
  })

  it('coerces garbage config to defaults and omits bad optional ids', () => {
    const data = withViews([{
      id: 'v1', name: 'TL', type: 'timeline', filters: [], sorts: [],
      timeline: { startField: 7, endField: '', groupField: 3, titleField: 'ok', order: 'sideways', scale: 'decade' },
    }])
    const tl = parseDatabaseData(JSON.stringify(data)).views[0].timeline
    expect(tl).toEqual({ startField: '', titleField: 'ok', order: 'asc', scale: 'month' })
  })

  it('drops a non-object timeline config', () => {
    const data = withViews([{ id: 'v1', name: 'TL', type: 'timeline', filters: [], sorts: [], timeline: 'x' }])
    expect(parseDatabaseData(JSON.stringify(data)).views[0]).not.toHaveProperty('timeline')
  })

  it('still drops unknown view types', () => {
    const data = withViews([{ id: 'v1', name: 'X', type: 'gantt', filters: [], sorts: [] }])
    const parsed = parseDatabaseData(JSON.stringify(data))
    expect(parsed.views).toHaveLength(1)
    expect(parsed.views[0].type).toBe('table')
  })
})
