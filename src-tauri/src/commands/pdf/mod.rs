use std::path::{Path, PathBuf};

use crate::commands::path_utils::normalize_workspace_path;

pub mod annotations;
pub mod extract;
#[cfg(test)]
mod tests;

pub use annotations::*;
pub use extract::*;

pub const PDF_ASSET_PREFIX: &str = ".nevo/assets/";

/// Validates that `src` is a workspace-relative PDF asset path
/// (`.nevo/assets/<single-segment>.pdf`, case-insensitive `.pdf`), returning
/// the validated filename segment. Rejects traversal (`..`, `.`, `/`, `\`).
pub fn validate_pdf_asset_src(src: &str) -> Result<String, String> {
    let trimmed = src.trim();
    if !trimmed.starts_with(PDF_ASSET_PREFIX) {
        return Err("PDF asset path must start with .nevo/assets/".to_string());
    }
    let filename = &trimmed[PDF_ASSET_PREFIX.len()..];
    if filename.is_empty()
        || filename == "."
        || filename == ".."
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains("..")
    {
        return Err("PDF asset filename is unsafe".to_string());
    }
    if !filename.to_ascii_lowercase().ends_with(".pdf") {
        return Err("Asset is not a PDF file".to_string());
    }
    Ok(filename.to_string())
}

/// Resolves a validated `.nevo/assets/<filename>.pdf` path inside the given
/// workspace root, ensuring the target remains inside `.nevo/assets`.
pub fn resolve_workspace_pdf_path(workspace: &Path, asset_src: &str) -> Result<PathBuf, String> {
    let filename = validate_pdf_asset_src(asset_src)?;
    let normalized_workspace = normalize_workspace_path(&workspace.to_string_lossy())?;
    let assets_dir = normalized_workspace.join(".nevo").join("assets");
    let candidate = assets_dir.join(&filename);
    if candidate.parent() != Some(assets_dir.as_path()) {
        return Err("PDF path escaped workspace assets directory".to_string());
    }
    Ok(candidate)
}
