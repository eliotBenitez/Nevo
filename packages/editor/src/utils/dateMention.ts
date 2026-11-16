import { formatDateOnly, parseDateOnly } from './dateOnly'

export interface DateMentionSuggestion {
  iso: string
  label: string
}

const DAY_MS = 86_400_000

/** Locale for date labels: the document's `lang`, shared by chips and the `@` suggestions. */
export function documentLocale(): string | undefined {
  return (typeof document !== 'undefined' && document.documentElement.lang) || undefined
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function dayDiff(target: Date, today: Date): number {
  // Round absorbs the 23/25-hour days around DST changes.
  return Math.round((startOfDay(target).getTime() - startOfDay(today).getTime()) / DAY_MS)
}

export function isPastDateMention(iso: string, today: Date = new Date()): boolean {
  const date = parseDateOnly(iso)
  return date !== null && dayDiff(date, today) < 0
}

/** Chip text: relative words for yesterday/today/tomorrow, otherwise a short localized date. */
export function formatDateMentionLabel(iso: string, locale: string | undefined, today: Date = new Date()): string {
  const date = parseDateOnly(iso)
  if (!date) return iso
  const diff = dayDiff(date, today)
  if (diff >= -1 && diff <= 1) {
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(diff, 'day')
  }
  return date.toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}),
  })
}

// shortcut: day-first only (15.11 / 15/11), no month-first locales; add a locale switch if US users ask.
function parseTypedDate(query: string, today: Date): string | null {
  let year: number
  let month: number
  let day: number

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(query)
  const dayFirst = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}|\d{2}))?$/.exec(query)
  if (iso) {
    year = Number(iso[1])
    month = Number(iso[2])
    day = Number(iso[3])
  } else if (dayFirst) {
    day = Number(dayFirst[1])
    month = Number(dayFirst[2])
    const rawYear = dayFirst[3]
    year = rawYear === undefined ? today.getFullYear() : rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear)
  } else {
    return null
  }

  const candidate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  return parseDateOnly(candidate) ? candidate : null
}

const QUICK_PICKS: { offset: number; words: string[] }[] = [
  { offset: 0, words: ['today'] },
  { offset: 1, words: ['tomorrow'] },
  { offset: -1, words: ['yesterday'] },
  { offset: 7, words: ['week', 'nextweek'] },
]

export function dateMentionSuggestions(query: string, locale: string | undefined, today: Date = new Date()): DateMentionSuggestion[] {
  const q = query.trim().toLowerCase()
  const result: DateMentionSuggestion[] = []
  const seen = new Set<string>()
  const push = (iso: string) => {
    if (seen.has(iso)) return
    seen.add(iso)
    result.push({ iso, label: formatDateMentionLabel(iso, locale, today) })
  }

  const typed = q ? parseTypedDate(q, today) : null
  if (typed) push(typed)

  for (const pick of QUICK_PICKS) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + pick.offset)
    const iso = formatDateOnly(date)
    const label = formatDateMentionLabel(iso, locale, today).toLowerCase()
    if (!q || label.startsWith(q) || pick.words.some(word => word.startsWith(q))) push(iso)
  }

  return result
}
