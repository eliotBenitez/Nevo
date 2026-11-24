use std::collections::BTreeMap;

use serde_json::Value;
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtractedCard {
    pub id: String,
    pub card_kind: String,
    pub front: String,
    pub back: String,
    pub hint: String,
    pub cloze_index: i32,
}

#[derive(Debug, Clone)]
struct ClozeSpan {
    start: usize,
    end: usize,
    index: i32,
    answer: String,
    hint: String,
}

fn short_hash(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let digest = hasher.finalize();
    digest[..6]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>()
}

fn node_type(node: &Value) -> &str {
    node.get("type").and_then(Value::as_str).unwrap_or("")
}

fn attr_str<'a>(node: &'a Value, key: &str) -> Option<&'a str> {
    node.get("attrs")?.get(key)?.as_str()
}

fn attr_bool(node: &Value, key: &str) -> bool {
    node.get("attrs")
        .and_then(|attrs| attrs.get(key))
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

fn has_code_mark(text_node: &Value) -> bool {
    let Some(marks) = text_node.get("marks").and_then(Value::as_array) else {
        return false;
    };
    marks
        .iter()
        .any(|mark| mark.get("type").and_then(Value::as_str) == Some("code"))
}

fn collect_inline_text(node: &Value, out: &mut String, code_ranges: &mut Vec<(usize, usize)>) {
    match node_type(node) {
        "text" => {
            if let Some(text) = node.get("text").and_then(Value::as_str) {
                let start = out.len();
                out.push_str(text);
                if has_code_mark(node) && !text.is_empty() {
                    code_ranges.push((start, out.len()));
                }
            }
        }
        "hard_break" => out.push('\n'),
        "math_inline" => {
            if let Some(latex) = attr_str(node, "latex") {
                out.push('$');
                out.push_str(latex);
                out.push('$');
            }
        }
        _ => {}
    }
}

fn is_textblock_for_cloze(kind: &str) -> bool {
    matches!(
        kind,
        "paragraph" | "heading" | "checklist_item" | "toggle_title"
    )
}

fn is_skipped_container(kind: &str) -> bool {
    matches!(
        kind,
        "code_block"
            | "math_block"
            | "html_block"
            | "mermaid_block"
            | "vega_block"
            | "markmap_block"
            | "flashcard_block"
    )
}

fn parse_cloze_body(body: &str, auto_counter: &mut i32) -> Option<(i32, String, String)> {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix('c') {
        if let Some(sep) = rest.find("::") {
            let digits = &rest[..sep];
            if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) {
                if let Ok(idx) = digits.parse::<i32>() {
                    if idx > 0 {
                        let after_idx = &rest[sep + 2..];
                        let (answer, hint) = match after_idx.find("::") {
                            Some(hint_sep) => (
                                after_idx[..hint_sep].trim(),
                                after_idx[hint_sep + 2..].trim(),
                            ),
                            None => (after_idx.trim(), ""),
                        };
                        if answer.is_empty() {
                            return None;
                        }
                        return Some((idx, answer.to_string(), hint.to_string()));
                    }
                }
            }
        }
    }

    *auto_counter += 1;
    Some((*auto_counter, trimmed.to_string(), String::new()))
}

fn find_cloze_spans(text: &str, code_ranges: &[(usize, usize)]) -> Vec<ClozeSpan> {
    let mut spans = Vec::new();
    let mut cursor = 0usize;
    let mut auto_counter = 0i32;

    while let Some(rel_open) = text[cursor..].find("{{") {
        let open = cursor + rel_open;
        if let Some(&(_, r_end)) = code_ranges
            .iter()
            .find(|&&(r_start, r_end)| open >= r_start && open < r_end)
        {
            cursor = r_end;
            continue;
        }
        let search_from = open + 2;
        let Some(rel_close) = text[search_from..].find("}}") else {
            break;
        };
        let close = search_from + rel_close;
        if let Some(&(_, r_end)) = code_ranges
            .iter()
            .find(|&&(r_start, r_end)| open < r_end && close + 2 > r_start)
        {
            cursor = r_end.max(search_from);
            continue;
        }
        let body = &text[search_from..close];
        // Ignore nested braces
        if body.contains("{{") {
            cursor = search_from;
            continue;
        }
        if let Some((index, answer, hint)) = parse_cloze_body(body, &mut auto_counter) {
            spans.push(ClozeSpan {
                start: open,
                end: close + 2,
                index,
                answer,
                hint,
            });
        }
        cursor = close + 2;
    }

    spans
}

fn build_cloze_cards(
    note_id: &str,
    block_id: Option<&str>,
    text: &str,
    code_ranges: &[(usize, usize)],
    out: &mut Vec<ExtractedCard>,
) {
    let spans = find_cloze_spans(text, code_ranges);
    if spans.is_empty() {
        return;
    }

    let mut plain_text = String::with_capacity(text.len());
    let mut last = 0usize;
    for span in &spans {
        plain_text.push_str(&text[last..span.start]);
        plain_text.push_str(&span.answer);
        last = span.end;
    }
    plain_text.push_str(&text[last..]);

    let anchor = block_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| short_hash(plain_text.trim()));

    let mut grouped: BTreeMap<i32, Vec<&ClozeSpan>> = BTreeMap::new();
    for span in &spans {
        grouped.entry(span.index).or_default().push(span);
    }

    for (cloze_index, group) in grouped {
        let mut front = String::with_capacity(text.len());
        let mut pos = 0usize;
        for span in &spans {
            front.push_str(&text[pos..span.start]);
            if span.index == cloze_index {
                if span.hint.is_empty() {
                    front.push_str("[...]");
                } else {
                    front.push('[');
                    front.push_str(&span.hint);
                    front.push(']');
                }
            } else {
                front.push_str(&span.answer);
            }
            pos = span.end;
        }
        front.push_str(&text[pos..]);

        let answers: Vec<&str> = group.iter().map(|s| s.answer.as_str()).collect();
        let hint = group
            .iter()
            .find(|s| !s.hint.is_empty())
            .map(|s| s.hint.clone())
            .unwrap_or_default();

        out.push(ExtractedCard {
            id: format!("cloze:{note_id}:{anchor}:{cloze_index}"),
            card_kind: "cloze".to_string(),
            front: front.trim().to_string(),
            back: answers.join(" / "),
            hint,
            cloze_index,
        });
    }
}

fn walk_node(note_id: &str, node: &Value, out: &mut Vec<ExtractedCard>) {
    let kind = node_type(node);
    if is_skipped_container(kind) {
        if kind == "flashcard_block" {
            let front = attr_str(node, "front").unwrap_or("").trim();
            let back = attr_str(node, "back").unwrap_or("").trim();
            if !front.is_empty() && !back.is_empty() {
                let raw_id = attr_str(node, "cardId")
                    .or_else(|| attr_str(node, "id"))
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .unwrap_or_else(|| short_hash(&format!("{front}\0{back}")));
                out.push(ExtractedCard {
                    id: format!("qa:{note_id}:{raw_id}"),
                    card_kind: "qa".to_string(),
                    front: front.to_string(),
                    back: back.to_string(),
                    hint: String::new(),
                    cloze_index: 0,
                });
                if attr_bool(node, "reversed") {
                    out.push(ExtractedCard {
                        id: format!("qa_rev:{note_id}:{raw_id}"),
                        card_kind: "qa_reversed".to_string(),
                        front: back.to_string(),
                        back: front.to_string(),
                        hint: String::new(),
                        cloze_index: 0,
                    });
                }
            }
        }
        return;
    }

    if is_textblock_for_cloze(kind) {
        let mut text = String::new();
        let mut code_ranges = Vec::new();
        if let Some(children) = node.get("content").and_then(Value::as_array) {
            for child in children {
                collect_inline_text(child, &mut text, &mut code_ranges);
            }
        }
        if text.contains("{{") {
            build_cloze_cards(note_id, attr_str(node, "id"), &text, &code_ranges, out);
        }
        return;
    }

    if let Some(children) = node.get("content").and_then(Value::as_array) {
        for child in children {
            walk_node(note_id, child, out);
        }
    }
}

pub fn extract_cards_from_content(note_id: &str, content: &Value) -> Vec<ExtractedCard> {
    let mut cards = Vec::new();
    walk_node(note_id, content, &mut cards);
    cards
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn extracts_flashcard_block_and_optional_reversed_card() {
        let doc = json!({
            "type": "doc",
            "content": [
                {
                    "type": "flashcard_block",
                    "attrs": {
                        "cardId": "c1",
                        "front": "What is FSRS?",
                        "back": "Free Spaced Repetition Scheduler",
                        "reversed": true
                    }
                },
                {
                    "type": "flashcard_block",
                    "attrs": {
                        "cardId": "empty",
                        "front": "   ",
                        "back": "Missing front"
                    }
                }
            ]
        });

        let cards = extract_cards_from_content("note-1", &doc);
        assert_eq!(cards.len(), 2);
        assert_eq!(cards[0].id, "qa:note-1:c1");
        assert_eq!(cards[0].card_kind, "qa");
        assert_eq!(cards[0].front, "What is FSRS?");
        assert_eq!(cards[0].back, "Free Spaced Repetition Scheduler");

        assert_eq!(cards[1].id, "qa_rev:note-1:c1");
        assert_eq!(cards[1].card_kind, "qa_reversed");
        assert_eq!(cards[1].front, "Free Spaced Repetition Scheduler");
        assert_eq!(cards[1].back, "What is FSRS?");
    }

    #[test]
    fn extracts_cloze_simple_grouped_and_with_hint_and_cyrillic() {
        let doc = json!({
            "type": "doc",
            "content": [
                {
                    "type": "paragraph",
                    "attrs": { "id": "blk-1" },
                    "content": [
                        { "type": "text", "text": "{{c1::Аденозинтрифосфат}} (АТФ) — {{c1::универсальный}} источник {{c2::энергии::что именно?}}." }
                    ]
                },
                {
                    "type": "paragraph",
                    "attrs": { "id": "blk-2" },
                    "content": [
                        { "type": "text", "text": "Capital of France is {{Paris}}." }
                    ]
                }
            ]
        });

        let cards = extract_cards_from_content("n1", &doc);
        assert_eq!(cards.len(), 3);

        assert_eq!(cards[0].id, "cloze:n1:blk-1:1");
        assert_eq!(cards[0].card_kind, "cloze");
        assert_eq!(cards[0].front, "[...] (АТФ) — [...] источник энергии.");
        assert_eq!(cards[0].back, "Аденозинтрифосфат / универсальный");

        assert_eq!(cards[1].id, "cloze:n1:blk-1:2");
        assert_eq!(
            cards[1].front,
            "Аденозинтрифосфат (АТФ) — универсальный источник [что именно?]."
        );
        assert_eq!(cards[1].back, "энергии");
        assert_eq!(cards[1].hint, "что именно?");

        assert_eq!(cards[2].id, "cloze:n1:blk-2:1");
        assert_eq!(cards[2].front, "Capital of France is [...].");
        assert_eq!(cards[2].back, "Paris");
    }

    #[test]
    fn skips_code_blocks_and_inline_code_marks() {
        let doc = json!({
            "type": "doc",
            "content": [
                {
                    "type": "code_block",
                    "content": [{ "type": "text", "text": "const x = {{not_a_cloze}};" }]
                },
                {
                    "type": "paragraph",
                    "content": [
                        {
                            "type": "text",
                            "text": "{{inline_code}}",
                            "marks": [{ "type": "code" }]
                        }
                    ]
                }
            ]
        });

        let cards = extract_cards_from_content("n1", &doc);
        assert!(cards.is_empty());
    }

    #[test]
    fn preserves_inline_code_text_in_cloze_front_while_ignoring_braces_in_code() {
        let doc = json!({
            "type": "doc",
            "content": [
                {
                    "type": "paragraph",
                    "attrs": { "id": "mix-1" },
                    "content": [
                        { "type": "text", "text": "The " },
                        { "type": "text", "text": "useEffect", "marks": [{ "type": "code" }] },
                        { "type": "text", "text": " hook runs {{after render}}." }
                    ]
                },
                {
                    "type": "paragraph",
                    "attrs": { "id": "mix-2" },
                    "content": [
                        { "type": "text", "text": "Use " },
                        { "type": "text", "text": "{{", "marks": [{ "type": "code" }] },
                        { "type": "text", "text": " for {{cloze}}." }
                    ]
                }
            ]
        });

        let cards = extract_cards_from_content("n1", &doc);
        assert_eq!(cards.len(), 2);
        assert_eq!(cards[0].front, "The useEffect hook runs [...].");
        assert_eq!(cards[0].back, "after render");
        assert_eq!(cards[1].front, "Use {{ for [...].");
        assert_eq!(cards[1].back, "cloze");
    }

    #[test]
    fn nested_containers_do_not_duplicate_cloze_cards() {
        let doc = json!({
            "type": "doc",
            "content": [
                {
                    "type": "blockquote",
                    "content": [
                        {
                            "type": "bullet_list",
                            "content": [
                                {
                                    "type": "list_item",
                                    "content": [
                                        {
                                            "type": "paragraph",
                                            "attrs": { "id": "nested-p" },
                                            "content": [
                                                { "type": "text", "text": "Water boils at {{100°C}}." }
                                            ]
                                        }
                                    ]
                                }
                            ]
                        }
                    ]
                }
            ]
        });

        let cards = extract_cards_from_content("n1", &doc);
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0].id, "cloze:n1:nested-p:1");
        assert_eq!(cards[0].front, "Water boils at [...].");
        assert_eq!(cards[0].back, "100°C");
    }
}
