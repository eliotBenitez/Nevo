use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::Duration;

use rusqlite::Connection;

use crate::commands::folder::load_manifest;
use crate::commands::note::{note_path, NoteDocument};
use crate::commands::workspace::FolderMeta;

pub(super) struct NoteMetaInfo {
    pub(super) title: String,
    pub(super) icon: String,
    pub(super) folder_id: Option<String>,
    pub(super) folder_path: String,
    pub(super) tags: Vec<String>,
}

fn collect_folder_notes(
    folders: &[FolderMeta],
    parents: &mut Vec<String>,
    tags_by_note: &mut HashMap<String, Vec<String>>,
    out: &mut HashMap<String, NoteMetaInfo>,
) {
    for folder in folders {
        parents.push(folder.title.clone());
        let folder_path = parents.join(" / ");
        for meta in &folder.notes {
            let tags = tags_by_note.remove(&meta.id).unwrap_or_default();
            out.insert(
                meta.id.clone(),
                NoteMetaInfo {
                    title: meta.title.clone(),
                    icon: meta.icon.clone(),
                    folder_id: Some(folder.id.clone()),
                    folder_path: folder_path.clone(),
                    tags,
                },
            );
        }
        collect_folder_notes(&folder.children, parents, tags_by_note, out);
        parents.pop();
    }
}

fn read_note_tags(workspace_path: &str, note_id: &str) -> Vec<String> {
    let Ok(path) = note_path(workspace_path, note_id) else {
        return Vec::new();
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(doc) = serde_json::from_str::<NoteDocument>(&raw) else {
        return Vec::new();
    };
    doc.properties
        .map(|p| p.tags)
        .unwrap_or_default()
        .into_iter()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect()
}

/// Loads tags in bulk from `.nevo/notes.sqlite` when available, falling back to
/// reading individual `.nevo` files only for `active_note_ids` absent from the index.
fn load_tags_for_active_notes(
    workspace_path: &str,
    active_note_ids: &HashSet<String>,
) -> HashMap<String, Vec<String>> {
    let mut tags_by_note: HashMap<String, Vec<String>> = HashMap::new();
    if active_note_ids.is_empty() {
        return tags_by_note;
    }

    let index_path = Path::new(workspace_path).join(".nevo").join("notes.sqlite");
    let mut indexed_notes = HashSet::new();
    if index_path.is_file() {
        if let Ok(conn) = Connection::open(index_path) {
            let _ = conn.busy_timeout(Duration::from_secs(2));
            if let Ok(mut idx_stmt) = conn.prepare("SELECT note_id FROM notes_index") {
                if let Ok(rows) = idx_stmt.query_map([], |row| row.get::<_, String>(0)) {
                    for id in rows.flatten() {
                        indexed_notes.insert(id);
                    }
                }
            }
            if let Ok(mut tag_stmt) = conn.prepare("SELECT note_id, tag FROM note_tags") {
                if let Ok(rows) = tag_stmt.query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                }) {
                    for (note_id, tag) in rows.flatten() {
                        if active_note_ids.contains(&note_id) {
                            let trimmed = tag.trim();
                            if !trimmed.is_empty() {
                                tags_by_note
                                    .entry(note_id)
                                    .or_default()
                                    .push(trimmed.to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    for note_id in active_note_ids {
        if !indexed_notes.contains(note_id) {
            let tags = read_note_tags(workspace_path, note_id);
            if !tags.is_empty() {
                tags_by_note.insert(note_id.clone(), tags);
            }
        }
    }

    tags_by_note
}

pub(super) fn load_note_meta_map(
    workspace_path: &str,
    active_note_ids: &HashSet<String>,
) -> Result<HashMap<String, NoteMetaInfo>, String> {
    let manifest = load_manifest(workspace_path)?;
    let mut tags_by_note = load_tags_for_active_notes(workspace_path, active_note_ids);
    let mut map = HashMap::new();
    for meta in &manifest.root_notes {
        let tags = tags_by_note.remove(&meta.id).unwrap_or_default();
        map.insert(
            meta.id.clone(),
            NoteMetaInfo {
                title: meta.title.clone(),
                icon: meta.icon.clone(),
                folder_id: None,
                folder_path: String::new(),
                tags,
            },
        );
    }
    collect_folder_notes(&manifest.tree, &mut Vec::new(), &mut tags_by_note, &mut map);
    Ok(map)
}
