use serde_json::{json, Map, Value};

use super::{paths::Launcher, Entry};

fn document(raw: &str, label: &str) -> Result<Value, String> {
    let source = if raw.trim().is_empty() { "{}" } else { raw };
    let value: Value = serde_json::from_str(source)
        .map_err(|_| format!("{label} configuration is not valid JSON"))?;
    if !value.is_object() {
        return Err(format!("{label} configuration must be a JSON object"));
    }
    Ok(value)
}

pub fn entry(raw: &str, label: &str) -> Result<Option<Entry>, String> {
    let doc = document(raw, label)?;
    let Some(servers) = doc.get("mcpServers") else {
        return Ok(None);
    };
    let servers = servers
        .as_object()
        .ok_or_else(|| format!("{label} MCP configuration has an unexpected shape"))?;
    let Some(nevo) = servers.get("nevo") else {
        return Ok(None);
    };
    let command = nevo["command"]
        .as_str()
        .ok_or_else(|| format!("{label} nevo command is invalid"))?;
    let args = match nevo.get("args") {
        Some(value) => value
            .as_array()
            .ok_or_else(|| format!("{label} nevo arguments are invalid"))?
            .iter()
            .map(|item| {
                item.as_str()
                    .map(str::to_string)
                    .ok_or_else(|| format!("{label} nevo arguments are invalid"))
            })
            .collect::<Result<Vec<_>, _>>()?,
        None => Vec::new(),
    };
    let managed = nevo["env"]["NEVO_MCP_MANAGED"] == "1";
    Ok(Some(Entry {
        command: command.to_string(),
        args,
        managed,
    }))
}

/// Claude Code expects an explicit `"type": "stdio"`; Claude Desktop and Antigravity omit `type`.
pub fn set(
    raw: &str,
    launcher: &Launcher,
    preserve_existing: bool,
    with_type: bool,
    label: &str,
) -> Result<String, String> {
    let mut doc = document(raw, label)?;
    let root = doc
        .as_object_mut()
        .ok_or_else(|| format!("{label} configuration must be a JSON object"))?;
    let servers = root
        .entry("mcpServers")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| format!("{label} MCP configuration has an unexpected shape"))?;
    if preserve_existing {
        let nevo = servers
            .get_mut("nevo")
            .and_then(Value::as_object_mut)
            .ok_or_else(|| format!("{label} nevo entry has an unexpected shape"))?;
        nevo.insert("command".to_string(), json!(launcher.command));
        nevo.insert("args".to_string(), json!(launcher.args));
        let env = nevo
            .get_mut("env")
            .and_then(Value::as_object_mut)
            .ok_or_else(|| format!("{label} nevo environment is invalid"))?;
        env.insert("NEVO_MCP_MANAGED".to_string(), json!("1"));
    } else {
        let mut nevo = json!({
            "command": launcher.command,
            "args": launcher.args,
            "env": { "NEVO_MCP_MANAGED": "1" }
        });
        if with_type {
            nevo["type"] = json!("stdio");
        }
        servers.insert("nevo".to_string(), nevo);
    }
    serde_json::to_string_pretty(&doc)
        .map(|mut raw| {
            raw.push('\n');
            raw
        })
        .map_err(|_| format!("Could not encode {label} configuration"))
}

pub fn remove(raw: &str, label: &str) -> Result<String, String> {
    let mut doc = document(raw, label)?;
    let servers = doc["mcpServers"]
        .as_object_mut()
        .ok_or_else(|| format!("{label} MCP configuration has an unexpected shape"))?;
    servers.remove("nevo");
    serde_json::to_string_pretty(&doc)
        .map(|mut raw| {
            raw.push('\n');
            raw
        })
        .map_err(|_| format!("Could not encode {label} configuration"))
}
