mod claude;
mod codex;
mod paths;
mod write;

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

use serde::Serialize;

use self::paths::Launcher;

static REGISTRATION_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Agent {
    Codex,
    ClaudeCode,
    ClaudeDesktop,
    AntigravityCli,
    AntigravityDesktop,
}

impl Agent {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "codex" => Ok(Self::Codex),
            "claudeCode" => Ok(Self::ClaudeCode),
            "claudeDesktop" => Ok(Self::ClaudeDesktop),
            "antigravityCli" => Ok(Self::AntigravityCli),
            "antigravityDesktop" => Ok(Self::AntigravityDesktop),
            _ => Err("Unknown MCP agent".to_string()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum StatusKind {
    NotConfigured,
    Connected,
    NeedsReconnect,
    Conflict,
    Error,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    pub kind: StatusKind,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatuses {
    pub codex: AgentStatus,
    pub claude_code: AgentStatus,
    pub claude_desktop: AgentStatus,
    pub antigravity_cli: AgentStatus,
    pub antigravity_desktop: AgentStatus,
}

fn installed_context(
    agent: Agent,
    code_mode: bool,
) -> Result<(std::path::PathBuf, Launcher), String> {
    if cfg!(debug_assertions) {
        return Err("Connect agents from an installed Nevo build".to_string());
    }
    let env: HashMap<String, String> = std::env::vars().collect();
    let executable = std::env::current_exe()
        .map_err(|_| "Installed Nevo executable is unavailable".to_string())?;
    if paths::is_development_executable(&executable, Path::new(env!("CARGO_MANIFEST_DIR"))) {
        return Err("Connect agents from an installed Nevo build".to_string());
    }
    let launcher = paths::resolve_launcher(&env, &executable, code_mode)?;
    let path = paths::config_path(agent, &env)?;
    Ok((path, launcher))
}

fn installed_status(agent: Agent, code_mode: bool) -> AgentStatus {
    match installed_context(agent, code_mode) {
        Ok((path, launcher)) => status(agent, &path, &launcher),
        Err(message) => AgentStatus {
            kind: StatusKind::Error,
            message: Some(message),
        },
    }
}

pub fn installed_statuses(code_mode: bool) -> AgentStatuses {
    AgentStatuses {
        codex: installed_status(Agent::Codex, code_mode),
        claude_code: installed_status(Agent::ClaudeCode, code_mode),
        claude_desktop: installed_status(Agent::ClaudeDesktop, code_mode),
        antigravity_cli: installed_status(Agent::AntigravityCli, code_mode),
        antigravity_desktop: installed_status(Agent::AntigravityDesktop, code_mode),
    }
}

pub fn connect_installed(
    agent: Agent,
    replace_conflict: bool,
    code_mode: bool,
) -> Result<AgentStatus, String> {
    let _guard = REGISTRATION_LOCK
        .lock()
        .map_err(|_| "Could not lock MCP agent configuration".to_string())?;
    let (path, launcher) = installed_context(agent, code_mode)?;
    connect(agent, &path, &launcher, replace_conflict)
}

pub fn disconnect_installed(agent: Agent) -> Result<AgentStatus, String> {
    let _guard = REGISTRATION_LOCK
        .lock()
        .map_err(|_| "Could not lock MCP agent configuration".to_string())?;
    let (path, launcher) = installed_context(agent, false)?;
    disconnect(agent, &path, &launcher)
}

#[derive(Debug, Clone)]
pub struct Entry {
    command: String,
    args: Vec<String>,
    managed: bool,
}

fn entry(agent: Agent, raw: &str) -> Result<Option<Entry>, String> {
    match agent {
        Agent::Codex => codex::entry(raw),
        Agent::ClaudeCode | Agent::ClaudeDesktop => claude::entry(raw, "Claude"),
        Agent::AntigravityCli | Agent::AntigravityDesktop => claude::entry(raw, "Antigravity"),
    }
}

fn status_for_entry(entry: Option<Entry>, launcher: &Launcher) -> AgentStatus {
    let kind = match entry {
        None => StatusKind::NotConfigured,
        Some(entry)
            if !entry.managed || !paths::is_managed_launcher(&entry.command, &entry.args) =>
        {
            StatusKind::Conflict
        }
        Some(entry) if entry.command == launcher.command && entry.args == launcher.args => {
            StatusKind::Connected
        }
        Some(_) => StatusKind::NeedsReconnect,
    };
    AgentStatus {
        kind,
        message: None,
    }
}

pub fn status(agent: Agent, path: &Path, launcher: &Launcher) -> AgentStatus {
    let result = write::read_existing(path).and_then(|bytes| {
        let raw = String::from_utf8(bytes.unwrap_or_default())
            .map_err(|_| "Agent configuration is not valid UTF-8".to_string())?;
        entry(agent, &raw)
    });
    match result {
        Ok(entry) => status_for_entry(entry, launcher),
        Err(message) => AgentStatus {
            kind: StatusKind::Error,
            message: Some(message),
        },
    }
}

pub fn connect(
    agent: Agent,
    path: &Path,
    launcher: &Launcher,
    replace_conflict: bool,
) -> Result<AgentStatus, String> {
    let before = write::read_existing(path)?;
    let raw = String::from_utf8(before.clone().unwrap_or_default())
        .map_err(|_| "Agent configuration is not valid UTF-8".to_string())?;
    let previous = status_for_entry(entry(agent, &raw)?, launcher);
    if previous.kind == StatusKind::Conflict && !replace_conflict {
        return Err("An MCP entry named nevo already exists in this agent".to_string());
    }
    if previous.kind == StatusKind::Connected {
        return Ok(previous);
    }
    let updated = match agent {
        Agent::Codex => codex::set(&raw, launcher, previous.kind == StatusKind::NeedsReconnect)?,
        Agent::ClaudeCode | Agent::ClaudeDesktop => claude::set(
            &raw,
            launcher,
            previous.kind == StatusKind::NeedsReconnect,
            agent == Agent::ClaudeCode,
            "Claude",
        )?,
        Agent::AntigravityCli | Agent::AntigravityDesktop => claude::set(
            &raw,
            launcher,
            previous.kind == StatusKind::NeedsReconnect,
            false,
            "Antigravity",
        )?,
    };
    write::replace_if_unchanged(path, before.as_deref(), updated.as_bytes())?;
    Ok(status(agent, path, launcher))
}

pub fn disconnect(agent: Agent, path: &Path, launcher: &Launcher) -> Result<AgentStatus, String> {
    let before = write::read_existing(path)?;
    let raw = String::from_utf8(before.clone().unwrap_or_default())
        .map_err(|_| "Agent configuration is not valid UTF-8".to_string())?;
    let previous = status_for_entry(entry(agent, &raw)?, launcher);
    match previous.kind {
        StatusKind::NotConfigured => return Ok(previous),
        StatusKind::Conflict => return Err("Nevo does not own this agent entry".to_string()),
        _ => {}
    }
    let updated = match agent {
        Agent::Codex => codex::remove(&raw)?,
        Agent::ClaudeCode | Agent::ClaudeDesktop => claude::remove(&raw, "Claude")?,
        Agent::AntigravityCli | Agent::AntigravityDesktop => claude::remove(&raw, "Antigravity")?,
    };
    write::replace_if_unchanged(path, before.as_deref(), updated.as_bytes())?;
    Ok(status(agent, path, launcher))
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
