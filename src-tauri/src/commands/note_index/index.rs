use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};

use rusqlite::{params, Connection, Transaction};

use super::pdf_index::{
    prune_unreferenced_pdfs_tx, remove_note_pdf_links_tx, sync_note_pdf_links_tx,
};
use super::schema::{is_backfilled, mark_backfilled, open_notes_index};
use crate::commands::note::{
    build_preview_text, flatten_note_blocks, normalize_tags, notebook_page_count,
    preview_document_kind, NoteDocument, NoteProperties, NoteStatus, NoteType, PREVIEW_LIMIT,
};
use crate::commands::workspace::FolderMeta;

#[derive(Clone, Debug)]
pub(crate) struct IndexedNoteProperty {
    pub key: String,
    pub key_lower: String,
    pub prop_type: String,
    pub value_text: String,
    pub value_text_lower: String,
    pub value_num: Option<f64>,
}

pub(crate) fn extract_custom_properties(
    properties: Option<&NoteProperties>,
) -> Vec<IndexedNoteProperty> {
    let Some(custom) = properties
        .and_then(|p| p.extra.get("custom"))
        .and_then(|v| v.as_array())
    else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in custom {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let key = obj
            .get("key")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        if key.is_empty() {
            continue;
        }
        let prop_type = obj.get("type").and_then(|v| v.as_str()).unwrap_or("text");
        let key_lower = key.to_lowercase();
        let value = obj.get("value");

        match prop_type {
            "multi_select" => {
                if let Some(arr) = value.and_then(|v| v.as_array()) {
                    for chip in arr {
                        let Some(s) = chip.as_str().map(str::trim).filter(|s| !s.is_empty()) else {
                            continue;
                        };
                        out.push(IndexedNoteProperty {
                            key: key.to_string(),
                            key_lower: key_lower.clone(),
                            prop_type: prop_type.to_string(),
                            value_text: s.to_string(),
                            value_text_lower: s.to_lowercase(),
                            value_num: None,
                        });
                    }
                }
            }
            "number" => {
                let num = value.and_then(|v| {
                    v.as_f64()
                        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<f64>().ok()))
                });
                let text = num
                    .filter(|n| n.is_finite())
                    .map(|n| n.to_string())
                    .unwrap_or_default();
                out.push(IndexedNoteProperty {
                    key: key.to_string(),
                    key_lower,
                    prop_type: prop_type.to_string(),
                    value_text_lower: text.to_lowercase(),
                    value_text: text,
                    value_num: num.filter(|n| n.is_finite()),
                });
            }
            "checkbox" => {
                let checked = value.and_then(|v| v.as_bool()).unwrap_or(false);
                let text = if checked { "true" } else { "false" }.to_string();
                out.push(IndexedNoteProperty {
                    key: key.to_string(),
                    key_lower,
                    prop_type: prop_type.to_string(),
                    value_text_lower: text.clone(),
                    value_text: text,
                    value_num: None,
                });
            }
            _ => {
                let text = value
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .unwrap_or("")
                    .to_string();
                out.push(IndexedNoteProperty {
                    key: key.to_string(),
                    key_lower,
                    prop_type: prop_type.to_string(),
                    value_text_lower: text.to_lowercase(),
                    value_text: text,
                    value_num: None,
                });
            }
        }
    }
    out
}

fn backfill_lock(workspace_str: &str) -> Arc<Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();
    let map = LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    guard
        .entry(workspace_str.to_string())
        .or_insert_with(|| Arc::new(Mutex::new(())))
        .clone()
}

/// Opens `notes.sqlite` once and ensures the one-time workspace backfill has
/// run, returning the open connection. Serializes backfill per workspace so
/// concurrent startup readers do not run overlapping `reindex_all` rebuilds.
pub(crate) fn open_backfilled_notes_index(
    workspace: &Path,
    workspace_str: &str,
) -> Result<Connection, String> {
    let connection = open_notes_index(workspace)?;
    if is_backfilled(&connection)? {
        return Ok(connection);
    }
    drop(connection);

    let lock = backfill_lock(workspace_str);
    let _guard = lock.lock().map_err(|error| error.to_string())?;

    let connection = open_notes_index(workspace)?;
    if !is_backfilled(&connection)? {
        drop(connection);
        reindex_all(workspace_str)?;
        return open_notes_index(workspace);
    }
    Ok(connection)
}

/// Builds an FTS5 AND-prefix query (`"tok1"* "tok2"*`) from alphanumeric
/// tokens. Returns `None` if no alphanumeric tokens are present.
pub(crate) fn build_fts_prefix_query(query: &str) -> Option<String> {
    let tokens: Vec<String> = query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|tok| !tok.is_empty())
        .map(|tok| format!("\"{}\"*", tok.replace('"', "")))
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" "))
    }
}

/// Builds an FTS5 OR-prefix query (`"k1"* OR "k2"*`) from normalized keys.
pub(crate) fn build_fts_or_prefix_query(keys: &[String]) -> Option<String> {
    let tokens: Vec<String> = keys
        .iter()
        .filter(|k| !k.is_empty())
        .map(|k| format!("\"{}\"*", k.replace('"', "")))
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" OR "))
    }
}

/// Writes/updates a single note's row and replaces its tag rows inside one
/// transaction (delete-then-insert), mirroring `database::replace_records`.
#[allow(clippy::too_many_arguments, dead_code)]
pub fn upsert_note(
    workspace: &Path,
    note_id: &str,
    title: &str,
    folder_id: Option<&str>,
    folder_path: &str,
    note_type: Option<&str>,
    status: Option<&str>,
    date: Option<&str>,
    created_at: &str,
    updated_at: &str,
    tags: &[String],
) -> Result<(), String> {
    let mut connection = open_notes_index(workspace)?;
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    upsert_note_tx(
        &transaction,
        note_id,
        title,
        "",
        folder_id,
        folder_path,
        note_type,
        status,
        date,
        created_at,
        updated_at,
        "",
        None,
        None,
        tags,
        &[],
        &[],
    )?;
    transaction.commit().map_err(|error| error.to_string())
}

/// Convenience wrapper for the note write paths (`create_note`/`save_note`/
/// trash restore): extracts the indexable fields straight out of a
/// `NoteDocument` + its manifest-derived folder path.
pub fn upsert_note_document(
    workspace_path: &str,
    note: &NoteDocument,
    folder_path: &str,
) -> Result<(), String> {
    let properties = note.properties.as_ref();
    let tags = properties
        .map(|p| normalize_tags(&p.tags))
        .unwrap_or_default();
    let note_type = properties
        .and_then(|p| p.note_type.as_ref())
        .and_then(note_type_str);
    let status = properties
        .and_then(|p| p.status.as_ref())
        .and_then(note_status_str);
    let date = properties.and_then(|p| p.date.clone());
    let preview_text = build_preview_text(&note.content, PREVIEW_LIMIT);
    let document_kind = preview_document_kind(&note.extra);
    let page_count = notebook_page_count(&note.extra).map(|n| n as i64);
    let blocks = flatten_note_blocks(&note.content);
    let custom_props = extract_custom_properties(properties);

    let workspace = Path::new(workspace_path);
    let mut connection = open_notes_index(workspace)?;
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    upsert_note_tx(
        &transaction,
        &note.id,
        &note.title,
        &note.icon,
        note.folder_id.as_deref(),
        folder_path,
        note_type.as_deref(),
        status.as_deref(),
        date.as_deref(),
        &note.created_at,
        &note.updated_at,
        &preview_text,
        document_kind,
        page_count,
        &tags,
        &blocks,
        &custom_props,
    )?;
    let pdf_links_touched =
        sync_note_pdf_links_tx(&transaction, workspace, &note.id, &note.content)?;
    if pdf_links_touched {
        prune_unreferenced_pdfs_tx(&transaction)?;
    }
    transaction.commit().map_err(|error| error.to_string())
}

/// Removes a note's index row and its tag rows. Safe to call for a note that
/// was never indexed (e.g. index missing/lazily-populated) — deletes affect
/// zero rows and are not an error.
pub fn remove_note(workspace: &Path, note_id: &str) -> Result<(), String> {
    let mut connection = open_notes_index(workspace)?;
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    remove_note_tx(&transaction, note_id)?;
    prune_unreferenced_pdfs_tx(&transaction)?;
    transaction.commit().map_err(|error| error.to_string())
}

/// Removes multiple notes in a single SQLite transaction and prunes
/// unreferenced PDFs once at the end.
pub(crate) fn remove_notes(workspace: &Path, note_ids: &[String]) -> Result<(), String> {
    if note_ids.is_empty() {
        return Ok(());
    }
    let mut connection = open_notes_index(workspace)?;
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    for note_id in note_ids {
        remove_note_tx(&transaction, note_id)?;
    }
    prune_unreferenced_pdfs_tx(&transaction)?;
    transaction.commit().map_err(|error| error.to_string())
}

/// Rebuilds the entire index from the workspace manifest + note files on
/// disk, mirroring `sidebar::list_sidebar_note_previews_impl`'s manifest walk.
/// Used as a lazy backfill when the index is missing/empty. Returns the
/// number of notes indexed.
pub fn reindex_all(workspace_path: &str) -> Result<usize, String> {
    let manifest = crate::commands::folder::load_manifest(workspace_path)?;

    let mut entries: Vec<(crate::commands::workspace::NoteMeta, String)> = manifest
        .root_notes
        .iter()
        .cloned()
        .map(|note| (note, String::new()))
        .collect();
    collect_folder_notes(&manifest.tree, &mut Vec::new(), &mut entries);

    struct ParsedIndexEntry {
        note: NoteDocument,
        folder_id: Option<String>,
        folder_path: String,
        tags: Vec<String>,
        note_type: Option<String>,
        status: Option<String>,
        date: Option<String>,
        preview_text: String,
        document_kind: Option<&'static str>,
        page_count: Option<i64>,
        blocks: Vec<String>,
        custom_props: Vec<IndexedNoteProperty>,
    }

    // Read & parse all notes BEFORE opening the SQLite write transaction so note
    // JSON disk I/O happens outside the DB write lock (note: unextracted PDFs may
    // still be extracted during `sync_note_pdf_links_tx` below).
    let mut parsed_entries = Vec::with_capacity(entries.len());
    for (meta, folder_path) in entries {
        let Ok(note) = read_note_document(workspace_path, &meta.id) else {
            continue;
        };
        let properties = note.properties.as_ref();
        let tags = properties
            .map(|p| normalize_tags(&p.tags))
            .unwrap_or_default();
        let note_type = properties
            .and_then(|p| p.note_type.as_ref())
            .and_then(note_type_str);
        let status = properties
            .and_then(|p| p.status.as_ref())
            .and_then(note_status_str);
        let date = properties.and_then(|p| p.date.clone());
        let preview_text = build_preview_text(&note.content, PREVIEW_LIMIT);
        let document_kind = preview_document_kind(&note.extra);
        let page_count = notebook_page_count(&note.extra).map(|n| n as i64);
        let blocks = flatten_note_blocks(&note.content);
        let custom_props = extract_custom_properties(properties);

        parsed_entries.push(ParsedIndexEntry {
            note,
            folder_id: meta.folder_id,
            folder_path,
            tags,
            note_type,
            status,
            date,
            preview_text,
            document_kind,
            page_count,
            blocks,
            custom_props,
        });
    }

    let workspace_root = Path::new(workspace_path);
    let mut connection = open_notes_index(workspace_root)?;
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    transaction
        .execute_batch(
            "DELETE FROM note_blocks_fts;
             DELETE FROM note_blocks;
             DELETE FROM notes_index;
             DELETE FROM note_tags;
             DELETE FROM note_properties;
             DELETE FROM note_pdf_links;",
        )
        .map_err(|error| error.to_string())?;

    let mut indexed = 0usize;
    for entry in &parsed_entries {
        upsert_note_tx(
            &transaction,
            &entry.note.id,
            &entry.note.title,
            &entry.note.icon,
            entry.folder_id.as_deref(),
            &entry.folder_path,
            entry.note_type.as_deref(),
            entry.status.as_deref(),
            entry.date.as_deref(),
            &entry.note.created_at,
            &entry.note.updated_at,
            &entry.preview_text,
            entry.document_kind,
            entry.page_count,
            &entry.tags,
            &entry.blocks,
            &entry.custom_props,
        )?;
        sync_note_pdf_links_tx(
            &transaction,
            workspace_root,
            &entry.note.id,
            &entry.note.content,
        )?;
        indexed += 1;
    }

    prune_unreferenced_pdfs_tx(&transaction)?;
    mark_backfilled(&transaction)?;
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(indexed)
}

/// Recomputes `notes_index.folder_path` for every folder in `tree` after a
/// folder rename (including nested subfolders).
pub(crate) fn update_folder_paths(workspace_path: &str, tree: &[FolderMeta]) -> Result<(), String> {
    let mut paths = HashMap::new();
    collect_folder_paths(tree, &mut Vec::new(), &mut paths);
    if paths.is_empty() {
        return Ok(());
    }
    let mut connection = open_notes_index(Path::new(workspace_path))?;
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    {
        let mut stmt = transaction
            .prepare_cached("UPDATE notes_index SET folder_path = ?1 WHERE folder_id = ?2")
            .map_err(|error| error.to_string())?;
        for (folder_id, folder_path) in &paths {
            stmt.execute(params![folder_path, folder_id])
                .map_err(|error| error.to_string())?;
        }
    }
    transaction.commit().map_err(|error| error.to_string())
}

fn collect_folder_paths(
    tree: &[FolderMeta],
    parents: &mut Vec<String>,
    out: &mut HashMap<String, String>,
) {
    for folder in tree {
        parents.push(folder.title.clone());
        out.insert(folder.id.clone(), parents.join(" / "));
        collect_folder_paths(&folder.children, parents, out);
        parents.pop();
    }
}

/// Returns the human-readable folder path ("Parent / Child") for a folder id
/// by walking the manifest tree, mirroring
/// `sidebar::collect_folder_notes`'s path-building. Returns an empty string
/// for `None` (root) or an id that is no longer present in the tree.
pub fn folder_path_for_id(tree: &[FolderMeta], folder_id: Option<&str>) -> String {
    let Some(folder_id) = folder_id else {
        return String::new();
    };
    find_folder_path(tree, folder_id, &mut Vec::new()).unwrap_or_default()
}

fn find_folder_path(
    tree: &[FolderMeta],
    folder_id: &str,
    parents: &mut Vec<String>,
) -> Option<String> {
    for folder in tree {
        parents.push(folder.title.clone());
        if folder.id == folder_id {
            return Some(parents.join(" / "));
        }
        if let Some(path) = find_folder_path(&folder.children, folder_id, parents) {
            return Some(path);
        }
        parents.pop();
    }
    None
}

fn collect_folder_notes(
    folders: &[FolderMeta],
    parents: &mut Vec<String>,
    entries: &mut Vec<(crate::commands::workspace::NoteMeta, String)>,
) {
    for folder in folders {
        parents.push(folder.title.clone());
        let folder_path = parents.join(" / ");
        for note in &folder.notes {
            entries.push((note.clone(), folder_path.clone()));
        }
        collect_folder_notes(&folder.children, parents, entries);
        parents.pop();
    }
}

fn read_note_document(workspace_path: &str, note_id: &str) -> Result<NoteDocument, String> {
    let path = crate::commands::note::note_path(workspace_path, note_id)?;
    let content = std::fs::read_to_string(&path).map_err(|error| error.to_string())?;
    serde_json::from_str(&content).map_err(|error| error.to_string())
}

fn note_type_str(value: &NoteType) -> Option<String> {
    serde_json::to_value(value)
        .ok()
        .and_then(|value| value.as_str().map(str::to_owned))
}

fn note_status_str(value: &NoteStatus) -> Option<String> {
    serde_json::to_value(value)
        .ok()
        .and_then(|value| value.as_str().map(str::to_owned))
}

#[allow(clippy::too_many_arguments)]
fn upsert_note_tx(
    transaction: &Transaction,
    note_id: &str,
    title: &str,
    icon: &str,
    folder_id: Option<&str>,
    folder_path: &str,
    note_type: Option<&str>,
    status: Option<&str>,
    date: Option<&str>,
    created_at: &str,
    updated_at: &str,
    preview_text: &str,
    document_kind: Option<&str>,
    notebook_page_count: Option<i64>,
    tags: &[String],
    blocks: &[String],
    custom_props: &[IndexedNoteProperty],
) -> Result<(), String> {
    {
        let mut stmt = transaction
            .prepare_cached(
                "INSERT INTO notes_index(
                   note_id, title, icon, folder_id, folder_path, note_type, status, date,
                   created_at, updated_at, preview_text, document_kind, notebook_page_count
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                 ON CONFLICT(note_id) DO UPDATE SET
                   title = excluded.title,
                   icon = excluded.icon,
                   folder_id = excluded.folder_id,
                   folder_path = excluded.folder_path,
                   note_type = excluded.note_type,
                   status = excluded.status,
                   date = excluded.date,
                   created_at = excluded.created_at,
                   updated_at = excluded.updated_at,
                   preview_text = excluded.preview_text,
                   document_kind = excluded.document_kind,
                   notebook_page_count = excluded.notebook_page_count",
            )
            .map_err(|error| error.to_string())?;
        stmt.execute(params![
            note_id,
            title,
            icon,
            folder_id,
            folder_path,
            note_type,
            status,
            date,
            created_at,
            updated_at,
            preview_text,
            document_kind,
            notebook_page_count,
        ])
        .map_err(|error| error.to_string())?;
    }

    {
        let mut del_tags = transaction
            .prepare_cached("DELETE FROM note_tags WHERE note_id = ?1")
            .map_err(|error| error.to_string())?;
        del_tags
            .execute(params![note_id])
            .map_err(|error| error.to_string())?;
    }
    if !tags.is_empty() {
        let mut ins_tag = transaction
            .prepare_cached("INSERT INTO note_tags(note_id, tag, tag_lower) VALUES (?1, ?2, ?3)")
            .map_err(|error| error.to_string())?;
        for tag in tags {
            let tag_lower = tag.to_lowercase();
            ins_tag
                .execute(params![note_id, tag, tag_lower])
                .map_err(|error| error.to_string())?;
        }
    }

    {
        let mut del_props = transaction
            .prepare_cached("DELETE FROM note_properties WHERE note_id = ?1")
            .map_err(|error| error.to_string())?;
        del_props
            .execute(params![note_id])
            .map_err(|error| error.to_string())?;
    }
    if !custom_props.is_empty() {
        let mut ins_prop = transaction
            .prepare_cached(
                "INSERT INTO note_properties(
                   note_id, prop_key, prop_key_lower, prop_type, value_text, value_text_lower, value_num
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )
            .map_err(|error| error.to_string())?;
        for prop in custom_props {
            ins_prop
                .execute(params![
                    note_id,
                    prop.key,
                    prop.key_lower,
                    prop.prop_type,
                    prop.value_text,
                    prop.value_text_lower,
                    prop.value_num,
                ])
                .map_err(|error| error.to_string())?;
        }
    }

    // Delete old FTS entries before deleting from note_blocks (external-content FTS5).
    {
        let mut del_fts = transaction
            .prepare_cached(
                "INSERT INTO note_blocks_fts(note_blocks_fts, rowid, text)
                 SELECT 'delete', id, text FROM note_blocks WHERE note_id = ?1",
            )
            .map_err(|error| error.to_string())?;
        del_fts
            .execute(params![note_id])
            .map_err(|error| error.to_string())?;
    }
    {
        let mut del_blocks = transaction
            .prepare_cached("DELETE FROM note_blocks WHERE note_id = ?1")
            .map_err(|error| error.to_string())?;
        del_blocks
            .execute(params![note_id])
            .map_err(|error| error.to_string())?;
    }
    if !blocks.is_empty() {
        let mut ins_block = transaction
            .prepare_cached(
                "INSERT INTO note_blocks(note_id, block_index, text)
                 VALUES (?1, ?2, ?3)",
            )
            .map_err(|error| error.to_string())?;
        let mut ins_fts = transaction
            .prepare_cached("INSERT INTO note_blocks_fts(rowid, text) VALUES (?1, ?2)")
            .map_err(|error| error.to_string())?;
        for (idx, text) in blocks.iter().enumerate() {
            ins_block
                .execute(params![note_id, idx as i64, text])
                .map_err(|error| error.to_string())?;
            let rowid = transaction.last_insert_rowid();
            ins_fts
                .execute(params![rowid, text])
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn remove_note_tx(transaction: &Transaction, note_id: &str) -> Result<(), String> {
    {
        let mut del_fts = transaction
            .prepare_cached(
                "INSERT INTO note_blocks_fts(note_blocks_fts, rowid, text)
                 SELECT 'delete', id, text FROM note_blocks WHERE note_id = ?1",
            )
            .map_err(|error| error.to_string())?;
        del_fts
            .execute(params![note_id])
            .map_err(|error| error.to_string())?;
    }
    {
        let mut del_blocks = transaction
            .prepare_cached("DELETE FROM note_blocks WHERE note_id = ?1")
            .map_err(|error| error.to_string())?;
        del_blocks
            .execute(params![note_id])
            .map_err(|error| error.to_string())?;
    }
    {
        let mut del_note = transaction
            .prepare_cached("DELETE FROM notes_index WHERE note_id = ?1")
            .map_err(|error| error.to_string())?;
        del_note
            .execute(params![note_id])
            .map_err(|error| error.to_string())?;
    }
    {
        let mut del_tags = transaction
            .prepare_cached("DELETE FROM note_tags WHERE note_id = ?1")
            .map_err(|error| error.to_string())?;
        del_tags
            .execute(params![note_id])
            .map_err(|error| error.to_string())?;
    }
    {
        let mut del_props = transaction
            .prepare_cached("DELETE FROM note_properties WHERE note_id = ?1")
            .map_err(|error| error.to_string())?;
        del_props
            .execute(params![note_id])
            .map_err(|error| error.to_string())?;
    }
    remove_note_pdf_links_tx(transaction, note_id)?;
    Ok(())
}

/// `tauri::command` entry point for an explicit/forced rebuild, e.g. when the
/// frontend detects a stale index for a workspace that has notes. Also
/// (re)marks the workspace as backfilled so `query_notes_impl`'s one-time
/// lazy backfill does not immediately redo the same walk.
#[tauri::command]
pub async fn reindex_notes(workspace_path: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = crate::commands::path_utils::normalize_workspace_path(&workspace_path)?;
        let indexed = reindex_all(&workspace.to_string_lossy())?;
        let connection = open_notes_index(&workspace)?;
        mark_backfilled(&connection)?;
        Ok(indexed)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::note::{NoteProperties, NoteStatus, NoteType};

    fn sample_note(id: &str, folder_id: Option<&str>) -> NoteDocument {
        NoteDocument {
            id: id.to_string(),
            title: format!("Note {id}"),
            icon: "📄".to_string(),
            cover: None,
            folder_id: folder_id.map(str::to_string),
            created_at: "2024-01-01T00:00:00Z".to_string(),
            updated_at: "2024-01-02T00:00:00Z".to_string(),
            properties: Some(NoteProperties {
                note_type: Some(NoteType::Task),
                tags: vec!["alpha".to_string(), "beta".to_string()],
                date: Some("2024-01-15".to_string()),
                status: Some(NoteStatus::Active),
                extra: Default::default(),
            }),
            content: serde_json::json!({ "type": "doc", "content": [] }),
            canvas: None,
            extra: Default::default(),
        }
    }

    #[test]
    fn upsert_then_query_round_trips_fields_and_tags() {
        let workspace =
            std::env::temp_dir().join(format!("nevo-note-index-{}", uuid::Uuid::new_v4()));
        let note = sample_note("note-1", None);

        upsert_note_document(&workspace.to_string_lossy(), &note, "").expect("upsert note");

        let connection = open_notes_index(&workspace).expect("open index");
        let (title, note_type, status, date): (
            String,
            Option<String>,
            Option<String>,
            Option<String>,
        ) = connection
            .query_row(
                "SELECT title, note_type, status, date FROM notes_index WHERE note_id = ?1",
                params!["note-1"],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .expect("read row");
        assert_eq!(title, "Note note-1");
        assert_eq!(note_type.as_deref(), Some("task"));
        assert_eq!(status.as_deref(), Some("active"));
        assert_eq!(date.as_deref(), Some("2024-01-15"));

        let mut tag_statement = connection
            .prepare("SELECT tag FROM note_tags WHERE note_id = ?1 ORDER BY tag")
            .expect("prepare tags");
        let tags: Vec<String> = tag_statement
            .query_map(params!["note-1"], |row| row.get(0))
            .expect("query tags")
            .collect::<Result<_, _>>()
            .expect("collect tags");
        assert_eq!(tags, vec!["alpha".to_string(), "beta".to_string()]);

        let _ = std::fs::remove_dir_all(workspace);
    }

    #[test]
    fn upsert_twice_replaces_properties_and_tags() {
        let workspace =
            std::env::temp_dir().join(format!("nevo-note-index-{}", uuid::Uuid::new_v4()));
        let mut note = sample_note("note-1", None);
        upsert_note_document(&workspace.to_string_lossy(), &note, "").expect("first upsert");

        note.properties = Some(NoteProperties {
            note_type: Some(NoteType::Idea),
            tags: vec!["gamma".to_string()],
            date: None,
            status: Some(NoteStatus::Done),
            extra: Default::default(),
        });
        upsert_note_document(&workspace.to_string_lossy(), &note, "Folder").expect("second upsert");

        let connection = open_notes_index(&workspace).expect("open index");
        let (note_type, status, folder_path): (Option<String>, Option<String>, String) = connection
            .query_row(
                "SELECT note_type, status, folder_path FROM notes_index WHERE note_id = ?1",
                params!["note-1"],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("read updated row");
        assert_eq!(note_type.as_deref(), Some("idea"));
        assert_eq!(status.as_deref(), Some("done"));
        assert_eq!(folder_path, "Folder");

        let mut tag_statement = connection
            .prepare("SELECT tag FROM note_tags WHERE note_id = ?1")
            .expect("prepare tags");
        let tags: Vec<String> = tag_statement
            .query_map(params!["note-1"], |row| row.get(0))
            .expect("query tags")
            .collect::<Result<_, _>>()
            .expect("collect tags");
        assert_eq!(tags, vec!["gamma".to_string()]);

        let _ = std::fs::remove_dir_all(workspace);
    }

    #[test]
    fn remove_note_drops_row_and_tags() {
        let workspace =
            std::env::temp_dir().join(format!("nevo-note-index-{}", uuid::Uuid::new_v4()));
        let note = sample_note("note-1", None);
        upsert_note_document(&workspace.to_string_lossy(), &note, "").expect("upsert note");

        remove_note(&workspace, "note-1").expect("remove note");

        let connection = open_notes_index(&workspace).expect("open index");
        let row_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM notes_index WHERE note_id = ?1",
                params!["note-1"],
                |row| row.get(0),
            )
            .expect("count rows");
        assert_eq!(row_count, 0);
        let tag_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM note_tags WHERE note_id = ?1",
                params!["note-1"],
                |row| row.get(0),
            )
            .expect("count tags");
        assert_eq!(tag_count, 0);

        let _ = std::fs::remove_dir_all(workspace);
    }

    #[test]
    fn folder_path_for_id_walks_nested_tree() {
        let tree = vec![FolderMeta {
            id: "root-folder".to_string(),
            title: "Root".to_string(),
            icon: "📁".to_string(),
            parent_id: None,
            order: 0,
            children: vec![FolderMeta {
                id: "child-folder".to_string(),
                title: "Child".to_string(),
                icon: "📁".to_string(),
                parent_id: Some("root-folder".to_string()),
                order: 0,
                children: vec![],
                notes: vec![],
                extra: Default::default(),
            }],
            notes: vec![],
            extra: Default::default(),
        }];

        assert_eq!(folder_path_for_id(&tree, None), "");
        assert_eq!(folder_path_for_id(&tree, Some("missing")), "");
        assert_eq!(folder_path_for_id(&tree, Some("root-folder")), "Root");
        assert_eq!(
            folder_path_for_id(&tree, Some("child-folder")),
            "Root / Child"
        );
    }
}
