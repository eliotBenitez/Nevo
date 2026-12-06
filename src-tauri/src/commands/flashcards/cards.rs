use std::collections::HashSet;
use std::path::Path;

use chrono::Utc;
use rusqlite::{params, params_from_iter, types::Value as SqlValue, Connection};

use super::schema;
use super::types::{
    CreateFlashcardInput, FlashcardItem, FlashcardListFilter, UpdateFlashcardInput,
};
use crate::commands::path_utils::normalize_workspace_path;

const DEFAULT_DECK_ID: &str = "default";

pub(super) fn parse_tags_json(raw: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(raw).unwrap_or_default()
}

fn normalize_tags(tags: Option<Vec<String>>) -> Vec<String> {
    let Some(raw_tags) = tags else {
        return Vec::new();
    };
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for tag in raw_tags {
        let trimmed = tag.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_lowercase();
        if seen.insert(lower) {
            result.push(trimmed.to_string());
            if result.len() >= 20 {
                break;
            }
        }
    }
    result
}

fn validate_card_kind(kind: &str) -> Result<&str, String> {
    match kind.trim() {
        "qa" => Ok("qa"),
        "cloze" => Ok("cloze"),
        "qa_reversed" => Ok("qa_reversed"),
        other => Err(format!("Unsupported flashcard kind: {other}")),
    }
}

fn ensure_deck_exists(conn: &Connection, deck_id: &str, now: &str) -> Result<(), String> {
    let exists: i64 = conn
        .query_row("SELECT COUNT(*) FROM decks WHERE id = ?1", [deck_id], |r| {
            r.get(0)
        })
        .map_err(|error| error.to_string())?;
    if exists > 0 {
        return Ok(());
    }
    if deck_id == DEFAULT_DECK_ID {
        conn.execute(
            "INSERT OR IGNORE INTO decks (id, name, description, created_at, updated_at)
             VALUES (?1, '', '', ?2, ?2)",
            params![DEFAULT_DECK_ID, now],
        )
        .map_err(|error| error.to_string())?;
        return Ok(());
    }
    Err("Target deck not found".to_string())
}

fn read_card_item(conn: &Connection, card_id: &str) -> Result<FlashcardItem, String> {
    conn.query_row(
        "SELECT f.id, f.deck_id, COALESCE(d.name, ''), f.card_kind, f.front, f.back, f.hint,
                f.tags, f.suspended, f.state, f.reps, f.lapses, f.due, f.created_at, f.updated_at
         FROM flashcards f
         LEFT JOIN decks d ON d.id = f.deck_id
         WHERE f.id = ?1 AND f.active = 1",
        [card_id],
        |row| {
            let tags_raw: String = row.get(7)?;
            Ok(FlashcardItem {
                id: row.get(0)?,
                deck_id: row.get(1)?,
                deck_name: row.get(2)?,
                card_kind: row.get(3)?,
                front: row.get(4)?,
                back: row.get(5)?,
                hint: row.get(6)?,
                tags: parse_tags_json(&tags_raw),
                suspended: row.get::<_, i32>(8)? != 0,
                state: row.get(9)?,
                reps: row.get(10)?,
                lapses: row.get(11)?,
                due: row.get(12)?,
                created_at: row.get(13)?,
                updated_at: row.get(14)?,
            })
        },
    )
    .map_err(|error| format!("Flashcard not found: {error}"))
}

pub(crate) fn flashcards_list_cards_impl(
    workspace_path: &str,
    filter: &FlashcardListFilter,
) -> Result<Vec<FlashcardItem>, String> {
    let normalized = normalize_workspace_path(workspace_path)?;
    let ws = normalized.to_string_lossy().into_owned();
    let conn = schema::open_flashcards_db(Path::new(&ws))?;

    let include_suspended = filter.include_suspended.unwrap_or(true);
    let mut sql = String::from(
        "SELECT f.id, f.deck_id, COALESCE(d.name, ''), f.card_kind, f.front, f.back, f.hint,
                f.tags, f.suspended, f.state, f.reps, f.lapses, f.due, f.created_at, f.updated_at
         FROM flashcards f
         LEFT JOIN decks d ON d.id = f.deck_id
         WHERE f.active = 1",
    );
    let mut sql_params: Vec<SqlValue> = Vec::new();
    if !include_suspended {
        sql.push_str(" AND f.suspended = 0");
    }
    if let Some(deck_id) = filter
        .deck_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        sql.push_str(" AND f.deck_id = ?");
        sql_params.push(SqlValue::Text(deck_id.to_string()));
    }
    sql.push_str(" ORDER BY f.created_at DESC");

    let mut stmt = conn.prepare(&sql).map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map(params_from_iter(sql_params), |row| {
            let tags_raw: String = row.get(7)?;
            Ok(FlashcardItem {
                id: row.get(0)?,
                deck_id: row.get(1)?,
                deck_name: row.get(2)?,
                card_kind: row.get(3)?,
                front: row.get(4)?,
                back: row.get(5)?,
                hint: row.get(6)?,
                tags: parse_tags_json(&tags_raw),
                suspended: row.get::<_, i32>(8)? != 0,
                state: row.get(9)?,
                reps: row.get(10)?,
                lapses: row.get(11)?,
                due: row.get(12)?,
                created_at: row.get(13)?,
                updated_at: row.get(14)?,
            })
        })
        .map_err(|error| error.to_string())?;

    let target_tag = filter
        .tag
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let search_lower = filter
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_lowercase);

    let mut items = Vec::new();
    for row in rows {
        let item = row.map_err(|error| error.to_string())?;
        if let Some(tag) = target_tag {
            if !item.tags.iter().any(|t| t.eq_ignore_ascii_case(tag)) {
                continue;
            }
        }
        if let Some(ref query) = search_lower {
            let matches = item.front.to_lowercase().contains(query)
                || item.back.to_lowercase().contains(query)
                || item.hint.to_lowercase().contains(query)
                || item.tags.iter().any(|t| t.to_lowercase().contains(query));
            if !matches {
                continue;
            }
        }
        items.push(item);
    }

    Ok(items)
}

pub(crate) fn flashcards_create_card_impl(
    workspace_path: &str,
    input: &CreateFlashcardInput,
) -> Result<Vec<FlashcardItem>, String> {
    let normalized = normalize_workspace_path(workspace_path)?;
    let ws = normalized.to_string_lossy().into_owned();

    let deck_id = input.deck_id.trim();
    let deck_id = if deck_id.is_empty() {
        DEFAULT_DECK_ID
    } else {
        deck_id
    };
    let card_kind = validate_card_kind(&input.card_kind)?;
    let front = input.front.trim();
    let back = input.back.trim();
    if front.is_empty() || back.is_empty() {
        return Err("Front and back cannot be empty".to_string());
    }
    let hint = input.hint.as_deref().unwrap_or("").trim().to_string();
    let tags = normalize_tags(input.tags.clone());
    let tags_json = serde_json::to_string(&tags).map_err(|error| error.to_string())?;

    let mut conn = schema::open_flashcards_db(Path::new(&ws))?;
    let now = Utc::now().to_rfc3339();
    ensure_deck_exists(&conn, deck_id, &now)?;

    let tx = conn.transaction().map_err(|error| error.to_string())?;
    let mut created_ids = Vec::new();

    let id = uuid::Uuid::new_v4().to_string();
    tx.execute(
        "INSERT INTO flashcards (
           id, note_id, deck_id, card_kind, front, back, hint, tags, cloze_index,
           active, suspended, state, stability, difficulty, elapsed_days,
           scheduled_days, reps, lapses, due, last_review, created_at, updated_at
         ) VALUES (
           ?1, '', ?2, ?3, ?4, ?5, ?6, ?7, 0,
           1, 0, 0, 0.0, 0.0, 0.0,
           0.0, 0, 0, ?8, NULL, ?8, ?8
         )",
        params![id, deck_id, card_kind, front, back, hint, tags_json, now],
    )
    .map_err(|error| error.to_string())?;
    created_ids.push(id);

    if input.reversed == Some(true) && card_kind == "qa" {
        let rev_id = uuid::Uuid::new_v4().to_string();
        tx.execute(
            "INSERT INTO flashcards (
               id, note_id, deck_id, card_kind, front, back, hint, tags, cloze_index,
               active, suspended, state, stability, difficulty, elapsed_days,
               scheduled_days, reps, lapses, due, last_review, created_at, updated_at
             ) VALUES (
               ?1, '', ?2, 'qa_reversed', ?3, ?4, ?5, ?6, 0,
               1, 0, 0, 0.0, 0.0, 0.0,
               0.0, 0, 0, ?7, NULL, ?7, ?7
             )",
            params![rev_id, deck_id, back, front, hint, tags_json, now],
        )
        .map_err(|error| error.to_string())?;
        created_ids.push(rev_id);
    }

    tx.commit().map_err(|error| error.to_string())?;

    let mut items = Vec::with_capacity(created_ids.len());
    for cid in &created_ids {
        items.push(read_card_item(&conn, cid)?);
    }
    Ok(items)
}

pub(crate) fn flashcards_update_card_impl(
    workspace_path: &str,
    input: &UpdateFlashcardInput,
) -> Result<FlashcardItem, String> {
    let card_id = input.card_id.trim();
    if card_id.is_empty() {
        return Err("Invalid flashcard id".to_string());
    }
    let normalized = normalize_workspace_path(workspace_path)?;
    let ws = normalized.to_string_lossy().into_owned();

    let front = input.front.trim();
    let back = input.back.trim();
    if front.is_empty() || back.is_empty() {
        return Err("Front and back cannot be empty".to_string());
    }

    let conn = schema::open_flashcards_db(Path::new(&ws))?;
    let now = Utc::now().to_rfc3339();

    let (existing_deck_id, existing_kind): (String, String) = conn
        .query_row(
            "SELECT deck_id, card_kind FROM flashcards WHERE id = ?1 AND active = 1",
            [card_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|error| format!("Flashcard not found: {error}"))?;

    let next_deck_id = match input
        .deck_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(id) => {
            ensure_deck_exists(&conn, id, &now)?;
            id.to_string()
        }
        None => existing_deck_id,
    };
    let next_kind = match input.card_kind.as_deref() {
        Some(k) => validate_card_kind(k)?.to_string(),
        None => existing_kind,
    };
    let hint = input.hint.as_deref().unwrap_or("").trim().to_string();
    let tags = normalize_tags(input.tags.clone());
    let tags_json = serde_json::to_string(&tags).map_err(|error| error.to_string())?;

    conn.execute(
        "UPDATE flashcards SET
           deck_id = ?2,
           card_kind = ?3,
           front = ?4,
           back = ?5,
           hint = ?6,
           tags = ?7,
           updated_at = ?8
         WHERE id = ?1 AND active = 1",
        params![
            card_id,
            next_deck_id,
            next_kind,
            front,
            back,
            hint,
            tags_json,
            now
        ],
    )
    .map_err(|error| error.to_string())?;

    read_card_item(&conn, card_id)
}

pub(crate) fn flashcards_delete_card_impl(
    workspace_path: &str,
    card_id: &str,
) -> Result<(), String> {
    let card_id = card_id.trim();
    if card_id.is_empty() {
        return Err("Invalid flashcard id".to_string());
    }
    let normalized = normalize_workspace_path(workspace_path)?;
    let ws = normalized.to_string_lossy().into_owned();
    let mut conn = schema::open_flashcards_db(Path::new(&ws))?;

    let tx = conn.transaction().map_err(|error| error.to_string())?;
    tx.execute("DELETE FROM review_logs WHERE card_id = ?1", [card_id])
        .map_err(|error| error.to_string())?;
    let deleted = tx
        .execute("DELETE FROM flashcards WHERE id = ?1", [card_id])
        .map_err(|error| error.to_string())?;
    if deleted == 0 {
        return Err("Flashcard not found".to_string());
    }
    tx.commit().map_err(|error| error.to_string())?;
    Ok(())
}
