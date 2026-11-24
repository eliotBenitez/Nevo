use super::queries::*;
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
    note.properties.as_mut().unwrap().tags = vec!["biology".to_string(), "Biology".to_string()];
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

    // Saving a note in a fresh workspace must not eagerly create flashcards.sqlite.
    assert!(!super::schema::flashcards_db_path(&workspace).exists());

    let summary = flashcards_get_summary_impl(&ws).expect("summary");
    assert!(super::schema::flashcards_db_path(&workspace).is_file());
    assert_eq!(summary.total_count, 2);
    assert_eq!(summary.due_count, 2);
    assert_eq!(summary.new_count, 2);
    assert_eq!(summary.tags.len(), 1);
    assert_eq!(summary.tags[0].tag, "biology");
    assert_eq!(summary.tags[0].total_count, 2);

    let note_stats = flashcards_get_note_stats_impl(&ws, &note.id).expect("note stats");
    assert_eq!(note_stats.total_count, 2);
    assert_eq!(note_stats.due_count, 2);

    let queue = flashcards_get_due_queue_impl(
        &ws,
        &super::types::FlashcardFilter {
            note_id: Some(note.id.clone()),
            ..Default::default()
        },
        Some(10),
    )
    .expect("queue");
    assert_eq!(queue.len(), 2);

    let first_id = queue[0].id.clone();
    let review_res = flashcards_review_card_impl(&ws, &first_id, 4).expect("review Easy");
    assert_eq!(review_res.state, 2);
    assert_eq!(review_res.lapses, 0);
    assert!(review_res.previews.easy_secs > review_res.previews.good_secs);
    assert!(review_res.scheduled_days >= 1.0);

    let summary_after = flashcards_get_summary_impl(&ws).expect("summary after review");
    assert_eq!(summary_after.due_count, 1);
    assert_eq!(summary_after.reviewed_today, 1);

    // Editing card text preserves FSRS scheduling state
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

    // Suspending a missing card fails explicitly
    assert!(flashcards_set_suspended_impl(&ws, "missing-id", true).is_err());

    // Trashing deactivates; restoring reactivates without losing FSRS state
    delete_note_impl(ws.clone(), note.id.clone()).expect("delete note");
    let summary_trashed = flashcards_get_summary_impl(&ws).expect("summary trashed");
    assert_eq!(summary_trashed.total_count, 0);

    restore_from_trash_sync(ws.clone(), note.id.clone()).expect("restore note");
    let summary_restored = flashcards_get_summary_impl(&ws).expect("summary restored");
    assert_eq!(summary_restored.total_count, 2);
    assert_eq!(summary_restored.due_count, 1);

    let _ = std::fs::remove_dir_all(workspace);
}
