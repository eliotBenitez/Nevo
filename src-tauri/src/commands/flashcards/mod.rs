pub mod extract;
pub mod fsrs;
pub mod schema;
pub mod sync;

use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use chrono::{DateTime, NaiveDate, TimeZone, Utc};
use rusqlite::params;
use serde::{Deserialize, Serialize};

use crate::commands::folder::load_manifest;
use crate::commands::note::{note_path, NoteDocument};
use crate::commands::path_utils::{normalize_workspace_path, validate_id};
use crate::commands::workspace::FolderMeta;

pub use schema::checkpoint_flashcards;
pub use sync::{deactivate_note_flashcards, purge_note_flashcards, sync_note_flashcards};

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
    workspace_path: &str,
    folders: &[FolderMeta],
    parents: &mut Vec<String>,
    out: &mut HashMap<String, NoteMetaInfo>,
) {
    for folder in folders {
        parents.push(folder.title.clone());
        let folder_path = parents.join(" / ");
        for meta in &folder.notes {
            let tags = read_note_tags(workspace_path, &meta.id);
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
        collect_folder_notes(workspace_path, &folder.children, parents, out);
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

fn load_note_meta_map(workspace_path: &str) -> Result<HashMap<String, NoteMetaInfo>, String> {
    let manifest = load_manifest(workspace_path)?;
    let mut map = HashMap::new();
    for meta in &manifest.root_notes {
        let tags = read_note_tags(workspace_path, &meta.id);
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
    collect_folder_notes(workspace_path, &manifest.tree, &mut Vec::new(), &mut map);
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

#[tauri::command]
pub async fn flashcards_get_summary(workspace_path: String) -> Result<FlashcardsSummary, String> {
    tauri::async_runtime::spawn_blocking(move || flashcards_get_summary_impl(&workspace_path))
        .await
        .map_err(|error| error.to_string())?
}

pub(crate) fn flashcards_get_summary_impl(
    workspace_path: &str,
) -> Result<FlashcardsSummary, String> {
    let normalized = normalize_workspace_path(workspace_path)?;
    let ws = normalized.to_string_lossy().into_owned();
    sync::sync_all_workspace_notes(&ws, false)?;

    let conn = schema::open_flashcards_db(Path::new(&ws))?;
    let note_map = load_note_meta_map(&ws)?;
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

    let mut total_count = 0usize;
    let mut due_count = 0usize;
    let mut new_count = 0usize;

    // key: (folder_id, folder_path)
    let mut deck_acc: BTreeMap<(Option<String>, String), (usize, usize, usize)> = BTreeMap::new();
    let mut tag_acc: BTreeMap<String, (usize, usize)> = BTreeMap::new();

    for row in rows {
        let (note_id, state, due) = row.map_err(|error| error.to_string())?;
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

#[tauri::command]
pub async fn flashcards_get_due_queue(
    workspace_path: String,
    filter: FlashcardFilter,
    limit: Option<u32>,
) -> Result<Vec<FlashcardReviewItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        flashcards_get_due_queue_impl(&workspace_path, &filter, limit)
    })
    .await
    .map_err(|error| error.to_string())?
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
    let note_map = load_note_meta_map(&ws)?;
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

    let mut items = Vec::new();
    for row in rows {
        let (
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
        ) = row.map_err(|error| error.to_string())?;

        if !include_upcoming && due > now_iso {
            continue;
        }
        if let Some(target_note) = filter.note_id.as_deref() {
            if note_id != target_note {
                continue;
            }
        }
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

#[tauri::command]
pub async fn flashcards_review_card(
    workspace_path: String,
    card_id: String,
    rating: u8,
) -> Result<FlashcardReviewResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        flashcards_review_card_impl(&workspace_path, &card_id, rating)
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) fn flashcards_review_card_impl(
    workspace_path: &str,
    card_id: &str,
    rating: u8,
) -> Result<FlashcardReviewResult, String> {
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
             FROM flashcards WHERE id = ?1",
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

#[tauri::command]
pub async fn flashcards_sync_workspace(
    workspace_path: String,
) -> Result<FlashcardsSummary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let normalized = normalize_workspace_path(&workspace_path)?;
        let ws = normalized.to_string_lossy().into_owned();
        sync::sync_all_workspace_notes(&ws, true)?;
        flashcards_get_summary_impl(&ws)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn flashcards_get_note_stats(
    workspace_path: String,
    note_id: String,
) -> Result<NoteFlashcardsStats, String> {
    tauri::async_runtime::spawn_blocking(move || {
        flashcards_get_note_stats_impl(&workspace_path, &note_id)
    })
    .await
    .map_err(|error| error.to_string())?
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

#[tauri::command]
pub async fn flashcards_set_suspended(
    workspace_path: String,
    card_id: String,
    suspended: bool,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let normalized = normalize_workspace_path(&workspace_path)?;
        let ws = normalized.to_string_lossy().into_owned();
        let conn = schema::open_flashcards_db(Path::new(&ws))?;
        let now_iso = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE flashcards SET suspended = ?2, updated_at = ?3 WHERE id = ?1",
            params![card_id, i32::from(suspended), now_iso],
        )
        .map_err(|error| error.to_string())?;
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::note::{
        create_note_impl, delete_note_impl, restore_from_trash_sync, save_note_impl,
    };
    use crate::commands::workspace::create_workspace_sync;
    use serde_json::json;

    #[test]
    fn end_to_end_sync_review_edit_and_trash_preserves_fsrs_state() {
        let workspace = std::env::temp_dir().join(format!(
            "nevo-flashcards-integration-{}",
            uuid::Uuid::new_v4()
        ));
        let ws = workspace.to_string_lossy().into_owned();
        create_workspace_sync(
            ws.clone(),
            "Study".to_string(),
            "📚".to_string(),
            "violet".to_string(),
        )
        .expect("create workspace");

        let mut note = create_note_impl(ws.clone(), None, "Biology".to_string(), "🧬".to_string())
            .expect("create note");
        note.content = json!({
            "type": "doc",
            "content": [
                {
                    "type": "flashcard_block",
                    "attrs": {
                        "cardId": "block-1",
                        "front": "Powerhouse of the cell?",
                        "back": "Mitochondria",
                        "reversed": false
                    }
                },
                {
                    "type": "paragraph",
                    "attrs": { "id": "p-1" },
                    "content": [{ "type": "text", "text": "DNA has {{double helix}} structure." }]
                }
            ]
        });
        save_note_impl(ws.clone(), note.clone()).expect("save note");

        let summary = flashcards_get_summary_impl(&ws).expect("summary");
        assert_eq!(summary.total_count, 2);
        assert_eq!(summary.due_count, 2);
        assert_eq!(summary.new_count, 2);

        let note_stats = flashcards_get_note_stats_impl(&ws, &note.id).expect("note stats");
        assert_eq!(note_stats.total_count, 2);
        assert_eq!(note_stats.due_count, 2);

        let queue = flashcards_get_due_queue_impl(&ws, &FlashcardFilter::default(), Some(10))
            .expect("due queue");
        assert_eq!(queue.len(), 2);

        let first_id = queue[0].id.clone();
        let review_res = flashcards_review_card_impl(&ws, &first_id, 4).expect("review Easy");
        assert_eq!(review_res.state, 2); // Review
        assert!(review_res.scheduled_days >= 1.0);

        let summary_after = flashcards_get_summary_impl(&ws).expect("summary after review");
        assert_eq!(summary_after.due_count, 1);
        assert_eq!(summary_after.reviewed_today, 1);

        // Editing the card text must preserve its FSRS reps/state/due!
        note.content = json!({
            "type": "doc",
            "content": [
                {
                    "type": "flashcard_block",
                    "attrs": {
                        "cardId": "block-1",
                        "front": "Powerhouse of the eukaryotic cell?",
                        "back": "Mitochondria",
                        "reversed": false
                    }
                },
                {
                    "type": "paragraph",
                    "attrs": { "id": "p-1" },
                    "content": [{ "type": "text", "text": "DNA has {{double helix}} structure." }]
                }
            ]
        });
        save_note_impl(ws.clone(), note.clone()).expect("resave note");
        let summary_after_edit = flashcards_get_summary_impl(&ws).expect("summary after edit");
        assert_eq!(summary_after_edit.due_count, 1);

        // Trashing deactivates; restoring reactivates without losing FSRS state.
        delete_note_impl(ws.clone(), note.id.clone()).expect("delete note");
        let summary_trashed = flashcards_get_summary_impl(&ws).expect("summary trashed");
        assert_eq!(summary_trashed.total_count, 0);

        restore_from_trash_sync(ws.clone(), note.id.clone()).expect("restore note");
        let summary_restored = flashcards_get_summary_impl(&ws).expect("summary restored");
        assert_eq!(summary_restored.total_count, 2);
        assert_eq!(summary_restored.due_count, 1);

        let _ = std::fs::remove_dir_all(workspace);
    }
}
