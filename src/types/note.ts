import type { CanvasSnapshotV1 } from '../core/canvas'
import type { NotebookSnapshotV1 } from '../core/notebook/types'
import type { EditionSnapshotV1 } from '../core/edition/types'
import type { NotePageLayout } from '../core/pageLayout/types'

import type { BlockNode } from '@nevo/editor/types/content'
import type { NoteType, NoteStatus } from '@nevo/editor/types/noteQuery'

export type { BlockNode, NoteType, NoteStatus }

export interface NoteProperties {
  [key: string]: unknown
  type: NoteType | null
  tags: string[]
  date: string | null
  status: NoteStatus | null
}

export interface NoteDocument {
  [key: string]: unknown
  id: string
  title: string
  icon: string
  cover?: string
  folderId: string | null
  createdAt: string
  updatedAt: string
  properties?: NoteProperties
  content: BlockNode
  /** A note's canvas source of truth, persisted here in `note.json`. */
  canvas?: CanvasSnapshotV1
  /** Present when the note stores versioned handwritten notebook pages or an edition. */
  documentKind?: 'document' | 'notebook' | 'edition'
  /** Notebook content is separate from ProseMirror `content` and canvas state. */
  notebook?: NotebookSnapshotV1
  /** Edition composition is separate from ProseMirror `content` and canvas state. */
  edition?: EditionSnapshotV1
  /** Optional A4 page-layout mode configuration for ordinary document notes. */
  pageLayout?: NotePageLayout
}

export interface NoteMeta {
  id: string
  title: string
  icon: string
  folderId: string | null
  updatedAt: string
}

export interface SidebarNotePreview {
  noteId: string
  title: string
  icon: string
  folderPath: string
  updatedAt: string
  tags: string[]
  previewText: string
  /** Present for handwritten notebooks or editions (`list_sidebar_note_previews`). */
  documentKind?: 'notebook' | 'edition'
  /** Page count of a notebook, which has no text to preview. */
  notebookPageCount?: number
}

export interface NoteSnapshotMeta {
  id: string
  noteId: string
  createdAt: string
  updatedAt: string
}

export type RestoreWarning = 'manifestPending' | 'pruneFailed'

export interface RestoreNoteSnapshotResult {
  note: NoteDocument
  recoverySnapshotId: string
  warnings: RestoreWarning[]
}

export interface NoteSnapshotsEntry {
  noteId: string
  snapshots: NoteSnapshotMeta[]
}

export interface ImportedImageAsset {
  src: string
  hash: string
  deduplicated: boolean
  bytes: number
}

export interface PickedImportedAsset extends ImportedImageAsset {
  fileName: string
}

/** A markdown note discovered while walking an Obsidian vault (Phase 1 import). */
export interface VaultNote {
  relativePath: string
  content: string
}

/** An attachment discovered in the vault. Bytes are fetched lazily via `importVaultAsset`. */
export interface VaultAsset {
  relativePath: string
  size: number
}

/** A vault file that could not be read into the manifest (oversized note, read error, etc). */
export interface VaultSkipped {
  relativePath: string
  reason: string
}

export interface VaultManifest {
  rootName: string
  notes: VaultNote[]
  assets: VaultAsset[]
  skipped: VaultSkipped[]
}

export interface FolderMeta {
  id: string
  title: string
  icon: string
  parentId: string | null
  order: number
  children: FolderMeta[]
  notes: NoteMeta[]
}

export type TreeNode =
  | { kind: 'folder'; meta: FolderMeta }
  | { kind: 'note'; meta: NoteMeta }
