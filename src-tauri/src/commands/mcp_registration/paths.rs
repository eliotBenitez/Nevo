use std::collections::HashMap;
use std::path::{Path, PathBuf};

use super::Agent;

const APP_ID: &str = "com.eliotBenitezhvat.nevo";

pub fn is_managed_launcher(command: &str, args: &[String]) -> bool {
    args == ["--mcp-server"]
        || args == ["--mcp-server", "--code-mode"]
        || (command == "flatpak"
            && (args == ["run", "--command=nevo", APP_ID, "--mcp-server"]
                || args
                    == [
                        "run",
                        "--command=nevo",
                        APP_ID,
                        "--mcp-server",
                        "--code-mode",
                    ]))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Launcher {
    pub command: String,
    pub args: Vec<String>,
}

impl Launcher {
    #[cfg(test)]
    pub fn native(path: PathBuf) -> Self {
        Self::native_with_mode(path, false)
    }

    pub fn native_with_mode(path: PathBuf, code_mode: bool) -> Self {
        let mut args = vec!["--mcp-server".to_string()];
        if code_mode {
            args.push("--code-mode".to_string());
        }
        Self {
            command: path.to_string_lossy().into_owned(),
            args,
        }
    }
}

pub fn resolve_launcher(
    env: &HashMap<String, String>,
    executable: &Path,
    code_mode: bool,
) -> Result<Launcher, String> {
    if env.get("FLATPAK_ID").is_some_and(|value| value == APP_ID) {
        let mut args = vec![
            "run".to_string(),
            "--command=nevo".to_string(),
            APP_ID.to_string(),
            "--mcp-server".to_string(),
        ];
        if code_mode {
            args.push("--code-mode".to_string());
        }
        return Ok(Launcher {
            command: "flatpak".to_string(),
            args,
        });
    }
    if let Some(appimage) = env.get("APPIMAGE") {
        let path = PathBuf::from(appimage);
        if path.is_absolute() && path.is_file() {
            return Ok(Launcher::native_with_mode(path, code_mode));
        }
        return Err("AppImage path is unavailable".to_string());
    }
    if executable.is_absolute() && executable.is_file() {
        return Ok(Launcher::native_with_mode(
            executable.to_path_buf(),
            code_mode,
        ));
    }
    Err("Installed Nevo executable is unavailable".to_string())
}

pub fn config_path(agent: Agent, env: &HashMap<String, String>) -> Result<PathBuf, String> {
    config_path_for(agent, env, std::env::consts::OS)
}

pub fn config_path_for(
    agent: Agent,
    env: &HashMap<String, String>,
    platform: &str,
) -> Result<PathBuf, String> {
    let profile = if platform == "windows" {
        env.get("USERPROFILE").or_else(|| env.get("HOME"))
    } else {
        env.get("HOME").or_else(|| env.get("USERPROFILE"))
    }
    .ok_or_else(|| "User profile directory is unavailable".to_string())?;
    let home = PathBuf::from(profile);
    if !home.is_absolute() {
        return Err("User profile directory is invalid".to_string());
    }
    let path = match agent {
        Agent::Codex => {
            let codex_home = env
                .get("CODEX_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(".codex"));
            if !codex_home.is_absolute() {
                return Err("Codex home directory is invalid".to_string());
            }
            if env.contains_key("CODEX_HOME") && !codex_home.is_dir() {
                return Err("Codex home directory is unavailable".to_string());
            }
            codex_home.join("config.toml")
        }
        Agent::ClaudeCode => home.join(".claude.json"),
        Agent::ClaudeDesktop => {
            let base = match platform {
                "windows" => msix_roaming(env, &home).unwrap_or_else(|| {
                    env.get("APPDATA")
                        .map(PathBuf::from)
                        .unwrap_or_else(|| home.join("AppData").join("Roaming"))
                }),
                "macos" => home.join("Library").join("Application Support"),
                _ => env
                    .get("XDG_CONFIG_HOME")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| home.join(".config")),
            };
            let directory = base.join("Claude");
            // Never create Claude's data directory: its absence means Claude Desktop is not installed.
            if !directory.is_absolute() || !directory.is_dir() {
                return Err("Claude Desktop is not installed".to_string());
            }
            directory.join("claude_desktop_config.json")
        }
        Agent::AntigravityCli => home.join(".gemini").join("config").join("mcp_config.json"),
        Agent::AntigravityDesktop => home
            .join(".gemini")
            .join("antigravity")
            .join("mcp_config.json"),
    };
    Ok(path)
}

/// The Store (MSIX) build of Claude Desktop sees `%APPDATA%` redirected into its
/// package's private roaming folder, so its config never appears in the real `%APPDATA%`.
fn msix_roaming(env: &HashMap<String, String>, home: &Path) -> Option<PathBuf> {
    let local = env
        .get("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join("AppData").join("Local"));
    std::fs::read_dir(local.join("Packages"))
        .ok()?
        .flatten()
        .filter(|entry| entry.file_name().to_string_lossy().starts_with("Claude_"))
        .map(|entry| entry.path().join("LocalCache").join("Roaming"))
        .find(|roaming| roaming.join("Claude").is_dir())
}

pub fn is_development_executable(executable: &Path, checkout: &Path) -> bool {
    executable.starts_with(checkout)
}
