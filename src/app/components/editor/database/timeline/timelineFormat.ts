import type { DbTimelineScale } from '../../../../../types/database-block'

export type TimelineT = (key: string, params?: Record<string, unknown>) => string

const DAY_MS = 86400000

export function timelineLocale(): string | undefined {
  return (typeof document !== 'undefined' && document.documentElement.lang) || undefined
}

export function formatDay(day: number): string {
  return new Intl.DateTimeFormat(timelineLocale(), { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(day * DAY_MS))
}

export function formatMonth(month: number): string {
  return new Intl.DateTimeFormat(timelineLocale(), { month: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2000, month - 1, 1)))
}

export function todayDay(): number {
  const now = new Date()
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY_MS
}

/** Picks the plural form by Intl.PluralRules, falling back to `other` when a locale lacks the category key. */
export function pluralText(t: TimelineT, base: string, n: number): string {
  const category = new Intl.PluralRules(timelineLocale()).select(n)
  const key = `${base}.${category}`
  const text = t(key, { n })
  return text === key ? t(`${base}.other`, { n }) : text
}

export function gapText(t: TimelineT, unit: DbTimelineScale, n: number): string {
  return pluralText(t, `database.timeline.gap.${unit}`, n)
}
