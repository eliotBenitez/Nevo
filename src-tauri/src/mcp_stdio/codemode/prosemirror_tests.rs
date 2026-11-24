use serde_json::json;

use super::*;

#[test]
fn renders_headings_marks_and_internal_links() {
    let doc = json!({
        "type": "doc",
        "content": [
            {
                "type": "heading",
                "attrs": { "level": 2 },
                "content": [{ "type": "text", "text": "Roadmap" }]
            },
            {
                "type": "paragraph",
                "content": [
                    { "type": "text", "text": "See " },
                    {
                        "type": "text",
                        "text": "Core Spec",
                        "marks": [{ "type": "internal_link", "attrs": { "title": "Architecture", "alias": "Core Spec" } }]
                    },
                    { "type": "text", "text": " and " },
                    {
                        "type": "text",
                        "text": "Architecture",
                        "marks": [{ "type": "internal_link", "attrs": { "title": "Architecture" } }]
                    },
                    { "type": "text", "text": " (" },
                    { "type": "text", "text": "important", "marks": [{ "type": "strong" }, { "type": "em" }] },
                    { "type": "text", "text": ", " },
                    { "type": "text", "text": "code", "marks": [{ "type": "code" }, { "type": "strong" }] },
                    { "type": "text", "text": ")." }
                ]
            }
        ]
    });

    assert_eq!(
        pm_to_markdown(&doc),
        "## Roadmap\n\nSee [[Architecture|Core Spec]] and [[Architecture]] (_**important**_, `code`)."
    );
}

#[test]
fn renders_lists_checklists_code_callouts_tables_and_toggles() {
    let doc = json!({
        "type": "doc",
        "content": [
            {
                "type": "bullet_list",
                "content": [
                    { "type": "list_item", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "First" }] }] },
                    {
                        "type": "list_item",
                        "content": [
                            { "type": "paragraph", "content": [{ "type": "text", "text": "Nested" }] },
                            {
                                "type": "ordered_list",
                                "content": [{ "type": "list_item", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Step 1" }] }] }]
                            }
                        ]
                    }
                ]
            },
            { "type": "checklist_item", "attrs": { "checked": true }, "content": [{ "type": "text", "text": "Done" }] },
            { "type": "checklist_item", "attrs": { "checked": false }, "content": [{ "type": "text", "text": "Todo" }] },
            { "type": "code_block", "attrs": { "language": "rs" }, "content": [{ "type": "text", "text": "fn main() {}" }] },
            { "type": "callout", "attrs": { "icon": "!", "variant": "warn" }, "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Careful" }] }] },
            {
                "type": "table",
                "content": [
                    { "type": "table_row", "content": [
                        { "type": "table_header", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "A" }] }] },
                        { "type": "table_header", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "B" }] }] }
                    ]},
                    { "type": "table_row", "content": [
                        { "type": "table_cell", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "1|2" }] }] },
                        { "type": "table_cell", "attrs": { "formula": "=SUM(A1)" }, "content": [] }
                    ]}
                ]
            },
            {
                "type": "toggle",
                "content": [
                    { "type": "toggle_title", "content": [{ "type": "text", "text": "Details" }] },
                    { "type": "paragraph", "content": [{ "type": "text", "text": "Body" }] }
                ]
            },
            { "type": "divider" }
        ]
    });

    let md = pm_to_markdown(&doc);
    assert!(md.contains("- First\n- Nested\n  1. Step 1"), "{md}");
    assert!(md.contains("- [x] Done\n\n- [ ] Todo"), "{md}");
    assert!(md.contains("```rs\nfn main() {}\n```"), "{md}");
    assert!(md.contains("> ! **warn**: Careful"), "{md}");
    assert!(
        md.contains("| A | B |\n| --- | --- |\n| 1\\|2 | =SUM(A1) |"),
        "{md}"
    );
    assert!(
        md.contains("<details>\n<summary>Details</summary>\n\nBody\n</details>"),
        "{md}"
    );
    assert!(md.ends_with("---"), "{md}");
}

#[test]
fn handles_string_json_plugin_fallback_plain_text_and_nulls() {
    let doc = json!({
        "type": "doc",
        "content": [
            { "type": "heading", "attrs": { "level": 1 }, "content": [{ "type": "text", "text": "Title" }] },
            {
                "type": "paragraph",
                "content": [
                    { "type": "text", "text": "Hi " },
                    { "type": "date_mention", "attrs": { "date": "2026-11-23" } },
                    { "type": "hard_break" },
                    { "type": "math_inline", "attrs": { "latex": "x^2" } }
                ]
            },
            {
                "type": "custom_plugin_block",
                "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Plugin" }] }]
            }
        ]
    });
    let raw = Value::String(doc.to_string());
    assert_eq!(
        pm_to_markdown(&raw),
        "# Title\n\nHi 2026-11-23\n$x^2$\n\nPlugin"
    );
    assert_eq!(pm_to_text(&doc), "Title\nHi 2026-11-23\nx^2\nPlugin");
    assert_eq!(pm_to_markdown(&Value::Null), "");
    assert_eq!(pm_to_text(&json!(123)), "");
}
