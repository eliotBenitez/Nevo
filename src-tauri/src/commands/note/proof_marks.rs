use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::{note_lock, note_path};
use crate::commands::path_utils::{normalize_workspace_path, validate_id, write_atomic};

const CURRENT_PROOF_MARKS_VERSION: u32 = 1;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProofMark {
    pub id: String,
    #[serde(rename = "type")]
    pub mark_type: String,
    pub block_id: String,
    pub quote: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prefix: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suffix: Option<String>,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub resolved: bool,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default, flatten, skip_serializing_if = "Map::is_empty")]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProofMarksDocument {
    #[serde(default = "default_version")]
    pub version: u32,
    pub note_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_snapshot_id: Option<String>,
    #[serde(default)]
    pub marks: Vec<ProofMark>,
    #[serde(default, flatten, skip_serializing_if = "Map::is_empty")]
    pub extra: Map<String, Value>,
}

fn default_version() -> u32 {
    CURRENT_PROOF_MARKS_VERSION
}

fn proof_marks_file_path(workspace: &Path, note_id: &str) -> Result<PathBuf, String> {
    validate_id(note_id)?;
    Ok(workspace
        .join(".nevo")
        .join("proof-marks")
        .join(format!("{note_id}.json")))
}

fn validate_proof_marks_document(note_id: &str, doc: &ProofMarksDocument) -> Result<(), String> {
    if doc.version != CURRENT_PROOF_MARKS_VERSION {
        return Err("Invalid proof marks version".to_string());
    }
    if doc.note_id != note_id {
        return Err("Proof marks noteId mismatch".to_string());
    }
    for mark in &doc.marks {
        if mark.id.trim().is_empty() {
            return Err("Proof mark id cannot be empty".to_string());
        }
        if mark.block_id.trim().is_empty() {
            return Err("Proof mark blockId cannot be empty".to_string());
        }
        if !matches!(mark.mark_type.as_str(), "comment" | "strike" | "insert") {
            return Err(format!("Unsupported proof mark type: {}", mark.mark_type));
        }
    }
    Ok(())
}

pub(crate) fn load_proof_marks_impl(
    workspace_path: &str,
    note_id: &str,
) -> Result<ProofMarksDocument, String> {
    let workspace = normalize_workspace_path(workspace_path)?;
    let path = proof_marks_file_path(&workspace, note_id)?;
    let raw = match std::fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(ProofMarksDocument {
                version: CURRENT_PROOF_MARKS_VERSION,
                note_id: note_id.to_string(),
                base_snapshot_id: None,
                marks: Vec::new(),
                extra: Map::new(),
            });
        }
        Err(error) => return Err(error.to_string()),
    };
    let doc: ProofMarksDocument =
        serde_json::from_str(&raw).map_err(|error| format!("Malformed proof marks: {error}"))?;
    validate_proof_marks_document(note_id, &doc)?;
    Ok(doc)
}

pub(crate) fn save_proof_marks_impl(
    workspace_path: &str,
    note_id: &str,
    document: ProofMarksDocument,
) -> Result<(), String> {
    let workspace = normalize_workspace_path(workspace_path)?;
    validate_proof_marks_document(note_id, &document)?;
    let path = proof_marks_file_path(&workspace, note_id)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let payload = serde_json::to_vec_pretty(&document).map_err(|error| error.to_string())?;
    write_atomic(&path, &payload).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn load_proof_marks(
    workspace_path: String,
    note_id: String,
) -> Result<ProofMarksDocument, String> {
    tauri::async_runtime::spawn_blocking(move || load_proof_marks_impl(&workspace_path, &note_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_proof_marks(
    workspace_path: String,
    note_id: String,
    document: ProofMarksDocument,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        save_proof_marks_impl(&workspace_path, &note_id, document)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Writes an unthrottled recovery snapshot of the durable note before a proof
/// edit. The note lock makes the read and snapshot one operation with respect
/// to saves and restores.
#[tauri::command]
pub async fn create_proof_recovery_snapshot(
    workspace_path: String,
    note_id: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = normalize_workspace_path(&workspace_path)?;
        validate_id(&note_id)?;
        let workspace = workspace.to_string_lossy().into_owned();
        let lock = note_lock(&workspace, &note_id);
        let _guard = lock.lock().map_err(|error| error.to_string())?;
        let path = note_path(&workspace, &note_id)?;
        let raw = std::fs::read(&path).map_err(|error| error.to_string())?;
        // Refuse to snapshot malformed content: proof must never turn a bad
        // on-disk note into the apparent recovery point.
        let note: super::NoteDocument = serde_json::from_slice(&raw)
            .map_err(|error| format!("Cannot snapshot unreadable note: {error}"))?;
        if note.id != note_id {
            return Err("Cannot snapshot note with mismatched id".to_string());
        }
        let snapshot_id = super::snapshots::write_snapshot_bytes(&workspace, &note_id, &raw)?;
        let retention = super::snapshots::snapshot_retention_limit(&workspace);
        super::snapshots::prune_note_snapshots_internal(&workspace, &note_id, retention)?;
        Ok(snapshot_id)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::workspace::create_workspace_sync;

    #[test]
    fn missing_file_returns_empty_v1_document() {
        let base = std::env::temp_dir().join(format!("nevo-proof-{}", uuid::Uuid::new_v4()));
        let ws = base.join("ws");
        std::fs::create_dir_all(&ws).unwrap();
        create_workspace_sync(
            ws.to_string_lossy().into_owned(),
            "Proof WS".to_string(),
            "📄".to_string(),
            "mineral".to_string(),
        )
        .unwrap();

        let doc = load_proof_marks_impl(&ws.to_string_lossy(), "note-1").unwrap();
        assert_eq!(doc.version, 1);
        assert_eq!(doc.note_id, "note-1");
        assert!(doc.marks.is_empty());

        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn round_trip_preserves_marks_and_unknown_extra_fields() {
        let base = std::env::temp_dir().join(format!("nevo-proof-rt-{}", uuid::Uuid::new_v4()));
        let ws = base.join("ws");
        std::fs::create_dir_all(&ws).unwrap();
        create_workspace_sync(
            ws.to_string_lossy().into_owned(),
            "Proof WS".to_string(),
            "📄".to_string(),
            "mineral".to_string(),
        )
        .unwrap();

        let mut mark_extra = Map::new();
        mark_extra.insert("customTag".to_string(), Value::String("kept".to_string()));
        let mut doc_extra = Map::new();
        doc_extra.insert("futureField".to_string(), Value::Bool(true));

        let doc = ProofMarksDocument {
            version: 1,
            note_id: "note-1".to_string(),
            base_snapshot_id: Some("snap-1".to_string()),
            marks: vec![ProofMark {
                id: "m1".to_string(),
                mark_type: "comment".to_string(),
                block_id: "b1".to_string(),
                quote: "2 500".to_string(),
                prefix: None,
                suffix: None,
                note: "verify number".to_string(),
                resolved: false,
                created_at: "2026-12-11T00:00:00Z".to_string(),
                updated_at: "2026-12-11T00:00:00Z".to_string(),
                extra: mark_extra,
            }],
            extra: doc_extra,
        };

        save_proof_marks_impl(&ws.to_string_lossy(), "note-1", doc).unwrap();
        let loaded = load_proof_marks_impl(&ws.to_string_lossy(), "note-1").unwrap();
        assert_eq!(loaded.base_snapshot_id.as_deref(), Some("snap-1"));
        assert_eq!(loaded.marks.len(), 1);
        assert_eq!(
            loaded.marks[0]
                .extra
                .get("customTag")
                .and_then(Value::as_str),
            Some("kept")
        );
        assert_eq!(
            loaded.extra.get("futureField").and_then(Value::as_bool),
            Some(true)
        );

        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn rejects_path_traversal_note_id() {
        let base = std::env::temp_dir().join(format!("nevo-proof-trav-{}", uuid::Uuid::new_v4()));
        let ws = base.join("ws");
        std::fs::create_dir_all(&ws).unwrap();
        create_workspace_sync(
            ws.to_string_lossy().into_owned(),
            "Proof WS".to_string(),
            "📄".to_string(),
            "mineral".to_string(),
        )
        .unwrap();

        let err = load_proof_marks_impl(&ws.to_string_lossy(), "../secret").unwrap_err();
        assert!(!err.is_empty());

        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn rejects_invalid_mark_type() {
        let base = std::env::temp_dir().join(format!("nevo-proof-type-{}", uuid::Uuid::new_v4()));
        let ws = base.join("ws");
        std::fs::create_dir_all(&ws).unwrap();
        create_workspace_sync(
            ws.to_string_lossy().into_owned(),
            "Proof WS".to_string(),
            "📄".to_string(),
            "mineral".to_string(),
        )
        .unwrap();

        let doc = ProofMarksDocument {
            version: 1,
            note_id: "note-1".to_string(),
            base_snapshot_id: None,
            marks: vec![ProofMark {
                id: "m1".to_string(),
                mark_type: "invalid".to_string(),
                block_id: "b1".to_string(),
                quote: "abc".to_string(),
                prefix: None,
                suffix: None,
                note: String::new(),
                resolved: false,
                created_at: "2026-12-11T00:00:00Z".to_string(),
                updated_at: "2026-12-11T00:00:00Z".to_string(),
                extra: Map::new(),
            }],
            extra: Map::new(),
        };

        let err = save_proof_marks_impl(&ws.to_string_lossy(), "note-1", doc).unwrap_err();
        assert!(err.contains("Unsupported proof mark type"));

        let _ = std::fs::remove_dir_all(base);
    }
}
