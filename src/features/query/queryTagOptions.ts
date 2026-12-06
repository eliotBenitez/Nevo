import type { SidebarNotePreview } from '../../types/note'

/**
 * Lists every unique trimmed tag across workspace note previews, sorted
 * alphabetically. Exact casing is preserved to match note_index (`WHERE tag = ?`).
 */
export function collectQueryTags(previews: readonly Pick<SidebarNotePreview, 'tags'>[]): string[] {
  const tags = new Set<string>()
  for (const preview of previews) {
    for (const raw of preview.tags) {
      const tag = raw.trim()
      if (tag) tags.add(tag)
    }
  }
  return Array.from(tags).sort((a, b) => a.localeCompare(b))
}
