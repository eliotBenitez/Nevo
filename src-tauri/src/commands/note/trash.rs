use std::path::Path;

use chrono::Utc;

use super::snapshots::snapshot_dir_path;
use super::{insert_note_in_folder, note_context, note_error_context, note_path, NoteDocument};
use crate::commands::folder::{load_manifest, manifest_lock, save_manifest};
use crate::commands::note_index;
use crate::commands::path_utils::normalize_workspace_path;
use crate::commands::workspace::NoteMeta;

#[tauri::command]
pub async fn restore_from_trash(workspace_path: String, item_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || restore_from_trash_sync(workspace_path, item_id))
        .await
        .map_err(|error| error.to_string())?
}

pub fn restore_from_trash_sync(workspace_path: String, item_id: String) -> Result<(), String> {
    let logger = crate::logging::logger();
    let workspace_path = normalize_workspace_path(&workspace_path)?;
    let workspace_path = workspace_path.to_string_lossy().into_owned();
    let manifest_lock = manifest_lock(&workspace_path);
    let _manifest_guard = manifest_lock.lock().map_err(|error| error.to_string())?;
    let mut manifest = load_manifest(&workspace_path)?;

    if let Some(pos) = manifest.trash.iter().position(|i| i.id == item_id) {
        let item = manifest.trash.remove(pos);
        let mut meta = NoteMeta {
            id: item.id.clone(),
            title: item.title,
            icon: item.icon.unwrap_or_else(|| "📄".to_string()),
            folder_id: item.original_parent_id.clone(),
            updated_at: Utc::now().to_rfc3339(),
            extra: item.extra,
        };

        if let Some(parent_id) = &meta.folder_id {
            if !insert_note_in_folder(&mut manifest.tree, parent_id, meta.clone()) {
                // If folder no longer exists, restore to root
                meta.folder_id = None;
                manifest.root_notes.push(meta.clone());
                manifest.root_order.push(item_id.clone());
            }
        } else {
            manifest.root_notes.push(meta.clone());
            manifest.root_order.push(item_id.clone());
        }

        let path = note_path(&workspace_path, &item_id)?;
        let content = std::fs::read(&path).map_err(|error| error.to_string())?;
        let mut note: NoteDocument =
            serde_json::from_slice(&content).map_err(|error| error.to_string())?;
        note.folder_id = meta.folder_id.clone();
        note.icon = meta.icon.clone();
        let serialized = serde_json::to_vec_pretty(&note).map_err(|error| error.to_string())?;
        crate::commands::path_utils::write_atomic(&path, &serialized)
            .map_err(|error| error.to_string())?;

        if let Err(error) = save_manifest(&workspace_path, &manifest) {
            if let Err(rollback_error) = crate::commands::path_utils::write_atomic(&path, &content)
            {
                return Err(format!(
                    "{error}; failed to roll back restored note document: {rollback_error}"
                ));
            }
            return Err(error);
        }
        let _ = logger.info(
            "tauri.note",
            "restore_from_trash",
            "Restored item from trash",
            true,
            note_context(&workspace_path).with_payload(serde_json::json!({
                "itemId": item_id,
            })),
        );

        // The graph update can wait on the one-time backfill; release the
        // manifest first, like save_note_impl.
        drop(_manifest_guard);
        // Best-effort: trashing dropped the note's outgoing edges, so a
        // restored note re-adds its own.
        if let Err(message) =
            crate::commands::graph::index_note_links(&workspace_path, &item_id, &note.content)
        {
            let _ = logger.warn(
                "tauri.note",
                "restore_from_trash",
                "Failed to update note graph links",
                true,
                note_error_context(&workspace_path, "graph", message)
                    .with_payload(serde_json::json!({ "itemId": item_id })),
            );
        }
        // Best-effort: a restored note is active again and should reappear
        // in query_notes. The index is a rebuildable cache
        // (note_index::reindex_all), so a failure here must not fail the
        // restore.
        let index_folder_path =
            note_index::folder_path_for_id(&manifest.tree, note.folder_id.as_deref());
        if let Err(message) =
            note_index::upsert_note_document(&workspace_path, &note, &index_folder_path)
        {
            let _ = logger.warn(
                "tauri.note",
                "restore_from_trash",
                "Failed to update note metadata index",
                true,
                note_error_context(&workspace_path, "note_index", message)
                    .with_payload(serde_json::json!({ "itemId": item_id })),
            );
        }
        if let Err(message) = crate::commands::flashcards::sync_note_flashcards(
            &workspace_path,
            &item_id,
            &note.content,
        ) {
            let _ = logger.warn(
                "tauri.note",
                "restore_from_trash",
                "Failed to restore note flashcards",
                true,
                note_error_context(&workspace_path, "flashcards", message)
                    .with_payload(serde_json::json!({ "itemId": item_id })),
            );
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn permanently_delete_from_trash(
    workspace_path: String,
    item_id: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        permanently_delete_from_trash_sync(workspace_path, item_id)
    })
    .await
    .map_err(|error| error.to_string())?
}

pub fn permanently_delete_from_trash_sync(
    workspace_path: String,
    item_id: String,
) -> Result<(), String> {
    let logger = crate::logging::logger();
    let workspace_path = normalize_workspace_path(&workspace_path)?;
    let workspace_path = workspace_path.to_string_lossy().into_owned();
    let manifest_lock = manifest_lock(&workspace_path);
    let _manifest_guard = manifest_lock.lock().map_err(|error| error.to_string())?;
    let mut manifest = load_manifest(&workspace_path)?;

    if let Some(pos) = manifest.trash.iter().position(|i| i.id == item_id) {
        let item = manifest.trash[pos].clone();
        if item.item_type == "note" {
            let path = note_path(&workspace_path, &item.id)?;
            if path.exists() {
                std::fs::remove_file(path).map_err(|error| error.to_string())?;
            }
            // Also remove snapshots
            let snap_dir = snapshot_dir_path(&workspace_path, &item.id)?;
            if snap_dir.exists() {
                std::fs::remove_dir_all(snap_dir).map_err(|error| error.to_string())?;
            }

            // Best-effort: already removed on trashing via delete_note_impl,
            // but idempotent cleanup here covers any index entry that
            // survived (e.g. a failed removal at trash time).
            if let Err(message) = note_index::remove_note(Path::new(&workspace_path), &item.id) {
                let _ = logger.warn(
                    "tauri.note",
                    "permanently_delete_from_trash",
                    "Failed to remove note from metadata index",
                    true,
                    note_error_context(&workspace_path, "note_index", message)
                        .with_payload(serde_json::json!({ "itemId": item.id })),
                );
            }
        }

        manifest.trash.remove(pos);
        save_manifest(&workspace_path, &manifest)?;
        drop(_manifest_guard);
        // Best-effort, outside the manifest lock (the graph update can wait on
        // the one-time backfill): already dropped on trashing; idempotent
        // cleanup for a removal that failed then.
        if item.item_type == "note" {
            if let Err(message) = crate::commands::graph::remove_notes_links(
                &workspace_path,
                std::slice::from_ref(&item.id),
            ) {
                let _ = logger.warn(
                    "tauri.note",
                    "permanently_delete_from_trash",
                    "Failed to remove note from graph index",
                    true,
                    note_error_context(&workspace_path, "graph", message)
                        .with_payload(serde_json::json!({ "itemId": item.id })),
                );
            }
            if let Err(message) =
                crate::commands::flashcards::purge_note_flashcards(&workspace_path, &item.id)
            {
                let _ = logger.warn(
                    "tauri.note",
                    "permanently_delete_from_trash",
                    "Failed to purge note flashcards",
                    true,
                    note_error_context(&workspace_path, "flashcards", message)
                        .with_payload(serde_json::json!({ "itemId": item.id })),
                );
            }
        }
        let _ = logger.info(
            "tauri.note",
            "permanently_delete_from_trash",
            "Permanently deleted item from trash",
            true,
            note_context(&workspace_path).with_payload(serde_json::json!({
                "itemId": item_id,
            })),
        );
    }

    Ok(())
}

#[tauri::command]
pub async fn empty_trash(workspace_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || empty_trash_sync(workspace_path))
        .await
        .map_err(|error| error.to_string())?
}

pub fn empty_trash_sync(workspace_path: String) -> Result<(), String> {
    let logger = crate::logging::logger();
    let workspace_path = normalize_workspace_path(&workspace_path)?;
    let workspace_path = workspace_path.to_string_lossy().into_owned();
    let manifest_lock = manifest_lock(&workspace_path);
    let _manifest_guard = manifest_lock.lock().map_err(|error| error.to_string())?;
    let mut manifest = load_manifest(&workspace_path)?;

    let mut retained = Vec::new();
    let mut errors = Vec::new();
    let mut purged_note_ids = Vec::new();
    for item in manifest.trash.drain(..) {
        if item.item_type == "note" {
            let result = (|| -> Result<(), String> {
                let path = note_path(&workspace_path, &item.id)?;
                if path.exists() {
                    std::fs::remove_file(path).map_err(|error| error.to_string())?;
                }
                let snap_dir = snapshot_dir_path(&workspace_path, &item.id)?;
                if snap_dir.exists() {
                    std::fs::remove_dir_all(snap_dir).map_err(|error| error.to_string())?;
                }
                Ok(())
            })();
            if let Err(error) = result {
                errors.push(format!("{}: {error}", item.id));
                retained.push(item);
                continue;
            }
            purged_note_ids.push(item.id.clone());
            if let Err(message) = note_index::remove_note(Path::new(&workspace_path), &item.id) {
                let _ = logger.warn(
                    "tauri.note",
                    "empty_trash",
                    "Failed to remove note from metadata index",
                    true,
                    note_error_context(&workspace_path, "note_index", message)
                        .with_payload(serde_json::json!({ "itemId": item.id })),
                );
            }
        }
    }

    manifest.trash = retained;
    save_manifest(&workspace_path, &manifest)?;
    drop(_manifest_guard);

    // Best-effort, one graph write, outside the manifest lock (it can wait on
    // the one-time backfill): already dropped on trashing; idempotent
    // cleanup for a removal that failed then.
    if let Err(message) =
        crate::commands::graph::remove_notes_links(&workspace_path, &purged_note_ids)
    {
        let _ = logger.warn(
            "tauri.note",
            "empty_trash",
            "Failed to remove notes from graph index",
            true,
            note_error_context(&workspace_path, "graph", message),
        );
    }
    for purged_id in &purged_note_ids {
        if let Err(message) =
            crate::commands::flashcards::purge_note_flashcards(&workspace_path, purged_id)
        {
            let _ = logger.warn(
                "tauri.note",
                "empty_trash",
                "Failed to purge note flashcards",
                true,
                note_error_context(&workspace_path, "flashcards", message)
                    .with_payload(serde_json::json!({ "itemId": purged_id })),
            );
        }
    }

    if !errors.is_empty() {
        return Err(format!(
            "Trash cleanup failed for {} item(s): {}",
            errors.len(),
            errors.join("; ")
        ));
    }

    let _ = logger.info(
        "tauri.note",
        "empty_trash",
        "Emptied trash",
        true,
        note_context(&workspace_path),
    );

    Ok(())
}
