import type { FolderMeta } from '../../types/note'
import type { TitleBarSearchResult, WorkspaceEntitySearchItem } from '../../types/search'
import type { WorkspaceManifest } from '../../types/workspace'

export interface SearchResultGroup {
  id: 'entities' | 'blocks' | 'pdfs' | 'settings'
  title: string
  items: TitleBarSearchResult[]
}

export interface SearchGroupLimits {
  entities: number
  blocks: number
  pdfs: number
  settings: number
}

const DEFAULT_LIMITS: SearchGroupLimits = {
  entities: 6,
  blocks: 8,
  pdfs: 6,
  settings: 4,
}

function normalizeSearchText(value: string): string {
  return value.trim().toLowerCase()
}

function scoreOrderedFuzzy(query: string, text: string): number | null {
  let queryIndex = 0
  let firstMatchIndex = -1
  let lastMatchIndex = -1

  for (let textIndex = 0; textIndex < text.length && queryIndex < query.length; textIndex += 1) {
    if (text[textIndex] !== query[queryIndex]) continue
    if (firstMatchIndex === -1) firstMatchIndex = textIndex
    lastMatchIndex = textIndex
    queryIndex += 1
  }

  if (queryIndex !== query.length || firstMatchIndex === -1 || lastMatchIndex === -1) return null

  const span = Math.max(1, lastMatchIndex - firstMatchIndex + 1)
  const densityPenalty = span - query.length
  return 1_000 - firstMatchIndex * 6 - densityPenalty * 8
}

// `normalizedQuery` is expected to already be trimmed + lowercased by the
// caller so it isn't re-normalized for every text on every keystroke.
function scoreSearchText(normalizedQuery: string, text: string): number | null {
  const normalizedText = normalizeSearchText(text)

  if (!normalizedQuery || !normalizedText) return null

  if (normalizedText.startsWith(normalizedQuery)) {
    return 3_000 - normalizedText.length
  }

  const substringIndex = normalizedText.indexOf(normalizedQuery)
  if (substringIndex !== -1) {
    return 2_000 - substringIndex * 8 - normalizedText.length
  }

  return scoreOrderedFuzzy(normalizedQuery, normalizedText)
}

function scoreResult(normalizedQuery: string, result: TitleBarSearchResult): number | null {
  if (result.type === 'note' || result.type === 'folder') {
    return scoreSearchText(normalizedQuery, result.title)
  }

  if (result.type === 'block') {
    const blockScore = scoreSearchText(normalizedQuery, result.blockText)
    const titleScore = scoreSearchText(normalizedQuery, result.noteTitle)
    if (blockScore === null && titleScore === null) return null
    return Math.max(blockScore ?? 0, (titleScore ?? 0) - 150)
  }

  if (result.type === 'pdf') {
    const snippetScore = scoreSearchText(normalizedQuery, result.matchText || result.snippet)
    const filenameScore = scoreSearchText(normalizedQuery, result.filename)
    if (snippetScore === null && filenameScore === null) return null
    return Math.max(snippetScore ?? 0, (filenameScore ?? 0) - 100)
  }

  const titleScore = scoreSearchText(normalizedQuery, result.title)
  const descriptionScore = scoreSearchText(normalizedQuery, result.description)
  const valueScore = scoreSearchText(normalizedQuery, result.value)
  const sectionScore = scoreSearchText(normalizedQuery, result.sectionLabel)

  const candidates = [titleScore, descriptionScore, valueScore, sectionScore]
    .filter((score): score is number => score !== null)

  if (candidates.length === 0) return null
  return Math.max(...candidates)
}

function resultLabel(result: TitleBarSearchResult): string {
  if (result.type === 'block') return result.blockText
  if (result.type === 'pdf') return `${result.filename}:${result.pageNumber}`
  return result.title
}

export function rankTitleBarResults(query: string, results: TitleBarSearchResult[]): TitleBarSearchResult[] {
  const normalizedQuery = normalizeSearchText(query)
  if (!normalizedQuery) return []

  // Decorate-sort-undecorate: score each result exactly once instead of
  // recomputing scoreResult twice per comparison inside the sort (which made
  // ranking O(N·log N) score evaluations on every keystroke over all notes,
  // blocks and settings).
  const scored: { result: TitleBarSearchResult; score: number }[] = []
  for (const result of results) {
    const score = scoreResult(normalizedQuery, result)
    if (score !== null) scored.push({ result, score })
  }

  scored.sort((left, right) => {
    if (left.score !== right.score) return right.score - left.score
    return resultLabel(left.result).localeCompare(resultLabel(right.result))
  })

  return scored.map(entry => entry.result)
}

export function groupVisibleTitleBarResults(
  query: string,
  results: TitleBarSearchResult[],
  limits: SearchGroupLimits = DEFAULT_LIMITS,
): SearchResultGroup[] {
  const ranked = rankTitleBarResults(query, results)

  const entities = ranked
    .filter(result => result.type === 'note' || result.type === 'folder')
    .slice(0, limits.entities)
  const blocks = ranked
    .filter(result => result.type === 'block')
    .slice(0, limits.blocks)
  const pdfs = ranked
    .filter(result => result.type === 'pdf')
    .slice(0, limits.pdfs)
  const settings = ranked
    .filter(result => result.type === 'setting')
    .slice(0, limits.settings)

  const groups: SearchResultGroup[] = []
  if (entities.length) groups.push({ id: 'entities', title: 'Notes & Folders', items: entities })
  if (blocks.length) groups.push({ id: 'blocks', title: 'Blocks', items: blocks })
  if (pdfs.length) groups.push({ id: 'pdfs', title: 'PDFs', items: pdfs })
  if (settings.length) groups.push({ id: 'settings', title: 'Settings', items: settings })
  return groups
}

function collectFolderItems(folder: FolderMeta, parentPath: string, items: WorkspaceEntitySearchItem[]) {
  items.push({
    type: 'folder',
    id: folder.id,
    title: folder.title,
    pathLabel: parentPath,
  })

  const nextPath = parentPath ? `${parentPath} / ${folder.title}` : folder.title

  for (const note of folder.notes) {
    items.push({
      type: 'note',
      id: note.id,
      title: note.title,
      pathLabel: nextPath,
    })
  }

  for (const child of folder.children) {
    collectFolderItems(child, nextPath, items)
  }
}

export function collectWorkspaceEntitySearchItems(manifest: WorkspaceManifest | null): WorkspaceEntitySearchItem[] {
  if (!manifest) return []

  const items: WorkspaceEntitySearchItem[] = []

  // Index root entries so walking rootOrder is O(1) per id instead of re-scanning
  // the root note/folder arrays for every entry (was O(rootOrder × roots)).
  const rootNotes = new Map(manifest.rootNotes.map(note => [note.id, note]))
  const rootFolders = new Map(manifest.tree.map(folder => [folder.id, folder]))

  for (const id of manifest.rootOrder) {
    const rootNote = rootNotes.get(id)
    if (rootNote) {
      items.push({
        type: 'note',
        id: rootNote.id,
        title: rootNote.title,
        pathLabel: '',
      })
      continue
    }

    const rootFolder = rootFolders.get(id)
    if (rootFolder) {
      collectFolderItems(rootFolder, '', items)
    }
  }

  return items
}
