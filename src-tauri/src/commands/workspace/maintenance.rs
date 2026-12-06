use std::collections::HashSet;
use std::path::Path;

use super::paths::{
    assets_dir_path, notes_dir_path, settings_path, snapshots_dir_path, workspace_context,
    workspace_error_context,
};
use super::plugins::list_plugins_sync;
use super::settings::is_extended_diagnostics_enabled;
use super::types::{
    count_folders, FolderMeta, WorkspaceCleanupReport, WorkspaceDiagnostics, WorkspaceManifest,
};
use crate::commands::path_utils::normalize_workspace_path;
use crate::logging::{LogContext, LogError};

fn count_notes(tree: &[FolderMeta]) -> usize {
    tree.iter()
        .map(|folder| folder.notes.len() + count_notes(&folder.children))
        .sum()
}

#[derive(Default)]
struct WorkspaceStorageStats {
    workspace_bytes: u64,
    notes_bytes: u64,
    assets_bytes: u64,
    assets_count: usize,
    snapshots_bytes: u64,
    snapshots_count: usize,
}

fn collect_storage_stats_dir(
    dir: &Path,
    notes_dir: &Path,
    assets_dir: &Path,
    snapshots_dir: &Path,
    stats: &mut WorkspaceStorageStats,
) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_dir() {
            collect_storage_stats_dir(&path, notes_dir, assets_dir, snapshots_dir, stats);
        } else {
            let len = meta.len();
            stats.workspace_bytes += len;
            if path.starts_with(notes_dir) {
                stats.notes_bytes += len;
            } else if path.starts_with(assets_dir) {
                stats.assets_bytes += len;
                stats.assets_count += 1;
            } else if path.starts_with(snapshots_dir) {
                stats.snapshots_bytes += len;
                stats.snapshots_count += 1;
            }
        }
    }
}

fn prune_snapshot_files(
    dir: &Path,
    keep_per_note: usize,
) -> Result<WorkspaceCleanupReport, String> {
    if !dir.exists() {
        return Ok(WorkspaceCleanupReport {
            removed_files: 0,
            bytes_freed: 0,
        });
    }

    let mut report = WorkspaceCleanupReport {
        removed_files: 0,
        bytes_freed: 0,
    };
    for entry in std::fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
        let note_dir = entry.path();
        if !note_dir.is_dir() {
            continue;
        }

        let mut files = std::fs::read_dir(&note_dir)
            .map_err(|e| e.to_string())?
            .flatten()
            .map(|file| file.path())
            .filter(|path| path.extension().and_then(|value| value.to_str()) == Some("json"))
            .collect::<Vec<_>>();
        files.sort_by(|a, b| b.cmp(a));

        for path in files.into_iter().skip(keep_per_note) {
            report.bytes_freed += std::fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
            std::fs::remove_file(&path).map_err(|e| e.to_string())?;
            report.removed_files += 1;
        }
    }

    Ok(report)
}

/// Extract every `.nevo/assets/<filename>` reference from raw bytes.
/// Works for JSON note files and for the binary Yjs CRDT state alike, since the
/// asset path is stored as plain UTF-8 in all of them. An asset filename is the
/// run of `[A-Za-z0-9._-]` characters following the prefix.
fn extract_asset_refs_from_bytes(bytes: &[u8], refs: &mut HashSet<String>) {
    const NEEDLE: &str = ".nevo/assets/";
    let text = String::from_utf8_lossy(bytes);
    let mut search_from = 0usize;
    while let Some(rel) = text[search_from..].find(NEEDLE) {
        let after = search_from + rel + NEEDLE.len();
        let name: String = text[after..]
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-' || *c == '_')
            .collect();
        if !name.is_empty() {
            refs.insert(format!(".nevo/assets/{}", name));
        }
        search_from = after.max(search_from + 1);
    }
}

fn collect_asset_refs_recursive(path: &Path, refs: &mut HashSet<String>) {
    if path.is_dir() {
        if let Ok(entries) = std::fs::read_dir(path) {
            for entry in entries.flatten() {
                collect_asset_refs_recursive(&entry.path(), refs);
            }
        }
    } else if path.is_file() {
        if let Ok(bytes) = std::fs::read(path) {
            extract_asset_refs_from_bytes(&bytes, refs);
        }
    }
}

/// Scans `.nevo/collab` (a not-yet-migrated workspace's legacy Y.Doc state)
/// and every `.nevo/collab-legacy-*` directory (a migrated workspace's
/// archived backup — see `note/collab.rs`'s `archive_legacy_collab_dir`) for
/// asset references. Neither is note content's source of truth any more, but
/// an asset referenced only from one of them must survive until the legacy
/// migration folds it into `note.json` (or the user deletes the backup
/// themselves) — so GC keeps scanning both for as long as they exist on disk.
fn collect_legacy_collab_asset_refs(nevo_dir: &Path, refs: &mut HashSet<String>) {
    collect_asset_refs_recursive(&nevo_dir.join("collab"), refs);
    let Ok(entries) = std::fs::read_dir(nevo_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let is_legacy_backup = entry
            .file_name()
            .to_str()
            .map(|name| name.starts_with("collab-legacy-"))
            .unwrap_or(false);
        if is_legacy_backup {
            collect_asset_refs_recursive(&entry.path(), refs);
        }
    }
}

/// Collect all referenced assets across every content source: the notes
/// themselves, version snapshots, kanban boards, and — best-effort, while
/// they exist — any legacy Y.Doc state (see `collect_legacy_collab_asset_refs`).
fn collect_referenced_assets(workspace_path: &str) -> Result<HashSet<String>, String> {
    let mut refs = HashSet::new();
    collect_asset_refs_recursive(&notes_dir_path(workspace_path), &mut refs);
    let nevo_dir = Path::new(workspace_path).join(".nevo");
    collect_legacy_collab_asset_refs(&nevo_dir, &mut refs);
    collect_asset_refs_recursive(&nevo_dir.join("snapshots"), &mut refs);
    collect_asset_refs_recursive(&nevo_dir.join("boards"), &mut refs);
    // Drawings keep their image references inside `.draw.json` payloads, which
    // live in `.nevo/assets/` — a directory none of the scanners above visit.
    // Without this, an image used only by a drawing looks orphaned and gets
    // reaped on cleanup (the drawing survives via the note's `src`, but its
    // embedded images vanish on app re-entry).
    collect_draw_payload_refs(&assets_dir_path(workspace_path), &mut refs);
    Ok(refs)
}

/// Pull nested `.nevo/assets/...` references out of every `.draw.json` payload in
/// the assets directory. Only the small JSON drawings are read (not the binary
/// assets), so this stays cheap even on large workspaces.
fn collect_draw_payload_refs(assets_dir: &Path, refs: &mut HashSet<String>) {
    let Ok(entries) = std::fs::read_dir(assets_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let is_draw = path
            .file_name()
            .and_then(|value| value.to_str())
            .map(|name| name.ends_with(".draw.json"))
            .unwrap_or(false);
        if is_draw {
            if let Ok(bytes) = std::fs::read(&path) {
                extract_asset_refs_from_bytes(&bytes, refs);
            }
        }
    }
}

// Offload to a blocking thread: recursively scans assets/snapshots/collab and
// computes directory sizes, which would otherwise freeze the UI thread on large
// workspaces (see AGENTS.md "Platform Gotchas").
#[tauri::command]
pub async fn get_workspace_diagnostics(
    workspace_path: String,
) -> Result<WorkspaceDiagnostics, String> {
    tauri::async_runtime::spawn_blocking(move || get_workspace_diagnostics_sync(workspace_path))
        .await
        .map_err(|e| e.to_string())?
}

pub(crate) fn get_workspace_diagnostics_sync(
    workspace_path: String,
) -> Result<WorkspaceDiagnostics, String> {
    let logger = crate::logging::logger();
    let workspace_path = normalize_workspace_path(&workspace_path).inspect_err(|message| {
        let _ = logger.error(
            "tauri.workspace",
            "get_workspace_diagnostics",
            "Failed to normalize workspace path",
            LogContext::default().with_error(LogError {
                kind: Some("path".to_string()),
                message: message.clone(),
                details: None,
            }),
        );
    })?;
    let workspace_str = workspace_path.to_string_lossy().into_owned();
    let diagnostics_enabled = is_extended_diagnostics_enabled(&workspace_str);
    let manifest_path = Path::new(&workspace_str).join(".nevo/workspace.json");
    let manifest_content = std::fs::read_to_string(&manifest_path).map_err(|error| {
        let message = error.to_string();
        let _ = logger.error(
            "tauri.workspace",
            "get_workspace_diagnostics",
            "Failed to read workspace manifest",
            workspace_error_context(&workspace_str, "io", message.clone()),
        );
        message
    })?;
    let manifest =
        serde_json::from_str::<WorkspaceManifest>(&manifest_content).map_err(|error| {
            let message = error.to_string();
            let _ = logger.error(
                "tauri.workspace",
                "get_workspace_diagnostics",
                "Failed to parse workspace manifest",
                workspace_error_context(&workspace_str, "serde", message.clone()),
            );
            message
        })?;

    let notes_dir = notes_dir_path(&workspace_str);
    let assets_dir = assets_dir_path(&workspace_str);
    let snapshots_dir = snapshots_dir_path(&workspace_str);
    let nevo_dir = Path::new(&workspace_str).join(".nevo");
    let logs_path = logger
        .log_dir()
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_default();

    let mut storage_stats = WorkspaceStorageStats::default();
    collect_storage_stats_dir(
        Path::new(&workspace_str),
        &notes_dir,
        &assets_dir,
        &snapshots_dir,
        &mut storage_stats,
    );

    let diagnostics = WorkspaceDiagnostics {
        workspace_path: workspace_str.clone(),
        notes_folder_path: notes_dir.to_string_lossy().into_owned(),
        assets_folder_path: assets_dir.to_string_lossy().into_owned(),
        nevo_folder_path: nevo_dir.to_string_lossy().into_owned(),
        settings_path: settings_path(&workspace_str).to_string_lossy().into_owned(),
        logs_path,
        note_count: manifest.root_notes.len() + count_notes(&manifest.tree),
        folder_count: count_folders(&manifest.tree),
        plugin_count: list_plugins_sync(workspace_str.clone())?.len(),
        snapshot_count: storage_stats.snapshots_count,
        asset_count: storage_stats.assets_count,
        workspace_bytes: storage_stats.workspace_bytes,
        notes_bytes: storage_stats.notes_bytes,
        assets_bytes: storage_stats.assets_bytes,
        snapshots_bytes: storage_stats.snapshots_bytes,
    };

    let _ = logger.debug(
        "tauri.workspace",
        "get_workspace_diagnostics",
        "Collected workspace diagnostics",
        diagnostics_enabled,
        workspace_context(&workspace_str).with_payload(serde_json::json!({
            "noteCount": diagnostics.note_count,
            "pluginCount": diagnostics.plugin_count,
            "snapshotCount": diagnostics.snapshot_count,
        })),
    );

    Ok(diagnostics)
}

#[tauri::command]
pub async fn prune_workspace_snapshots(
    workspace_path: String,
    keep_per_note: u32,
) -> Result<WorkspaceCleanupReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        prune_workspace_snapshots_sync(workspace_path, keep_per_note)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn prune_workspace_snapshots_sync(
    workspace_path: String,
    keep_per_note: u32,
) -> Result<WorkspaceCleanupReport, String> {
    let logger = crate::logging::logger();
    let workspace_path = normalize_workspace_path(&workspace_path).inspect_err(|message| {
        let _ = logger.error(
            "tauri.workspace",
            "prune_workspace_snapshots",
            "Failed to normalize workspace path",
            LogContext::default().with_error(LogError {
                kind: Some("path".to_string()),
                message: message.clone(),
                details: None,
            }),
        );
    })?;
    let workspace_path = workspace_path.to_string_lossy().into_owned();
    let diagnostics_enabled = is_extended_diagnostics_enabled(&workspace_path);
    let report = prune_snapshot_files(
        &snapshots_dir_path(&workspace_path),
        keep_per_note.max(1) as usize,
    )
    .inspect_err(|message| {
        let _ = logger.error(
            "tauri.workspace",
            "prune_workspace_snapshots",
            "Failed to prune workspace snapshots",
            workspace_error_context(&workspace_path, "io", message.clone()),
        );
    })?;
    let _ = logger.info(
        "tauri.workspace",
        "prune_workspace_snapshots",
        "Pruned workspace snapshots",
        diagnostics_enabled,
        workspace_context(&workspace_path).with_payload(serde_json::json!({
            "removedFiles": report.removed_files,
            "bytesFreed": report.bytes_freed,
            "keepPerNote": keep_per_note.max(1),
        })),
    );
    Ok(report)
}

#[tauri::command]
pub async fn cleanup_orphaned_assets(
    workspace_path: String,
) -> Result<WorkspaceCleanupReport, String> {
    tauri::async_runtime::spawn_blocking(move || cleanup_orphaned_assets_sync(workspace_path))
        .await
        .map_err(|error| error.to_string())?
}

fn cleanup_orphaned_assets_sync(workspace_path: String) -> Result<WorkspaceCleanupReport, String> {
    let logger = crate::logging::logger();
    let workspace_path = normalize_workspace_path(&workspace_path).inspect_err(|message| {
        let _ = logger.error(
            "tauri.workspace",
            "cleanup_orphaned_assets",
            "Failed to normalize workspace path",
            LogContext::default().with_error(LogError {
                kind: Some("path".to_string()),
                message: message.clone(),
                details: None,
            }),
        );
    })?;
    let workspace_str = workspace_path.to_string_lossy().into_owned();
    let diagnostics_enabled = is_extended_diagnostics_enabled(&workspace_str);
    let assets_dir = assets_dir_path(&workspace_str);
    if !assets_dir.exists() {
        return Ok(WorkspaceCleanupReport {
            removed_files: 0,
            bytes_freed: 0,
        });
    }

    let refs = collect_referenced_assets(&workspace_str).inspect_err(|message| {
        let _ = logger.error(
            "tauri.workspace",
            "cleanup_orphaned_assets",
            "Failed to collect referenced assets",
            workspace_error_context(&workspace_str, "io", message.clone()),
        );
    })?;
    let mut report = WorkspaceCleanupReport {
        removed_files: 0,
        bytes_freed: 0,
    };

    for entry in std::fs::read_dir(&assets_dir)
        .map_err(|error| {
            let message = error.to_string();
            let _ = logger.error(
                "tauri.workspace",
                "cleanup_orphaned_assets",
                "Failed to read assets directory",
                workspace_error_context(&workspace_str, "io", message.clone()),
            );
            message
        })?
        .flatten()
    {
        let path = entry.path();
        if path.is_dir() {
            continue;
        }
        let name = match path.file_name().and_then(|value| value.to_str()) {
            Some(name) => name,
            None => continue,
        };
        let relative = format!(".nevo/assets/{}", name);
        if refs.contains(&relative) {
            continue;
        }

        report.bytes_freed += std::fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
        std::fs::remove_file(&path).map_err(|error| {
            let message = error.to_string();
            let _ = logger.error(
                "tauri.workspace",
                "cleanup_orphaned_assets",
                "Failed to remove orphaned asset",
                workspace_error_context(&workspace_str, "io", message.clone()),
            );
            message
        })?;
        report.removed_files += 1;
    }

    let _ = logger.info(
        "tauri.workspace",
        "cleanup_orphaned_assets",
        "Cleaned up orphaned assets",
        diagnostics_enabled,
        workspace_context(&workspace_str).with_payload(serde_json::json!({
            "removedFiles": report.removed_files,
            "bytesFreed": report.bytes_freed,
        })),
    );

    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::note::{create_note_impl, save_note_impl};
    use crate::commands::workspace::create_workspace_sync;
    use chrono::Utc;
    use serde_json::json;
    use uuid::Uuid;

    struct TestWorkspace {
        path: std::path::PathBuf,
    }

    impl TestWorkspace {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("nevo-maint-{}", Uuid::new_v4()));
            create_workspace_sync(
                path.to_string_lossy().into_owned(),
                "Maint".to_string(),
                "N".to_string(),
                "violet".to_string(),
            )
            .expect("create workspace");
            Self { path }
        }
        fn path_string(&self) -> String {
            self.path.to_string_lossy().into_owned()
        }
    }

    impl Drop for TestWorkspace {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn cleanup_keeps_images_referenced_only_by_a_drawing() {
        // Regression: re-entering the app reaped draw_block images because their
        // only reference lives inside the drawing's `.draw.json` payload, which
        // the asset scanner never read.
        let workspace = TestWorkspace::new();
        let workspace_path = workspace.path_string();
        let assets_dir = assets_dir_path(&workspace_path);
        std::fs::create_dir_all(&assets_dir).expect("create assets dir");

        // The image asset + the drawing payload that references it, both in assets.
        let image_path = assets_dir.join("pasted-pic.png");
        std::fs::write(&image_path, b"png-bytes").expect("write image");
        let draw_name = "draw-d1-abc.draw.json";
        std::fs::write(
            assets_dir.join(draw_name),
            br#"{"version":1,"strokes":[{"type":"image","points":[{"x":0,"y":0},{"x":9,"y":9}],"color":"transparent","size":1,"assetSrc":".nevo/assets/pasted-pic.png"}]}"#,
        )
        .expect("write draw payload");

        // A note references the drawing payload so the `.draw.json` itself survives.
        let mut note = create_note_impl(
            workspace_path.clone(),
            None,
            "Has drawing".to_string(),
            "📄".to_string(),
        )
        .expect("create note");
        note.content = json!({
            "type": "doc",
            "content": [{
                "type": "draw_block",
                "attrs": { "drawId": "d1", "src": format!(".nevo/assets/{}", draw_name), "svgPreview": "", "title": "" }
            }]
        });
        note.updated_at = Utc::now().to_rfc3339();
        save_note_impl(workspace_path.clone(), note).expect("save note");

        cleanup_orphaned_assets_sync(workspace_path).expect("cleanup");

        assert!(image_path.exists(), "drawing image must survive cleanup");
        assert!(
            assets_dir.join(draw_name).exists(),
            "drawing payload must survive"
        );
    }

    #[test]
    fn cleanup_keeps_assets_referenced_only_from_legacy_collab_state() {
        let workspace = TestWorkspace::new();
        let workspace_path = workspace.path_string();
        let assets_dir = assets_dir_path(&workspace_path);
        std::fs::create_dir_all(&assets_dir).expect("create assets dir");

        // Not-yet-migrated: `.nevo/collab/<id>.yjs`.
        let pending_image = assets_dir.join("pending-migration.png");
        std::fs::write(&pending_image, b"png-bytes").expect("write image");
        let collab_dir = Path::new(&workspace_path).join(".nevo/collab");
        std::fs::create_dir_all(&collab_dir).expect("collab dir");
        std::fs::write(
            collab_dir.join("note-1.yjs"),
            b".nevo/assets/pending-migration.png",
        )
        .expect("write legacy yjs state");

        // Already migrated and archived: `.nevo/collab-legacy-<ts>/<id>.yjs`.
        let archived_image = assets_dir.join("archived-migration.png");
        std::fs::write(&archived_image, b"png-bytes").expect("write image");
        let archived_collab_dir = Path::new(&workspace_path).join(".nevo/collab-legacy-1234567890");
        std::fs::create_dir_all(&archived_collab_dir).expect("archived collab dir");
        std::fs::write(
            archived_collab_dir.join("note-2.yjs"),
            b".nevo/assets/archived-migration.png",
        )
        .expect("write archived legacy yjs state");

        cleanup_orphaned_assets_sync(workspace_path).expect("cleanup");

        assert!(
            pending_image.exists(),
            "an asset referenced only from a not-yet-migrated .nevo/collab must survive GC"
        );
        assert!(
            archived_image.exists(),
            "an asset referenced only from a .nevo/collab-legacy-* backup must survive GC"
        );
    }
}
