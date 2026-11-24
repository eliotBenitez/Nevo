use super::cards::*;
use super::decks::*;
use super::queries::*;
use super::types::*;
use crate::commands::workspace::create_workspace_sync;

#[test]
fn standalone_decks_cards_crud_and_review_preserve_fsrs_state() {
    let workspace = std::env::temp_dir().join(format!(
        "nevo-flashcards-standalone-{}",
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

    // Empty deck name is rejected
    assert!(flashcards_create_deck_impl(&ws, "   ", "").is_err());

    let deck = flashcards_create_deck_impl(&ws, "Biology", "Cell biology & genetics")
        .expect("create deck");
    assert_eq!(deck.name, "Biology");

    let renamed = flashcards_update_deck_impl(&ws, &deck.id, "Molecular Biology", "Updated desc")
        .expect("update deck");
    assert_eq!(renamed.name, "Molecular Biology");
    assert_eq!(renamed.description, "Updated desc");

    // Create 2-sided Q&A card + Cloze card
    let qa_cards = flashcards_create_card_impl(
        &ws,
        &CreateFlashcardInput {
            deck_id: deck.id.clone(),
            card_kind: "qa".to_string(),
            front: "Powerhouse of the cell?".to_string(),
            back: "Mitochondria".to_string(),
            hint: None,
            tags: Some(vec![
                "biology".to_string(),
                "Biology".to_string(),
                "".to_string(),
            ]),
            reversed: Some(true),
        },
    )
    .expect("create qa cards");
    assert_eq!(qa_cards.len(), 2);
    assert_eq!(qa_cards[0].tags, vec!["biology".to_string()]);
    assert_eq!(qa_cards[1].card_kind, "qa_reversed");

    let cloze_cards = flashcards_create_card_impl(
        &ws,
        &CreateFlashcardInput {
            deck_id: deck.id.clone(),
            card_kind: "cloze".to_string(),
            front: "DNA has [...] structure.".to_string(),
            back: "double helix".to_string(),
            hint: Some("shape".to_string()),
            tags: Some(vec!["genetics".to_string()]),
            reversed: None,
        },
    )
    .expect("create cloze card");
    assert_eq!(cloze_cards.len(), 1);

    let summary = flashcards_get_summary_impl(&ws).expect("summary");
    assert_eq!(summary.total_count, 3);
    assert_eq!(summary.due_count, 3);
    assert_eq!(summary.new_count, 3);
    assert_eq!(summary.decks.len(), 1);
    assert_eq!(summary.decks[0].name, "Molecular Biology");
    assert_eq!(summary.tags.len(), 2);

    // Search & filter
    let listed = flashcards_list_cards_impl(
        &ws,
        &FlashcardListFilter {
            deck_id: Some(deck.id.clone()),
            search: Some("helix".to_string()),
            ..Default::default()
        },
    )
    .expect("list filtered");
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, cloze_cards[0].id);

    // Review one card with Easy
    let queue = flashcards_get_due_queue_impl(
        &ws,
        &FlashcardFilter {
            deck_id: Some(deck.id.clone()),
            ..Default::default()
        },
        Some(10),
    )
    .expect("queue");
    assert_eq!(queue.len(), 3);

    let reviewed_id = qa_cards[0].id.clone();
    let review_res = flashcards_review_card_impl(&ws, &reviewed_id, 4).expect("review Easy");
    assert_eq!(review_res.state, 2);
    assert!(review_res.scheduled_days >= 1.0);

    // Editing card content preserves FSRS scheduling state
    let updated = flashcards_update_card_impl(
        &ws,
        &UpdateFlashcardInput {
            card_id: reviewed_id.clone(),
            deck_id: None,
            card_kind: None,
            front: "Powerhouse of eukaryotic cell?".to_string(),
            back: "Mitochondria".to_string(),
            hint: Some("organelle".to_string()),
            tags: Some(vec!["biology".to_string()]),
        },
    )
    .expect("update card");
    assert_eq!(updated.state, 2);
    assert_eq!(updated.reps, 1);

    let summary_after = flashcards_get_summary_impl(&ws).expect("summary after review");
    assert_eq!(summary_after.due_count, 2);
    assert_eq!(summary_after.reviewed_today, 1);

    // Include upcoming returns all 3
    let upcoming = flashcards_get_due_queue_impl(
        &ws,
        &FlashcardFilter {
            deck_id: Some(deck.id.clone()),
            include_upcoming: Some(true),
            ..Default::default()
        },
        Some(10),
    )
    .expect("upcoming");
    assert_eq!(upcoming.len(), 3);

    // Suspend & unsuspend
    flashcards_set_suspended_impl(&ws, &cloze_cards[0].id, true).expect("suspend");
    let summary_suspended = flashcards_get_summary_impl(&ws).expect("summary suspended");
    assert_eq!(summary_suspended.total_count, 2);
    assert_eq!(summary_suspended.decks[0].suspended_count, 1);

    flashcards_set_suspended_impl(&ws, &cloze_cards[0].id, false).expect("unsuspend");
    assert!(flashcards_set_suspended_impl(&ws, "missing-id", true).is_err());

    // Delete single card
    flashcards_delete_card_impl(&ws, &cloze_cards[0].id).expect("delete card");
    let summary_deleted_card = flashcards_get_summary_impl(&ws).expect("summary after card delete");
    assert_eq!(summary_deleted_card.total_count, 2);

    // Delete deck cascades remaining cards
    flashcards_delete_deck_impl(&ws, &deck.id).expect("delete deck");
    let summary_empty = flashcards_get_summary_impl(&ws).expect("summary after deck delete");
    assert_eq!(summary_empty.total_count, 0);
    assert!(summary_empty.decks.is_empty());

    let _ = std::fs::remove_dir_all(workspace);
}
