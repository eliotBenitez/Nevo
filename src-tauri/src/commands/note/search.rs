use serde_json::Value;

use super::{note_context, WorkspaceBlockSearchResult};
use crate::commands::path_utils::normalize_workspace_path;
use crate::commands::workspace;
use crate::logging::{LogContext, LogError};

fn normalize_search_text(value: &str) -> String {
    value.trim().to_lowercase()
}

fn ordered_fuzzy_score(query: &str, text: &str) -> Option<i64> {
    let mut query_chars = query.chars();
    let mut current_query = query_chars.next()?;
    let mut first_match_index: Option<usize> = None;
    let mut matched = 0usize;

    for (text_index, text_char) in text.chars().enumerate() {
        if text_char != current_query {
            continue;
        }

        if first_match_index.is_none() {
            first_match_index = Some(text_index);
        }

        matched += 1;

        match query_chars.next() {
            Some(next_char) => current_query = next_char,
            None => {
                let first = first_match_index.unwrap_or(text_index);
                let last = text_index;
                let span = (last - first + 1) as i64;
                let density_penalty = span - query.chars().count() as i64;
                return Some(1_000 - first as i64 * 6 - density_penalty * 8);
            }
        }
    }

    if matched == query.chars().count() {
        Some(1_000)
    } else {
        None
    }
}

fn text_search_score_normalized(normalized_query: &str, text: &str) -> Option<i64> {
    let normalized_text = normalize_search_text(text);

    if normalized_query.is_empty() || normalized_text.is_empty() {
        return None;
    }

    if normalized_text.starts_with(normalized_query) {
        return Some(3_000 - normalized_text.len() as i64);
    }

    if let Some(index) = normalized_text.find(normalized_query) {
        return Some(2_000 - index as i64 * 8 - normalized_text.len() as i64);
    }

    ordered_fuzzy_score(normalized_query, &normalized_text)
}

fn get_attr_str<'a>(map: &'a serde_json::Map<String, Value>, key: &str) -> &'a str {
    map.get("attrs")
        .and_then(|a| a.get(key))
        .and_then(|v| v.as_str())
        .unwrap_or("")
}

fn flatten_block_text(node: &Value) -> String {
    match node {
        Value::Object(map) => match map.get("type").and_then(|value| value.as_str()) {
            Some("text") => map
                .get("text")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string(),
            Some("hard_break") => "\n".to_string(),
            Some("date_mention") => get_attr_str(map, "date").to_string(),
            Some("bookmark_embed") => {
                let title = get_attr_str(map, "title");
                let description = get_attr_str(map, "description");
                let url = get_attr_str(map, "url");
                [title, description, url]
                    .iter()
                    .filter(|s| !s.is_empty())
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(" ")
            }
            Some("note_embed") => {
                let title = get_attr_str(map, "title");
                let preview = get_attr_str(map, "previewText");
                [title, preview]
                    .iter()
                    .filter(|s| !s.is_empty())
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(" ")
            }
            Some("properties_block") => {
                let status = get_attr_str(map, "status");
                let tags = get_attr_str(map, "tags");
                let owner = get_attr_str(map, "owner");
                [status, tags, owner]
                    .iter()
                    .filter(|s| !s.is_empty())
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(" ")
            }
            _ => map
                .get("content")
                .and_then(|value| value.as_array())
                .map(|children| {
                    children
                        .iter()
                        .map(flatten_block_text)
                        .collect::<Vec<_>>()
                        .join("")
                })
                .unwrap_or_default(),
        },
        Value::Array(children) => children
            .iter()
            .map(flatten_block_text)
            .collect::<Vec<_>>()
            .join(""),
        _ => String::new(),
    }
}

pub(crate) fn flatten_note_blocks(content: &Value) -> Vec<String> {
    let blocks = content
        .get("content")
        .and_then(|value| value.as_array())
        .cloned()
        .unwrap_or_default();

    blocks
        .iter()
        .map(flatten_block_text)
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty())
        .collect()
}

fn build_match_snippet_normalized(block_text: &str, normalized_query: &str) -> String {
    let normalized_text = normalize_search_text(block_text);
    let text_chars = block_text.chars().collect::<Vec<_>>();

    if let Some(byte_index) = normalized_text.find(normalized_query) {
        let prefix_chars = normalized_text[..byte_index].chars().count();
        let start = prefix_chars.saturating_sub(28);
        let end = (prefix_chars + normalized_query.chars().count() + 44).min(text_chars.len());
        let snippet = text_chars[start..end].iter().collect::<String>();
        return if start > 0 || end < text_chars.len() {
            format!("…{}…", snippet.trim())
        } else {
            snippet
        };
    }

    if text_chars.len() <= 96 {
        return block_text.to_string();
    }

    format!("{}…", text_chars[..96].iter().collect::<String>().trim())
}

fn collect_block_search_rows<P: rusqlite::Params>(
    stmt: &mut rusqlite::CachedStatement<'_>,
    query_params: P,
    normalized_query: &str,
    matches: &mut Vec<(i64, WorkspaceBlockSearchResult)>,
) -> Result<(), String> {
    let rows = stmt
        .query_map(query_params, |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, i64>(3)? as usize,
                row.get::<_, String>(4)?,
            ))
        })
        .map_err(|error| error.to_string())?;
    for row in rows {
        let (note_id, note_title, folder_id, block_index, block_text) =
            row.map_err(|error| error.to_string())?;
        let Some(score) = text_search_score_normalized(normalized_query, &block_text) else {
            continue;
        };
        let snippet = build_match_snippet_normalized(&block_text, normalized_query);
        matches.push((
            score,
            WorkspaceBlockSearchResult {
                id: format!("{note_id}:{block_index}"),
                note_id,
                note_title,
                folder_id,
                block_index,
                snippet,
                block_text,
            },
        ));
    }
    Ok(())
}

// Offload to a blocking thread: queries the SQLite FTS5 block index so the UI
// thread is never blocked.
#[tauri::command]
pub async fn search_workspace_blocks(
    workspace_path: String,
    query: String,
) -> Result<Vec<WorkspaceBlockSearchResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        search_workspace_blocks_sync(workspace_path, query)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn search_workspace_blocks_sync(
    workspace_path: String,
    query: String,
) -> Result<Vec<WorkspaceBlockSearchResult>, String> {
    let logger = crate::logging::logger();
    let workspace = normalize_workspace_path(&workspace_path).inspect_err(|message| {
        let _ = logger.error(
            "tauri.note",
            "search_workspace_blocks",
            "Failed to normalize workspace path",
            LogContext::default().with_error(LogError {
                kind: Some("path".to_string()),
                message: message.clone(),
                details: None,
            }),
        );
    })?;
    let workspace_path = workspace.to_string_lossy().into_owned();
    let normalized_query = normalize_search_text(&query);
    let diagnostics_enabled = workspace::is_extended_diagnostics_enabled(&workspace_path);

    if normalized_query.is_empty() {
        return Ok(vec![]);
    }

    let connection = crate::commands::note_index::index::open_backfilled_notes_index(
        &workspace,
        &workspace_path,
    )?;

    let mut matches = Vec::<(i64, WorkspaceBlockSearchResult)>::new();
    let fts_query = crate::commands::note_index::index::build_fts_prefix_query(&normalized_query);
    let mut used_fts = false;
    if let Some(ref fts) = fts_query {
        used_fts = true;
        let mut stmt = connection
            .prepare_cached(
                "SELECT nb.note_id, n.title, n.folder_id, nb.block_index, nb.text
                 FROM note_blocks_fts f
                 JOIN note_blocks nb ON nb.id = f.rowid
                 JOIN notes_index n ON n.note_id = nb.note_id
                 WHERE note_blocks_fts MATCH ?1
                 ORDER BY bm25(note_blocks_fts)
                 LIMIT 300",
            )
            .map_err(|error| error.to_string())?;
        collect_block_search_rows(
            &mut stmt,
            rusqlite::params![fts],
            &normalized_query,
            &mut matches,
        )?;
    }

    // Fallback to indexed note_blocks scan if FTS returned 0 hits (e.g. mid-word substring or fuzzy subsequence).
    if !used_fts || matches.is_empty() {
        let mut stmt = connection
            .prepare_cached(
                "SELECT nb.note_id, n.title, n.folder_id, nb.block_index, nb.text
                 FROM note_blocks nb
                 JOIN notes_index n ON n.note_id = nb.note_id",
            )
            .map_err(|error| error.to_string())?;
        collect_block_search_rows(&mut stmt, [], &normalized_query, &mut matches)?;
    }

    matches.sort_by(|(left_score, left), (right_score, right)| {
        right_score
            .cmp(left_score)
            .then_with(|| left.note_title.cmp(&right.note_title))
            .then_with(|| left.block_index.cmp(&right.block_index))
    });

    let results = matches
        .into_iter()
        .map(|(_, result)| result)
        .take(24)
        .collect::<Vec<_>>();
    let _ = logger.debug(
        "tauri.note",
        "search_workspace_blocks",
        "Searched workspace blocks",
        diagnostics_enabled,
        note_context(&workspace_path).with_payload(serde_json::json!({
            "queryLength": normalized_query.len(),
            "resultCount": results.len(),
        })),
    );
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::flatten_note_blocks;

    #[test]
    fn date_chips_are_searchable_text() {
        let content = serde_json::json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [
            { "type": "text", "text": "Ship on " },
            { "type": "date_mention", "attrs": { "date": "2026-11-20" } }
        ] }] });
        assert_eq!(
            flatten_note_blocks(&content),
            vec!["Ship on 2026-11-20".to_string()]
        );
    }
}
