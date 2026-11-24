//! Converts `catalog.json` tool definitions into camelCase method specs and
//! compact TypeScript declarations for `nevo_query` / `nevo_execute`.

use std::collections::HashSet;

use serde_json::{Map, Value};

use super::sandbox::SandboxMode;
use crate::mcp_stdio::tools::ToolDefinition;

#[derive(Debug, Clone)]
pub struct MethodSpec {
    pub tool_name: String,
    pub method_name: String,
    pub bridge_method: String,
    pub read_only: bool,
    pub params_type: String,
    pub required_args: bool,
}

fn to_camel_case(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    let mut upper_next = false;
    for ch in name.chars() {
        if ch == '_' || ch == '-' {
            upper_next = true;
        } else if upper_next {
            out.extend(ch.to_uppercase());
            upper_next = false;
        } else {
            out.push(ch);
        }
    }
    out
}

fn to_method_name(tool_name: &str) -> String {
    let stripped = tool_name.strip_prefix("nevo_").unwrap_or(tool_name);
    let candidate = to_camel_case(stripped);
    if candidate.is_empty() {
        to_camel_case(tool_name)
    } else {
        candidate
    }
}

fn schema_to_ts_type(schema: &Value) -> String {
    let Some(obj) = schema.as_object() else {
        return "unknown".to_string();
    };

    if let Some(enum_vals) = obj.get("enum").and_then(Value::as_array) {
        if !enum_vals.is_empty() {
            return enum_vals
                .iter()
                .map(|v| serde_json::to_string(v).unwrap_or_else(|_| "unknown".to_string()))
                .collect::<Vec<_>>()
                .join(" | ");
        }
    }

    if let Some(types) = obj.get("type").and_then(Value::as_array) {
        let parts: Vec<String> = types
            .iter()
            .filter_map(Value::as_str)
            .map(|t| {
                let mut clone = obj.clone();
                clone.insert("type".to_string(), Value::String(t.to_string()));
                schema_to_ts_type(&Value::Object(clone))
            })
            .collect();
        return if parts.is_empty() {
            "unknown".to_string()
        } else {
            parts.join(" | ")
        };
    }

    match obj.get("type").and_then(Value::as_str) {
        Some("string") => "string".to_string(),
        Some("integer" | "number") => "number".to_string(),
        Some("boolean") => "boolean".to_string(),
        Some("null") => "null".to_string(),
        Some("array") => {
            let item = obj
                .get("items")
                .map(schema_to_ts_type)
                .unwrap_or_else(|| "unknown".to_string());
            if item.contains('|') {
                format!("({item})[]")
            } else {
                format!("{item}[]")
            }
        }
        Some("object") => {
            let Some(props) = obj.get("properties").and_then(Value::as_object) else {
                return "Record<string, unknown>".to_string();
            };
            if props.is_empty() {
                return "Record<string, unknown>".to_string();
            }
            let required: HashSet<&str> = obj
                .get("required")
                .and_then(Value::as_array)
                .map(|arr| arr.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            let fields: Vec<String> = props
                .iter()
                .map(|(key, prop_schema)| {
                    let opt = if required.contains(key.as_str()) {
                        ""
                    } else {
                        "?"
                    };
                    format!("{key}{opt}: {}", schema_to_ts_type(prop_schema))
                })
                .collect();
            format!("{{ {} }}", fields.join("; "))
        }
        _ => "unknown".to_string(),
    }
}

fn has_required_params(schema: &Map<String, Value>) -> bool {
    schema
        .get("required")
        .and_then(Value::as_array)
        .is_some_and(|arr| !arr.is_empty())
}

fn has_any_params(schema: &Map<String, Value>) -> bool {
    schema
        .get("properties")
        .and_then(Value::as_object)
        .is_some_and(|props| !props.is_empty())
}

pub fn build_method_specs(definitions: &[ToolDefinition]) -> Vec<MethodSpec> {
    let mut used = HashSet::new();
    definitions
        .iter()
        .map(|def| {
            let mut method_name = to_method_name(&def.name);
            if used.contains(&method_name) {
                method_name = to_camel_case(&def.name);
            }
            while used.contains(&method_name) {
                method_name.push('_');
            }
            used.insert(method_name.clone());

            let params_type = if has_any_params(&def.input_schema) {
                schema_to_ts_type(&Value::Object(def.input_schema.clone()))
            } else {
                String::new()
            };

            MethodSpec {
                tool_name: def.name.clone(),
                method_name,
                bridge_method: def.method.clone(),
                read_only: def.access == "read",
                params_type,
                required_args: has_required_params(&def.input_schema),
            }
        })
        .collect()
}

fn format_signature(spec: &MethodSpec) -> String {
    if spec.params_type.is_empty() {
        format!("  {}(): Promise<any>;", spec.method_name)
    } else {
        let opt = if spec.required_args { "" } else { "?" };
        format!(
            "  {}(args{opt}: {}): Promise<any>;",
            spec.method_name, spec.params_type
        )
    }
}

pub fn build_tool_description(mode: SandboxMode, specs: &[MethodSpec]) -> String {
    let visible: Vec<&MethodSpec> = match mode {
        SandboxMode::Query => specs.iter().filter(|s| s.read_only).collect(),
        SandboxMode::Execute => specs.iter().collect(),
    };

    let header = match mode {
        SandboxMode::Query => {
            "Execute read-only async JS in a QuickJS sandbox against Nevo. Write an async function body (use `return` for the final value; `console.log` is captured). Filter/aggregate data in JS and return a compact result. `readNoteMarkdown(noteId)` returns Markdown instead of raw ProseMirror JSON."
        }
        SandboxMode::Execute => {
            "Execute async JS (read + write) in a QuickJS sandbox against Nevo. Write an async function body (use `return` for the final value; `console.log` is captured). For `applyEdit` or `writeMarkdown({ mode: \"replace\" })`, first call `editorSnapshot` to get `revision`. In `ask` mode, user confirmation is requested per write; if declined, subsequent writes abort."
        }
    };

    let has_read_note = visible
        .iter()
        .any(|s| s.tool_name == "nevo_read_note" || s.method_name == "readNote");

    let mut lines = vec![
        header.to_string(),
        String::new(),
        "```ts".to_string(),
        "declare const nevo: {".to_string(),
    ];
    for spec in visible {
        lines.push(format_signature(spec));
    }
    if has_read_note {
        lines.push(
            "  readNoteMarkdown(noteId: string): Promise<{ id: string; title: string; icon: string; folderId: string | null; updatedAt: string; format: string; markdown: string; isNotebook: boolean }>;"
                .to_string(),
        );
    }
    lines.push("  pmToMarkdown(doc: unknown): string;".to_string());
    lines.push("  pmToText(doc: unknown): string;".to_string());
    lines.push("};".to_string());
    lines.push("```".to_string());
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;
    use crate::mcp_stdio::tools;

    #[test]
    fn maps_all_twenty_nevo_catalog_tools_cleanly() {
        let catalog = tools::catalog().expect("catalog");
        let specs = build_method_specs(&catalog);
        assert_eq!(specs.len(), 20);
        assert_eq!(specs.iter().filter(|s| s.read_only).count(), 10);
        assert_eq!(specs.iter().filter(|s| !s.read_only).count(), 10);

        let names: HashSet<&str> = specs.iter().map(|s| s.method_name.as_str()).collect();
        assert_eq!(names.len(), 20);
        assert!(names.contains("workspaceInfo"));
        assert!(names.contains("listNotes"));
        assert!(names.contains("editorSnapshot"));
        assert!(names.contains("applyEdit"));
        assert!(names.contains("writeMarkdown"));
        assert!(names.contains("restoreFromTrash"));

        let query_desc = build_tool_description(SandboxMode::Query, &specs);
        assert!(query_desc.contains("listNotes(args?:"));
        assert!(query_desc.contains("readNoteMarkdown(noteId: string)"));
        assert!(!query_desc.contains("deleteNote"));
        assert!(!query_desc.contains("applyEdit"));

        let exec_desc = build_tool_description(SandboxMode::Execute, &specs);
        assert!(exec_desc.contains("applyEdit(args:"));
        assert!(exec_desc.contains("writeMarkdown(args:"));
        assert!(exec_desc.contains("deleteNote(args:"));
    }
}
