use chrono::Utc;
use dashmap::DashMap;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use uuid::Uuid;

use super::note::note_error_context;
use super::note_index;
use super::path_utils::{normalize_workspace_path, write_atomic};
use super::workspace::{FolderMeta, NoteMeta, WorkspaceManifest};

static MANIFEST_LOCKS: OnceLock<DashMap<String, Arc<Mutex<()>>>> = OnceLock::new();

pub fn manifest_lock(workspace_path: &str) -> Arc<Mutex<()>> {
    MANIFEST_LOCKS
        .get_or_init(DashMap::new)
        .entry(workspace_path.to_string())
        .or_insert_with(|| Arc::new(Mutex::new(())))
        .clone()
}

pub fn load_manifest(workspace_path: &str) -> Result<WorkspaceManifest, String> {
    let path = Path::new(workspace_path).join(".nevo/workspace.json");
    let content = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&content).map_err(|e| e.to_string())
}

/// Every active note id: `rootNotes` plus every folder's notes recursively.
/// `trash` is excluded.
pub(crate) fn manifest_note_ids(manifest: &WorkspaceManifest) -> Vec<String> {
    fn walk(folders: &[FolderMeta], ids: &mut Vec<String>) {
        for folder in folders {
            ids.extend(folder.notes.iter().map(|note| note.id.clone()));
            walk(&folder.children, ids);
        }
    }
    let mut ids: Vec<String> = manifest.root_notes.iter().map(|n| n.id.clone()).collect();
    walk(&manifest.tree, &mut ids);
    ids
}

pub fn save_manifest(workspace_path: &str, manifest: &WorkspaceManifest) -> Result<(), String> {
    let path = Path::new(workspace_path).join(".nevo/workspace.json");
    let content = serde_json::to_string_pretty(manifest).map_err(|e| e.to_string())?;
    write_atomic(&path, content.as_bytes()).map_err(|e| e.to_string())
}

fn insert_folder(
    tree: &mut Vec<FolderMeta>,
    parent_id: &Option<String>,
    folder: &mut Option<FolderMeta>,
) -> bool {
    let pid = match parent_id {
        None => {
            if let Some(f) = folder.take() {
                tree.push(f);
            }
            return true;
        }
        Some(p) => p,
    };
    for node in tree.iter_mut() {
        if node.id == *pid {
            if let Some(f) = folder.take() {
                node.children.push(f);
            }
            return true;
        }
        if insert_folder(&mut node.children, parent_id, folder) {
            return true;
        }
    }
    false
}

fn rename_in_tree(tree: &mut [FolderMeta], folder_id: &str, title: &str) -> bool {
    for node in tree.iter_mut() {
        if node.id == folder_id {
            node.title = title.to_string();
            return true;
        }
        if rename_in_tree(&mut node.children, folder_id, title) {
            return true;
        }
    }
    false
}

fn remove_from_tree(tree: &mut Vec<FolderMeta>, folder_id: &str) -> Option<FolderMeta> {
    if let Some(pos) = tree.iter().position(|f| f.id == folder_id) {
        return Some(tree.remove(pos));
    }
    for node in tree.iter_mut() {
        if let Some(removed) = remove_from_tree(&mut node.children, folder_id) {
            return Some(removed);
        }
    }
    None
}

/// Finds a folder in the tree without removing it, so callers can inspect it
/// (e.g. check emptiness) before deciding whether a removal is safe.
fn find_in_tree<'a>(tree: &'a [FolderMeta], folder_id: &str) -> Option<&'a FolderMeta> {
    for node in tree {
        if node.id == folder_id {
            return Some(node);
        }
        if let Some(found) = find_in_tree(&node.children, folder_id) {
            return Some(found);
        }
    }
    None
}

/// A folder is empty only if it has no notes of its own and no child folders
/// at all (an empty child folder still counts as non-empty content here,
/// since deleting it non-recursively would silently orphan that child folder's
/// own manifest entry).
fn folder_is_empty(folder: &FolderMeta) -> bool {
    folder.notes.is_empty() && folder.children.is_empty()
}

#[tauri::command]
pub async fn create_folder(
    workspace_path: String,
    parent_id: Option<String>,
    title: String,
    icon: String,
) -> Result<FolderMeta, String> {
    tauri::async_runtime::spawn_blocking(move || {
        create_folder_sync(workspace_path, parent_id, title, icon)
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) fn create_folder_sync(
    workspace_path: String,
    parent_id: Option<String>,
    title: String,
    icon: String,
) -> Result<FolderMeta, String> {
    let workspace_path = normalize_workspace_path(&workspace_path)?;
    let workspace_path = workspace_path.to_string_lossy().into_owned();
    let manifest_lock = manifest_lock(&workspace_path);
    let _manifest_guard = manifest_lock.lock().map_err(|error| error.to_string())?;
    let mut manifest = load_manifest(&workspace_path)?;
    let order = manifest.tree.len() as i32;
    let folder = FolderMeta {
        id: Uuid::new_v4().to_string(),
        title,
        icon,
        parent_id: parent_id.clone(),
        order,
        children: vec![],
        notes: vec![],
        extra: Default::default(),
    };
    let folder_id = folder.id.clone();
    let mut pending = Some(folder.clone());
    if !insert_folder(&mut manifest.tree, &parent_id, &mut pending) {
        return Err("Parent folder not found".to_string());
    }
    if parent_id.is_none() {
        manifest.root_order.push(folder_id);
    }
    save_manifest(&workspace_path, &manifest)?;
    Ok(folder)
}

#[tauri::command]
pub async fn rename_folder(
    workspace_path: String,
    folder_id: String,
    title: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        rename_folder_sync(workspace_path, folder_id, title)
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) fn rename_folder_sync(
    workspace_path: String,
    folder_id: String,
    title: String,
) -> Result<(), String> {
    let workspace_path = normalize_workspace_path(&workspace_path)?;
    let workspace_path = workspace_path.to_string_lossy().into_owned();
    let manifest_lock = manifest_lock(&workspace_path);
    let _manifest_guard = manifest_lock.lock().map_err(|error| error.to_string())?;
    let mut manifest = load_manifest(&workspace_path)?;
    rename_in_tree(&mut manifest.tree, &folder_id, &title);
    save_manifest(&workspace_path, &manifest)?;
    let tree = manifest.tree;
    drop(_manifest_guard);
    if let Err(error) =
        crate::commands::note_index::index::update_folder_paths(&workspace_path, &tree)
    {
        let _ = crate::logging::logger().warn(
            "tauri.folder",
            "rename_folder",
            "Failed to update indexed folder paths after folder rename",
            true,
            note_error_context(&workspace_path, "note_index", error)
                .with_payload(serde_json::json!({ "folderId": folder_id })),
        );
    }
    Ok(())
}

#[tauri::command]
pub async fn move_folder(
    workspace_path: String,
    folder_id: String,
    target_parent_id: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        move_folder_sync(workspace_path, folder_id, target_parent_id)
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) fn move_folder_sync(
    workspace_path: String,
    folder_id: String,
    target_parent_id: Option<String>,
) -> Result<(), String> {
    let workspace_path = normalize_workspace_path(&workspace_path)?;
    let workspace_path = workspace_path.to_string_lossy().into_owned();
    let manifest_lock = manifest_lock(&workspace_path);
    let _manifest_guard = manifest_lock.lock().map_err(|error| error.to_string())?;
    let mut manifest = load_manifest(&workspace_path)?;

    {
        let source = find_in_tree(&manifest.tree, &folder_id)
            .ok_or_else(|| "Folder not found".to_string())?;
        if let Some(ref target_id) = target_parent_id {
            if target_id == &folder_id {
                return Err("Cannot move folder into itself".to_string());
            }
            if find_in_tree(&source.children, target_id).is_some() {
                return Err("Cannot move folder into its own descendant".to_string());
            }
            if find_in_tree(&manifest.tree, target_id).is_none() {
                return Err("Target folder not found".to_string());
            }
        }
        if source.parent_id == target_parent_id {
            return Ok(());
        }
    }

    let mut folder = remove_from_tree(&mut manifest.tree, &folder_id)
        .ok_or_else(|| "Folder not found".to_string())?;
    manifest.root_order.retain(|id| id != &folder_id);
    folder.parent_id = target_parent_id.clone();

    let mut pending = Some(folder);
    if !insert_folder(&mut manifest.tree, &target_parent_id, &mut pending) {
        return Err("Target folder not found".to_string());
    }
    if target_parent_id.is_none() {
        manifest.root_order.push(folder_id.clone());
    }

    save_manifest(&workspace_path, &manifest)?;
    let tree = manifest.tree;
    drop(_manifest_guard);
    if let Err(error) =
        crate::commands::note_index::index::update_folder_paths(&workspace_path, &tree)
    {
        let _ = crate::logging::logger().warn(
            "tauri.folder",
            "move_folder",
            "Failed to update indexed folder paths after folder move",
            true,
            note_error_context(&workspace_path, "note_index", error)
                .with_payload(serde_json::json!({ "folderId": folder_id })),
        );
    }
    Ok(())
}

#[tauri::command]
pub async fn delete_folder(
    workspace_path: String,
    folder_id: String,
    recursive: bool,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        delete_folder_sync(workspace_path, folder_id, recursive)
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) fn delete_folder_sync(
    workspace_path: String,
    folder_id: String,
    recursive: bool,
) -> Result<(), String> {
    let workspace_path = normalize_workspace_path(&workspace_path)?;
    let workspace_path = workspace_path.to_string_lossy().into_owned();
    // Same order as save_note_impl (note, then manifest): a cascaded trash
    // cannot land between an in-flight save's manifest write and its graph
    // update. Sorted, like collab's archive, so concurrent cascades agree.
    let cascade_ids = |manifest: &WorkspaceManifest| -> Vec<String> {
        let mut ids: Vec<String> = if recursive {
            find_in_tree(&manifest.tree, &folder_id)
                .map(collect_notes_meta)
                .unwrap_or_default()
                .into_iter()
                .map(|meta| meta.id)
                .collect()
        } else {
            Vec::new()
        };
        ids.sort();
        ids
    };
    let mut cascaded_ids = load_manifest(&workspace_path)
        .map(|manifest| cascade_ids(&manifest))
        .unwrap_or_default();
    loop {
        let note_locks: Vec<_> = cascaded_ids
            .iter()
            .map(|id| super::note::note_lock(&workspace_path, id))
            .collect();
        let _note_guards = note_locks
            .iter()
            .map(|lock| lock.lock().map_err(|error| error.to_string()))
            .collect::<Result<Vec<_>, _>>()?;
        let manifest_lock = manifest_lock(&workspace_path);
        let _manifest_guard = manifest_lock.lock().map_err(|error| error.to_string())?;
        let manifest = load_manifest(&workspace_path)?;
        let current = cascade_ids(&manifest);
        if current != cascaded_ids {
            // A note entered or left the folder after the unlocked read:
            // release everything and lock the current set instead.
            cascaded_ids = current;
            continue;
        }
        let trashed_note_ids =
            delete_folder_locked(&workspace_path, &folder_id, recursive, manifest)?;
        // Like save_note_impl: the graph update can wait on the one-time
        // backfill, so release the manifest first. The note locks stay held.
        drop(_manifest_guard);
        unindex_trashed_notes(&workspace_path, &folder_id, &trashed_note_ids);
        return Ok(());
    }
}

/// The body of `delete_folder_sync`, run once the cascaded notes' locks and
/// the manifest lock are held. Returns the notes it moved to trash.
fn delete_folder_locked(
    workspace_path: &str,
    folder_id: &str,
    recursive: bool,
    mut manifest: WorkspaceManifest,
) -> Result<Vec<String>, String> {
    let workspace_path = workspace_path.to_string();
    let folder_id = folder_id.to_string();
    if !recursive {
        if let Some(folder) = find_in_tree(&manifest.tree, &folder_id) {
            if !folder_is_empty(folder) {
                return Err(
                    "Folder is not empty; pass recursive=true to move its contents to trash"
                        .to_string(),
                );
            }
        }
    }

    let mut trashed_note_ids: Vec<String> = Vec::new();
    if let Some(removed) = remove_from_tree(&mut manifest.tree, &folder_id) {
        if recursive {
            // "Notes to Root" behavior: Move all nested notes to trash, but they will be restored to root
            let notes_to_trash = collect_notes_meta(&removed);
            for meta in notes_to_trash {
                trashed_note_ids.push(meta.id.clone());
                manifest.trash.push(super::workspace::TrashedItem {
                    id: meta.id.clone(),
                    item_type: "note".to_string(),
                    title: meta.title.clone(),
                    deleted_at: Utc::now().to_rfc3339(),
                    original_parent_id: None, // Since folder is deleted, restore to root
                    icon: Some(meta.icon.clone()),
                    // See the matching comment in note::crud's trash push: the
                    // note's unknown fields survive delete + restore.
                    extra: meta.extra.clone(),
                });
            }
        }
        manifest.root_order.retain(|id| id != &folder_id);
    }
    save_manifest(&workspace_path, &manifest)?;
    Ok(trashed_note_ids)
}

fn unindex_trashed_notes(workspace_path: &str, folder_id: &str, trashed_note_ids: &[String]) {
    // One graph write for the whole cascade.
    if let Err(message) = super::graph::remove_notes_links(workspace_path, trashed_note_ids) {
        let _ = crate::logging::logger().warn(
            "tauri.folder",
            "delete_folder",
            "Failed to remove note graph links",
            true,
            note_error_context(workspace_path, "graph", message)
                .with_payload(serde_json::json!({ "folderId": folder_id })),
        );
    }
    // Best-effort: notes cascaded into trash by a recursive folder delete
    // should not surface in query_notes, mirroring note::delete_note_impl
    // (the index only tracks live notes). The index is a rebuildable cache
    // (note_index::reindex_all), and restoring one of these notes later
    // already re-upserts it via note::trash::restore_from_trash, so a
    // failure here must not fail the folder delete.
    if !trashed_note_ids.is_empty() {
        if let Err(message) = note_index::remove_notes(Path::new(workspace_path), trashed_note_ids)
        {
            let _ = crate::logging::logger().warn(
                "tauri.folder",
                "delete_folder",
                "Failed to remove notes from metadata index",
                true,
                note_error_context(workspace_path, "note_index", message)
                    .with_payload(serde_json::json!({ "folderId": folder_id })),
            );
        }
    }
}

fn collect_notes_meta(folder: &FolderMeta) -> Vec<NoteMeta> {
    let mut notes = folder.notes.clone();
    for child in &folder.children {
        notes.extend(collect_notes_meta(child));
    }
    notes
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::note::create_note_impl;
    use crate::commands::workspace::create_workspace_sync;
    use uuid::Uuid;

    struct TestWorkspace {
        path: std::path::PathBuf,
    }

    impl TestWorkspace {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("nevo-folder-{}", Uuid::new_v4()));
            create_workspace_sync(
                path.to_string_lossy().into_owned(),
                "Folder".to_string(),
                "N".to_string(),
                "violet".to_string(),
            )
            .expect("create workspace");
            Self { path }
        }

        fn path_string(&self) -> String {
            self.path.to_string_lossy().into_owned()
        }

        fn note_file_path(&self, note_id: &str) -> std::path::PathBuf {
            self.path
                .join("notes")
                .join(format!("note-{}.nevo", note_id))
        }
    }

    impl Drop for TestWorkspace {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn delete_folder_non_recursive_rejects_non_empty_folder() {
        let ws = TestWorkspace::new();
        let workspace_path = ws.path_string();

        let folder = create_folder_sync(
            workspace_path.clone(),
            None,
            "Parent".to_string(),
            "📁".to_string(),
        )
        .expect("create folder");
        let note = create_note_impl(
            workspace_path.clone(),
            Some(folder.id.clone()),
            "Nested note".to_string(),
            "📄".to_string(),
        )
        .expect("create note");

        let manifest_before = load_manifest(&workspace_path).expect("load manifest");

        let result = delete_folder_sync(workspace_path.clone(), folder.id.clone(), false);
        assert!(
            result.is_err(),
            "non-recursive delete of a non-empty folder must fail"
        );

        let manifest_after = load_manifest(&workspace_path).expect("load manifest");
        assert_eq!(
            manifest_after.tree.len(),
            manifest_before.tree.len(),
            "manifest tree must be unchanged after a rejected delete"
        );
        assert!(
            find_in_tree(&manifest_after.tree, &folder.id).is_some(),
            "folder must still be present in the manifest"
        );
        assert!(
            ws.note_file_path(&note.id).exists(),
            "nested note file must not be deleted from disk"
        );
    }

    #[test]
    fn delete_folder_non_recursive_removes_empty_folder() {
        let ws = TestWorkspace::new();
        let workspace_path = ws.path_string();

        let folder = create_folder_sync(
            workspace_path.clone(),
            None,
            "Empty".to_string(),
            "📁".to_string(),
        )
        .expect("create folder");

        let result = delete_folder_sync(workspace_path.clone(), folder.id.clone(), false);
        assert!(
            result.is_ok(),
            "non-recursive delete of an empty folder must succeed"
        );

        let manifest_after = load_manifest(&workspace_path).expect("load manifest");
        assert!(find_in_tree(&manifest_after.tree, &folder.id).is_none());
    }

    #[test]
    fn rename_folder_updates_sidebar_note_previews_folder_paths() {
        let ws = TestWorkspace::new();
        let workspace_path = ws.path_string();

        let parent = create_folder_sync(
            workspace_path.clone(),
            None,
            "Old Parent".to_string(),
            "📁".to_string(),
        )
        .expect("create parent folder");
        let child = create_folder_sync(
            workspace_path.clone(),
            Some(parent.id.clone()),
            "Child".to_string(),
            "📁".to_string(),
        )
        .expect("create child folder");
        let note = crate::commands::note::create_note_impl(
            workspace_path.clone(),
            Some(child.id),
            "Nested Note".to_string(),
            "📄".to_string(),
        )
        .expect("create nested note");

        let before = crate::commands::note::list_sidebar_note_previews_impl(workspace_path.clone())
            .expect("list previews before rename");
        assert_eq!(
            before
                .iter()
                .find(|p| p.note_id == note.id)
                .map(|p| p.folder_path.as_str()),
            Some("Old Parent / Child")
        );

        rename_folder_sync(workspace_path.clone(), parent.id, "New Parent".to_string())
            .expect("rename parent folder");

        let after = crate::commands::note::list_sidebar_note_previews_impl(workspace_path)
            .expect("list previews after rename");
        assert_eq!(
            after
                .iter()
                .find(|p| p.note_id == note.id)
                .map(|p| p.folder_path.as_str()),
            Some("New Parent / Child")
        );
    }

    #[test]
    fn move_folder_into_another_folder_preserves_subtree_and_updates_folder_paths() {
        let ws = TestWorkspace::new();
        let workspace_path = ws.path_string();

        let source = create_folder_sync(
            workspace_path.clone(),
            None,
            "Source".to_string(),
            "📁".to_string(),
        )
        .expect("create source folder");
        let child = create_folder_sync(
            workspace_path.clone(),
            Some(source.id.clone()),
            "Sub".to_string(),
            "📁".to_string(),
        )
        .expect("create child folder");
        let target = create_folder_sync(
            workspace_path.clone(),
            None,
            "Target".to_string(),
            "📁".to_string(),
        )
        .expect("create target folder");

        let note_in_source = crate::commands::note::create_note_impl(
            workspace_path.clone(),
            Some(source.id.clone()),
            "Note in source".to_string(),
            "📄".to_string(),
        )
        .expect("create note in source");
        let note_in_child = crate::commands::note::create_note_impl(
            workspace_path.clone(),
            Some(child.id.clone()),
            "Note in child".to_string(),
            "📄".to_string(),
        )
        .expect("create note in child");

        move_folder_sync(
            workspace_path.clone(),
            source.id.clone(),
            Some(target.id.clone()),
        )
        .expect("move folder into target");

        let manifest = load_manifest(&workspace_path).expect("load manifest");
        assert!(!manifest.root_order.contains(&source.id));
        assert!(manifest.root_order.contains(&target.id));
        assert!(manifest.tree.iter().all(|f| f.id != source.id));

        let target_in_tree = find_in_tree(&manifest.tree, &target.id).expect("target in tree");
        let moved_source = target_in_tree
            .children
            .iter()
            .find(|f| f.id == source.id)
            .expect("source under target");
        assert_eq!(moved_source.parent_id.as_deref(), Some(target.id.as_str()));
        assert_eq!(moved_source.notes.len(), 1);
        assert_eq!(moved_source.notes[0].id, note_in_source.id);
        assert_eq!(moved_source.children.len(), 1);
        assert_eq!(moved_source.children[0].id, child.id);
        assert_eq!(moved_source.children[0].notes.len(), 1);
        assert_eq!(moved_source.children[0].notes[0].id, note_in_child.id);

        let previews = crate::commands::note::list_sidebar_note_previews_impl(workspace_path)
            .expect("list previews");
        assert_eq!(
            previews
                .iter()
                .find(|p| p.note_id == note_in_source.id)
                .map(|p| p.folder_path.as_str()),
            Some("Target / Source")
        );
        assert_eq!(
            previews
                .iter()
                .find(|p| p.note_id == note_in_child.id)
                .map(|p| p.folder_path.as_str()),
            Some("Target / Source / Sub")
        );
    }

    #[test]
    fn move_folder_to_root_restores_root_order_and_updates_folder_paths() {
        let ws = TestWorkspace::new();
        let workspace_path = ws.path_string();

        let parent = create_folder_sync(
            workspace_path.clone(),
            None,
            "Parent".to_string(),
            "📁".to_string(),
        )
        .expect("create parent");
        let child = create_folder_sync(
            workspace_path.clone(),
            Some(parent.id.clone()),
            "Child".to_string(),
            "📁".to_string(),
        )
        .expect("create child");
        let note = crate::commands::note::create_note_impl(
            workspace_path.clone(),
            Some(child.id.clone()),
            "Child note".to_string(),
            "📄".to_string(),
        )
        .expect("create note");

        move_folder_sync(workspace_path.clone(), child.id.clone(), None)
            .expect("move child folder to root");

        let manifest = load_manifest(&workspace_path).expect("load manifest");
        assert!(manifest.root_order.contains(&child.id));
        let root_child = manifest
            .tree
            .iter()
            .find(|f| f.id == child.id)
            .expect("child at root");
        assert_eq!(root_child.parent_id, None);
        let parent_after = find_in_tree(&manifest.tree, &parent.id).expect("parent in tree");
        assert!(parent_after.children.is_empty());

        let previews = crate::commands::note::list_sidebar_note_previews_impl(workspace_path)
            .expect("list previews");
        assert_eq!(
            previews
                .iter()
                .find(|p| p.note_id == note.id)
                .map(|p| p.folder_path.as_str()),
            Some("Child")
        );
    }

    #[test]
    fn move_folder_rejects_self_and_descendant_without_mutating_manifest() {
        let ws = TestWorkspace::new();
        let workspace_path = ws.path_string();

        let parent = create_folder_sync(
            workspace_path.clone(),
            None,
            "Parent".to_string(),
            "📁".to_string(),
        )
        .expect("create parent");
        let child = create_folder_sync(
            workspace_path.clone(),
            Some(parent.id.clone()),
            "Child".to_string(),
            "📁".to_string(),
        )
        .expect("create child");
        let grandchild = create_folder_sync(
            workspace_path.clone(),
            Some(child.id.clone()),
            "Grandchild".to_string(),
            "📁".to_string(),
        )
        .expect("create grandchild");

        let self_err = move_folder_sync(
            workspace_path.clone(),
            parent.id.clone(),
            Some(parent.id.clone()),
        );
        assert!(self_err.is_err());

        let desc_err = move_folder_sync(
            workspace_path.clone(),
            parent.id.clone(),
            Some(grandchild.id.clone()),
        );
        assert!(desc_err.is_err());

        let manifest = load_manifest(&workspace_path).expect("load manifest");
        assert!(manifest.root_order.contains(&parent.id));
        let parent_after = find_in_tree(&manifest.tree, &parent.id).expect("parent in tree");
        assert_eq!(parent_after.children.len(), 1);
        assert_eq!(parent_after.children[0].id, child.id);
        assert_eq!(parent_after.children[0].children.len(), 1);
        assert_eq!(parent_after.children[0].children[0].id, grandchild.id);
    }

    #[test]
    fn move_folder_rejects_missing_target_without_mutating_manifest() {
        let ws = TestWorkspace::new();
        let workspace_path = ws.path_string();

        let folder = create_folder_sync(
            workspace_path.clone(),
            None,
            "Folder".to_string(),
            "📁".to_string(),
        )
        .expect("create folder");

        let err = move_folder_sync(
            workspace_path.clone(),
            folder.id.clone(),
            Some("missing-target".to_string()),
        );
        assert!(err.is_err());

        let manifest = load_manifest(&workspace_path).expect("load manifest");
        assert!(manifest.root_order.contains(&folder.id));
        assert!(find_in_tree(&manifest.tree, &folder.id).is_some());
    }
}
