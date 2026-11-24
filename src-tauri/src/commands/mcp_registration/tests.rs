use super::*;

fn temp_path(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("nevo-mcp-registration-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("test directory");
    dir.join(name)
}

#[test]
fn codex_connection_preserves_other_servers_and_comments() {
    let path = temp_path("config.toml");
    std::fs::write(
        &path,
        "# keep this\n[mcp_servers.other]\ncommand = 'other'\n",
    )
    .expect("initial config");
    let launcher = paths::Launcher::native("/opt/nevo/bin/nevo".into());
    connect(Agent::Codex, &path, &launcher, false).expect("connect");
    let raw = std::fs::read_to_string(&path).expect("updated config");
    assert!(raw.contains("# keep this"));
    assert!(raw.contains("command = 'other'"));
    assert!(raw.contains("/opt/nevo/bin/nevo"));
    assert_eq!(
        status(Agent::Codex, &path, &launcher).kind,
        StatusKind::Connected
    );
}

#[test]
fn claude_connection_preserves_other_settings() {
    let path = temp_path(".claude.json");
    std::fs::write(
        &path,
        r#"{"theme":"dark","mcpServers":{"other":{"command":"other"}}}"#,
    )
    .expect("initial config");
    let launcher = paths::Launcher::native("/opt/nevo/bin/nevo".into());
    connect(Agent::ClaudeCode, &path, &launcher, false).expect("connect");
    let value: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&path).expect("config")).expect("JSON");
    assert_eq!(value["theme"], "dark");
    assert_eq!(value["mcpServers"]["other"]["command"], "other");
    assert_eq!(value["mcpServers"]["nevo"]["command"], "/opt/nevo/bin/nevo");
    assert_eq!(
        status(Agent::ClaudeCode, &path, &launcher).kind,
        StatusKind::Connected
    );
}

#[test]
fn claude_desktop_connection_omits_the_code_only_type_field() {
    let path = temp_path("claude_desktop_config.json");
    std::fs::write(&path, r#"{"preferences":{"sidebarMode":"epitaxy"}}"#).expect("initial config");
    let launcher = paths::Launcher::native("/opt/nevo/bin/nevo".into());
    connect(Agent::ClaudeDesktop, &path, &launcher, false).expect("connect");
    let value: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&path).expect("config")).expect("JSON");
    assert_eq!(value["preferences"]["sidebarMode"], "epitaxy");
    assert_eq!(value["mcpServers"]["nevo"]["command"], "/opt/nevo/bin/nevo");
    assert!(value["mcpServers"]["nevo"].get("type").is_none());
    assert_eq!(
        status(Agent::ClaudeDesktop, &path, &launcher).kind,
        StatusKind::Connected
    );
}

#[test]
fn claude_desktop_path_follows_the_platform_and_requires_an_install() {
    let home = temp_path("home");
    let appdata = home.join("AppData").join("Roaming");
    std::fs::create_dir_all(appdata.join("Claude")).expect("Claude directory");
    let env = HashMap::from([
        (
            "USERPROFILE".to_string(),
            home.to_string_lossy().into_owned(),
        ),
        (
            "APPDATA".to_string(),
            appdata.to_string_lossy().into_owned(),
        ),
    ]);
    assert_eq!(
        paths::config_path_for(Agent::ClaudeDesktop, &env, "windows").expect("path"),
        appdata.join("Claude").join("claude_desktop_config.json")
    );
    let msix = home.join("AppData/Local/Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming");
    std::fs::create_dir_all(msix.join("Claude")).expect("MSIX Claude directory");
    assert_eq!(
        paths::config_path_for(Agent::ClaudeDesktop, &env, "windows").expect("MSIX path"),
        msix.join("Claude").join("claude_desktop_config.json")
    );
    let env = HashMap::from([("HOME".to_string(), home.to_string_lossy().into_owned())]);
    assert!(paths::config_path_for(Agent::ClaudeDesktop, &env, "macos").is_err());
}

#[test]
fn conflicting_entry_is_not_replaced_without_explicit_choice() {
    let path = temp_path("config.toml");
    let original = "[mcp_servers.nevo]\ncommand = 'other'\n";
    std::fs::write(&path, original).expect("initial config");
    let launcher = paths::Launcher::native("/opt/nevo/bin/nevo".into());
    assert_eq!(
        status(Agent::Codex, &path, &launcher).kind,
        StatusKind::Conflict
    );
    assert!(connect(Agent::Codex, &path, &launcher, false).is_err());
    assert_eq!(std::fs::read_to_string(&path).expect("config"), original);
}

#[test]
fn managed_marker_does_not_own_an_entry_with_extra_arguments() {
    let path = temp_path("config.toml");
    let original = "[mcp_servers.nevo]\ncommand = '/other/program'\nargs = ['--mcp-server', '--extra']\n[mcp_servers.nevo.env]\nNEVO_MCP_MANAGED = '1'\n";
    std::fs::write(&path, original).expect("initial config");
    let launcher = paths::Launcher::native("/opt/nevo/bin/nevo".into());
    assert_eq!(
        status(Agent::Codex, &path, &launcher).kind,
        StatusKind::Conflict
    );
    assert!(connect(Agent::Codex, &path, &launcher, false).is_err());
    assert_eq!(std::fs::read_to_string(&path).expect("config"), original);
}

#[test]
fn explicitly_replaces_a_conflicting_entry_and_keeps_a_backup() {
    let path = temp_path("config.toml");
    let original = "# keep\n[mcp_servers.nevo]\ncommand = 'other'\n";
    std::fs::write(&path, original).expect("initial config");
    let launcher = paths::Launcher::native("/opt/nevo/bin/nevo".into());
    connect(Agent::Codex, &path, &launcher, true).expect("replace conflict");
    assert_eq!(
        status(Agent::Codex, &path, &launcher).kind,
        StatusKind::Connected
    );
    assert_eq!(
        std::fs::read_to_string(path.with_file_name("config.toml.nevo-backup")).expect("backup"),
        original
    );
}

#[test]
fn claude_connection_and_disconnect_preserve_unrelated_servers() {
    let path = temp_path(".claude.json");
    let original = r#"{"theme":"dark","mcpServers":{"other":{"command":"other"}}}"#;
    std::fs::write(&path, original).expect("initial config");
    let launcher = paths::Launcher::native("/opt/nevo/bin/nevo".into());
    connect(Agent::ClaudeCode, &path, &launcher, false).expect("connect");
    disconnect(Agent::ClaudeCode, &path, &launcher).expect("disconnect");
    let value: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&path).expect("config")).expect("JSON");
    assert_eq!(value["theme"], "dark");
    assert_eq!(value["mcpServers"]["other"]["command"], "other");
    assert!(value["mcpServers"].get("nevo").is_none());
}

#[test]
fn reconnects_only_a_managed_entry_and_disconnects_idempotently() {
    let path = temp_path("config.toml");
    let old = paths::Launcher::native("/old/nevo".into());
    let current = paths::Launcher::native("/new/nevo".into());
    connect(Agent::Codex, &path, &old, false).expect("connect old binary");
    assert_eq!(
        status(Agent::Codex, &path, &current).kind,
        StatusKind::NeedsReconnect
    );
    connect(Agent::Codex, &path, &current, false).expect("reconnect");
    assert_eq!(
        status(Agent::Codex, &path, &current).kind,
        StatusKind::Connected
    );
    disconnect(Agent::Codex, &path, &current).expect("disconnect");
    disconnect(Agent::Codex, &path, &current).expect("disconnect twice");
    assert_eq!(
        status(Agent::Codex, &path, &current).kind,
        StatusKind::NotConfigured
    );
}

#[test]
fn reconnect_preserves_custom_nevo_settings() {
    let codex_path = temp_path("config.toml");
    std::fs::write(
        &codex_path,
        "[mcp_servers.nevo]\ncommand = '/old/nevo'\nargs = ['--mcp-server']\nstartup_timeout_sec = 45 # keep\n[mcp_servers.nevo.env]\nNEVO_MCP_MANAGED = '1'\nCUSTOM = 'keep'\n",
    )
    .expect("Codex config");
    let claude_path = temp_path(".claude.json");
    std::fs::write(
        &claude_path,
        r#"{"mcpServers":{"nevo":{"type":"stdio","command":"/old/nevo","args":["--mcp-server"],"env":{"NEVO_MCP_MANAGED":"1","CUSTOM":"keep"},"timeout":45000}}}"#,
    )
    .expect("Claude config");
    let current = paths::Launcher::native("/new/nevo".into());
    connect(Agent::Codex, &codex_path, &current, false).expect("reconnect Codex");
    connect(Agent::ClaudeCode, &claude_path, &current, false).expect("reconnect Claude");
    let codex = std::fs::read_to_string(&codex_path).expect("Codex config");
    assert!(codex.contains("startup_timeout_sec = 45 # keep"));
    assert!(codex.contains("CUSTOM = 'keep'"));
    let claude: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&claude_path).expect("Claude config")).expect("JSON");
    assert_eq!(claude["mcpServers"]["nevo"]["timeout"], 45000);
    assert_eq!(claude["mcpServers"]["nevo"]["env"]["CUSTOM"], "keep");
}

#[test]
fn malformed_config_is_left_untouched() {
    let path = temp_path(".claude.json");
    std::fs::write(&path, "{invalid").expect("invalid config");
    let launcher = paths::Launcher::native("/opt/nevo/bin/nevo".into());
    assert_eq!(
        status(Agent::ClaudeCode, &path, &launcher).kind,
        StatusKind::Error
    );
    assert!(connect(Agent::ClaudeCode, &path, &launcher, true).is_err());
    assert_eq!(std::fs::read_to_string(&path).expect("config"), "{invalid");
    assert!(!path.with_file_name(".claude.json.nevo-backup").exists());
}

#[test]
fn refuses_to_replace_a_config_changed_since_it_was_read() {
    let path = temp_path("config.toml");
    std::fs::write(&path, "original").expect("initial config");
    std::fs::write(&path, "newer user content").expect("external edit");
    let error = write::replace_if_unchanged(&path, Some(b"original"), b"nevo version")
        .expect_err("concurrent edit");
    assert!(error.contains("changed"));
    assert_eq!(
        std::fs::read_to_string(&path).expect("config"),
        "newer user content"
    );
}

#[cfg(unix)]
#[test]
fn refuses_symlinked_configuration() {
    let real = temp_path("actual.toml");
    let link = real.with_file_name("config.toml");
    std::fs::write(&real, "").expect("real config");
    std::os::unix::fs::symlink(&real, &link).expect("symlink");
    let launcher = paths::Launcher::native("/opt/nevo/bin/nevo".into());
    assert_eq!(
        status(Agent::Codex, &link, &launcher).kind,
        StatusKind::Error
    );
    assert!(connect(Agent::Codex, &link, &launcher, false).is_err());
}

#[cfg(unix)]
#[test]
fn refuses_a_symlinked_configuration_directory() {
    let real = temp_path("real");
    std::fs::create_dir_all(&real).expect("real directory");
    let link = real.with_file_name(".codex");
    std::os::unix::fs::symlink(&real, &link).expect("symlinked directory");
    let path = link.join("config.toml");
    let launcher = paths::Launcher::native("/opt/nevo/bin/nevo".into());
    assert_eq!(
        status(Agent::Codex, &path, &launcher).kind,
        StatusKind::Error
    );
    assert!(connect(Agent::Codex, &path, &launcher, false).is_err());
    assert!(!real.join("config.toml").exists());
}

#[cfg(unix)]
#[test]
fn keeps_an_owner_only_backup_of_the_original() {
    use std::os::unix::fs::PermissionsExt;

    let path = temp_path("config.toml");
    std::fs::write(&path, "# original\n").expect("initial config");
    let launcher = paths::Launcher::native("/opt/nevo/bin/nevo".into());
    connect(Agent::Codex, &path, &launcher, false).expect("connect");
    let backup = path.with_file_name("config.toml.nevo-backup");
    assert_eq!(
        std::fs::read_to_string(&backup).expect("backup"),
        "# original\n"
    );
    assert_eq!(
        std::fs::metadata(backup)
            .expect("metadata")
            .permissions()
            .mode()
            & 0o777,
        0o600
    );
}

#[cfg(unix)]
#[test]
fn refuses_an_existing_symlinked_backup() {
    let path = temp_path("config.toml");
    std::fs::write(&path, "# original\n").expect("initial config");
    let other = path.with_file_name("other");
    std::fs::write(&other, "keep").expect("other file");
    std::os::unix::fs::symlink(&other, path.with_file_name("config.toml.nevo-backup"))
        .expect("backup symlink");
    let launcher = paths::Launcher::native("/opt/nevo/bin/nevo".into());
    assert!(connect(Agent::Codex, &path, &launcher, false).is_err());
    assert_eq!(
        std::fs::read_to_string(&path).expect("config"),
        "# original\n"
    );
    assert_eq!(std::fs::read_to_string(&other).expect("other"), "keep");
}

#[test]
fn resolves_stable_appimage_and_flatpak_launchers() {
    let appimage = temp_path("Nevo.AppImage");
    std::fs::write(&appimage, "binary").expect("appimage fixture");
    let env = std::collections::HashMap::from([(
        "APPIMAGE".to_string(),
        appimage.to_string_lossy().into_owned(),
    )]);
    assert_eq!(
        paths::resolve_launcher(&env, std::path::Path::new("/tmp/mount/nevo"), false)
            .expect("appimage launcher"),
        paths::Launcher::native(appimage.clone())
    );
    assert_eq!(
        paths::resolve_launcher(&env, std::path::Path::new("/tmp/mount/nevo"), true)
            .expect("appimage code-mode launcher"),
        paths::Launcher::native_with_mode(appimage, true)
    );
    let env = std::collections::HashMap::from([(
        "FLATPAK_ID".to_string(),
        "com.eliotBenitezhvat.nevo".to_string(),
    )]);
    let launcher = paths::resolve_launcher(&env, std::path::Path::new("/app/bin/nevo"), false)
        .expect("flatpak launcher");
    assert_eq!(launcher.command, "flatpak");
    assert_eq!(
        launcher.args.last().map(String::as_str),
        Some("--mcp-server")
    );
    let flatpak_code = paths::resolve_launcher(&env, std::path::Path::new("/app/bin/nevo"), true)
        .expect("flatpak code-mode launcher");
    assert_eq!(
        flatpak_code.args,
        vec![
            "run",
            "--command=nevo",
            "com.eliotBenitezhvat.nevo",
            "--mcp-server",
            "--code-mode"
        ]
    );
    assert!(paths::is_managed_launcher(
        &flatpak_code.command,
        &flatpak_code.args
    ));
}

#[test]
fn switching_code_mode_transitions_connected_to_needs_reconnect_and_back() {
    let path = temp_path("config.toml");
    let standard = paths::Launcher::native_with_mode("/opt/nevo/bin/nevo".into(), false);
    let code_mode = paths::Launcher::native_with_mode("/opt/nevo/bin/nevo".into(), true);

    connect(Agent::Codex, &path, &standard, false).expect("connect standard");
    assert_eq!(
        status(Agent::Codex, &path, &code_mode).kind,
        StatusKind::NeedsReconnect
    );

    connect(Agent::Codex, &path, &code_mode, false).expect("reconnect with code mode");
    assert_eq!(
        status(Agent::Codex, &path, &code_mode).kind,
        StatusKind::Connected
    );
    let raw = std::fs::read_to_string(&path).expect("updated config");
    assert!(raw.contains("--code-mode"), "{raw}");

    disconnect(Agent::Codex, &path, &standard).expect("disconnect code-mode entry");
    assert_eq!(
        status(Agent::Codex, &path, &code_mode).kind,
        StatusKind::NotConfigured
    );
}

#[test]
fn rejects_a_relative_user_profile_directory() {
    let env = HashMap::from([("HOME".to_string(), "relative-home".to_string())]);
    assert!(paths::config_path(Agent::Codex, &env).is_err());
}

#[test]
fn uses_codex_home_override_and_windows_profile_precedence() {
    let codex_home = temp_path("custom-codex-home");
    std::fs::create_dir_all(&codex_home).expect("Codex home");
    // Profile paths must be absolute on the host OS, so derive them from temp_dir.
    let unix_home = temp_path("home-unix");
    let windows_profile = temp_path("users-windows");
    let env = HashMap::from([
        ("HOME".to_string(), unix_home.to_string_lossy().into_owned()),
        (
            "USERPROFILE".to_string(),
            windows_profile.to_string_lossy().into_owned(),
        ),
        (
            "CODEX_HOME".to_string(),
            codex_home.to_string_lossy().into_owned(),
        ),
    ]);
    assert_eq!(
        paths::config_path_for(Agent::Codex, &env, "linux").expect("Codex path"),
        codex_home.join("config.toml")
    );
    assert_eq!(
        paths::config_path_for(Agent::ClaudeCode, &env, "windows").expect("Claude path"),
        windows_profile.join(".claude.json")
    );
}

#[test]
fn rejects_a_missing_codex_home_override() {
    let missing = temp_path("missing-codex-home");
    let env = HashMap::from([
        ("HOME".to_string(), "/home/unix".to_string()),
        (
            "CODEX_HOME".to_string(),
            missing.to_string_lossy().into_owned(),
        ),
    ]);
    assert!(paths::config_path_for(Agent::Codex, &env, "linux").is_err());
}

#[test]
fn rejects_a_release_executable_in_the_build_tree() {
    let checkout = std::path::Path::new("/work/nevo/src-tauri");
    let executable = checkout.join("target/release/nevo");
    assert!(paths::is_development_executable(&executable, checkout));
    assert!(!paths::is_development_executable(
        std::path::Path::new("/usr/bin/nevo"),
        checkout
    ));
}

#[test]
fn parses_antigravity_agent_identifiers() {
    assert_eq!(
        Agent::parse("antigravityCli").expect("antigravityCli"),
        Agent::AntigravityCli
    );
    assert_eq!(
        Agent::parse("antigravityDesktop").expect("antigravityDesktop"),
        Agent::AntigravityDesktop
    );
}

#[test]
fn antigravity_paths_follow_home_directory_across_platforms() {
    let unix_home = temp_path("antigravity-unix");
    let windows_profile = temp_path("antigravity-windows");
    let env = HashMap::from([
        ("HOME".to_string(), unix_home.to_string_lossy().into_owned()),
        (
            "USERPROFILE".to_string(),
            windows_profile.to_string_lossy().into_owned(),
        ),
    ]);

    assert_eq!(
        paths::config_path_for(Agent::AntigravityCli, &env, "linux").expect("linux cli"),
        unix_home.join(".gemini/config/mcp_config.json")
    );
    assert_eq!(
        paths::config_path_for(Agent::AntigravityDesktop, &env, "macos").expect("macos desktop"),
        unix_home.join(".gemini/antigravity/mcp_config.json")
    );
    assert_eq!(
        paths::config_path_for(Agent::AntigravityCli, &env, "windows").expect("windows cli"),
        windows_profile
            .join(".gemini")
            .join("config")
            .join("mcp_config.json")
    );
    assert_eq!(
        paths::config_path_for(Agent::AntigravityDesktop, &env, "windows")
            .expect("windows desktop"),
        windows_profile
            .join(".gemini")
            .join("antigravity")
            .join("mcp_config.json")
    );
}

#[test]
fn antigravity_connection_preserves_other_servers_and_omits_type() {
    for (agent, dir_name) in [
        (Agent::AntigravityCli, "config"),
        (Agent::AntigravityDesktop, "antigravity"),
    ] {
        let path = temp_path(&format!("{dir_name}-mcp_config.json"));
        std::fs::write(
            &path,
            r#"{"mcpServers":{"other":{"url":"https://mcp.example.com/mcp"}}}"#,
        )
        .expect("initial config");
        let launcher = paths::Launcher::native("/opt/nevo/bin/nevo".into());
        connect(agent, &path, &launcher, false).expect("connect");

        let value: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).expect("config")).expect("JSON");
        assert_eq!(
            value["mcpServers"]["other"]["url"],
            "https://mcp.example.com/mcp"
        );
        assert_eq!(value["mcpServers"]["nevo"]["command"], "/opt/nevo/bin/nevo");
        assert_eq!(
            value["mcpServers"]["nevo"]["args"],
            serde_json::json!(["--mcp-server"])
        );
        assert_eq!(value["mcpServers"]["nevo"]["env"]["NEVO_MCP_MANAGED"], "1");
        assert!(value["mcpServers"]["nevo"].get("type").is_none());
        assert_eq!(status(agent, &path, &launcher).kind, StatusKind::Connected);

        let updated = paths::Launcher::native_with_mode("/new/nevo".into(), true);
        assert_eq!(
            status(agent, &path, &updated).kind,
            StatusKind::NeedsReconnect
        );
        connect(agent, &path, &updated, false).expect("reconnect");
        assert_eq!(status(agent, &path, &updated).kind, StatusKind::Connected);

        disconnect(agent, &path, &updated).expect("disconnect");
        let after: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).expect("config")).expect("JSON");
        assert_eq!(
            after["mcpServers"]["other"]["url"],
            "https://mcp.example.com/mcp"
        );
        assert!(after["mcpServers"].get("nevo").is_none());
        assert_eq!(
            status(agent, &path, &updated).kind,
            StatusKind::NotConfigured
        );
    }
}

#[test]
fn antigravity_conflict_and_malformed_config_are_safe() {
    let conflict_path = temp_path("antigravity-conflict.json");
    let original = r#"{"mcpServers":{"nevo":{"command":"other"}}}"#;
    std::fs::write(&conflict_path, original).expect("conflict config");
    let launcher = paths::Launcher::native("/opt/nevo/bin/nevo".into());
    assert_eq!(
        status(Agent::AntigravityCli, &conflict_path, &launcher).kind,
        StatusKind::Conflict
    );
    assert!(connect(Agent::AntigravityCli, &conflict_path, &launcher, false).is_err());
    assert_eq!(
        std::fs::read_to_string(&conflict_path).expect("config"),
        original
    );

    let invalid_path = temp_path("antigravity-invalid.json");
    std::fs::write(&invalid_path, "{invalid").expect("invalid config");
    let err_status = status(Agent::AntigravityDesktop, &invalid_path, &launcher);
    assert_eq!(err_status.kind, StatusKind::Error);
    assert!(err_status
        .message
        .as_deref()
        .is_some_and(|message| message.contains("Antigravity")));
    assert!(connect(Agent::AntigravityDesktop, &invalid_path, &launcher, true).is_err());
    assert_eq!(
        std::fs::read_to_string(&invalid_path).expect("config"),
        "{invalid"
    );
}
