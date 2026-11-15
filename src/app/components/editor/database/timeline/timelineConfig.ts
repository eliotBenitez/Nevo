import type { DatabaseQuery } from '../../../../../features/database/databaseRepository'
import type { DbField, DbFieldType, DbTimelineConfig, DbView } from '../../../../../types/database-block'

// shortcut: native query caps limit at 500 (src-tauri/src/commands/database.rs), page by date window when databases outgrow it
export const TIMELINE_RECORD_LIMIT = 500
export const TIMELINE_UNDATED_LIMIT = 50

const LABEL_TYPES: DbFieldType[] = ['text', 'url', 'number', 'select']

export function defaultTimelineConfig(fields: DbField[]): DbTimelineConfig {
  const dates = fields.filter(f => f.type === 'date')
  const config: DbTimelineConfig = { startField: dates[0]?.id ?? '', order: 'asc', scale: 'month' }
  if (dates.length === 2) config.endField = dates[1].id
  const title = fields.find(f => f.type === 'text')
  if (title) config.titleField = title.id
  const group = fields.find(f => f.type === 'select')
  if (group) config.groupField = group.id
  return config
}

export function resolveTimelineConfig(config: DbTimelineConfig | undefined, fields: DbField[]): DbTimelineConfig {
  if (!config) return defaultTimelineConfig(fields)
  const fits = (id: string | undefined, types: DbFieldType[]) =>
    id !== undefined && fields.some(f => f.id === id && types.includes(f.type))
  const resolved: DbTimelineConfig = {
    startField: fits(config.startField, ['date']) ? config.startField : '',
    order: config.order,
    scale: config.scale,
  }
  if (fits(config.endField, ['date'])) resolved.endField = config.endField
  if (fits(config.groupField, ['select'])) resolved.groupField = config.groupField
  if (fits(config.titleField, LABEL_TYPES)) resolved.titleField = config.titleField
  if (fits(config.descriptionField, LABEL_TYPES)) resolved.descriptionField = config.descriptionField
  return resolved
}

export function timelineQuery(view: DbView, fields: DbField[], cfg: DbTimelineConfig): DatabaseQuery {
  return {
    offset: 0,
    limit: TIMELINE_RECORD_LIMIT,
    fields,
    filters: [...view.filters, { id: 'timeline-start', fieldId: cfg.startField, operator: 'is_not_empty', value: '' }],
    sorts: [{ id: 'timeline-sort', fieldId: cfg.startField, direction: cfg.order }],
  }
}

export function undatedQuery(view: DbView, fields: DbField[], cfg: DbTimelineConfig): DatabaseQuery {
  return {
    offset: 0,
    limit: TIMELINE_UNDATED_LIMIT,
    fields,
    filters: [...view.filters, { id: 'timeline-undated', fieldId: cfg.startField, operator: 'is_empty', value: '' }],
    sorts: view.sorts,
  }
}
