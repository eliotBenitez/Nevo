use serde::Serialize;
use serde_json::Value;

use super::note_error_context;
use crate::commands::path_utils::normalize_workspace_path;
use crate::logging::{LogContext, LogError};

pub(crate) const PREVIEW_LIMIT: usize = 180;

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SidebarNotePreview {
    pub note_id: String,
    pub title: String,
    pub icon: String,
    pub folder_path: String,
    pub updated_at: String,
    pub tags: Vec<String>,
    pub preview_text: String,
    /// `"notebook"` for handwritten notebooks; omitted for ordinary documents.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub document_kind: Option<&'static str>,
    /// Page count of a notebook, whose ink has no text to preview.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notebook_page_count: Option<usize>,
}

#[tauri::command]
pub async fn list_sidebar_note_previews(
    workspace_path: String,
) -> Result<Vec<SidebarNotePreview>, String> {
    tauri::async_runtime::spawn_blocking(move || list_sidebar_note_previews_impl(workspace_path))
        .await
        .map_err(|error| error.to_string())?
}

pub(crate) fn list_sidebar_note_previews_impl(
    workspace_path: String,
) -> Result<Vec<SidebarNotePreview>, String> {
    let logger = crate::logging::logger();
    let workspace = normalize_workspace_path(&workspace_path).inspect_err(|message| {
        let _ = logger.error(
            "tauri.note",
            "list_sidebar_note_previews",
            "Failed to normalize workspace path",
            LogContext::default().with_error(LogError {
                kind: Some("path".to_string()),
                message: message.clone(),
                details: None,
            }),
        );
    })?;
    let workspace_str = workspace.to_string_lossy().into_owned();
    let connection =
        crate::commands::note_index::index::open_backfilled_notes_index(&workspace, &workspace_str)
            .inspect_err(|message| {
                let _ = logger.error(
                    "tauri.note",
                    "list_sidebar_note_previews",
                    "Failed to open note index",
                    note_error_context(&workspace_str, "note_index", message.clone()),
                );
            })?;

    let mut stmt = connection
        .prepare_cached(
            "SELECT note_id, title, icon, folder_path, updated_at, preview_text, document_kind, notebook_page_count
             FROM notes_index
             ORDER BY updated_at DESC",
        )
        .map_err(|error| error.to_string())?;

    let mut previews = stmt
        .query_map([], |row| {
            let doc_kind: Option<String> = row.get(6)?;
            let page_count: Option<i64> = row.get(7)?;
            Ok(SidebarNotePreview {
                note_id: row.get(0)?,
                title: row.get(1)?,
                icon: row.get(2)?,
                folder_path: row.get(3)?,
                updated_at: row.get(4)?,
                tags: Vec::new(),
                preview_text: row.get(5)?,
                document_kind: match doc_kind.as_deref() {
                    Some("notebook") => Some("notebook"),
                    Some("edition") => Some("edition"),
                    _ => None,
                },
                notebook_page_count: page_count.and_then(|n| usize::try_from(n).ok()),
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;

    if !previews.is_empty() {
        let mut tag_stmt = connection
            .prepare_cached("SELECT note_id, tag FROM note_tags ORDER BY note_id, tag")
            .map_err(|error| error.to_string())?;
        let mut tags_by_note: std::collections::HashMap<String, Vec<String>> =
            std::collections::HashMap::with_capacity(previews.len());
        let mapped = tag_stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|error| error.to_string())?;
        for entry in mapped {
            let (note_id, tag) = entry.map_err(|error| error.to_string())?;
            tags_by_note.entry(note_id).or_default().push(tag);
        }
        for preview in &mut previews {
            if let Some(tags) = tags_by_note.remove(&preview.note_id) {
                preview.tags = tags;
            }
        }
    }

    Ok(previews)
}

/// The manifest does not record a note's kind, so the preview carries it for
/// surfaces such as Home that label notebooks. Only the known value is passed
/// through; anything else is treated as an ordinary document.
pub(crate) fn preview_document_kind(
    extra: &serde_json::Map<String, Value>,
) -> Option<&'static str> {
    match extra.get("documentKind").and_then(Value::as_str) {
        Some("notebook") => Some("notebook"),
        Some("edition") => Some("edition"),
        _ => None,
    }
}

pub(crate) fn notebook_page_count(extra: &serde_json::Map<String, Value>) -> Option<usize> {
    if preview_document_kind(extra) != Some("notebook") {
        return None;
    }
    extra
        .get("notebook")
        .and_then(|notebook| notebook.get("pages"))
        .and_then(Value::as_array)
        .map(Vec::len)
}

pub(crate) fn normalize_tags(tags: &[String]) -> Vec<String> {
    let mut normalized: Vec<String> = Vec::new();
    for tag in tags {
        let trimmed = tag.trim();
        if trimmed.is_empty() {
            continue;
        }
        if normalized
            .iter()
            .any(|existing| existing.eq_ignore_ascii_case(trimmed))
        {
            continue;
        }
        normalized.push(trimmed.to_string());
    }
    normalized
}

pub(crate) fn build_preview_text(content: &Value, max_len: usize) -> String {
    let mut lines = Vec::new();
    let mut approx_chars = 0usize;
    collect_preview_lines(content, &mut lines, &mut approx_chars, max_len);
    truncate_preview(&lines.join(" · "), max_len)
}

fn collect_preview_lines(
    node: &Value,
    lines: &mut Vec<String>,
    approx_chars: &mut usize,
    max_len: usize,
) {
    if *approx_chars >= max_len {
        return;
    }
    let node_type = node.get("type").and_then(Value::as_str).unwrap_or_default();
    if node_type == "text" {
        return;
    }
    if node_type == "flashcard_block" {
        let front = node
            .get("attrs")
            .and_then(|a| a.get("front"))
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or_default();
        if !front.is_empty() {
            *approx_chars += front.chars().count() + 3;
            lines.push(front.to_string());
        }
        return;
    }
    if is_skipped_block(node_type) {
        return;
    }

    if let Some(children) = node.get("content").and_then(Value::as_array) {
        let has_inline_text = children
            .iter()
            .any(|child| child.get("type").and_then(Value::as_str) == Some("text"));
        if node_type != "doc" && has_inline_text {
            let mut chunks = Vec::new();
            collect_text(node, &mut chunks);
            let line = chunks.join(" ");
            let compact = line.split_whitespace().collect::<Vec<_>>().join(" ");
            if !compact.is_empty() {
                *approx_chars += compact.chars().count() + 3;
                lines.push(compact);
            }
            return;
        }
        for child in children {
            if *approx_chars >= max_len {
                break;
            }
            collect_preview_lines(child, lines, approx_chars, max_len);
        }
    }
}

fn collect_text(node: &Value, chunks: &mut Vec<String>) {
    if let Some(text) = node.get("text").and_then(Value::as_str) {
        chunks.push(text.to_string());
    }
    if let Some(children) = node.get("content").and_then(Value::as_array) {
        for child in children {
            collect_text(child, chunks);
        }
    }
}

fn is_skipped_block(node_type: &str) -> bool {
    matches!(
        node_type,
        "image"
            | "video"
            | "audio"
            | "file"
            | "draw_block"
            | "mermaid_block"
            | "html_block"
            | "vega_block"
            | "math_display"
    )
}

fn truncate_preview(text: &str, max_len: usize) -> String {
    let compact = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if compact.chars().count() <= max_len {
        return compact;
    }
    let mut out: String = compact.chars().take(max_len.saturating_sub(1)).collect();
    while out.ends_with(char::is_whitespace) {
        out.pop();
    }
    out.push('…');
    out
}

#[cfg(test)]
mod tests {
    use super::{build_preview_text, notebook_page_count, preview_document_kind};

    #[test]
    fn preview_text_skips_empty_and_service_blocks() {
        let doc = serde_json::json!({
            "type": "doc",
            "content": [
                { "type": "paragraph" },
                { "type": "image", "attrs": { "src": "x.png" } },
                { "type": "html_block", "attrs": { "code": "<p>hidden</p>" } },
                { "type": "paragraph", "content": [{ "type": "text", "text": "First line" }] },
                { "type": "heading", "content": [{ "type": "text", "text": "Second line" }] }
            ]
        });

        assert_eq!(build_preview_text(&doc, 180), "First line · Second line");
    }

    #[test]
    fn preview_document_kind_reports_only_notebooks() {
        let kind = |value: serde_json::Value| {
            let extra = value.as_object().cloned().unwrap_or_default();
            preview_document_kind(&extra)
        };

        assert_eq!(
            kind(serde_json::json!({ "documentKind": "notebook" })),
            Some("notebook")
        );
        assert_eq!(
            kind(serde_json::json!({ "documentKind": "edition" })),
            Some("edition")
        );
        assert_eq!(
            kind(serde_json::json!({ "documentKind": "document" })),
            None
        );
        assert_eq!(
            kind(serde_json::json!({ "documentKind": "future-kind" })),
            None
        );
        assert_eq!(kind(serde_json::json!({ "documentKind": 3 })), None);
        assert_eq!(kind(serde_json::json!({})), None);
    }

    #[test]
    fn notebook_page_count_reads_notebook_pages_only() {
        let count = |value: serde_json::Value| {
            let extra = value.as_object().cloned().unwrap_or_default();
            notebook_page_count(&extra)
        };

        assert_eq!(
            count(serde_json::json!({
                "documentKind": "notebook",
                "notebook": { "version": 1, "pages": [{}, {}, {}] }
            })),
            Some(3)
        );
        assert_eq!(
            count(serde_json::json!({ "documentKind": "notebook", "notebook": {} })),
            None
        );
        assert_eq!(
            count(serde_json::json!({ "notebook": { "pages": [{}] } })),
            None
        );
    }
}
