use std::path::PathBuf;
use std::time::{Duration, Instant};

use serde_json::json;

use crate::commands::note::{
    create_note_impl, list_sidebar_note_previews_impl, save_note_impl, search_note_context_sync,
    search_workspace_blocks_sync, NoteDocument, NoteProperties, NoteStatus, NoteType,
};
use crate::commands::note_index::{query_notes_impl, NoteQueryRequest};
use crate::commands::workspace::{
    create_workspace_sync, get_workspace_diagnostics_sync, open_workspace_sync,
};

struct TempWorkspaceDir(PathBuf);

impl TempWorkspaceDir {
    fn new() -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let path =
            std::env::temp_dir().join(format!("nevo_perf_bench_{}_{}", std::process::id(), nanos));
        std::fs::create_dir_all(&path).expect("create temp bench dir");
        Self(path)
    }
}

impl Drop for TempWorkspaceDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn median_ms(samples: &mut [Duration]) -> f64 {
    samples.sort();
    samples[samples.len() / 2].as_secs_f64() * 1000.0
}

fn make_blocks(idx: usize) -> serde_json::Value {
    let mut blocks = Vec::with_capacity(18);
    blocks.push(json!({
        "type": "heading",
        "attrs": { "id": format!("h-{idx}-0"), "level": 1 },
        "content": [{ "type": "text", "text": format!("Project Architecture Note {idx}") }]
    }));
    for p in 0..14 {
        let extra = if idx % 100 == 0 && p == 3 {
            " quantum_latency_marker оптимизация производительности"
        } else {
            ""
        };
        blocks.push(json!({
            "type": "paragraph",
            "attrs": { "id": format!("p-{idx}-{p}") },
            "content": [{
                "type": "text",
                "text": format!("Paragraph {p} of note {idx} discussing distributed storage engines, caching layers, and incremental indexing.{extra}")
            }]
        }));
    }
    blocks.push(json!({
        "type": "bullet_list",
        "content": [
            {
                "type": "list_item",
                "content": [{
                    "type": "paragraph",
                    "attrs": { "id": format!("li-{idx}-1") },
                    "content": [{ "type": "text", "text": "Measure baseline latency before changing code" }]
                }]
            },
            {
                "type": "list_item",
                "content": [{
                    "type": "paragraph",
                    "attrs": { "id": format!("li-{idx}-2") },
                    "content": [{ "type": "text", "text": "Verify correctness with existing tests" }]
                }]
            }
        ]
    }));
    json!({
        "type": "doc",
        "content": blocks
    })
}

fn setup_2000_note_workspace() -> (TempWorkspaceDir, String, NoteDocument) {
    let dir = TempWorkspaceDir::new();
    let ws_path = dir.0.to_string_lossy().into_owned();
    create_workspace_sync(
        ws_path.clone(),
        "Bench Workspace".to_string(),
        "N".to_string(),
        "ocean".to_string(),
    )
    .expect("create workspace");

    let mut sample_note: Option<NoteDocument> = None;
    for i in 0..2000 {
        let mut note =
            create_note_impl(ws_path.clone(), None, format!("Note {i}"), "📄".to_string())
                .expect("create note");
        note.properties = Some(NoteProperties {
            note_type: Some(if i % 3 == 0 {
                NoteType::Project
            } else {
                NoteType::Note
            }),
            tags: vec![format!("tag-{}", i % 20), "bench".to_string()],
            date: Some("2026-12-06".to_string()),
            status: Some(if i % 2 == 0 {
                NoteStatus::Active
            } else {
                NoteStatus::Draft
            }),
            extra: Default::default(),
        });
        note.content = make_blocks(i);
        save_note_impl(ws_path.clone(), note.clone()).expect("save note");
        if i == 0 {
            sample_note = Some(note);
        }
    }

    (dir, ws_path, sample_note.expect("sample note"))
}

#[test]
#[ignore]
fn perf_bench_2000_notes() {
    let (_dir, ws_path, mut sample_note) = setup_2000_note_workspace();

    // 1. open_workspace_sync
    let mut open_samples = Vec::new();
    for _ in 0..3 {
        let t0 = Instant::now();
        let _ = open_workspace_sync(ws_path.clone()).expect("open");
        open_samples.push(t0.elapsed());
    }

    // 2. list_sidebar_note_previews_impl
    let mut sidebar_samples = Vec::new();
    for _ in 0..3 {
        let t0 = Instant::now();
        let previews = list_sidebar_note_previews_impl(ws_path.clone()).expect("previews");
        assert_eq!(previews.len(), 2000);
        sidebar_samples.push(t0.elapsed());
    }

    // 3. search_workspace_blocks_sync (ASCII + Unicode)
    let mut search_ascii_samples = Vec::new();
    for _ in 0..3 {
        let t0 = Instant::now();
        let hits =
            search_workspace_blocks_sync(ws_path.clone(), "quantum_latency_marker".to_string())
                .expect("search ascii");
        assert_eq!(hits.len(), 20);
        search_ascii_samples.push(t0.elapsed());
    }

    let mut search_ru_samples = Vec::new();
    for _ in 0..3 {
        let t0 = Instant::now();
        let hits = search_workspace_blocks_sync(ws_path.clone(), "оптимизация".to_string())
            .expect("search ru");
        assert_eq!(hits.len(), 20);
        search_ru_samples.push(t0.elapsed());
    }

    // 4. search_note_context_sync
    let mut ctx_samples = Vec::new();
    for _ in 0..3 {
        let t0 = Instant::now();
        let _ = search_note_context_sync(
            ws_path.clone(),
            "distributed storage engines caching layers".to_string(),
            Some(8),
            Some(sample_note.id.clone()),
        )
        .expect("context search");
        ctx_samples.push(t0.elapsed());
    }

    // 5. save_note_impl (10 consecutive autosaves)
    let t_save = Instant::now();
    for i in 0..10 {
        sample_note.updated_at = format!("2026-12-06T12:00:{i:02}Z");
        save_note_impl(ws_path.clone(), sample_note.clone()).expect("autosave");
    }
    let save_avg_ms = t_save.elapsed().as_secs_f64() * 1000.0 / 10.0;

    // 6. query_notes_impl
    let mut query_samples = Vec::new();
    for _ in 0..3 {
        let t0 = Instant::now();
        let rows = query_notes_impl(ws_path.clone(), NoteQueryRequest::default()).expect("query");
        assert_eq!(rows.len(), 2000);
        query_samples.push(t0.elapsed());
    }

    // 7. get_workspace_diagnostics_sync
    let mut diag_samples = Vec::new();
    for _ in 0..3 {
        let t0 = Instant::now();
        let _ = get_workspace_diagnostics_sync(ws_path.clone()).expect("diagnostics");
        diag_samples.push(t0.elapsed());
    }

    println!("=== RUST PERF BENCH (2000 notes, release) ===");
    println!(
        "open_workspace_sync:           {:.2} ms",
        median_ms(&mut open_samples)
    );
    println!(
        "list_sidebar_note_previews:    {:.2} ms",
        median_ms(&mut sidebar_samples)
    );
    println!(
        "search_workspace_blocks(ascii):{:.2} ms",
        median_ms(&mut search_ascii_samples)
    );
    println!(
        "search_workspace_blocks(ru):   {:.2} ms",
        median_ms(&mut search_ru_samples)
    );
    println!(
        "search_note_context:           {:.2} ms",
        median_ms(&mut ctx_samples)
    );
    println!("save_note_impl (avg of 10):    {:.2} ms", save_avg_ms);
    println!(
        "query_notes_impl:              {:.2} ms",
        median_ms(&mut query_samples)
    );
    println!(
        "get_workspace_diagnostics:     {:.2} ms",
        median_ms(&mut diag_samples)
    );
}
