use super::*;
use serde_json::json;

fn temp_workspace() -> std::path::PathBuf {
    let path = std::env::temp_dir().join(format!("nevo-pdf-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(path.join(".nevo/assets")).expect("create temp workspace");
    path
}

fn minimal_pdf_bytes(text: &str) -> Vec<u8> {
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
    out.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1).as_bytes());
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

#[test]
fn validate_pdf_asset_src_rejects_traversal_and_non_pdf() {
    assert!(validate_pdf_asset_src("../a.pdf").is_err());
    assert!(validate_pdf_asset_src(".nevo/assets/a/b.pdf").is_err());
    assert!(validate_pdf_asset_src(".nevo/assets/..").is_err());
    assert!(validate_pdf_asset_src(".nevo/assets/note.txt").is_err());
    assert!(validate_pdf_asset_src(".nevo/assets/").is_err());
    assert_eq!(
        validate_pdf_asset_src(".nevo/assets/abc-paper.PDF").expect("valid uppercase pdf"),
        "abc-paper.PDF"
    );
}

#[test]
fn annotations_round_trip_and_preserve_unknown_fields() {
    let workspace = temp_workspace();
    let workspace_str = workspace.to_string_lossy().into_owned();
    let asset_src = ".nevo/assets/paper.pdf";

    let empty = load_pdf_annotations_impl(&workspace_str, asset_src).expect("load missing");
    assert_eq!(empty.version, 1);
    assert!(empty.annotations.is_empty());

    let mut extra_doc = serde_json::Map::new();
    extra_doc.insert("futureField".to_string(), json!("keep-me"));
    let mut extra_ann = serde_json::Map::new();
    extra_ann.insert("futureAnn".to_string(), json!(42));

    let doc = PdfAnnotationsDocument {
        version: 1,
        asset_src: asset_src.to_string(),
        annotations: vec![PdfAnnotation {
            id: "ann-1".to_string(),
            page: 3,
            color: "yellow".to_string(),
            quote: "Important claim".to_string(),
            comment: "Check methodology".to_string(),
            rects: vec![PdfHighlightRect {
                x: 0.1,
                y: 0.2,
                width: 0.5,
                height: 0.04,
            }],
            created_at: "2026-11-25T00:00:00Z".to_string(),
            updated_at: "2026-11-25T00:00:00Z".to_string(),
            extra: extra_ann,
        }],
        extra: extra_doc,
    };

    save_pdf_annotations_impl(&workspace_str, asset_src, doc.clone()).expect("save annotations");
    let loaded = load_pdf_annotations_impl(&workspace_str, asset_src).expect("reload annotations");
    assert_eq!(loaded, doc);

    let _ = std::fs::remove_dir_all(workspace);
}

#[test]
fn malformed_annotations_file_returns_error() {
    let workspace = temp_workspace();
    let workspace_str = workspace.to_string_lossy().into_owned();
    let ann_dir = workspace.join(".nevo/pdf-annotations");
    std::fs::create_dir_all(&ann_dir).expect("create annotations dir");
    std::fs::write(ann_dir.join("broken.pdf.json"), b"{not valid json").expect("write broken");

    let err = load_pdf_annotations_impl(&workspace_str, ".nevo/assets/broken.pdf")
        .expect_err("malformed json must error");
    assert!(err.contains("Malformed PDF annotations"));

    let _ = std::fs::remove_dir_all(workspace);
}

#[test]
fn extract_pdf_pages_handles_valid_and_corrupt_bytes() {
    let valid = minimal_pdf_bytes("Hello Nevo PDF World");
    let pages = extract_pdf_pages_from_bytes(&valid).expect("extract minimal pdf");
    assert_eq!(pages.len(), 1);
    assert!(pages[0].contains("Hello Nevo PDF World"));

    let corrupt = b"not a pdf at all";
    assert!(extract_pdf_pages_from_bytes(corrupt).is_err());
}
