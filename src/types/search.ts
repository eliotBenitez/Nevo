import type { SettingsSectionId } from './workspace'
import type { NoteCustomPropertyType } from './note'

export interface WorkspacePropertyFacet {
  key: string
  propType: NoteCustomPropertyType
  values: string[]
  count: number
}

export interface PropertySearchFilter {
  key: string
  value: string
}

export interface PropertySearchMatch {
  noteId: string
  title: string
  icon: string
  folderPath: string
  matchedPairs: string[]
}

export interface WorkspaceNoteSearchItem {
  type: 'note'
  id: string
  title: string
  pathLabel: string
}

export interface WorkspaceFolderSearchItem {
  type: 'folder'
  id: string
  title: string
  pathLabel: string
}

export type WorkspaceEntitySearchItem = WorkspaceNoteSearchItem | WorkspaceFolderSearchItem

export interface WorkspaceBlockSearchItem {
  type: 'block'
  id: string
  noteId: string
  noteTitle: string
  folderId: string | null
  blockIndex: number
  snippet: string
  blockText: string
}

export interface WorkspacePdfSearchItem {
  type: 'pdf'
  id: string
  assetSrc: string
  filename: string
  pageNumber: number
  noteId: string
  noteTitle: string
  snippet: string
  matchText: string
}

export interface WorkspaceSettingSearchItem {
  type: 'setting'
  id: string
  title: string
  description: string
  value: string
  section: SettingsSectionId
  sectionLabel: string
}

export type TitleBarSearchResult =
  | WorkspaceEntitySearchItem
  | WorkspaceBlockSearchItem
  | WorkspacePdfSearchItem
  | WorkspaceSettingSearchItem

export interface WorkspaceBlockNavigationTarget {
  noteId: string
  blockIndex: number
  query: string
  snippet?: string
}
