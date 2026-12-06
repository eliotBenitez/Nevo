use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::commands::path_utils::{normalize_workspace_path, write_atomic};

use super::validate_pdf_asset_src;

const CURRENT_ANNOTATIONS_VERSION: u32 = 1;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PdfHighlightRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotation {
    pub id: String,
    pub page: u32,
    pub color: String,
    pub quote: String,
    #[serde(default)]
    pub comment: String,
    #[serde(default)]
    pub rects: Vec<PdfHighlightRect>,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default, flatten, skip_serializing_if = "Map::is_empty")]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotationsDocument {
    #[serde(default = "default_version")]
    pub version: u32,
    pub asset_src: String,
    #[serde(default)]
    pub annotations: Vec<PdfAnnotation>,
    #[serde(default, flatten, skip_serializing_if = "Map::is_empty")]
    pub extra: Map<String, Value>,
}

fn default_version() -> u32 {
    CURRENT_ANNOTATIONS_VERSION
}

fn annotations_file_path(workspace: &Path, asset_src: &str) -> Result<PathBuf, String> {
    let filename = validate_pdf_asset_src(asset_src)?;
    let dir = workspace.join(".nevo").join("pdf-annotations");
    Ok(dir.join(format!("{filename}.json")))
}

fn validate_annotations_document(
    asset_src: &str,
    doc: &PdfAnnotationsDocument,
) -> Result<(), String> {
    if doc.version == 0 {
        return Err("Invalid PDF annotations version".to_string());
    }
    if doc.asset_src != asset_src {
        return Err("PDF annotations assetSrc mismatch".to_string());
    }
    for annotation in &doc.annotations {
        if annotation.id.trim().is_empty() {
            return Err("PDF annotation id cannot be empty".to_string());
        }
        if annotation.page < 1 {
            return Err("PDF annotation page must be >= 1".to_string());
        }
        for rect in &annotation.rects {
            if !rect.x.is_finite()
                || !rect.y.is_finite()
                || !rect.width.is_finite()
                || !rect.height.is_finite()
                || rect.x < 0.0
                || rect.y < 0.0
                || rect.width <= 0.0
                || rect.height <= 0.0
                || rect.x > 1.0
                || rect.y > 1.0
                || rect.x + rect.width > 1.001
                || rect.y + rect.height > 1.001
            {
                return Err("PDF annotation highlight rect is out of bounds".to_string());
            }
        }
    }
    Ok(())
}

pub(crate) fn load_pdf_annotations_impl(
    workspace_path: &str,
    asset_src: &str,
) -> Result<PdfAnnotationsDocument, String> {
    let workspace = normalize_workspace_path(workspace_path)?;
    validate_pdf_asset_src(asset_src)?;
    let path = annotations_file_path(&workspace, asset_src)?;
    if !path.exists() {
        return Ok(PdfAnnotationsDocument {
            version: CURRENT_ANNOTATIONS_VERSION,
            asset_src: asset_src.to_string(),
            annotations: Vec::new(),
            extra: Map::new(),
        });
    }
    let raw = std::fs::read_to_string(&path).map_err(|error| error.to_string())?;
    let doc: PdfAnnotationsDocument = serde_json::from_str(&raw)
        .map_err(|error| format!("Malformed PDF annotations: {error}"))?;
    Ok(doc)
}

pub(crate) fn save_pdf_annotations_impl(
    workspace_path: &str,
    asset_src: &str,
    document: PdfAnnotationsDocument,
) -> Result<(), String> {
    let workspace = normalize_workspace_path(workspace_path)?;
    validate_pdf_asset_src(asset_src)?;
    validate_annotations_document(asset_src, &document)?;
    let path = annotations_file_path(&workspace, asset_src)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let serialized = serde_json::to_vec_pretty(&document).map_err(|error| error.to_string())?;
    write_atomic(&path, &serialized).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn load_pdf_annotations(
    workspace_path: String,
    asset_src: String,
) -> Result<PdfAnnotationsDocument, String> {
    tauri::async_runtime::spawn_blocking(move || {
        load_pdf_annotations_impl(&workspace_path, &asset_src)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_pdf_annotations(
    workspace_path: String,
    asset_src: String,
    document: PdfAnnotationsDocument,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        save_pdf_annotations_impl(&workspace_path, &asset_src, document)
    })
    .await
    .map_err(|error| error.to_string())?
}
