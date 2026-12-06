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
    pub id: String,
    pub name: String,
    pub description: String,
    pub total_count: usize,
    pub due_count: usize,
    pub new_count: usize,
    pub suspended_count: usize,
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
    pub deck_id: Option<String>,
    pub tag: Option<String>,
    pub include_upcoming: Option<bool>,
}

#[derive(Debug, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardListFilter {
    pub deck_id: Option<String>,
    pub tag: Option<String>,
    pub search: Option<String>,
    pub include_suspended: Option<bool>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardItem {
    pub id: String,
    pub deck_id: String,
    pub deck_name: String,
    pub card_kind: String,
    pub front: String,
    pub back: String,
    pub hint: String,
    pub tags: Vec<String>,
    pub suspended: bool,
    pub state: i32,
    pub reps: i32,
    pub lapses: i32,
    pub due: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CreateFlashcardInput {
    pub deck_id: String,
    pub card_kind: String,
    pub front: String,
    pub back: String,
    pub hint: Option<String>,
    pub tags: Option<Vec<String>>,
    pub reversed: Option<bool>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateFlashcardInput {
    pub card_id: String,
    pub deck_id: Option<String>,
    pub card_kind: Option<String>,
    pub front: String,
    pub back: String,
    pub hint: Option<String>,
    pub tags: Option<Vec<String>>,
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
    pub deck_id: String,
    pub deck_name: String,
    pub card_kind: String,
    pub front: String,
    pub back: String,
    pub hint: String,
    pub tags: Vec<String>,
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
