//! Pure Rust ProseMirror JSON -> Markdown / plain-text converters tailored to
//! Nevo's `snake_case` document schema.

use serde_json::{Map, Value};

fn as_object(value: &Value) -> Option<&Map<String, Value>> {
    value.as_object()
}

fn str_attr<'a>(attrs: Option<&'a Map<String, Value>>, key: &str, fallback: &'a str) -> &'a str {
    attrs
        .and_then(|map| map.get(key))
        .and_then(Value::as_str)
        .unwrap_or(fallback)
}

fn num_attr(attrs: Option<&Map<String, Value>>, key: &str, fallback: i64) -> i64 {
    attrs
        .and_then(|map| map.get(key))
        .and_then(|val| val.as_i64().or_else(|| val.as_f64().map(|n| n as i64)))
        .unwrap_or(fallback)
}

fn bool_attr(attrs: Option<&Map<String, Value>>, key: &str) -> bool {
    attrs
        .and_then(|map| map.get(key))
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

fn child_nodes(node: &Map<String, Value>) -> &[Value] {
    node.get("content")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

fn max_backtick_run(text: &str) -> usize {
    let mut best = 0usize;
    let mut cur = 0usize;
    for ch in text.chars() {
        if ch == '`' {
            cur += 1;
            if cur > best {
                best = cur;
            }
        } else {
            cur = 0;
        }
    }
    best
}

fn text_node_to_md(node: &Map<String, Value>) -> String {
    let Some(raw) = node.get("text").and_then(Value::as_str) else {
        return String::new();
    };
    if raw.is_empty() {
        return String::new();
    }
    let marks = node
        .get("marks")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    if marks
        .iter()
        .any(|m| m.get("type").and_then(Value::as_str) == Some("code"))
    {
        let ticks = if raw.contains('`') { "``" } else { "`" };
        return format!("{ticks}{raw}{ticks}");
    }

    let mut text = raw.to_string();
    for mark in marks {
        let Some(mark_obj) = mark.as_object() else {
            continue;
        };
        let mark_type = mark_obj.get("type").and_then(Value::as_str).unwrap_or("");
        let attrs = mark_obj.get("attrs").and_then(Value::as_object);
        match mark_type {
            "strong" => text = format!("**{text}**"),
            "em" => text = format!("_{text}_"),
            "strike" => text = format!("~~{text}~~"),
            "underline" => text = format!("<u>{text}</u>"),
            "highlight" => text = format!("<mark>{text}</mark>"),
            "superscript" => text = format!("<sup>{text}</sup>"),
            "subscript" => text = format!("<sub>{text}</sub>"),
            "link" => {
                let href = str_attr(attrs, "href", "");
                text = format!("[{text}]({href})");
            }
            "internal_link" => {
                let title = str_attr(attrs, "title", &text);
                let alias = str_attr(attrs, "alias", "");
                if !alias.is_empty() && alias != title {
                    text = format!("[[{title}|{alias}]]");
                } else {
                    text = format!("[[{title}]]");
                }
            }
            _ => {}
        }
    }
    text
}

fn inline_content_to_md(node: &Map<String, Value>) -> String {
    let children = child_nodes(node);
    if children.is_empty() {
        return if node.get("text").is_some() {
            text_node_to_md(node)
        } else {
            String::new()
        };
    }

    let mut out = String::new();
    for child in children {
        let Some(child_obj) = as_object(child) else {
            continue;
        };
        let node_type = child_obj.get("type").and_then(Value::as_str).unwrap_or("");
        let attrs = child_obj.get("attrs").and_then(Value::as_object);
        match node_type {
            "text" => out.push_str(&text_node_to_md(child_obj)),
            "hard_break" => out.push('\n'),
            "math_inline" => {
                out.push('$');
                out.push_str(str_attr(attrs, "latex", ""));
                out.push('$');
            }
            "date_mention" => out.push_str(str_attr(attrs, "date", "")),
            _ => out.push_str(&inline_content_to_md(child_obj)),
        }
    }
    out
}

fn prefix_lines(text: &str, prefix: &str) -> String {
    text.split('\n')
        .map(|line| format!("{prefix}{line}"))
        .collect::<Vec<_>>()
        .join("\n")
}

fn table_to_md(node: &Map<String, Value>) -> String {
    let rows = child_nodes(node);
    if rows.is_empty() {
        return String::new();
    }

    let format_row = |row: &Map<String, Value>| -> String {
        let cells: Vec<String> = child_nodes(row)
            .iter()
            .filter_map(as_object)
            .map(|cell| {
                let attrs = cell.get("attrs").and_then(Value::as_object);
                let formula = str_attr(attrs, "formula", "").trim();
                let raw = if !formula.is_empty() {
                    formula.to_string()
                } else {
                    inline_content_to_md(cell)
                };
                raw.replace('|', "\\|").replace('\n', " ")
            })
            .collect();
        format!("| {} |", cells.join(" | "))
    };

    let Some(head) = as_object(&rows[0]) else {
        return String::new();
    };
    let mut lines = Vec::with_capacity(rows.len() + 1);
    lines.push(format_row(head));
    let col_count = child_nodes(head).len().max(1);
    let sep = vec!["---"; col_count].join(" | ");
    lines.push(format!("| {sep} |"));
    for row in &rows[1..] {
        if let Some(row_obj) = as_object(row) {
            lines.push(format_row(row_obj));
        }
    }
    lines.join("\n")
}

fn format_db_cell(value: Option<&Value>, field: &Map<String, Value>) -> String {
    let Some(val) = value else {
        return String::new();
    };
    if val.is_null() {
        return String::new();
    }
    let field_type = field.get("type").and_then(Value::as_str).unwrap_or("");
    let options = field
        .get("options")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let find_option = |id: &str| -> String {
        for opt in options {
            if opt.get("id").and_then(Value::as_str) == Some(id) {
                if let Some(name) = opt.get("name").and_then(Value::as_str) {
                    return name.to_string();
                }
            }
        }
        id.to_string()
    };

    if field_type == "select" {
        if let Some(id) = val.as_str() {
            return if id.is_empty() {
                String::new()
            } else {
                find_option(id)
            };
        }
    }
    if field_type == "multi_select" {
        if let Some(ids) = val.as_array() {
            return ids
                .iter()
                .map(|id| {
                    id.as_str()
                        .map(&find_option)
                        .unwrap_or_else(|| id.to_string())
                })
                .collect::<Vec<_>>()
                .join(", ");
        }
    }
    if let Some(b) = val.as_bool() {
        return if b { "✓".to_string() } else { String::new() };
    }
    if let Some(s) = val.as_str() {
        return s.to_string();
    }
    if let Some(arr) = val.as_array() {
        return arr
            .iter()
            .map(|v| {
                v.as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| v.to_string())
            })
            .collect::<Vec<_>>()
            .join(", ");
    }
    val.to_string()
}

fn database_block_to_md(node: &Map<String, Value>) -> String {
    let Some(data) = node
        .get("attrs")
        .and_then(|a| a.get("data"))
        .and_then(Value::as_object)
    else {
        return "> **Database**".to_string();
    };
    let title = data
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let fields: Vec<&Map<String, Value>> = data
        .get("fields")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(Value::as_object).collect())
        .unwrap_or_default();
    let records: Vec<&Map<String, Value>> = data
        .get("records")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(Value::as_object).collect())
        .unwrap_or_default();

    let mut lines = Vec::new();
    if !title.is_empty() {
        lines.push(format!("**{}**", title.replace('|', "\\|")));
    }
    if fields.is_empty() {
        return if lines.is_empty() {
            "> **Database**".to_string()
        } else {
            lines.join("\n")
        };
    }

    let headers: Vec<String> = fields
        .iter()
        .map(|f| {
            f.get("name")
                .or_else(|| f.get("id"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .replace('|', "\\|")
        })
        .collect();
    lines.push(format!("| {} |", headers.join(" | ")));
    lines.push(format!("| {} |", vec!["---"; fields.len()].join(" | ")));
    for record in records {
        let cells_map = record.get("cells").and_then(Value::as_object);
        let row_cells: Vec<String> = fields
            .iter()
            .map(|f| {
                let fid = f.get("id").and_then(Value::as_str).unwrap_or("");
                let val = cells_map.and_then(|m| m.get(fid));
                format_db_cell(val, f)
                    .replace('|', "\\|")
                    .replace('\n', " ")
            })
            .collect();
        lines.push(format!("| {} |", row_cells.join(" | ")));
    }
    lines.join("\n")
}

fn join_blocks(nodes: &[Value], list_depth: usize) -> String {
    nodes
        .iter()
        .filter_map(as_object)
        .map(|child| node_to_md(child, list_depth))
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

fn node_to_md(node: &Map<String, Value>, list_depth: usize) -> String {
    let node_type = node.get("type").and_then(Value::as_str).unwrap_or("");
    let attrs = node.get("attrs").and_then(Value::as_object);

    match node_type {
        "doc" => join_blocks(child_nodes(node), list_depth),
        "paragraph" => inline_content_to_md(node),
        "heading" => {
            let level = num_attr(attrs, "level", 1).clamp(1, 6) as usize;
            format!("{} {}", "#".repeat(level), inline_content_to_md(node))
        }
        "code_block" => {
            let lang = {
                let l = str_attr(attrs, "language", "");
                if l.is_empty() {
                    str_attr(attrs, "lang", "")
                } else {
                    l
                }
            };
            let code = child_nodes(node)
                .iter()
                .filter_map(|c| c.get("text").and_then(Value::as_str))
                .collect::<String>();
            let fence = "`".repeat((max_backtick_run(&code) + 1).max(3));
            format!("{fence}{lang}\n{code}\n{fence}")
        }
        "blockquote" => prefix_lines(&join_blocks(child_nodes(node), list_depth), "> "),
        "bullet_list" => {
            let indent = "  ".repeat(list_depth);
            child_nodes(node)
                .iter()
                .filter_map(as_object)
                .map(|child| format!("{indent}- {}", node_to_md(child, list_depth + 1)))
                .collect::<Vec<_>>()
                .join("\n")
        }
        "ordered_list" => {
            let indent = "  ".repeat(list_depth);
            let start = num_attr(attrs, "order", 1);
            child_nodes(node)
                .iter()
                .filter_map(as_object)
                .enumerate()
                .map(|(idx, child)| {
                    format!(
                        "{indent}{}. {}",
                        start + idx as i64,
                        node_to_md(child, list_depth + 1)
                    )
                })
                .collect::<Vec<_>>()
                .join("\n")
        }
        "list_item" => child_nodes(node)
            .iter()
            .filter_map(as_object)
            .map(|child| node_to_md(child, list_depth))
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n"),
        "checklist_item" => {
            let checked = if bool_attr(attrs, "checked") {
                "x"
            } else {
                " "
            };
            format!("- [{checked}] {}", inline_content_to_md(node))
        }
        "divider" | "horizontal_rule" => "---".to_string(),
        "callout" => {
            let icon = str_attr(attrs, "icon", "");
            let variant = str_attr(attrs, "variant", "");
            let inner = join_blocks(child_nodes(node), list_depth);
            let mut prefix_parts = Vec::new();
            if !icon.is_empty() {
                prefix_parts.push(icon.to_string());
            }
            if !variant.is_empty() {
                prefix_parts.push(format!("**{variant}**"));
            }
            let prefix = prefix_parts.join(" ");
            let body = if prefix.is_empty() {
                inner
            } else if inner.is_empty() {
                prefix
            } else {
                format!("{prefix}: {inner}")
            };
            prefix_lines(&body, "> ")
        }
        "table" => table_to_md(node),
        "math_block" => {
            let latex = str_attr(attrs, "latex", "");
            let body = if latex.is_empty() {
                child_nodes(node)
                    .iter()
                    .filter_map(|c| c.get("text").and_then(Value::as_str))
                    .collect::<String>()
            } else {
                latex.to_string()
            };
            format!("$$\n{body}\n$$")
        }
        "mermaid_block" => format!("```mermaid\n{}\n```", str_attr(attrs, "code", "")),
        "markmap_block" => format!("```markmap\n{}\n```", str_attr(attrs, "markdown", "")),
        "vega_block" => format!("```vega-lite\n{}\n```", str_attr(attrs, "spec", "")),
        "html_block" => {
            let code = str_attr(attrs, "code", "");
            let fence = "`".repeat((max_backtick_run(code) + 1).max(3));
            format!("{fence}html\n{code}\n{fence}")
        }
        "image_block" => {
            let src = str_attr(attrs, "src", "");
            let alt = str_attr(attrs, "alt", "");
            if src.is_empty() {
                String::new()
            } else {
                format!("![{alt}]({src})")
            }
        }
        "file_block" => {
            let src = str_attr(attrs, "src", "");
            let filename = str_attr(attrs, "filename", "file");
            if src.is_empty() {
                filename.to_string()
            } else {
                format!("[{filename}]({src})")
            }
        }
        "media_block" => {
            let src = str_attr(attrs, "src", "");
            let kind = if str_attr(attrs, "kind", "") == "video" {
                "Video"
            } else {
                "Audio"
            };
            let name = str_attr(attrs, "name", kind);
            if src.is_empty() {
                name.to_string()
            } else {
                format!("[{name}]({src})")
            }
        }
        "note_embed" => {
            let title = str_attr(attrs, "title", "Note");
            let preview = str_attr(attrs, "previewText", "").trim();
            if preview.is_empty() {
                format!("> **{title}**")
            } else {
                format!("> **{title}**\n>\n> {preview}")
            }
        }
        "block_embed" => "> ↪ Embedded block".to_string(),
        "embed_block" => {
            let url = str_attr(attrs, "url", "");
            if url.is_empty() {
                return String::new();
            }
            let title = str_attr(attrs, "title", "").trim();
            let label = if title.is_empty() { url } else { title };
            format!("[{label}]({url})")
        }
        "toggle" => {
            let children = child_nodes(node);
            let title_node = children
                .iter()
                .filter_map(as_object)
                .find(|c| c.get("type").and_then(Value::as_str) == Some("toggle_title"));
            let summary = title_node
                .map(inline_content_to_md)
                .unwrap_or_else(|| "Toggle".to_string());
            let body = children
                .iter()
                .filter_map(as_object)
                .filter(|c| c.get("type").and_then(Value::as_str) != Some("toggle_title"))
                .map(|c| node_to_md(c, list_depth))
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join("\n\n");
            format!("<details>\n<summary>{summary}</summary>\n\n{body}\n</details>")
        }
        "toggle_title" => inline_content_to_md(node),
        "column_list" | "column" => join_blocks(child_nodes(node), list_depth),
        "database_block" => database_block_to_md(node),
        "query_block" => "> **Query block**".to_string(),
        "draw_block" => {
            let title = str_attr(attrs, "title", "").trim();
            if title.is_empty() {
                "[Drawing]".to_string()
            } else {
                format!("[Drawing: {title}]")
            }
        }
        "hard_break" => "\n".to_string(),
        "text" => text_node_to_md(node),
        _ => {
            let children = child_nodes(node);
            if !children.is_empty() {
                let rendered = join_blocks(children, list_depth);
                if !rendered.is_empty() {
                    return rendered;
                }
            }
            inline_content_to_md(node)
        }
    }
}

/// Converts a Nevo ProseMirror document JSON (or JSON string) into clean Markdown.
pub fn pm_to_markdown(doc: &Value) -> String {
    if let Some(raw) = doc.as_str() {
        return match serde_json::from_str::<Value>(raw) {
            Ok(parsed) if parsed.is_object() => pm_to_markdown(&parsed),
            _ => raw.to_string(),
        };
    }
    let Some(obj) = as_object(doc) else {
        return String::new();
    };
    node_to_md(obj, 0).trim().to_string()
}

fn node_to_text(node: &Map<String, Value>) -> String {
    let node_type = node.get("type").and_then(Value::as_str).unwrap_or("");
    let attrs = node.get("attrs").and_then(Value::as_object);
    match node_type {
        "text" => node
            .get("text")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        "hard_break" => "\n".to_string(),
        "math_inline" | "math_block" => {
            let latex = str_attr(attrs, "latex", "");
            if !latex.is_empty() {
                return latex.to_string();
            }
            child_nodes(node)
                .iter()
                .filter_map(as_object)
                .map(node_to_text)
                .collect::<String>()
        }
        "date_mention" => str_attr(attrs, "date", "").to_string(),
        "code_block" => child_nodes(node)
            .iter()
            .filter_map(|c| c.get("text").and_then(Value::as_str))
            .collect::<String>(),
        _ => {
            let children = child_nodes(node);
            if children.is_empty() {
                return node
                    .get("text")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
            }
            let inline = matches!(
                node_type,
                "paragraph"
                    | "heading"
                    | "checklist_item"
                    | "toggle_title"
                    | "table_cell"
                    | "table_header"
            );
            if inline {
                return children
                    .iter()
                    .filter_map(as_object)
                    .map(node_to_text)
                    .collect::<String>();
            }
            let sep = if node_type == "table_row" { "\t" } else { "\n" };
            children
                .iter()
                .filter_map(as_object)
                .map(node_to_text)
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(sep)
        }
    }
}

/// Extracts plain text from a Nevo ProseMirror document JSON (or JSON string).
pub fn pm_to_text(doc: &Value) -> String {
    if let Some(raw) = doc.as_str() {
        return match serde_json::from_str::<Value>(raw) {
            Ok(parsed) if parsed.is_object() => pm_to_text(&parsed),
            _ => raw.to_string(),
        };
    }
    let Some(obj) = as_object(doc) else {
        return String::new();
    };
    let raw = node_to_text(obj);
    let mut collapsed = String::with_capacity(raw.len());
    let mut newline_run = 0usize;
    for ch in raw.chars() {
        if ch == '\n' {
            newline_run += 1;
            if newline_run <= 2 {
                collapsed.push(ch);
            }
        } else {
            newline_run = 0;
            collapsed.push(ch);
        }
    }
    collapsed.trim().to_string()
}

#[cfg(test)]
#[path = "prosemirror_tests.rs"]
mod tests;
