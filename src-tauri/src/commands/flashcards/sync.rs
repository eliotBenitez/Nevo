use std::collections::HashSet;
use std::path::Path;

use chrono::Utc;
use rusqlite::{params, Connection};
use serde_json::Value;

use super::extract::{extract_cards_from_content, ExtractedCard};
use super::schema::{flashcards_db_path, is_backfilled, mark_backfilled, open_flashcards_db};
use crate::commands::folder::load_manifest;
use crate::commands::note::{note_path, NoteDocument};
use crate::commands::workspace::FolderMeta;

pub(super) fn upsert_note_cards_on_conn(
    conn: &mut Connection,
    note_id: &str,
    cards: &[ExtractedCard],
    now: &str,
) -> Result<(), String> {
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    {
        let mut upsert_stmt = tx
            .prepare(
                "INSERT INTO flashcards (
                   id, note_id, card_kind, front, back, hint, cloze_index,
                   active, suspended, state, stability, difficulty, elapsed_days,
                   scheduled_days, reps, lapses, due, last_review, created_at, updated_at
                 ) VALUES (
                   ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                   1, 0, 0, 0.0, 0.0, 0.0,
                   0.0, 0, 0, ?8, NULL, ?8, ?8
                 )
                 ON CONFLICT(id) DO UPDATE SET
                   note_id = excluded.note_id,
                   card_kind = excluded.card_kind,
                   front = excluded.front,
                   back = excluded.back,
                   hint = excluded.hint,
                   cloze_index = excluded.cloze_index,
                   active = 1,
                   updated_at = excluded.updated_at",
            )
            .map_err(|error| error.to_string())?;

        for card in cards {
            upsert_stmt
                .execute(params![
                    card.id,
                    note_id,
                    card.card_kind,
                    card.front,
                    card.back,
                    card.hint,
                    card.cloze_index,
                    now
                ])
                .map_err(|error| error.to_string())?;
        }
    }

    let keep_ids: HashSet<&str> = cards.iter().map(|c| c.id.as_str()).collect();
    let existing_ids: Vec<String> = {
        let mut select_stmt = tx
            .prepare("SELECT id FROM flashcards WHERE note_id = ?1 AND active = 1")
            .map_err(|error| error.to_string())?;
        let rows = select_stmt
            .query_map([note_id], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?;
        let mut ids = Vec::new();
        for row in rows {
            ids.push(row.map_err(|error| error.to_string())?);
        }
        ids
    };

    {
        let mut deactivate_stmt = tx
            .prepare("UPDATE flashcards SET active = 0, updated_at = ?2 WHERE id = ?1")
            .map_err(|error| error.to_string())?;
        for id in existing_ids {
            if !keep_ids.contains(id.as_str()) {
                deactivate_stmt
                    .execute(params![id, now])
                    .map_err(|error| error.to_string())?;
            }
        }
    }

    tx.commit().map_err(|error| error.to_string())?;
    Ok(())
}

/// Syncs flashcards extracted from a single note into `.nevo/flashcards.sqlite`.
/// Preserves existing FSRS scheduling fields (`state`, `stability`, `difficulty`,
/// `due`, `reps`, `lapses`) when card content is edited, and deactivates cards
/// removed from the note instead of deleting their review history.
pub fn sync_note_flashcards(
    workspace_path: &str,
    note_id: &str,
    content: &Value,
) -> Result<(), String> {
    if !flashcards_db_path(Path::new(workspace_path)).is_file() {
        return Ok(());
    }
    let mut conn = open_flashcards_db(Path::new(workspace_path))?;
    let cards = extract_cards_from_content(note_id, content);
    let now = Utc::now().to_rfc3339();
    upsert_note_cards_on_conn(&mut conn, note_id, &cards, &now)
}

pub fn deactivate_note_flashcards(workspace_path: &str, note_id: &str) -> Result<(), String> {
    if !flashcards_db_path(Path::new(workspace_path)).is_file() {
        return Ok(());
    }
    let conn = open_flashcards_db(Path::new(workspace_path))?;
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "UPDATE flashcards SET active = 0, updated_at = ?2 WHERE note_id = ?1",
        params![note_id, now],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

pub fn purge_note_flashcards(workspace_path: &str, note_id: &str) -> Result<(), String> {
    if !flashcards_db_path(Path::new(workspace_path)).is_file() {
        return Ok(());
    }
    let conn = open_flashcards_db(Path::new(workspace_path))?;
    conn.execute("DELETE FROM flashcards WHERE note_id = ?1", [note_id])
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn collect_manifest_note_ids(folders: &[FolderMeta], out: &mut Vec<String>) {
    for folder in folders {
        for note in &folder.notes {
            out.push(note.id.clone());
        }
        collect_manifest_note_ids(&folder.children, out);
    }
}

pub(super) fn sync_all_workspace_notes(workspace_path: &str, force: bool) -> Result<(), String> {
    let mut conn = open_flashcards_db(Path::new(workspace_path))?;
    if !force && is_backfilled(&conn)? {
        return Ok(());
    }

    let manifest = load_manifest(workspace_path)?;
    let mut note_ids: Vec<String> = manifest.root_notes.iter().map(|n| n.id.clone()).collect();
    collect_manifest_note_ids(&manifest.tree, &mut note_ids);

    let now = Utc::now().to_rfc3339();
    let active_note_set: HashSet<String> = note_ids.iter().cloned().collect();

    for note_id in &note_ids {
        let Ok(path) = note_path(workspace_path, note_id) else {
            continue;
        };
        let Ok(raw) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(note) = serde_json::from_str::<NoteDocument>(&raw) else {
            continue;
        };
        let is_notebook = note
            .extra
            .get("documentKind")
            .and_then(Value::as_str)
            .is_some_and(|kind| kind == "notebook");
        if is_notebook {
            continue;
        }
        let cards = extract_cards_from_content(note_id, &note.content);
        upsert_note_cards_on_conn(&mut conn, note_id, &cards, &now)?;
    }

    // Deactivate cards belonging to notes no longer present in the active manifest.
    let db_note_ids: Vec<String> = {
        let mut stmt = conn
            .prepare("SELECT DISTINCT note_id FROM flashcards WHERE active = 1")
            .map_err(|error| error.to_string())?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?;
        let mut ids = Vec::new();
        for row in rows {
            ids.push(row.map_err(|error| error.to_string())?);
        }
        ids
    };

    for db_note_id in db_note_ids {
        if !active_note_set.contains(&db_note_id) {
            conn.execute(
                "UPDATE flashcards SET active = 0, updated_at = ?2 WHERE note_id = ?1",
                params![db_note_id, now],
            )
            .map_err(|error| error.to_string())?;
        }
    }

    mark_backfilled(&conn)?;
    Ok(())
}
