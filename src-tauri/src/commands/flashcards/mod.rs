pub mod extract;
pub mod fsrs;
pub mod meta;
pub mod queries;
pub mod schema;
pub mod sync;
#[cfg(test)]
mod tests;
pub mod types;

use crate::commands::path_utils::normalize_workspace_path;

pub use schema::checkpoint_flashcards;
pub use sync::{deactivate_note_flashcards, purge_note_flashcards, sync_note_flashcards};
pub use types::{
    FlashcardFilter, FlashcardReviewItem, FlashcardReviewResult, FlashcardsSummary,
    NoteFlashcardsStats,
};

#[tauri::command]
pub async fn flashcards_get_summary(workspace_path: String) -> Result<FlashcardsSummary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        queries::flashcards_get_summary_impl(&workspace_path)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn flashcards_get_due_queue(
    workspace_path: String,
    filter: FlashcardFilter,
    limit: Option<u32>,
) -> Result<Vec<FlashcardReviewItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        queries::flashcards_get_due_queue_impl(&workspace_path, &filter, limit)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn flashcards_review_card(
    workspace_path: String,
    card_id: String,
    rating: u8,
) -> Result<FlashcardReviewResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        queries::flashcards_review_card_impl(&workspace_path, &card_id, rating)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn flashcards_sync_workspace(
    workspace_path: String,
) -> Result<FlashcardsSummary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let normalized = normalize_workspace_path(&workspace_path)?;
        let ws = normalized.to_string_lossy().into_owned();
        sync::sync_all_workspace_notes(&ws, true)?;
        queries::flashcards_get_summary_impl(&ws)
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
        queries::flashcards_get_note_stats_impl(&workspace_path, &note_id)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn flashcards_set_suspended(
    workspace_path: String,
    card_id: String,
    suspended: bool,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        queries::flashcards_set_suspended_impl(&workspace_path, &card_id, suspended)
    })
    .await
    .map_err(|error| error.to_string())?
}
