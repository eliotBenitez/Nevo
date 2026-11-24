use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::time::Duration;

use chrono::{DateTime, NaiveDate, TimeZone, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use super::{fsrs, schema, sync};
use crate::commands::folder::load_manifest;
use crate::commands::note::{note_path, NoteDocument};
use crate::commands::path_utils::{normalize_workspace_path, validate_id};
use crate::commands::workspace::FolderMeta;

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardsSummary {
    pub total_count: usize,
    pub due_count: usize,
    pub new_count: usize,
    pub reviewed_today: usize,
    pub decks: Vec<FlashcardDeckSummary>,
    pub tags: Vec<FlashcardTagSummary>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardDeckSummary {
    pub folder_id: Option<String>,
    pub folder_path: String,
    pub total_count: usize,
    pub due_count: usize,
    pub new_count: usize,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardTagSummary {
    pub tag: String,
    pub total_count: usize,
    pub due_count: usize,
}

#[derive(Debug, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardFilter {
    pub folder_id: Option<String>,
    pub tag: Option<String>,
    pub note_id: Option<String>,
    pub include_upcoming: Option<bool>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardIntervalPreviews {
    pub again_secs: i64,
    pub hard_secs: i64,
    pub good_secs: i64,
    pub easy_secs: i64,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardReviewItem {
    pub id: String,
    pub note_id: String,
    pub note_title: String,
    pub note_icon: String,
    pub folder_path: String,
    pub card_kind: String,
    pub front: String,
    pub back: String,
    pub hint: String,
    pub state: i32,
    pub reps: i32,
    pub lapses: i32,
    pub due: String,
    pub previews: FlashcardIntervalPreviews,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardReviewResult {
    pub card_id: String,
    pub next_due: String,
    pub scheduled_days: f64,
    pub state: i32,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NoteFlashcardsStats {
    pub note_id: String,
    pub total_count: usize,
    pub due_count: usize,
    pub new_count: usize,
}

struct NoteMetaInfo {
    title: String,
    icon: String,
    folder_id: Option<String>,
    folder_path: String,
    tags: Vec<String>,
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

fn load_note_meta_map(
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

fn parse_utc(raw: &str, fallback: DateTime<Utc>) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(raw)
        .map(|dt| dt.with_timezone(&Utc))
        .unwrap_or(fallback)
}

fn start_of_utc_day(now: DateTime<Utc>) -> DateTime<Utc> {
    let date: NaiveDate = now.date_naive();
    Utc.from_utc_datetime(&date.and_hms_opt(0, 0, 0).expect("valid midnight"))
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
    let mut tag_acc: BTreeMap<String, (usize, usize)> = BTreeMap::new();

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

        for tag in &meta.tags {
            let tag_entry = tag_acc.entry(tag.clone()).or_insert((0, 0));
            tag_entry.0 += 1;
            if is_due {
                tag_entry.1 += 1;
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
        .into_iter()
        .map(|(tag, (total_count, due_count))| FlashcardTagSummary {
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

    let mut stmt = conn
        .prepare(
            "SELECT id, note_id, card_kind, front, back, hint, state, stability, difficulty,
                    elapsed_days, scheduled_days, reps, lapses, due, last_review
             FROM flashcards
             WHERE active = 1 AND suspended = 0
             ORDER BY due ASC, created_at ASC",
        )
        .map_err(|error| error.to_string())?;

    let rows = stmt
        .query_map([], |row| {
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
        if !include_upcoming && item.13 > now_iso {
            continue;
        }
        if let Some(target_note) = filter.note_id.as_deref() {
            if item.1 != target_note {
                continue;
            }
        }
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
            previews: FlashcardIntervalPreviews {
                again_secs: previews.again_secs,
                hard_secs: previews.hard_secs,
                good_secs: previews.good_secs,
                easy_secs: previews.easy_secs,
            },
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
