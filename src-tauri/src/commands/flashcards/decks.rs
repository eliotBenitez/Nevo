use std::path::Path;

use chrono::Utc;
use rusqlite::params;

use super::schema;
use super::types::FlashcardDeckSummary;
use crate::commands::path_utils::normalize_workspace_path;

fn validate_deck_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Deck name cannot be empty".to_string());
    }
    if trimmed.chars().count() > 120 {
        return Err("Deck name is too long".to_string());
    }
    Ok(trimmed.to_string())
}

fn validate_deck_description(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.chars().count() > 500 {
        return Err("Deck description is too long".to_string());
    }
    Ok(trimmed.to_string())
}

pub(crate) fn flashcards_create_deck_impl(
    workspace_path: &str,
    name: &str,
    description: &str,
) -> Result<FlashcardDeckSummary, String> {
    let normalized = normalize_workspace_path(workspace_path)?;
    let ws = normalized.to_string_lossy().into_owned();
    let clean_name = validate_deck_name(name)?;
    let clean_desc = validate_deck_description(description)?;

    let conn = schema::open_flashcards_db(Path::new(&ws))?;
    let id = uuid::Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();

    conn.execute(
        "INSERT INTO decks (id, name, description, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?4)",
        params![id, clean_name, clean_desc, now],
    )
    .map_err(|error| error.to_string())?;

    Ok(FlashcardDeckSummary {
        id,
        name: clean_name,
        description: clean_desc,
        total_count: 0,
        due_count: 0,
        new_count: 0,
        suspended_count: 0,
    })
}

pub(crate) fn flashcards_update_deck_impl(
    workspace_path: &str,
    deck_id: &str,
    name: &str,
    description: &str,
) -> Result<FlashcardDeckSummary, String> {
    let deck_id = deck_id.trim();
    if deck_id.is_empty() {
        return Err("Invalid deck id".to_string());
    }
    let normalized = normalize_workspace_path(workspace_path)?;
    let ws = normalized.to_string_lossy().into_owned();
    let clean_name = validate_deck_name(name)?;
    let clean_desc = validate_deck_description(description)?;

    let conn = schema::open_flashcards_db(Path::new(&ws))?;
    let now = Utc::now().to_rfc3339();
    let updated = conn
        .execute(
            "UPDATE decks SET name = ?2, description = ?3, updated_at = ?4 WHERE id = ?1",
            params![deck_id, clean_name, clean_desc, now],
        )
        .map_err(|error| error.to_string())?;
    if updated == 0 {
        return Err("Deck not found".to_string());
    }

    let now_iso = now;
    let mut stmt = conn
        .prepare(
            "SELECT suspended, state, due FROM flashcards
             WHERE deck_id = ?1 AND active = 1",
        )
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([deck_id], |row| {
            Ok((
                row.get::<_, i32>(0)?,
                row.get::<_, i32>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|error| error.to_string())?;

    let mut total_count = 0usize;
    let mut due_count = 0usize;
    let mut new_count = 0usize;
    let mut suspended_count = 0usize;
    for row in rows {
        let (suspended, state, due) = row.map_err(|error| error.to_string())?;
        if suspended != 0 {
            suspended_count += 1;
            continue;
        }
        total_count += 1;
        if due <= now_iso {
            due_count += 1;
        }
        if state == 0 {
            new_count += 1;
        }
    }

    Ok(FlashcardDeckSummary {
        id: deck_id.to_string(),
        name: clean_name,
        description: clean_desc,
        total_count,
        due_count,
        new_count,
        suspended_count,
    })
}

pub(crate) fn flashcards_delete_deck_impl(
    workspace_path: &str,
    deck_id: &str,
) -> Result<(), String> {
    let deck_id = deck_id.trim();
    if deck_id.is_empty() {
        return Err("Invalid deck id".to_string());
    }
    let normalized = normalize_workspace_path(workspace_path)?;
    let ws = normalized.to_string_lossy().into_owned();
    let mut conn = schema::open_flashcards_db(Path::new(&ws))?;

    let tx = conn.transaction().map_err(|error| error.to_string())?;
    tx.execute(
        "DELETE FROM review_logs
         WHERE card_id IN (SELECT id FROM flashcards WHERE deck_id = ?1)",
        [deck_id],
    )
    .map_err(|error| error.to_string())?;
    tx.execute("DELETE FROM flashcards WHERE deck_id = ?1", [deck_id])
        .map_err(|error| error.to_string())?;
    let deleted = tx
        .execute("DELETE FROM decks WHERE id = ?1", [deck_id])
        .map_err(|error| error.to_string())?;
    if deleted == 0 {
        return Err("Deck not found".to_string());
    }
    tx.commit().map_err(|error| error.to_string())?;
    Ok(())
}
