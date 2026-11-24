use std::path::Path;

pub const MAX_PDF_INDEX_BYTES: u64 = 50 * 1024 * 1024;
pub const MAX_PDF_INDEX_PAGES: usize = 2000;

fn normalize_page_text(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Extracts normalized plain text per page from a PDF file on disk.
/// Wraps `pdf-extract` in `catch_unwind` so malformed PDFs return an `Err`
/// rather than unwinding across an IPC or indexing boundary.
pub fn extract_pdf_pages(path: &Path) -> Result<Vec<String>, String> {
    let metadata = std::fs::metadata(path).map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Err("PDF path is not a file".to_string());
    }
    if metadata.len() > MAX_PDF_INDEX_BYTES {
        return Err(format!(
            "PDF file exceeds maximum index size of {} bytes",
            MAX_PDF_INDEX_BYTES
        ));
    }
    let bytes = std::fs::read(path).map_err(|error| error.to_string())?;
    extract_pdf_pages_from_bytes(&bytes)
}

pub(crate) fn extract_pdf_pages_from_bytes(bytes: &[u8]) -> Result<Vec<String>, String> {
    if bytes.len() as u64 > MAX_PDF_INDEX_BYTES {
        return Err(format!(
            "PDF file exceeds maximum index size of {} bytes",
            MAX_PDF_INDEX_BYTES
        ));
    }
    let extracted = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        pdf_extract::extract_text_from_mem_by_pages(bytes)
    }))
    .map_err(|_| "PDF parser panicked while extracting text".to_string())?
    .map_err(|error| format!("Failed to extract PDF text: {error}"))?;

    let pages = extracted
        .into_iter()
        .take(MAX_PDF_INDEX_PAGES)
        .map(|page| normalize_page_text(&page))
        .collect();
    Ok(pages)
}
