import type { PropertySearchFilter } from '../../types/search'

export interface ParsedPropertySearchQuery {
  filters: PropertySearchFilter[]
  freeText: string
}

// Matches `key:value` or `key:"quoted value"` (supports Unicode/Cyrillic keys
// starting with a letter or underscore, hyphens, underscores), while ignoring
// URL schemes (`https://...`), time strings (`12:30`), Windows paths (`C:\foo`),
// and unclosed quotes.
const PROPERTY_TOKEN_RE = /(?:^|\s)([\p{L}_][\p{L}\p{N}_-]*):(?!"?\/\/|\\)(?:"([^"]+)"|([^\s"][^\s]*))/gu

export function parsePropertySearchQuery(rawQuery: string): ParsedPropertySearchQuery {
  const filters: PropertySearchFilter[] = []
  const consumedRanges: Array<[number, number]> = []

  for (const match of rawQuery.matchAll(PROPERTY_TOKEN_RE)) {
    const full = match[0]
    const key = (match[1] ?? '').trim()
    const value = (match[2] ?? match[3] ?? '').trim()
    if (!key || !value) continue

    const start = match.index ?? 0
    const leadingSpace = /^\s/.test(full) ? 1 : 0
    consumedRanges.push([start + leadingSpace, start + full.length])
    filters.push({ key, value })
  }

  if (consumedRanges.length === 0) {
    return { filters: [], freeText: rawQuery.trim() }
  }

  let free = ''
  let cursor = 0
  for (const [start, end] of consumedRanges) {
    free += rawQuery.slice(cursor, start)
    cursor = end
  }
  free += rawQuery.slice(cursor)

  return {
    filters,
    freeText: free.replace(/\s+/g, ' ').trim(),
  }
}
