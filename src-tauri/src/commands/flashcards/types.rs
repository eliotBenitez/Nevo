use serde::{Deserialize, Serialize};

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
    pub lapses: i32,
    pub previews: FlashcardIntervalPreviews,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NoteFlashcardsStats {
    pub note_id: String,
    pub total_count: usize,
    pub due_count: usize,
    pub new_count: usize,
}
