// LocalBackend: filesystem-backed workspace via the existing Tauri commands.
// This is a thin pass-through — behavior is identical to calling the commands
// directly with workspaceStore.activePath.

import { workspaceCommands, noteCommands, folderCommands, templateCommands, kanbanCommands, graphCommands, noteQueryCommands } from '../../tauri/commands'
import { createNotebook as createNotebookCommand } from '../../tauri/notebook'
import { primeNotebookSave, saveNotebookNote } from '../../tauri/notebookSave'
import { pdfCommands } from '../../tauri/pdf'
import type { KanbanBoard, KanbanCard, KanbanPropertyDef } from '../../types/kanban'
import type {
  PropertySearchFilter,
  PropertySearchMatch,
  WorkspaceBlockSearchItem,
  WorkspacePdfSearchItem,
  WorkspacePropertyFacet,
} from '../../types/search'
import type { BacklinkRef, GraphEdge } from '../../types/graph'
import type { NoteQueryRequest, NoteRow } from '@nevo/editor/types/noteQuery'
import type { KanbanBoardUpdate, KanbanCardUpdate } from './types'
import type {
  WorkspaceManifest, WorkspaceSettings, WorkspaceDiagnostics, WorkspaceCleanupReport, PluginManifest, MarketplaceCatalog,
} from '../../types/workspace'
import type { FolderMeta, NoteDocument, NoteSnapshotMeta, ImportedImageAsset, RestoreNoteSnapshotResult, SidebarNotePreview } from '../../types/note'
import type { TemplateDocument, TemplateFieldValues } from '../../types/template'
import type { NotebookPaperKind } from '../notebook/types'
import type { DatabaseRepository } from '../../features/database/databaseRepository'
import { TauriDatabaseRepository } from '../../features/database/databaseRepository'
import type { WorkspaceBackend, WorkspaceHandle } from './types'

export class LocalBackend implements WorkspaceBackend {
  readonly handle: WorkspaceHandle
  private readonly path: string
  private readonly databases: DatabaseRepository

  constructor(path: string) {
    this.path = path
    this.handle = { kind: 'local', path }
    this.databases = new TauriDatabaseRepository(path)
  }

  databaseRepository(): DatabaseRepository {
    return this.databases
  }

  open(): Promise<WorkspaceManifest> {
    return workspaceCommands.openWorkspace(this.path)
  }
  // Local writes go through awaited Tauri IPC calls already, so by the time
  // any of them resolves the data is on disk.
  flushDurability(): Promise<void> {
    return Promise.resolve()
  }
  saveManifest(manifest: WorkspaceManifest): Promise<void> {
    return workspaceCommands.saveManifest(this.path, manifest)
  }
  loadSettings(): Promise<WorkspaceSettings> {
    return workspaceCommands.loadSettings(this.path)
  }
  saveSettings(settings: WorkspaceSettings): Promise<void> {
    return workspaceCommands.saveSettings(this.path, settings)
  }
  loadCustomCss(): Promise<string> {
    return workspaceCommands.loadCustomCss(this.path)
  }
  saveCustomCss(css: string): Promise<void> {
    return workspaceCommands.saveCustomCss(this.path, css)
  }
  listPlugins(): Promise<PluginManifest[]> {
    return workspaceCommands.listPlugins(this.path)
  }
  setPluginEnabled(pluginId: string, enabled: boolean): Promise<void> {
    return workspaceCommands.setPluginEnabled(this.path, pluginId, enabled)
  }
  marketplaceListPlugins(forceRefresh?: boolean): Promise<MarketplaceCatalog> {
    return workspaceCommands.marketplaceListPlugins(this.path, forceRefresh)
  }
  marketplaceInstallPlugin(pluginId: string, permissionFingerprint: string, version?: string): Promise<PluginManifest> {
    return workspaceCommands.marketplaceInstallPlugin(this.path, pluginId, permissionFingerprint, version)
  }
  marketplaceUpdatePlugin(pluginId: string, permissionFingerprint: string): Promise<PluginManifest> {
    return workspaceCommands.marketplaceUpdatePlugin(this.path, pluginId, permissionFingerprint)
  }
  marketplaceRemovePlugin(pluginId: string): Promise<void> {
    return workspaceCommands.marketplaceRemovePlugin(this.path, pluginId)
  }
  marketplaceRefreshCache(): Promise<MarketplaceCatalog> {
    return workspaceCommands.marketplaceRefreshCache(this.path)
  }
  getDiagnostics(): Promise<WorkspaceDiagnostics> {
    return workspaceCommands.getWorkspaceDiagnostics(this.path)
  }
  pruneSnapshots(keepPerNote: number): Promise<WorkspaceCleanupReport> {
    return workspaceCommands.pruneWorkspaceSnapshots(this.path, keepPerNote)
  }
  cleanupOrphanedAssets(): Promise<WorkspaceCleanupReport> {
    return workspaceCommands.cleanupOrphanedAssets(this.path)
  }

  createFolder(parentId: string | null, title: string, icon: string): Promise<FolderMeta> {
    return folderCommands.createFolder(this.path, parentId, title, icon)
  }
  renameFolder(folderId: string, title: string): Promise<void> {
    return folderCommands.renameFolder(this.path, folderId, title)
  }
  deleteFolder(folderId: string, recursive: boolean): Promise<void> {
    return folderCommands.deleteFolder(this.path, folderId, recursive)
  }
  moveFolder(folderId: string, targetParentId: string | null): Promise<void> {
    return folderCommands.moveFolder(this.path, folderId, targetParentId)
  }

  createNote(folderId: string | null, title: string, icon: string): Promise<NoteDocument> {
    return noteCommands.createNote(this.path, folderId, title, icon)
  }
  createNotebook(folderId: string | null, title: string, icon: string, paper: NotebookPaperKind): Promise<NoteDocument> {
    return createNotebookCommand({ workspacePath: this.path, folderId, title, icon, paper })
  }
  createNoteFromTemplate(
    templateId: string, folderId: string | null, title: string, icon: string, fieldValues: TemplateFieldValues,
  ): Promise<NoteDocument> {
    return templateCommands.createNote(this.path, templateId, folderId, title, icon, fieldValues)
  }

  listTemplates(): Promise<TemplateDocument[]> {
    return templateCommands.listTemplates(this.path)
  }
  getTemplate(templateId: string): Promise<TemplateDocument> {
    return templateCommands.getTemplate(this.path, templateId)
  }
  createTemplate(template: TemplateDocument): Promise<TemplateDocument> {
    return templateCommands.createTemplate(this.path, template)
  }
  updateTemplate(templateId: string, template: TemplateDocument): Promise<TemplateDocument> {
    return templateCommands.updateTemplate(this.path, templateId, template)
  }
  deleteTemplate(templateId: string): Promise<void> {
    return templateCommands.deleteTemplate(this.path, templateId)
  }
  async loadNote(noteId: string): Promise<NoteDocument> {
    const note = await noteCommands.loadNote(this.path, noteId)
    primeNotebookSave(this.path, note)
    return note
  }
  /** A local note is stored whole, so this is just loadNote. */
  loadNoteWithContent(noteId: string): Promise<NoteDocument> {
    return noteCommands.loadNote(this.path, noteId)
  }
  saveNote(note: NoteDocument): Promise<void> {
    return note.documentKind === 'notebook'
      ? saveNotebookNote(this.path, note)
      : noteCommands.saveNote(this.path, note)
  }
  deleteNote(noteId: string): Promise<void> {
    return noteCommands.deleteNote(this.path, noteId)
  }
  moveNote(noteId: string, targetFolderId: string | null): Promise<void> {
    return noteCommands.moveNote(this.path, noteId, targetFolderId)
  }
  listSidebarNotePreviews(): Promise<SidebarNotePreview[]> {
    return noteCommands.listSidebarNotePreviews(this.path)
  }

  importImageAsset(fileName: string, bytes: Uint8Array): Promise<ImportedImageAsset> {
    return noteCommands.importImageAsset(this.path, fileName, bytes)
  }
  importImageFromUrl(url: string): Promise<ImportedImageAsset> {
    return noteCommands.importAssetFromUrl(this.path, url)
  }
  deleteUnreferencedAsset(assetSrc: string): Promise<boolean> {
    return noteCommands.deleteUnreferencedAsset(this.path, assetSrc)
  }
  saveDrawAsset(drawId: string, bytes: Uint8Array): Promise<string> {
    return noteCommands.saveDrawAsset(this.path, drawId, bytes)
  }
  readDrawAsset(src: string): Promise<number[]> {
    return noteCommands.readDrawAsset(this.path, src)
  }
  readLatestDrawAsset(drawId: string): Promise<number[]> {
    return noteCommands.readLatestDrawAsset(this.path, drawId)
  }

  listAllNoteSnapshots(): Promise<Array<{ noteId: string; snapshots: NoteSnapshotMeta[] }>> {
    return noteCommands.listAllNoteSnapshots(this.path)
  }
  loadNoteSnapshot(noteId: string, snapshotId: string): Promise<NoteDocument> {
    return noteCommands.loadNoteSnapshot(this.path, noteId, snapshotId)
  }
  listNoteSnapshots(noteId: string): Promise<NoteSnapshotMeta[]> {
    return noteCommands.listNoteSnapshots(this.path, noteId)
  }
  /**
   * Restores `note.json` (content + canvas) from a prior snapshot. `note.json`
   * is a note's sole source of truth, so the backend just commits the
   * snapshot's saved fields back into it — there is no separate Y.Doc state
   * to rebuild or restore alongside it.
   */
  restoreNoteSnapshot(noteId: string, snapshotId: string): Promise<RestoreNoteSnapshotResult> {
    return noteCommands.restoreNoteSnapshot(this.path, noteId, snapshotId)
  }

  restoreFromTrash(itemId: string): Promise<void> {
    return noteCommands.restoreFromTrash(this.path, itemId)
  }
  permanentlyDeleteFromTrash(itemId: string): Promise<void> {
    return noteCommands.permanentlyDeleteFromTrash(this.path, itemId)
  }
  emptyTrash(): Promise<void> {
    return noteCommands.emptyTrash(this.path)
  }

  kanbanListBoards(): Promise<KanbanBoard[]> {
    return kanbanCommands.listBoards(this.path)
  }
  kanbanCreateBoard(title: string, icon: string, folderId: string | null): Promise<KanbanBoard> {
    return kanbanCommands.createBoard(this.path, title, icon, folderId)
  }
  kanbanUpdateBoard(boardId: string, updates: KanbanBoardUpdate): Promise<KanbanBoard> {
    return kanbanCommands.updateBoard(this.path, boardId, updates)
  }
  kanbanDeleteBoard(boardId: string): Promise<void> {
    return kanbanCommands.deleteBoard(this.path, boardId)
  }
  kanbanSaveSchema(boardId: string, propertyDefinitions: KanbanPropertyDef[], columnRemap?: Record<string, string>): Promise<KanbanBoard> {
    return kanbanCommands.saveSchema(this.path, boardId, propertyDefinitions, columnRemap)
  }
  kanbanListCards(boardId: string): Promise<KanbanCard[]> {
    return kanbanCommands.listCards(this.path, boardId)
  }
  kanbanCreateCard(boardId: string, title: string, columnValue: string, statusPropertyId: string, columnOrder: number): Promise<KanbanCard> {
    return kanbanCommands.createCard(this.path, boardId, title, columnValue, statusPropertyId, columnOrder)
  }
  kanbanUpdateCard(boardId: string, cardId: string, updates: KanbanCardUpdate): Promise<KanbanCard> {
    return kanbanCommands.updateCard(this.path, boardId, cardId, updates)
  }
  kanbanMoveCard(boardId: string, cardId: string, toColumnOptionId: string, targetIndex: number): Promise<KanbanCard[]> {
    return kanbanCommands.moveCard(this.path, boardId, cardId, toColumnOptionId, targetIndex)
  }
  kanbanDeleteCard(boardId: string, cardId: string): Promise<void> {
    return kanbanCommands.deleteCard(this.path, boardId, cardId)
  }

  searchWorkspaceBlocks(query: string): Promise<WorkspaceBlockSearchItem[]> {
    return noteCommands.searchWorkspaceBlocks(this.path, query)
  }
  searchWorkspacePdfs(query: string): Promise<Omit<WorkspacePdfSearchItem, 'type'>[]> {
    return pdfCommands.searchWorkspacePdfs(this.path, query)
  }

  graphGetBacklinks(noteId: string): Promise<BacklinkRef[]> {
    return graphCommands.getBacklinks(this.path, noteId)
  }
  graphGetOutlinks(noteId: string): Promise<GraphEdge[]> {
    return graphCommands.getOutlinks(this.path, noteId)
  }
  graphGetAllEdges(): Promise<GraphEdge[]> {
    return graphCommands.getAllEdges(this.path)
  }

  queryNotes(request: NoteQueryRequest): Promise<NoteRow[]> {
    return noteQueryCommands.queryNotes(this.path, request)
  }

  listWorkspacePropertyFacets(): Promise<WorkspacePropertyFacet[]> {
    return noteQueryCommands.listWorkspacePropertyFacets(this.path)
  }

  searchNotesByProperties(filters: PropertySearchFilter[], limit?: number): Promise<PropertySearchMatch[]> {
    return noteQueryCommands.searchNotesByProperties(this.path, filters, limit)
  }
}
