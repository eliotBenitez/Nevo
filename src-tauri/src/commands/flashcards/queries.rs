use std::collections::{BTreeMap, HashSet};
use std::path::Path;

use chrono::{DateTime, NaiveDate, TimeZone, Utc};
use rusqlite::{params, params_from_iter, types::Value as SqlValue};

use super::meta::load_note_meta_map;
use super::types::{
    FlashcardDeckSummary, FlashcardFilter, FlashcardIntervalPreviews, FlashcardReviewItem,
    FlashcardReviewResult, FlashcardTagSummary, FlashcardsSummary, NoteFlashcardsStats,
};
use super::{fsrs, schema, sync};
use crate::commands::path_utils::{normalize_workspace_path, validate_id};

fn parse_utc(raw: &str, fallback: DateTime<Utc>) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(raw)
        .map(|dt| dt.with_timezone(&Utc))
        .unwrap_or(fallback)
}

fn start_of_utc_day(now: DateTime<Utc>) -> DateTime<Utc> {
    let date: NaiveDate = now.date_naive();
    Utc.from_utc_datetime(&date.and_hms_opt(0, 0, 0).expect("valid midnight"))
}

fn to_interval_previews(previews: fsrs::RatingPreviews) -> FlashcardIntervalPreviews {
    FlashcardIntervalPreviews {
        again_secs: previews.again_secs,
        hard_secs: previews.hard_secs,
        good_secs: previews.good_secs,
        easy_secs: previews.easy_secs,
    }
}

pub(crate) fn flashcards_get_summary_impl(
    workspace_path: &str,
) -> Result<FlashcardsSummary, String> {
    let normalized = normalize_workspace_path(workspace_path)?;
    let ws = normalized.to_string_lossy().into_owned();
    sync::sync_all_workspace_notes(&ws, false)?;

    let conn = schema::open_flashcards_db(Path::new(&ws))?;
    let now = Utc::now();
    let now_iso = now.to_rfc3339();
    let today_start = start_of_utc_day(now).to_rfc3339();

    let reviewed_today: usize = conn
        .query_row(
            "SELECT COUNT(*) FROM review_logs WHERE reviewed_at >= ?1",
            [&today_start],
            |row| row.get::<_, i64>(0),
        )
        .map(|c| c.max(0) as usize)
        .map_err(|error| error.to_string())?;

    let mut stmt = conn
        .prepare(
            "SELECT note_id, state, due FROM flashcards
             WHERE active = 1 AND suspended = 0",
        )
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i32>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|error| error.to_string())?;

    let mut card_rows = Vec::new();
    let mut active_note_ids = HashSet::new();
    for row in rows {
        let item = row.map_err(|error| error.to_string())?;
        active_note_ids.insert(item.0.clone());
        card_rows.push(item);
    }

    let note_map = load_note_meta_map(&ws, &active_note_ids)?;

    let mut total_count = 0usize;
    let mut due_count = 0usize;
    let mut new_count = 0usize;

    let mut deck_acc: BTreeMap<(Option<String>, String), (usize, usize, usize)> = BTreeMap::new();
    // Keyed by lowercase tag to match `eq_ignore_ascii_case` filtering in `get_due_queue`.
    let mut tag_acc: BTreeMap<String, (String, usize, usize)> = BTreeMap::new();

    for (note_id, state, due) in card_rows {
        let Some(meta) = note_map.get(&note_id) else {
            continue;
        };

        let is_new = state == 0;
        let is_due = due <= now_iso;

        total_count += 1;
        if is_due {
            due_count += 1;
        }
        if is_new {
            new_count += 1;
        }

        let deck_entry = deck_acc
            .entry((meta.folder_id.clone(), meta.folder_path.clone()))
            .or_insert((0, 0, 0));
        deck_entry.0 += 1;
        if is_due {
            deck_entry.1 += 1;
        }
        if is_new {
            deck_entry.2 += 1;
        }

        let mut seen_tags = HashSet::new();
        for tag in &meta.tags {
            let key = tag.to_lowercase();
            if !seen_tags.insert(key.clone()) {
                continue;
            }
            let tag_entry = tag_acc.entry(key).or_insert_with(|| (tag.clone(), 0, 0));
            tag_entry.1 += 1;
            if is_due {
                tag_entry.2 += 1;
            }
        }
    }

    let decks = deck_acc
        .into_iter()
        .map(
            |((folder_id, folder_path), (total_count, due_count, new_count))| {
                FlashcardDeckSummary {
                    folder_id,
                    folder_path,
                    total_count,
                    due_count,
                    new_count,
                }
            },
        )
        .collect();

    let tags = tag_acc
        .into_values()
        .map(|(tag, total_count, due_count)| FlashcardTagSummary {
            tag,
            total_count,
            due_count,
        })
        .collect();

    Ok(FlashcardsSummary {
        total_count,
        due_count,
        new_count,
        reviewed_today,
        decks,
        tags,
    })
}

pub(crate) fn flashcards_get_due_queue_impl(
    workspace_path: &str,
    filter: &FlashcardFilter,
    limit: Option<u32>,
) -> Result<Vec<FlashcardReviewItem>, String> {
    let normalized = normalize_workspace_path(workspace_path)?;
    let ws = normalized.to_string_lossy().into_owned();
    if let Some(note_id) = filter.note_id.as_deref() {
        validate_id(note_id)?;
    }
    sync::sync_all_workspace_notes(&ws, false)?;

    let conn = schema::open_flashcards_db(Path::new(&ws))?;
    let now = Utc::now();
    let now_iso = now.to_rfc3339();
    let include_upcoming = filter.include_upcoming.unwrap_or(false);
    let max_items = limit.unwrap_or(50).clamp(1, 500) as usize;

    let mut sql = String::from(
        "SELECT id, note_id, card_kind, front, back, hint, state, stability, difficulty,
                elapsed_days, scheduled_days, reps, lapses, due, last_review
         FROM flashcards
         WHERE active = 1 AND suspended = 0",
    );
    let mut sql_params: Vec<SqlValue> = Vec::new();
    if !include_upcoming {
        sql.push_str(" AND due <= ?");
        sql_params.push(SqlValue::Text(now_iso));
    }
    if let Some(target_note) = filter.note_id.as_deref() {
        sql.push_str(" AND note_id = ?");
        sql_params.push(SqlValue::Text(target_note.to_string()));
    }
    sql.push_str(" ORDER BY due ASC, created_at ASC");

    let mut stmt = conn.prepare(&sql).map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map(params_from_iter(sql_params), |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, i32>(6)?,
                row.get::<_, f64>(7)?,
                row.get::<_, f64>(8)?,
                row.get::<_, f64>(9)?,
                row.get::<_, f64>(10)?,
                row.get::<_, i32>(11)?,
                row.get::<_, i32>(12)?,
                row.get::<_, String>(13)?,
                row.get::<_, Option<String>>(14)?,
            ))
        })
        .map_err(|error| error.to_string())?;

    let mut candidate_rows = Vec::new();
    let mut active_note_ids = HashSet::new();
    for row in rows {
        let item = row.map_err(|error| error.to_string())?;
        active_note_ids.insert(item.1.clone());
        candidate_rows.push(item);
    }

    let note_map = load_note_meta_map(&ws, &active_note_ids)?;

    let mut items = Vec::new();
    for (
        id,
        note_id,
        card_kind,
        front,
        back,
        hint,
        state,
        stability,
        difficulty,
        elapsed_days,
        scheduled_days,
        reps,
        lapses,
        due,
        last_review,
    ) in candidate_rows
    {
        let Some(meta) = note_map.get(&note_id) else {
            continue;
        };
        if let Some(target_folder) = filter.folder_id.as_deref() {
            if target_folder == "__root__" {
                if meta.folder_id.is_some() {
                    continue;
                }
            } else if meta.folder_id.as_deref() != Some(target_folder) {
                continue;
            }
        }
        if let Some(target_tag) = filter.tag.as_deref() {
            if !meta.tags.iter().any(|t| t.eq_ignore_ascii_case(target_tag)) {
                continue;
            }
        }

        let card = fsrs::FsrsCard {
            state: fsrs::CardState::from_i32(state),
            stability,
            difficulty,
            elapsed_days,
            scheduled_days,
            reps,
            lapses,
            due: parse_utc(&due, now),
            last_review: last_review.as_deref().map(|raw| parse_utc(raw, now)),
        };
        let previews = fsrs::preview_intervals(&card, now, fsrs::DEFAULT_RETENTION);

        items.push(FlashcardReviewItem {
            id,
            note_id,
            note_title: meta.title.clone(),
            note_icon: meta.icon.clone(),
            folder_path: meta.folder_path.clone(),
            card_kind,
            front,
            back,
            hint,
            state,
            reps,
            lapses,
            due,
            previews: to_interval_previews(previews),
        });

        if items.len() >= max_items {
            break;
        }
    }

    Ok(items)
}

pub(crate) fn flashcards_review_card_impl(
    workspace_path: &str,
    card_id: &str,
    rating: u8,
) -> Result<FlashcardReviewResult, String> {
    if card_id.trim().is_empty() {
        return Err("Invalid flashcard id".to_string());
    }
    let normalized = normalize_workspace_path(workspace_path)?;
    let ws = normalized.to_string_lossy().into_owned();
    let parsed_rating = fsrs::Rating::from_u8(rating)?;

    let mut conn = schema::open_flashcards_db(Path::new(&ws))?;
    let now = Utc::now();
    let now_iso = now.to_rfc3339();

    let tx = conn.transaction().map_err(|error| error.to_string())?;
    let (state, stability, difficulty, elapsed_days, scheduled_days, reps, lapses, due, last_review): (
        i32,
        f64,
        f64,
        f64,
        f64,
        i32,
        i32,
        String,
        Option<String>,
    ) = tx
        .query_row(
            "SELECT state, stability, difficulty, elapsed_days, scheduled_days, reps, lapses, due, last_review
             FROM flashcards WHERE id = ?1 AND active = 1",
            [card_id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                    row.get(7)?,
                    row.get(8)?,
                ))
            },
        )
        .map_err(|error| format!("Flashcard not found: {error}"))?;

    let current = fsrs::FsrsCard {
        state: fsrs::CardState::from_i32(state),
        stability,
        difficulty,
        elapsed_days,
        scheduled_days,
        reps,
        lapses,
        due: parse_utc(&due, now),
        last_review: last_review.as_deref().map(|raw| parse_utc(raw, now)),
    };

    let next = fsrs::schedule(&current, parsed_rating, now, fsrs::DEFAULT_RETENTION);
    let next_due_iso = next.due.to_rfc3339();
    let next_state = next.state as i32;
    let previews = fsrs::preview_intervals(&next, now, fsrs::DEFAULT_RETENTION);

    tx.execute(
        "UPDATE flashcards SET
           state = ?2,
           stability = ?3,
           difficulty = ?4,
           elapsed_days = ?5,
           scheduled_days = ?6,
           reps = ?7,
           lapses = ?8,
           due = ?9,
           last_review = ?10,
           updated_at = ?10
         WHERE id = ?1",
        params![
            card_id,
            next_state,
            next.stability,
            next.difficulty,
            next.elapsed_days,
            next.scheduled_days,
            next.reps,
            next.lapses,
            next_due_iso,
            now_iso
        ],
    )
    .map_err(|error| error.to_string())?;

    tx.execute(
        "INSERT INTO review_logs (
           card_id, rating, state_before, stability_before, difficulty_before, scheduled_days, reviewed_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            card_id,
            rating as i32,
            state,
            stability,
            difficulty,
            next.scheduled_days,
            now_iso
        ],
    )
    .map_err(|error| error.to_string())?;

    tx.commit().map_err(|error| error.to_string())?;

    Ok(FlashcardReviewResult {
        card_id: card_id.to_string(),
        next_due: next_due_iso,
        scheduled_days: next.scheduled_days,
        state: next_state,
        lapses: next.lapses,
        previews: to_interval_previews(previews),
    })
}

pub(crate) fn flashcards_get_note_stats_impl(
    workspace_path: &str,
    note_id: &str,
) -> Result<NoteFlashcardsStats, String> {
    let normalized = normalize_workspace_path(workspace_path)?;
    let ws = normalized.to_string_lossy().into_owned();
    validate_id(note_id)?;
    sync::sync_all_workspace_notes(&ws, false)?;

    let conn = schema::open_flashcards_db(Path::new(&ws))?;
    let now_iso = Utc::now().to_rfc3339();
    let mut stmt = conn
        .prepare(
            "SELECT state, due FROM flashcards
             WHERE note_id = ?1 AND active = 1 AND suspended = 0",
        )
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([note_id], |row| {
            Ok((row.get::<_, i32>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|error| error.to_string())?;

    let mut total_count = 0usize;
    let mut due_count = 0usize;
    let mut new_count = 0usize;
    for row in rows {
        let (state, due) = row.map_err(|error| error.to_string())?;
        total_count += 1;
        if due <= now_iso {
            due_count += 1;
        }
        if state == 0 {
            new_count += 1;
        }
    }

    Ok(NoteFlashcardsStats {
        note_id: note_id.to_string(),
        total_count,
        due_count,
        new_count,
    })
}

pub(crate) fn flashcards_set_suspended_impl(
    workspace_path: &str,
    card_id: &str,
    suspended: bool,
) -> Result<(), String> {
    if card_id.trim().is_empty() {
        return Err("Invalid flashcard id".to_string());
    }
    let normalized = normalize_workspace_path(workspace_path)?;
    let ws = normalized.to_string_lossy().into_owned();
    let conn = schema::open_flashcards_db(Path::new(&ws))?;
    let now_iso = Utc::now().to_rfc3339();
    let updated = conn
        .execute(
            "UPDATE flashcards SET suspended = ?2, updated_at = ?3 WHERE id = ?1 AND active = 1",
            params![card_id, i32::from(suspended), now_iso],
        )
        .map_err(|error| error.to_string())?;
    if updated == 0 {
        return Err("Flashcard not found".to_string());
    }
    Ok(())
}
