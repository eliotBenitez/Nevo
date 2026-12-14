// Human-readable one-line summary of a query_block's filters/sorts. Used by the
// static export placeholder (markdown/html/typst/docx never run a live query)
// and by the node view's header while results are loading.

import type { QueryBlockData } from '@nevo/editor/schema/queryBlockData'

export function formatTagOrPair(
  raw: string,
  resolveNoteTitle?: (noteId: string) => string | undefined,
): string {
  if (!resolveNoteTitle) return raw
  const sepIdx = raw.indexOf(':')
  if (sepIdx === -1) return raw
  const key = raw.slice(0, sepIdx).trim()
  const val = raw.slice(sepIdx + 1).trim()
  if (!key || !val) return raw
  const title = resolveNoteTitle(val)
  return title ? `${key}: ${title}` : raw
}

export function summarizeQueryBlockFilters(
  data: QueryBlockData,
  resolveNoteTitle?: (noteId: string) => string | undefined,
): string {
  const { filters } = data
  const parts: string[] = []

  if (filters.tagsAny.length > 0) {
    parts.push(`tags: ${filters.tagsAny.map(tag => formatTagOrPair(tag, resolveNoteTitle)).join(', ')}`)
  }
  if (filters.tagsAll.length > 0) {
    parts.push(`all tags: ${filters.tagsAll.map(tag => formatTagOrPair(tag, resolveNoteTitle)).join(', ')}`)
  }
  if (filters.status) parts.push(`status: ${filters.status}`)
  if (filters.noteType) parts.push(`type: ${filters.noteType}`)
  if (filters.dateFrom || filters.dateTo) {
    parts.push(`date: ${filters.dateFrom ?? '…'} – ${filters.dateTo ?? '…'}`)
  }
  if (filters.folderPathPrefix) {
    parts.push(`folder: ${filters.folderPathPrefix}${filters.includeSubtree ? ' (+subfolders)' : ''}`)
  }
  for (const rule of filters.propertyFilters ?? []) {
    const key = rule.key.trim()
    if (!key) continue
    const val = (resolveNoteTitle && rule.value ? resolveNoteTitle(rule.value.trim()) : undefined) ?? rule.value
    if (rule.op === 'is_true') parts.push(`${key}: true`)
    else if (rule.op === 'is_false') parts.push(`${key}: false`)
    else if (rule.op === 'gt') parts.push(`${key} > ${val}`)
    else if (rule.op === 'lt') parts.push(`${key} < ${val}`)
    else if (rule.op === 'contains') parts.push(`${key} ~ ${val}`)
    else parts.push(`${key}: ${val}`)
  }

  return parts.length > 0 ? parts.join(', ') : 'all notes'
}
