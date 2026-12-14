mod stopwords;

use std::collections::{HashMap, HashSet};

use serde::Serialize;

use super::note_context;
#[cfg(test)]
use super::search::flatten_note_blocks;
#[cfg(test)]
use super::NoteDocument;
use crate::commands::path_utils::normalize_workspace_path;
use crate::commands::workspace;
use crate::logging::{LogContext, LogError};
use stopwords::STOPWORDS;

const DEFAULT_LIMIT: usize = 8;
const MAX_LIMIT: usize = 20;
const MAX_TERMS: usize = 12;
const MIN_TERM_CHARS: usize = 3;
const PREFIX_CHARS: usize = 5;
const MAX_HITS_PER_NOTE: usize = 3;
const MAX_TEXT_CHARS: usize = 800;

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NoteContextHit {
    pub note_id: String,
    pub note_title: String,
    pub folder_id: Option<String>,
    pub block_index: usize,
    pub text: String,
    pub score: f64,
}

fn words(text: &str) -> impl Iterator<Item = String> + '_ {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| w.to_lowercase())
}

/// Distinct prefix match keys for the query: whole term if <= 5 chars, else its first 5.
fn query_keys(query: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut keys = Vec::new();
    for term in words(query) {
        if term.chars().count() < MIN_TERM_CHARS || STOPWORDS.contains(&term.as_str()) {
            continue;
        }
        let key: String = term.chars().take(PREFIX_CHARS).collect();
        if seen.insert(key.clone()) {
            keys.push(key);
        }
        if keys.len() == MAX_TERMS {
            break;
        }
    }
    keys
}

#[cfg(test)]
fn matched_keys(text: &str, keys: &[String]) -> Vec<usize> {
    let block_words = words(text).collect::<Vec<_>>();
    keys.iter()
        .enumerate()
        .filter(|(_, key)| block_words.iter().any(|w| w.starts_with(key.as_str())))
        .map(|(index, _)| index)
        .collect()
}

fn matched_key_mask(text: &str, keys: &[String]) -> u16 {
    let full_mask: u16 = if keys.len() >= 16 {
        u16::MAX
    } else {
        (1u16 << keys.len()) - 1
    };
    let mut mask: u16 = 0;
    for word in text
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
    {
        if word.is_ascii() {
            let bytes = word.as_bytes();
            for (i, key) in keys.iter().enumerate() {
                let bit = 1u16 << i;
                if (mask & bit) != 0 {
                    continue;
                }
                if key.is_ascii()
                    && bytes.len() >= key.len()
                    && bytes[..key.len()].eq_ignore_ascii_case(key.as_bytes())
                {
                    mask |= bit;
                }
            }
        } else {
            let lower = word.to_lowercase();
            for (i, key) in keys.iter().enumerate() {
                let bit = 1u16 << i;
                if (mask & bit) != 0 {
                    continue;
                }
                if lower.starts_with(key.as_str()) {
                    mask |= bit;
                }
            }
        }
        if mask == full_mask {
            break;
        }
    }
    mask
}

fn truncate_text(text: &str) -> String {
    if text.chars().count() <= MAX_TEXT_CHARS {
        return text.to_string();
    }
    let mut out: String = text.chars().take(MAX_TEXT_CHARS).collect();
    out.push('…');
    out
}

#[cfg(test)]
fn rank_notes(notes: &[NoteDocument], query: &str, limit: Option<usize>) -> Vec<NoteContextHit> {
    let keys = query_keys(query);
    if keys.is_empty() {
        return vec![];
    }
    let limit = limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);

    struct Block<'a> {
        note: &'a NoteDocument,
        index: usize,
        text: String,
        matched: Vec<usize>,
        title_matched: Vec<usize>,
    }

    let mut total_blocks = 0usize;
    let mut df = vec![0usize; keys.len()];
    let mut candidates = Vec::<Block>::new();
    for note in notes {
        let title_matched = matched_keys(&note.title, &keys);
        for (index, text) in flatten_note_blocks(&note.content).into_iter().enumerate() {
            total_blocks += 1;
            let matched = matched_keys(&text, &keys);
            for &k in &matched {
                df[k] += 1;
            }
            if !matched.is_empty() {
                candidates.push(Block {
                    note,
                    index,
                    text,
                    matched,
                    title_matched: title_matched.clone(),
                });
            }
        }
    }

    let idf = |k: usize| (1.0 + total_blocks as f64 / (1.0 + df[k] as f64)).ln();
    let mut scored = candidates
        .into_iter()
        .map(|block| {
            let score = block.matched.iter().map(|&k| idf(k)).sum::<f64>()
                + block
                    .title_matched
                    .iter()
                    .filter(|k| block.matched.contains(k))
                    .map(|&k| 0.5 * idf(k))
                    .sum::<f64>();
            (score, block)
        })
        .collect::<Vec<_>>();

    scored.sort_by(|(ls, l), (rs, r)| {
        rs.total_cmp(ls)
            .then_with(|| l.note.title.cmp(&r.note.title))
            .then_with(|| l.index.cmp(&r.index))
    });

    let mut per_note = HashMap::<&str, usize>::new();
    let mut hits = Vec::new();
    for (score, block) in scored {
        let count = per_note.entry(block.note.id.as_str()).or_insert(0);
        if *count >= MAX_HITS_PER_NOTE {
            continue;
        }
        *count += 1;
        hits.push(NoteContextHit {
            note_id: block.note.id.clone(),
            note_title: block.note.title.clone(),
            folder_id: block.note.folder_id.clone(),
            block_index: block.index,
            text: truncate_text(&block.text),
            score,
        });
        if hits.len() == limit {
            break;
        }
    }
    hits
}

// Offloaded like search_workspace_blocks: walks and parses every note file.
#[tauri::command]
pub async fn search_note_context(
    workspace_path: String,
    query: String,
    limit: Option<usize>,
    exclude_note_id: Option<String>,
) -> Result<Vec<NoteContextHit>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        search_note_context_sync(workspace_path, query, limit, exclude_note_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn search_note_context_sync(
    workspace_path: String,
    query: String,
    limit: Option<usize>,
    exclude_note_id: Option<String>,
) -> Result<Vec<NoteContextHit>, String> {
    let logger = crate::logging::logger();
    let workspace = normalize_workspace_path(&workspace_path).inspect_err(|message| {
        let _ = logger.error(
            "tauri.note",
            "search_note_context",
            "Failed to normalize workspace path",
            LogContext::default().with_error(LogError {
                kind: Some("path".to_string()),
                message: message.clone(),
                details: None,
            }),
        );
    })?;
    let workspace_path = workspace.to_string_lossy().into_owned();
    let diagnostics_enabled = workspace::is_extended_diagnostics_enabled(&workspace_path);

    let keys = query_keys(&query);
    if keys.is_empty() {
        return Ok(vec![]);
    }
    let limit = limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);

    let connection = crate::commands::note_index::index::open_backfilled_notes_index(
        &workspace,
        &workspace_path,
    )?;

    let mut total_blocks: i64 = connection
        .query_row("SELECT COUNT(*) FROM note_blocks", [], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    if let Some(excluded_id) = exclude_note_id.as_deref() {
        let excluded_blocks: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM note_blocks WHERE note_id = ?1",
                rusqlite::params![excluded_id],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        total_blocks -= excluded_blocks;
    }
    let total_blocks = total_blocks.max(0) as usize;

    let Some(fts_query) = crate::commands::note_index::index::build_fts_or_prefix_query(&keys)
    else {
        return Ok(vec![]);
    };

    struct Block {
        note_id: String,
        note_title: String,
        folder_id: Option<String>,
        index: usize,
        text: String,
        matched_mask: u16,
        title_mask: u16,
    }

    let mut stmt = connection
        .prepare_cached(
            "SELECT nb.note_id, n.title, n.folder_id, nb.block_index, nb.text
             FROM (
               SELECT rowid AS block_id
               FROM note_blocks_fts
               WHERE note_blocks_fts MATCH ?1
               ORDER BY bm25(note_blocks_fts)
               LIMIT 650
             ) f
             JOIN note_blocks nb ON nb.id = f.block_id
             JOIN notes_index n ON n.note_id = nb.note_id
             WHERE (?2 IS NULL OR nb.note_id != ?2)
             LIMIT 600",
        )
        .map_err(|error| error.to_string())?;

    let rows = stmt
        .query_map(
            rusqlite::params![fts_query, exclude_note_id.as_deref()],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, i64>(3)? as usize,
                    row.get::<_, String>(4)?,
                ))
            },
        )
        .map_err(|error| error.to_string())?;

    let mut df = vec![0usize; keys.len()];
    let mut title_cache: HashMap<String, u16> = HashMap::new();
    let mut candidates = Vec::<Block>::new();

    for row in rows {
        let (note_id, note_title, folder_id, index, text) =
            row.map_err(|error| error.to_string())?;
        let matched_mask = matched_key_mask(&text, &keys);
        if matched_mask == 0 {
            continue;
        }
        for k in 0..keys.len() {
            if (matched_mask & (1u16 << k)) != 0 {
                df[k] += 1;
            }
        }
        let title_mask = *title_cache
            .entry(note_id.clone())
            .or_insert_with(|| matched_key_mask(&note_title, &keys));
        candidates.push(Block {
            note_id,
            note_title,
            folder_id,
            index,
            text,
            matched_mask,
            title_mask,
        });
    }

    let idf: Vec<f64> = (0..keys.len())
        .map(|k| (1.0 + total_blocks as f64 / (1.0 + df[k] as f64)).ln())
        .collect();
    let mut scored = candidates
        .into_iter()
        .map(|block| {
            let mut score = 0.0f64;
            let both_mask = block.matched_mask & block.title_mask;
            for k in 0..keys.len() {
                let bit = 1u16 << k;
                if (block.matched_mask & bit) != 0 {
                    score += idf[k];
                    if (both_mask & bit) != 0 {
                        score += 0.5 * idf[k];
                    }
                }
            }
            (score, block)
        })
        .collect::<Vec<_>>();

    scored.sort_by(|(ls, l), (rs, r)| {
        rs.total_cmp(ls)
            .then_with(|| l.note_title.cmp(&r.note_title))
            .then_with(|| l.index.cmp(&r.index))
    });

    let mut per_note = HashMap::<String, usize>::new();
    let mut hits = Vec::new();
    for (score, block) in scored {
        let count = per_note.entry(block.note_id.clone()).or_insert(0);
        if *count >= MAX_HITS_PER_NOTE {
            continue;
        }
        *count += 1;
        hits.push(NoteContextHit {
            note_id: block.note_id,
            note_title: block.note_title,
            folder_id: block.folder_id,
            block_index: block.index,
            text: truncate_text(&block.text),
            score,
        });
        if hits.len() == limit {
            break;
        }
    }

    let _ = logger.debug(
        "tauri.note",
        "search_note_context",
        "Searched note context",
        diagnostics_enabled,
        note_context(&workspace_path).with_payload(serde_json::json!({
            "queryLength": query.len(),
            "resultCount": hits.len(),
        })),
    );
    Ok(hits)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn note(id: &str, title: &str, blocks: &[&str]) -> NoteDocument {
        serde_json::from_value(json!({
            "id": id,
            "title": title,
            "icon": "📄",
            "cover": null,
            "folderId": null,
            "createdAt": "2026-01-01T00:00:00Z",
            "updatedAt": "2026-01-01T00:00:00Z",
            "properties": null,
            "content": {
                "type": "doc",
                "content": blocks.iter().map(|text| json!({
                    "type": "paragraph",
                    "content": [{ "type": "text", "text": text }]
                })).collect::<Vec<_>>()
            }
        }))
        .expect("note json")
    }

    #[test]
    fn matches_inflected_forms() {
        let notes = vec![note("a", "Лог", &["Результаты замеров за март", "Другое"])];
        let hits = rank_notes(&notes, "замеры", None);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].block_index, 0);

        let notes = vec![note("b", "Hw", &["The sensor is calibrated"])];
        assert_eq!(rank_notes(&notes, "sensors", None).len(), 1);
    }

    #[test]
    fn rare_term_outranks_common_term() {
        let notes = vec![note(
            "a",
            "N",
            &[
                "budget plan one",
                "budget plan two",
                "budget plan three",
                "budget plan four",
                "zeppelin schedule",
            ],
        )];
        let hits = rank_notes(&notes, "budget zeppelin", None);
        assert_eq!(hits[0].block_index, 4);
        assert!(hits[0].score > hits[1].score);
    }

    #[test]
    fn caps_hits_per_note_and_clamps_limit() {
        let many = vec!["alpha beta"; 6];
        let notes = vec![note("a", "A", &many), note("b", "B", &["alpha only"])];
        let hits = rank_notes(&notes, "alpha", Some(100));
        assert_eq!(hits.iter().filter(|h| h.note_id == "a").count(), 3);
        assert_eq!(hits.len(), 4);
        assert_eq!(rank_notes(&notes, "alpha", Some(0)).len(), 1);
        assert_eq!(rank_notes(&notes, "alpha", Some(2)).len(), 2);

        let many_notes = (0..30)
            .map(|i| note(&format!("n{i}"), "T", &["alpha"]))
            .collect::<Vec<_>>();
        assert_eq!(rank_notes(&many_notes, "alpha", Some(100)).len(), MAX_LIMIT);
        assert_eq!(rank_notes(&many_notes, "alpha", None).len(), DEFAULT_LIMIT);
    }

    #[test]
    fn empty_short_and_stopword_queries_return_nothing() {
        let notes = vec![note("a", "A", &["the and for ab"])];
        assert!(rank_notes(&notes, "", None).is_empty());
        assert!(rank_notes(&notes, "ab", None).is_empty());
        assert!(rank_notes(&notes, "the and what", None).is_empty());
        assert!(rank_notes(&notes, "что как", None).is_empty());
    }

    #[test]
    fn title_match_adds_bonus() {
        let notes = vec![
            note("a", "Roadmap", &["roadmap items"]),
            note("b", "Other", &["roadmap items"]),
        ];
        let hits = rank_notes(&notes, "roadmap", None);
        assert_eq!(hits[0].note_id, "a");
        assert!(hits[0].score > hits[1].score);
    }

    #[test]
    fn truncation_is_char_safe() {
        let long = "ё".repeat(1000) + " замеры";
        let notes = vec![note("a", "A", &[long.as_str()])];
        let hits = rank_notes(&notes, "ёёёёё", None);
        assert_eq!(hits[0].text.chars().count(), MAX_TEXT_CHARS + 1);
        assert!(hits[0].text.ends_with('…'));
    }

    #[test]
    fn search_note_context_sync_searches_fts_excludes_note_and_trash() {
        let dir = std::env::temp_dir().join(format!("nevo-ctx-search-{}", uuid::Uuid::new_v4()));
        let ws_path = dir.to_string_lossy().into_owned();
        crate::commands::workspace::create_workspace_sync(
            ws_path.clone(),
            "Test".to_string(),
            "N".to_string(),
            "violet".to_string(),
        )
        .expect("create workspace");

        let make_doc = |blocks: &[&str]| {
            json!({
                "type": "doc",
                "content": blocks.iter().map(|t| json!({
                    "type": "paragraph",
                    "content": [{ "type": "text", "text": t }]
                })).collect::<Vec<_>>()
            })
        };

        let n1 = crate::commands::note::create_note_impl(
            ws_path.clone(),
            None,
            "Sensors".to_string(),
            "📄".to_string(),
        )
        .expect("create n1");
        let mut n1_doc = n1.clone();
        n1_doc.content = make_doc(&[
            "budget plan one",
            "budget plan two",
            "budget plan three",
            "budget plan four",
            "zeppelin calibration schedule",
        ]);
        crate::commands::note::save_note_impl(ws_path.clone(), n1_doc).expect("save n1");

        let n2 = crate::commands::note::create_note_impl(
            ws_path.clone(),
            None,
            "Excluded".to_string(),
            "📄".to_string(),
        )
        .expect("create n2");
        let mut n2_doc = n2.clone();
        n2_doc.content = make_doc(&["zeppelin calibration excluded"]);
        crate::commands::note::save_note_impl(ws_path.clone(), n2_doc).expect("save n2");

        let n3 = crate::commands::note::create_note_impl(
            ws_path.clone(),
            None,
            "Trashed".to_string(),
            "📄".to_string(),
        )
        .expect("create n3");
        let mut n3_doc = n3.clone();
        n3_doc.content = make_doc(&["zeppelin calibration trashed"]);
        crate::commands::note::save_note_impl(ws_path.clone(), n3_doc).expect("save n3");
        crate::commands::note::delete_note_impl(ws_path.clone(), n3.id).expect("trash n3");

        let hits = search_note_context_sync(
            ws_path.clone(),
            "budget zeppelin".to_string(),
            None,
            Some(n2.id),
        )
        .expect("search_note_context_sync");

        assert!(hits.iter().all(|h| h.note_id == n1.id));
        assert!(hits.len() <= MAX_HITS_PER_NOTE);
        assert_eq!(hits[0].block_index, 4);

        let _ = std::fs::remove_dir_all(dir);
    }
}
