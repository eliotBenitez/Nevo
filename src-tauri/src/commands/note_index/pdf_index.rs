use std::collections::HashSet;
use std::path::Path;

use chrono::Utc;
use rusqlite::{params, OptionalExtension, Transaction};
use serde::Serialize;
use serde_json::Value;

use crate::commands::path_utils::normalize_workspace_path;
use crate::commands::pdf::{extract_pdf_pages, resolve_workspace_pdf_path, validate_pdf_asset_src};

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePdfSearchResult {
    pub id: String,
    pub asset_src: String,
    pub filename: String,
    pub page_number: u32,
    pub note_id: String,
    pub note_title: String,
    pub snippet: String,
    pub match_text: String,
}

fn collect_attachments_recursive(
    node: &Value,
    seen: &mut HashSet<String>,
    out: &mut Vec<(String, String)>,
) {
    match node {
        Value::Object(map) => {
            if map.get("type").and_then(|v| v.as_str()) == Some("file_block") {
                if let Some(attrs) = map.get("attrs").and_then(|v| v.as_object()) {
                    let src = attrs.get("src").and_then(|v| v.as_str()).unwrap_or("");
                    let mime = attrs.get("mime").and_then(|v| v.as_str()).unwrap_or("");
                    let is_pdf = mime.eq_ignore_ascii_case("application/pdf")
                        || src.trim().to_ascii_lowercase().ends_with(".pdf");
                    if is_pdf {
                        if let Ok(valid_filename) = validate_pdf_asset_src(src) {
                            let canonical_src = src.trim().to_string();
                            if seen.insert(canonical_src.clone()) {
                                let filename = attrs
                                    .get("filename")
                                    .and_then(|v| v.as_str())
                                    .map(str::trim)
                                    .filter(|s| !s.is_empty())
                                    .unwrap_or(&valid_filename)
                                    .to_string();
                                out.push((canonical_src, filename));
                            }
                        }
                    }
                }
            }
            if let Some(children) = map.get("content").and_then(|v| v.as_array()) {
                for child in children {
                    collect_attachments_recursive(child, seen, out);
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_attachments_recursive(item, seen, out);
            }
        }
        _ => {}
    }
}

/// Collects deduplicated `(asset_src, filename)` pairs for PDF `file_block`
/// attachments inside a note's ProseMirror JSON content.
pub fn collect_note_pdf_attachments(content: &Value) -> Vec<(String, String)> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    collect_attachments_recursive(content, &mut seen, &mut out);
    out
}

fn ensure_pdf_extracted_tx(
    transaction: &Transaction,
    workspace_root: &Path,
    asset_src: &str,
    filename: &str,
) -> Result<(), String> {
    let exists: Option<i64> = transaction
        .query_row(
            "SELECT 1 FROM pdf_meta WHERE asset_src = ?1",
            params![asset_src],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    if exists.is_some() {
        return Ok(());
    }

    let Ok(pdf_path) = resolve_workspace_pdf_path(workspace_root, asset_src) else {
        return Ok(());
    };
    if !pdf_path.is_file() {
        return Ok(());
    }
    let Ok(pages) = extract_pdf_pages(&pdf_path) else {
        // Best-effort: corrupt or oversized PDFs must never fail note saves or reindex.
        return Ok(());
    };

    let page_count = pages.len() as i64;
    let extracted_at = Utc::now().to_rfc3339();
    transaction
        .execute(
            "INSERT INTO pdf_meta(asset_src, filename, page_count, extracted_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(asset_src) DO UPDATE SET
               filename = excluded.filename,
               page_count = excluded.page_count,
               extracted_at = excluded.extracted_at",
            params![asset_src, filename, page_count, extracted_at],
        )
        .map_err(|error| error.to_string())?;

    transaction
        .execute(
            "DELETE FROM pdf_pages WHERE asset_src = ?1",
            params![asset_src],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "DELETE FROM pdf_pages_fts WHERE asset_src = ?1",
            params![asset_src],
        )
        .map_err(|error| error.to_string())?;

    let mut insert_page = transaction
        .prepare_cached(
            "INSERT INTO pdf_pages(asset_src, page_number, content) VALUES (?1, ?2, ?3)",
        )
        .map_err(|error| error.to_string())?;
    let mut insert_fts = transaction
        .prepare_cached(
            "INSERT INTO pdf_pages_fts(asset_src, page_number, filename, content) VALUES (?1, ?2, ?3, ?4)",
        )
        .map_err(|error| error.to_string())?;

    for (idx, text) in pages.iter().enumerate() {
        if text.is_empty() {
            continue;
        }
        let page_num = (idx + 1) as i64;
        insert_page
            .execute(params![asset_src, page_num, text])
            .map_err(|error| error.to_string())?;
        insert_fts
            .execute(params![asset_src, page_num, filename, text])
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(crate) fn sync_note_pdf_links_tx(
    transaction: &Transaction,
    workspace_root: &Path,
    note_id: &str,
    content: &Value,
) -> Result<bool, String> {
    let deleted = transaction
        .execute(
            "DELETE FROM note_pdf_links WHERE note_id = ?1",
            params![note_id],
        )
        .map_err(|error| error.to_string())?;

    let attachments = collect_note_pdf_attachments(content);
    let had_attachments = !attachments.is_empty();
    for (asset_src, filename) in attachments {
        transaction
            .execute(
                "INSERT INTO note_pdf_links(note_id, asset_src, filename)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(note_id, asset_src) DO UPDATE SET filename = excluded.filename",
                params![note_id, asset_src, filename],
            )
            .map_err(|error| error.to_string())?;
        ensure_pdf_extracted_tx(transaction, workspace_root, &asset_src, &filename)?;
    }
    Ok(deleted > 0 || had_attachments)
}

pub(crate) fn prune_unreferenced_pdfs_tx(transaction: &Transaction) -> Result<(), String> {
    transaction
        .execute(
            "DELETE FROM pdf_pages_fts
             WHERE asset_src NOT IN (SELECT DISTINCT asset_src FROM note_pdf_links)",
            [],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "DELETE FROM pdf_pages
             WHERE asset_src NOT IN (SELECT DISTINCT asset_src FROM note_pdf_links)",
            [],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "DELETE FROM pdf_meta
             WHERE asset_src NOT IN (SELECT DISTINCT asset_src FROM note_pdf_links)",
            [],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub(crate) fn remove_note_pdf_links_tx(
    transaction: &Transaction,
    note_id: &str,
) -> Result<(), String> {
    transaction
        .execute(
            "DELETE FROM note_pdf_links WHERE note_id = ?1",
            params![note_id],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn build_pdf_snippet(page_text: &str, query: &str) -> String {
    let lower_text = page_text.to_lowercase();
    let lower_query = query.to_lowercase();
    let chars: Vec<char> = page_text.chars().collect();
    if let Some(byte_idx) = lower_text.find(&lower_query) {
        let prefix_chars = lower_text[..byte_idx].chars().count();
        let query_chars = lower_query.chars().count();
        let start = prefix_chars.saturating_sub(36);
        let end = (prefix_chars + query_chars + 64).min(chars.len());
        let snippet: String = chars[start..end].iter().collect();
        return if start > 0 || end < chars.len() {
            format!("…{}…", snippet.trim())
        } else {
            snippet
        };
    }
    if chars.len() <= 110 {
        return page_text.to_string();
    }
    format!("{}…", chars[..110].iter().collect::<String>().trim())
}

fn score_pdf_match(normalized_query: &str, filename: &str, content: &str) -> Option<i64> {
    let lower_content = content.to_lowercase();
    let lower_filename = filename.to_lowercase();
    if let Some(pos) = lower_content.find(normalized_query) {
        return Some(2_000 - (pos as i64).min(1_500));
    }
    if lower_filename.contains(normalized_query) {
        return Some(1_200);
    }
    None
}

fn collect_pdf_search_rows<P: rusqlite::Params>(
    statement: &mut rusqlite::CachedStatement<'_>,
    query_params: P,
    normalized_query: &str,
    trimmed_query: &str,
    scored: &mut Vec<(i64, WorkspacePdfSearchResult)>,
) -> Result<(), String> {
    let rows = statement
        .query_map(query_params, |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, u32>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
            ))
        })
        .map_err(|error| error.to_string())?;

    for entry in rows {
        let (asset_src, filename, page_number, content, note_id, note_title) =
            entry.map_err(|error| error.to_string())?;
        let Some(score) = score_pdf_match(normalized_query, &filename, &content) else {
            continue;
        };
        let snippet = build_pdf_snippet(&content, trimmed_query);
        scored.push((
            score,
            WorkspacePdfSearchResult {
                id: format!("{asset_src}:{page_number}:{note_id}"),
                asset_src,
                filename,
                page_number,
                note_id,
                note_title,
                snippet: snippet.clone(),
                match_text: snippet,
            },
        ));
    }
    Ok(())
}

pub(crate) fn search_workspace_pdfs_impl(
    workspace_path: String,
    query: String,
) -> Result<Vec<WorkspacePdfSearchResult>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let normalized_query = trimmed.to_lowercase();
    let workspace = normalize_workspace_path(&workspace_path)?;
    let workspace_str = workspace.to_string_lossy().into_owned();

    let connection = super::index::open_backfilled_notes_index(&workspace, &workspace_str)?;

    let mut scored: Vec<(i64, WorkspacePdfSearchResult)> = Vec::new();
    let fts_query = super::index::build_fts_prefix_query(&normalized_query);
    let mut used_fts = false;
    if let Some(ref fts) = fts_query {
        used_fts = true;
        let mut statement = connection
            .prepare_cached(
                "SELECT
                   f.asset_src,
                   COALESCE(NULLIF(l.filename, ''), m.filename, '') AS filename,
                   f.page_number,
                   f.content,
                   l.note_id,
                   COALESCE(n.title, '') AS note_title
                 FROM pdf_pages_fts f
                 JOIN note_pdf_links l ON l.asset_src = f.asset_src
                 LEFT JOIN pdf_meta m ON m.asset_src = f.asset_src
                 LEFT JOIN notes_index n ON n.note_id = l.note_id
                 WHERE pdf_pages_fts MATCH ?1
                 ORDER BY bm25(pdf_pages_fts)
                 LIMIT 200",
            )
            .map_err(|error| error.to_string())?;
        collect_pdf_search_rows(
            &mut statement,
            params![fts],
            &normalized_query,
            trimmed,
            &mut scored,
        )?;
    }

    if !used_fts || scored.is_empty() {
        let mut statement = connection
            .prepare_cached(
                "SELECT
                   p.asset_src,
                   COALESCE(NULLIF(l.filename, ''), m.filename, '') AS filename,
                   p.page_number,
                   p.content,
                   l.note_id,
                   COALESCE(n.title, '') AS note_title
                 FROM pdf_pages p
                 JOIN note_pdf_links l ON l.asset_src = p.asset_src
                 LEFT JOIN pdf_meta m ON m.asset_src = p.asset_src
                 LEFT JOIN notes_index n ON n.note_id = l.note_id",
            )
            .map_err(|error| error.to_string())?;
        collect_pdf_search_rows(&mut statement, [], &normalized_query, trimmed, &mut scored)?;
    }

    scored.sort_by(|(ls, lr), (rs, rr)| {
        rs.cmp(ls)
            .then_with(|| lr.filename.cmp(&rr.filename))
            .then_with(|| lr.page_number.cmp(&rr.page_number))
    });

    Ok(scored.into_iter().take(24).map(|(_, r)| r).collect())
}

#[tauri::command]
pub async fn search_workspace_pdfs(
    workspace_path: String,
    query: String,
) -> Result<Vec<WorkspacePdfSearchResult>, String> {
    tauri::async_runtime::spawn_blocking(move || search_workspace_pdfs_impl(workspace_path, query))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::note::NoteDocument;
    use crate::commands::note_index::index::{remove_note, upsert_note_document};
    use crate::commands::note_index::schema::{mark_backfilled, open_notes_index};
    use crate::commands::workspace::create_workspace_sync;

    fn minimal_pdf(text: &str) -> Vec<u8> {
        let stream = format!("BT /F1 12 Tf 72 720 Td ({text}) Tj ET");
        let objs = [
            "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n".to_string(),
            "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n".to_string(),
            "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n".to_string(),
            format!(
                "4 0 obj\n<< /Length {} >>\nstream\n{}\nendstream\nendobj\n",
                stream.len(),
                stream
            ),
            "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n".to_string(),
        ];
        let mut out = Vec::from(&b"%PDF-1.4\n"[..]);
        let mut offsets = vec![0usize];
        for obj in &objs {
            offsets.push(out.len());
            out.extend_from_slice(obj.as_bytes());
        }
        let xref_pos = out.len();
        out.extend_from_slice(
            format!("xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1).as_bytes(),
        );
        for off in offsets.iter().skip(1) {
            out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
        }
        out.extend_from_slice(
            format!(
                "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{}\n%%EOF\n",
                objs.len() + 1,
                xref_pos
            )
            .as_bytes(),
        );
        out
    }

    fn note_with_pdf(id: &str, title: &str, src: &str, filename: &str) -> NoteDocument {
        NoteDocument {
            id: id.to_string(),
            title: title.to_string(),
            icon: "📄".to_string(),
            cover: None,
            folder_id: None,
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
            properties: None,
            content: serde_json::json!({
                "type": "doc",
                "content": [
                    {
                        "type": "file_block",
                        "attrs": {
                            "src": src,
                            "filename": filename,
                            "mime": "application/pdf",
                            "size": 1234
                        }
                    }
                ]
            }),
            canvas: None,
            extra: Default::default(),
        }
    }

    #[test]
    fn collects_and_deduplicates_pdf_attachments() {
        let content = serde_json::json!({
            "type": "doc",
            "content": [
                { "type": "file_block", "attrs": { "src": ".nevo/assets/a.pdf", "filename": "Paper A.pdf", "mime": "application/pdf" } },
                { "type": "file_block", "attrs": { "src": ".nevo/assets/a.pdf", "filename": "Paper A.pdf", "mime": "application/pdf" } },
                { "type": "file_block", "attrs": { "src": ".nevo/assets/b.zip", "filename": "Archive.zip", "mime": "application/zip" } },
                { "type": "file_block", "attrs": { "src": "../evil.pdf", "filename": "evil.pdf", "mime": "application/pdf" } }
            ]
        });
        let found = collect_note_pdf_attachments(&content);
        assert_eq!(
            found,
            vec![(".nevo/assets/a.pdf".to_string(), "Paper A.pdf".to_string())]
        );
    }

    #[test]
    fn indexes_searches_and_prunes_pdf_pages() {
        let workspace =
            std::env::temp_dir().join(format!("nevo-pdf-index-{}", uuid::Uuid::new_v4()));
        let workspace_str = workspace.to_string_lossy().into_owned();
        create_workspace_sync(
            workspace_str.clone(),
            "PDF Search".to_string(),
            "N".to_string(),
            "violet".to_string(),
        )
        .expect("create workspace");
        std::fs::create_dir_all(workspace.join(".nevo/assets")).expect("create assets dir");
        std::fs::write(
            workspace.join(".nevo/assets/quantum.pdf"),
            minimal_pdf("Quantum Entanglement Experiment"),
        )
        .expect("write pdf");

        let note = note_with_pdf(
            "note-pdf-1",
            "Physics Notes",
            ".nevo/assets/quantum.pdf",
            "Quantum Paper.pdf",
        );
        upsert_note_document(&workspace_str, &note, "").expect("upsert note with pdf");

        let conn = open_notes_index(&workspace).expect("open index");
        mark_backfilled(&conn).expect("mark backfilled");
        drop(conn);

        let results = search_workspace_pdfs_impl(workspace_str.clone(), "Entanglement".to_string())
            .expect("search pdfs");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].asset_src, ".nevo/assets/quantum.pdf");
        assert_eq!(results[0].filename, "Quantum Paper.pdf");
        assert_eq!(results[0].page_number, 1);
        assert_eq!(results[0].note_id, "note-pdf-1");
        assert_eq!(results[0].note_title, "Physics Notes");
        assert!(results[0].snippet.contains("Entanglement"));

        remove_note(&workspace, "note-pdf-1").expect("remove note");
        let after_remove = search_workspace_pdfs_impl(workspace_str, "Entanglement".to_string())
            .expect("search after remove");
        assert!(after_remove.is_empty());

        let _ = std::fs::remove_dir_all(workspace);
    }
}
