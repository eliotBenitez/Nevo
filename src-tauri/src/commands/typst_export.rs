use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use serde::Deserialize;
use std::borrow::Cow;
use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{Seek, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use typst::diag::{FileError, FileResult};
use typst::foundations::{Bytes, Label, Selector, Value};
use typst::introspection::{Introspector, MetadataElem};
use typst::syntax::{FileId, Source};
use typst::utils::PicoStr;
use typst_as_lib::conversions::IntoFileId;
use typst_as_lib::file_resolver::FileResolver;
use typst_as_lib::typst_kit_options::TypstKitFontOptions;
use typst_as_lib::TypstEngine;
use typst_layout::PagedDocument;
use typst_render::RenderOptions;
use zip::write::SimpleFileOptions;
use zip::CompressionMethod;
use zip::ZipWriter;

use super::path_utils::normalize_workspace_path;
use crate::commands::note::pick_export_path;
use crate::logging::{LogContext, LogError};

/// A file made available to the Typst compiler: either inline bytes (base64,
/// e.g. a rasterised mermaid diagram) or a workspace-relative path (an image).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TypstAsset {
    name: String,
    #[serde(default)]
    bytes_base64: Option<String>,
    #[serde(default)]
    rel_path: Option<String>,
}

fn resolve_assets(
    workspace: &Path,
    assets: &[TypstAsset],
) -> Result<Vec<(String, Vec<u8>)>, String> {
    // Asset `rel_path` values come from the note/frontend and must stay inside
    // the workspace. Without this check a crafted note could read arbitrary
    // files on disk (e.g. "../../../../etc/passwd") into the compiled document.
    let canonical_ws = workspace
        .canonicalize()
        .unwrap_or_else(|_| workspace.to_path_buf());

    let mut resolved = Vec::with_capacity(assets.len());
    for asset in assets {
        let bytes = if let Some(b64) = &asset.bytes_base64 {
            STANDARD
                .decode(b64)
                .map_err(|err| format!("asset {}: {}", asset.name, err))?
        } else if let Some(rel) = &asset.rel_path {
            let abs = workspace.join(rel);
            let canonical = abs
                .canonicalize()
                .map_err(|err| format!("asset {}: {}", rel, err))?;
            if !canonical.starts_with(&canonical_ws) {
                return Err(format!("asset {}: path escapes workspace", rel));
            }
            std::fs::read(&canonical).map_err(|err| format!("asset {}: {}", rel, err))?
        } else {
            continue;
        };
        resolved.push((asset.name.clone(), bytes));
    }
    Ok(resolved)
}

struct ActiveCompileInputs {
    main_id: FileId,
    main_source: Source,
    binaries: HashMap<FileId, Bytes>,
}

thread_local! {
    static ACTIVE_COMPILE_INPUTS: RefCell<Option<ActiveCompileInputs>> = const { RefCell::new(None) };
}

struct CompileInputsGuard;

impl Drop for CompileInputsGuard {
    fn drop(&mut self) {
        ACTIVE_COMPILE_INPUTS.with(|cell| {
            *cell.borrow_mut() = None;
        });
    }
}

struct ThreadLocalFileResolver;

impl FileResolver for ThreadLocalFileResolver {
    fn resolve_binary(&self, id: FileId) -> FileResult<Cow<'_, Bytes>> {
        ACTIVE_COMPILE_INPUTS.with(|cell| {
            let borrow = cell.borrow();
            let Some(inputs) = borrow.as_ref() else {
                return Err(FileError::NotFound(id.vpath().get_without_slash().into()));
            };
            inputs
                .binaries
                .get(&id)
                .cloned()
                .map(Cow::Owned)
                .ok_or_else(|| FileError::NotFound(id.vpath().get_without_slash().into()))
        })
    }

    fn resolve_source(&self, id: FileId) -> FileResult<Cow<'_, Source>> {
        ACTIVE_COMPILE_INPUTS.with(|cell| {
            let borrow = cell.borrow();
            let Some(inputs) = borrow.as_ref() else {
                return Err(FileError::NotFound(id.vpath().get_without_slash().into()));
            };
            if id == inputs.main_id {
                return Ok(Cow::Owned(inputs.main_source.clone()));
            }
            Err(FileError::NotFound(id.vpath().get_without_slash().into()))
        })
    }
}

fn shared_typst_engine() -> &'static TypstEngine {
    static ENGINE: OnceLock<TypstEngine> = OnceLock::new();
    ENGINE.get_or_init(|| {
        TypstEngine::builder()
            .add_file_resolver(ThreadLocalFileResolver)
            .search_fonts_with(
                TypstKitFontOptions::default()
                    .include_system_fonts(true)
                    .include_embedded_fonts(true),
            )
            .build()
    })
}

pub(crate) fn compile_document(
    source: String,
    assets: Vec<(String, Vec<u8>)>,
) -> Result<PagedDocument, String> {
    let main_id = "main.typ".into_file_id();
    let main_source = Source::new(main_id, source);
    let binaries = assets
        .into_iter()
        .map(|(name, bytes)| (name.as_str().into_file_id(), Bytes::new(bytes)))
        .collect();

    ACTIVE_COMPILE_INPUTS.with(|cell| {
        *cell.borrow_mut() = Some(ActiveCompileInputs {
            main_id,
            main_source,
            binaries,
        });
    });
    let _guard = CompileInputsGuard;

    shared_typst_engine()
        .compile("main.typ")
        .output
        .map_err(|err| format!("Typst compilation failed: {err}"))
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockLayoutAnchor {
    pub note_id: String,
    pub block_id: String,
    pub page: usize,
    pub x_pt: f64,
    pub y_pt: f64,
}

fn extract_block_anchors(document: &PagedDocument) -> Vec<BlockLayoutAnchor> {
    let Some(label) = Label::new(PicoStr::constant("nevo-block")) else {
        return Vec::new();
    };
    let selector = Selector::Label(label);
    let mut anchors = Vec::new();
    for content in document.introspector().query(&selector) {
        let Some(meta) = content.to_packed::<MetadataElem>() else {
            continue;
        };
        let Value::Dict(dict) = &meta.value else {
            continue;
        };
        let Ok(Value::Str(note_id)) = dict.get("noteId") else {
            continue;
        };
        let Ok(Value::Str(block_id)) = dict.get("blockId") else {
            continue;
        };
        let Some(loc) = content.location() else {
            continue;
        };
        let Some(pos) = document.introspector().position(loc) else {
            continue;
        };
        anchors.push(BlockLayoutAnchor {
            note_id: note_id.as_str().to_string(),
            block_id: block_id.as_str().to_string(),
            page: pos.page.get(),
            x_pt: pos.point.x.to_pt(),
            y_pt: pos.point.y.to_pt(),
        });
    }
    anchors
}

/// Monotonic token identifying a compiled preview so a stale/superseded
/// render request (e.g. after the user tweaks options again) can be rejected
/// instead of returning pages from the wrong document.
static NEXT_TOKEN: AtomicU64 = AtomicU64::new(1);

fn reserve_preview_token() -> u64 {
    NEXT_TOKEN.fetch_add(1, Ordering::Relaxed)
}

struct CachedPreview {
    token: u64,
    document: PagedDocument,
}

/// Holds the single most recently compiled preview document so that page
/// rendering can be requested lazily, in batches, instead of shipping every
/// rasterised page over IPC in one response (which is what made preview/export
/// fail for large notes).
const MAX_CACHED_PREVIEWS: usize = 4;

#[derive(Default, Clone)]
pub struct PdfPreviewCache(Arc<Mutex<VecDeque<CachedPreview>>>);

fn log_failure(stage: &str, workspace: &str, message: &str) {
    let _ = crate::logging::logger().error(
        "tauri.typst",
        stage,
        message,
        LogContext::default().with_error(LogError {
            kind: Some("typst".to_string()),
            message: message.to_string(),
            details: None,
        }),
    );
    let _ = workspace;
}

fn archive_stem(export_path: &str) -> String {
    Path::new(export_path)
        .file_stem()
        .and_then(|stem| stem.to_str())
        .map(|stem| stem.replace(['/', '\\'], "_"))
        .filter(|stem| !stem.is_empty())
        .unwrap_or_else(|| "note".to_string())
}

fn archive_asset_entry(stem: &str, name: &str) -> Result<String, String> {
    if name.is_empty() || name.contains('/') || name.contains('\\') {
        return Err(format!("invalid archive asset name: {name}"));
    }
    Ok(format!("{stem}_assets/{name}"))
}

fn write_typst_archive<W: Write + Seek>(
    writer: W,
    stem: &str,
    typst_source: String,
    assets: Vec<(String, Vec<u8>)>,
) -> Result<(), String> {
    let mut zip = ZipWriter::new(writer);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    zip.start_file(format!("{stem}.typ"), options)
        .map_err(|err| err.to_string())?;
    zip.write_all(typst_source.as_bytes())
        .map_err(|err| err.to_string())?;

    for (name, bytes) in assets {
        zip.start_file(archive_asset_entry(stem, &name)?, options)
            .map_err(|err| err.to_string())?;
        zip.write_all(&bytes).map_err(|err| err.to_string())?;
    }

    zip.finish().map_err(|err| err.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn compiles_representative_source() {
        // Includes constructs that previously broke compilation: a bold run
        // immediately followed by `(...)` or `.word`, set-theory symbols, and
        // adjacent single-letter math variables.
        let source = r##"#set document(title: "Doc")
#set page(paper: "a4", flipped: false, margin: (top: 25mm, right: 20mm, bottom: 25mm, left: 20mm), numbering: "1", header: [#text(8pt, fill: luma(120))[Doc #h(1fr) 2026-06-01]])
#set text(size: 11pt, font: ("Times New Roman", "Libertinus Serif"))
#set par(justify: true, leading: 0.65em, spacing: 1em)
#show link: set text(fill: rgb("#2f6fdb"))
#set heading(numbering: "1.1.")
#align(center + horizon)[#text(26pt, weight: "bold")[Doc]
#v(0.8em)
#text(11pt, fill: luma(120))[2026-06-01]]
#pagebreak()
#outline()
#heading(level: 1, numbering: none, outlined: false)[Doc]

== Title

#strong[bold]\(Dirty Read\) and #emph[italic] and #raw("inline")

#strong[Важно];.При этом#linebreak();#raw("x");.len

#raw(block: true, lang: "rust", "fn main() {}")

#quote(block: true)[a quote]

#list(
  [one],
  [two]
)

$ frac(1, 2) $

text with $x^(2)$ and $A subset.eq B$ and $X Z$ inline

a #link("nevo://note/abc-123")[note reference] here

#align(center)[#table(
  columns: 2,
  [a], [b], [c], [d]
)]
"##;
        match compile_document(source.to_string(), Vec::new()) {
            Ok(doc) => {
                let png =
                    typst_render::render(&doc.pages()[0], &RenderOptions::default()).encode_png();
                assert!(png.is_ok(), "render failed: {:?}", png.err());
            }
            Err(err) => panic!("compile failed: {err}"),
        }
    }

    /// Verifies the core assumption behind the Mermaid PDF fix: that Typst's usvg
    /// rasteriser resolves the embedded font ("Libertinus Serif") for SVG <text>
    /// and actually draws glyphs. If the font did not resolve, usvg would skip the
    /// text and the rendered page would have (almost) no dark pixels.
    #[test]
    fn renders_svg_text_with_embedded_font() {
        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="300" height="80" viewBox="0 0 300 80">
  <rect width="300" height="80" fill="white"/>
  <text x="10" y="50" font-family="Libertinus Serif" font-size="40" fill="black">Hello Diagram</text>
</svg>"##;

        let source = "#image(\"diagram.svg\", width: 100%)".to_string();
        let assets = vec![("diagram.svg".to_string(), svg.as_bytes().to_vec())];

        let doc = compile_document(source, assets).expect("compile svg image");
        let pixmap = typst_render::render(&doc.pages()[0], &RenderOptions::default());

        // Count clearly dark pixels (the glyph strokes). White background and the
        // antialiased page yield none; rendered black text yields hundreds.
        let data = pixmap.data();
        let dark = data
            .chunks_exact(4)
            .filter(|px| px[3] > 128 && px[0] < 100 && px[1] < 100 && px[2] < 100)
            .count();

        assert!(
            dark > 200,
            "expected rendered SVG text glyphs (dark pixels), got {dark}; \
             usvg likely failed to resolve the embedded font"
        );
    }

    /// Confirms the actual root cause of missing Mermaid text: usvg ignores SVG
    /// <foreignObject> entirely (0 glyph pixels), whereas the same label in a native
    /// SVG <text> element renders. This is why the fix forces Mermaid to emit
    /// <text> (htmlLabels:false) rather than HTML-in-foreignObject.
    #[test]
    fn usvg_ignores_foreign_object_but_renders_svg_text() {
        let render_dark = |svg: &str| {
            let source = "#image(\"d.svg\", width: 100%)".to_string();
            let assets = vec![("d.svg".to_string(), svg.as_bytes().to_vec())];
            let doc = compile_document(source, assets).expect("compile svg");
            typst_render::render(&doc.pages()[0], &RenderOptions::default())
                .data()
                .chunks_exact(4)
                .filter(|px| px[3] > 128 && px[0] < 100 && px[1] < 100 && px[2] < 100)
                .count()
        };

        let foreign = r##"<svg xmlns="http://www.w3.org/2000/svg" width="300" height="80" viewBox="0 0 300 80">
  <rect width="300" height="80" fill="white"/>
  <foreignObject x="10" y="10" width="280" height="60"><div xmlns="http://www.w3.org/1999/xhtml" style="font-size:40px;color:black">Label</div></foreignObject>
</svg>"##;
        let native = r##"<svg xmlns="http://www.w3.org/2000/svg" width="300" height="80" viewBox="0 0 300 80">
  <rect width="300" height="80" fill="white"/>
  <text x="10" y="50" font-size="40" fill="black">Label</text>
</svg>"##;

        assert_eq!(render_dark(foreign), 0, "usvg should ignore foreignObject");
        assert!(render_dark(native) > 200, "usvg should render SVG <text>");
    }

    #[test]
    fn resolve_assets_rejects_path_traversal_outside_workspace() {
        let base =
            std::env::temp_dir().join(format!("nevo-typst-traversal-{}", uuid::Uuid::new_v4()));
        let workspace = base.join("workspace");
        std::fs::create_dir_all(&workspace).expect("create workspace");

        // A secret file that lives outside the workspace root.
        std::fs::write(base.join("secret.txt"), b"top secret").expect("write secret");

        let assets = vec![TypstAsset {
            name: "leak.txt".to_string(),
            bytes_base64: None,
            rel_path: Some("../secret.txt".to_string()),
        }];

        let result = resolve_assets(&workspace, &assets);
        assert!(
            result.is_err(),
            "asset path escaping the workspace must be rejected"
        );

        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn resolve_assets_reads_valid_relative_asset() {
        let base =
            std::env::temp_dir().join(format!("nevo-typst-valid-asset-{}", uuid::Uuid::new_v4()));
        let workspace = base.join("workspace");
        let assets_dir = workspace.join("assets");
        std::fs::create_dir_all(&assets_dir).expect("create asset dir");
        std::fs::write(assets_dir.join("pic.png"), b"png-bytes").expect("write asset");

        let assets = vec![TypstAsset {
            name: "pic.png".to_string(),
            bytes_base64: None,
            rel_path: Some("assets/pic.png".to_string()),
        }];

        let result = resolve_assets(&workspace, &assets).expect("valid asset should resolve");
        assert_eq!(result, vec![("pic.png".to_string(), b"png-bytes".to_vec())]);

        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn archive_export_writes_typst_file_and_assets() {
        let base =
            std::env::temp_dir().join(format!("nevo-typst-archive-{}", uuid::Uuid::new_v4()));
        let workspace = base.join("workspace");
        let assets_dir = workspace.join("assets");
        std::fs::create_dir_all(&assets_dir).expect("create asset dir");
        std::fs::write(assets_dir.join("pic.png"), b"png-bytes").expect("write image asset");

        let export_path = base.join("Doc-typst.zip");
        let result = run_archive_export(
            &workspace.to_string_lossy(),
            &export_path.to_string_lossy(),
            "#figure(image(\"Doc-typst_assets/img-1.png\"))\n#figure(image(\"Doc-typst_assets/mermaid-1.svg\"))".to_string(),
            vec![
                TypstAsset {
                    name: "img-1.png".to_string(),
                    bytes_base64: None,
                    rel_path: Some("assets/pic.png".to_string()),
                },
                TypstAsset {
                    name: "mermaid-1.svg".to_string(),
                    bytes_base64: Some(STANDARD.encode("<svg></svg>")),
                    rel_path: None,
                },
            ],
        );

        assert!(result.is_ok(), "archive export failed: {:?}", result.err());

        let file = File::open(&export_path).expect("open archive");
        let mut archive = zip::ZipArchive::new(file).expect("read archive");

        let mut typst = String::new();
        archive
            .by_name("Doc-typst.typ")
            .expect("typst entry")
            .read_to_string(&mut typst)
            .expect("read typst");
        assert!(typst.contains("Doc-typst_assets/img-1.png"));

        let mut copied_asset = Vec::new();
        archive
            .by_name("Doc-typst_assets/img-1.png")
            .expect("copied asset entry")
            .read_to_end(&mut copied_asset)
            .expect("read copied asset");
        assert_eq!(copied_asset, b"png-bytes");

        let mut inline_asset = String::new();
        archive
            .by_name("Doc-typst_assets/mermaid-1.svg")
            .expect("inline asset entry")
            .read_to_string(&mut inline_asset)
            .expect("read inline asset");
        assert_eq!(inline_asset, "<svg></svg>");

        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn run_prepare_caches_document_and_run_render_pages_serves_it() {
        let cache = PdfPreviewCache::default();
        let source = "#heading[Doc]\n\nHello".to_string();

        let (token, total_pages, anchors) =
            run_prepare(&cache, reserve_preview_token(), "/tmp", source, Vec::new())
                .expect("prepare should succeed");
        assert!(total_pages >= 1);
        assert!(anchors.is_empty());

        let pages = run_render_pages(&cache, token, 0, 1).expect("render should succeed");
        assert_eq!(pages.len(), 1);
        assert!(!pages[0].is_empty());

        let stale = run_render_pages(&cache, token + 999, 0, 1);
        assert!(stale.is_err(), "mismatched token must be rejected");
    }

    #[test]
    fn out_of_order_previews_keep_both_request_tokens_available() {
        let cache = PdfPreviewCache::default();
        let older = reserve_preview_token();
        let newer = reserve_preview_token();
        run_prepare(
            &cache,
            newer,
            "/tmp",
            "#heading[Newer]".to_string(),
            Vec::new(),
        )
        .expect("newer request compiles first");
        run_prepare(
            &cache,
            older,
            "/tmp",
            "#heading[Older]".to_string(),
            Vec::new(),
        )
        .expect("older request completes later");

        assert_eq!(run_render_pages(&cache, older, 0, 1).unwrap().len(), 1);
        assert_eq!(run_render_pages(&cache, newer, 0, 1).unwrap().len(), 1);
    }

    #[test]
    fn extracts_block_anchors_across_pages() {
        let cache = PdfPreviewCache::default();
        let source = concat!(
            "#metadata((noteId: \"n1\", blockId: \"b1\")) <nevo-block>\n",
            "First page block\n",
            "#pagebreak()\n",
            "#metadata((noteId: \"n1\", blockId: \"b2\")) <nevo-block>\n",
            "Second page block\n",
        )
        .to_string();

        let (_token, total_pages, anchors) =
            run_prepare(&cache, reserve_preview_token(), "/tmp", source, Vec::new())
                .expect("prepare should succeed");
        assert_eq!(total_pages, 2);
        assert_eq!(anchors.len(), 2);
        assert_eq!(anchors[0].note_id, "n1");
        assert_eq!(anchors[0].block_id, "b1");
        assert_eq!(anchors[0].page, 1);
        assert!(anchors[0].x_pt.is_finite() && anchors[0].y_pt.is_finite());

        assert_eq!(anchors[1].note_id, "n1");
        assert_eq!(anchors[1].block_id, "b2");
        assert_eq!(anchors[1].page, 2);
        assert!(anchors[1].x_pt.is_finite() && anchors[1].y_pt.is_finite());
    }

    #[test]
    fn run_export_cached_writes_pdf_and_rejects_stale_token() {
        let cache = PdfPreviewCache::default();
        let source = "#heading[Cached Doc]\n\nExport from cache".to_string();
        let (token, _total_pages, _anchors) =
            run_prepare(&cache, reserve_preview_token(), "/tmp", source, Vec::new())
                .expect("prepare should succeed");
        let response = run_read_cached_pdf_preview(&cache, token).expect("cached preview PDF");
        assert!(response.starts_with(b"%PDF-"));

        let export_path =
            std::env::temp_dir().join(format!("nevo-typst-cached-{}.pdf", uuid::Uuid::new_v4()));
        run_export_cached(&cache, token, &export_path.to_string_lossy())
            .expect("cached export should succeed");
        let bytes = std::fs::read(&export_path).expect("read exported pdf");
        assert!(bytes.starts_with(b"%PDF-"), "expected PDF header");
        let _ = std::fs::remove_file(&export_path);

        let stale = run_export_cached(&cache, token + 999, &export_path.to_string_lossy());
        assert!(stale.is_err(), "stale token must be rejected");
    }
}

// Typst compilation is CPU-bound and would freeze the webview if run on the
// command thread. The sync `run_*` helpers below execute the heavy work and are
// dispatched onto a blocking thread pool by the async command wrappers.

fn run_export(
    workspace_path: &str,
    export_path: &str,
    typst_source: String,
    assets: Vec<TypstAsset>,
) -> Result<(), String> {
    let on_err = |message: String| {
        log_failure("export_note_pdf", workspace_path, &message);
        message
    };

    let workspace = normalize_workspace_path(workspace_path).map_err(on_err)?;
    let resolved = resolve_assets(&workspace, &assets).map_err(on_err)?;
    let document = compile_document(typst_source, resolved).map_err(on_err)?;
    let pdf = typst_pdf::pdf(&document, &typst_pdf::PdfOptions::default())
        .map_err(|errors| on_err(format!("PDF export failed: {errors:?}")))?;
    std::fs::write(export_path, pdf).map_err(|err| on_err(err.to_string()))?;
    Ok(())
}

/// Compiles the document once and caches it, returning a token and the total
/// page count. The frontend then requests only the pages it needs to display
/// via `run_render_pages`, in small batches, instead of receiving every
/// rasterised page in one IPC response.
fn run_prepare(
    cache: &PdfPreviewCache,
    token: u64,
    workspace_path: &str,
    typst_source: String,
    assets: Vec<TypstAsset>,
) -> Result<(u64, usize, Vec<BlockLayoutAnchor>), String> {
    let on_err = |message: String| {
        log_failure("prepare_note_pdf_preview", workspace_path, &message);
        message
    };

    let workspace = normalize_workspace_path(workspace_path).map_err(on_err)?;
    let resolved = resolve_assets(&workspace, &assets).map_err(on_err)?;
    let document = compile_document(typst_source, resolved).map_err(on_err)?;

    let total_pages = document.pages().len();
    let anchors = extract_block_anchors(&document);

    let mut guard = cache
        .0
        .lock()
        .map_err(|_| on_err("preview cache poisoned".to_string()))?;
    let position = guard
        .iter()
        .position(|cached| cached.token > token)
        .unwrap_or(guard.len());
    guard.insert(position, CachedPreview { token, document });
    while guard.len() > MAX_CACHED_PREVIEWS {
        guard.pop_front();
    }

    Ok((token, total_pages, anchors))
}

fn run_export_cached(cache: &PdfPreviewCache, token: u64, export_path: &str) -> Result<(), String> {
    let on_err = |message: String| {
        log_failure("export_cached_pdf_preview", "", &message);
        message
    };

    let guard = cache
        .0
        .lock()
        .map_err(|_| on_err("preview cache poisoned".to_string()))?;
    let cached = guard
        .iter()
        .find(|cached| cached.token == token)
        .ok_or_else(|| on_err("stale preview token".to_string()))?;

    let pdf = typst_pdf::pdf(&cached.document, &typst_pdf::PdfOptions::default())
        .map_err(|errors| on_err(format!("PDF export failed: {errors:?}")))?;
    std::fs::write(export_path, pdf).map_err(|err| on_err(err.to_string()))?;
    Ok(())
}

fn run_read_cached_pdf_preview(cache: &PdfPreviewCache, token: u64) -> Result<Vec<u8>, String> {
    let guard = cache
        .0
        .lock()
        .map_err(|_| "preview cache poisoned".to_string())?;
    let cached = guard
        .iter()
        .find(|cached| cached.token == token)
        .ok_or_else(|| "stale preview token".to_string())?;
    typst_pdf::pdf(&cached.document, &typst_pdf::PdfOptions::default())
        .map_err(|errors| format!("PDF export failed: {errors:?}"))
}

/// Renders a slice `[start, start + count)` of the previously cached preview
/// document identified by `token`. Returns an error if no document is cached
/// or the token no longer matches the cached one (i.e. it was superseded by a
/// newer `run_prepare` call).
fn run_render_pages(
    cache: &PdfPreviewCache,
    token: u64,
    start: usize,
    count: usize,
) -> Result<Vec<String>, String> {
    let on_err = |message: String| {
        log_failure("render_note_pdf_preview_pages", "", &message);
        message
    };

    let guard = cache
        .0
        .lock()
        .map_err(|_| on_err("preview cache poisoned".to_string()))?;
    let cached = guard
        .iter()
        .find(|cached| cached.token == token)
        .ok_or_else(|| on_err("stale preview token".to_string()))?;

    let pages = cached.document.pages();
    let end = (start + count).min(pages.len());
    if start >= end {
        return Ok(Vec::new());
    }

    // 2x device pixels keeps the on-screen preview crisp without large payloads.
    let mut rendered = Vec::with_capacity(end - start);
    let render_options = RenderOptions::default();
    for page in &pages[start..end] {
        let pixmap = typst_render::render(page, &render_options);
        let png = pixmap
            .encode_png()
            .map_err(|err| on_err(format!("preview render failed: {err}")))?;
        rendered.push(STANDARD.encode(png));
    }
    Ok(rendered)
}

fn run_archive_export(
    workspace_path: &str,
    export_path: &str,
    typst_source: String,
    assets: Vec<TypstAsset>,
) -> Result<(), String> {
    let on_err = |message: String| {
        log_failure("export_note_typst_archive", workspace_path, &message);
        message
    };

    let workspace = normalize_workspace_path(workspace_path).map_err(on_err)?;
    let resolved = resolve_assets(&workspace, &assets).map_err(on_err)?;
    let file = File::create(export_path).map_err(|err| on_err(err.to_string()))?;
    write_typst_archive(file, &archive_stem(export_path), typst_source, resolved)
        .map_err(on_err)?;
    Ok(())
}

#[tauri::command]
pub async fn export_note_pdf(
    app: tauri::AppHandle,
    workspace_path: String,
    default_file_name: String,
    typst_source: String,
    assets: Vec<TypstAsset>,
) -> Result<bool, String> {
    let Some(export_path) = pick_export_path(app, default_file_name, "PDF", "pdf").await? else {
        return Ok(false);
    };
    tauri::async_runtime::spawn_blocking(move || {
        run_export(
            &workspace_path,
            &export_path.to_string_lossy(),
            typst_source,
            assets,
        )
    })
    .await
    .map_err(|err| format!("export task failed: {err}"))??;
    Ok(true)
}

#[tauri::command]
pub async fn export_note_typst_archive(
    app: tauri::AppHandle,
    workspace_path: String,
    default_file_name: String,
    typst_source: String,
    assets: Vec<TypstAsset>,
) -> Result<bool, String> {
    let Some(export_path) =
        pick_export_path(app, default_file_name, "Typst archive", "zip").await?
    else {
        return Ok(false);
    };
    tauri::async_runtime::spawn_blocking(move || {
        run_archive_export(
            &workspace_path,
            &export_path.to_string_lossy(),
            typst_source,
            assets,
        )
    })
    .await
    .map_err(|err| format!("export task failed: {err}"))??;
    Ok(true)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfPreviewInfo {
    token: u64,
    total_pages: usize,
    anchors: Vec<BlockLayoutAnchor>,
}

#[tauri::command]
pub async fn prepare_note_pdf_preview(
    workspace_path: String,
    typst_source: String,
    assets: Vec<TypstAsset>,
    state: tauri::State<'_, PdfPreviewCache>,
) -> Result<PdfPreviewInfo, String> {
    let cache = (*state).clone();
    let token = reserve_preview_token();
    let (token, total_pages, anchors) = tauri::async_runtime::spawn_blocking(move || {
        run_prepare(&cache, token, &workspace_path, typst_source, assets)
    })
    .await
    .map_err(|err| format!("preview task failed: {err}"))??;
    Ok(PdfPreviewInfo {
        token,
        total_pages,
        anchors,
    })
}

#[tauri::command]
pub async fn export_cached_pdf_preview(
    app: tauri::AppHandle,
    token: u64,
    default_file_name: String,
    state: tauri::State<'_, PdfPreviewCache>,
) -> Result<bool, String> {
    {
        let guard = state
            .0
            .lock()
            .map_err(|_| "preview cache poisoned".to_string())?;
        if !guard.iter().any(|cached| cached.token == token) {
            return Err("stale preview token".to_string());
        }
    }
    let Some(export_path) = pick_export_path(app, default_file_name, "PDF", "pdf").await? else {
        return Ok(false);
    };
    let cache = (*state).clone();
    tauri::async_runtime::spawn_blocking(move || {
        run_export_cached(&cache, token, &export_path.to_string_lossy())
    })
    .await
    .map_err(|err| format!("export task failed: {err}"))??;
    Ok(true)
}

#[tauri::command]
pub async fn read_cached_pdf_preview(
    token: u64,
    state: tauri::State<'_, PdfPreviewCache>,
) -> Result<tauri::ipc::Response, String> {
    let cache = (*state).clone();
    let bytes =
        tauri::async_runtime::spawn_blocking(move || run_read_cached_pdf_preview(&cache, token))
            .await
            .map_err(|err| format!("preview task failed: {err}"))??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub async fn render_note_pdf_preview_pages(
    token: u64,
    start: usize,
    count: usize,
    state: tauri::State<'_, PdfPreviewCache>,
) -> Result<Vec<String>, String> {
    let cache = (*state).clone();
    tauri::async_runtime::spawn_blocking(move || run_render_pages(&cache, token, start, count))
        .await
        .map_err(|err| format!("preview task failed: {err}"))?
}
