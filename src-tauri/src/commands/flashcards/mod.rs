pub mod cards;
pub mod decks;
pub mod fsrs;
pub mod queries;
pub mod schema;
#[cfg(test)]
mod tests;
pub mod types;

pub use schema::checkpoint_flashcards;
pub use types::{
    CreateFlashcardInput, FlashcardDeckSummary, FlashcardFilter, FlashcardItem,
    FlashcardListFilter, FlashcardReviewItem, FlashcardReviewResult, FlashcardsSummary,
    UpdateFlashcardInput,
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
pub async fn flashcards_list_cards(
    workspace_path: String,
    filter: FlashcardListFilter,
) -> Result<Vec<FlashcardItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        cards::flashcards_list_cards_impl(&workspace_path, &filter)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn flashcards_create_deck(
    workspace_path: String,
    name: String,
    description: String,
) -> Result<FlashcardDeckSummary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        decks::flashcards_create_deck_impl(&workspace_path, &name, &description)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn flashcards_update_deck(
    workspace_path: String,
    deck_id: String,
    name: String,
    description: String,
) -> Result<FlashcardDeckSummary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        decks::flashcards_update_deck_impl(&workspace_path, &deck_id, &name, &description)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn flashcards_delete_deck(workspace_path: String, deck_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        decks::flashcards_delete_deck_impl(&workspace_path, &deck_id)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn flashcards_create_card(
    workspace_path: String,
    input: CreateFlashcardInput,
) -> Result<Vec<FlashcardItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        cards::flashcards_create_card_impl(&workspace_path, &input)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn flashcards_update_card(
    workspace_path: String,
    input: UpdateFlashcardInput,
) -> Result<FlashcardItem, String> {
    tauri::async_runtime::spawn_blocking(move || {
        cards::flashcards_update_card_impl(&workspace_path, &input)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn flashcards_delete_card(workspace_path: String, card_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        cards::flashcards_delete_card_impl(&workspace_path, &card_id)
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
