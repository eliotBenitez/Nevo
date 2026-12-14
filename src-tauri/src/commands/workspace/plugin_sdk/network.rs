use super::super::paths::plugins_dir_path;
use super::super::plugins::validate_plugin_id;
use super::super::types::{PluginExecutionMode, PluginManifest};
use crate::commands::path_utils::normalize_workspace_path;
use base64::Engine;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::net::{IpAddr, SocketAddr};
use std::path::Path;

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PluginNetworkAuth {
    Bearer {
        #[serde(rename = "secretKey")]
        secret_key: String,
    },
    Header {
        name: String,
        #[serde(rename = "secretKey")]
        secret_key: String,
        prefix: Option<String>,
    },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginNetworkRequest {
    pub url: String,
    pub method: String,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    pub body_base64: Option<String>,
    pub auth: Option<PluginNetworkAuth>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginNetworkResponse {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub body_base64: String,
}

fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            !(ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_broadcast()
                || ip.is_documentation()
                || ip.is_multicast()
                || ip.is_unspecified()
                || ip.octets()[0] == 0
                || ip.octets()[0] >= 224
                || (ip.octets()[0] == 100 && (64..=127).contains(&ip.octets()[1]))
                || (ip.octets()[0] == 198 && (ip.octets()[1] == 18 || ip.octets()[1] == 19)))
        }
        IpAddr::V6(ip) => {
            // IPv4-mapped/compatible addresses (e.g. ::ffff:10.0.0.1) and NAT64
            // well-known prefix (64:ff9b::/96) route to the embedded IPv4 target.
            if let Some(mapped) = ip.to_ipv4_mapped() {
                return is_public_ip(IpAddr::V4(mapped));
            }
            #[allow(deprecated)]
            if let Some(compat) = ip.to_ipv4() {
                return is_public_ip(IpAddr::V4(compat));
            }
            let segments = ip.segments();
            if segments[0] == 0x0064 && segments[1] == 0xff9b && segments[2..6] == [0, 0, 0, 0] {
                let octets = ip.octets();
                let embedded =
                    std::net::Ipv4Addr::new(octets[12], octets[13], octets[14], octets[15]);
                return is_public_ip(IpAddr::V4(embedded));
            }
            // Reject documentation (2001:db8::/32) and discard-only (100::/64) prefixes.
            let is_doc = segments[0] == 0x2001 && segments[1] == 0x0db8;
            let is_discard = segments[0] == 0x0100 && segments[1..4] == [0, 0, 0];
            !(ip.is_loopback()
                || ip.is_unspecified()
                || ip.is_unique_local()
                || ip.is_unicast_link_local()
                || ip.is_multicast()
                || is_doc
                || is_discard)
        }
    }
}

fn host_allowed(host: &str, allowed: &[String]) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    allowed.iter().any(|pattern| {
        let pattern = pattern.trim_end_matches('.').to_ascii_lowercase();
        if let Some(suffix) = pattern.strip_prefix("*.") {
            host != suffix && host.ends_with(&format!(".{suffix}"))
        } else {
            host == pattern
        }
    })
}

fn safe_request_header(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    !matches!(
        name.as_str(),
        "authorization"
            | "connection"
            | "content-length"
            | "cookie"
            | "host"
            | "proxy-authorization"
            | "te"
            | "trailer"
            | "transfer-encoding"
            | "upgrade"
    ) && !name.starts_with("proxy-")
        && !name.starts_with("sec-")
}

fn safe_auth_header_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    !lower.is_empty()
        && reqwest::header::HeaderName::from_bytes(name.as_bytes()).is_ok()
        && !matches!(
            lower.as_str(),
            "cookie"
                | "host"
                | "content-length"
                | "connection"
                | "transfer-encoding"
                | "te"
                | "trailer"
                | "upgrade"
                | "proxy-authorization"
        )
        && !lower.starts_with("proxy-")
        && !lower.starts_with("sec-")
}

fn validate_request_headers(
    headers: &BTreeMap<String, String>,
    auth_header_name: Option<&str>,
) -> Result<(), String> {
    for name in headers.keys() {
        if !safe_request_header(name) {
            return Err(format!("Plugin network header is not allowed: {name}"));
        }
        if let Some(auth_name) = auth_header_name {
            if name.eq_ignore_ascii_case(auth_name) {
                return Err(format!(
                    "Plugin network header conflicts with auth header: {name}"
                ));
            }
        }
    }
    Ok(())
}

fn same_auth_origin(initial_host: &str, initial_port: u16, host: &str, port: u16) -> bool {
    port == initial_port
        && host
            .trim_end_matches('.')
            .eq_ignore_ascii_case(initial_host)
}

fn validate_secret_auth(
    manifest: &PluginManifest,
    auth: &PluginNetworkAuth,
) -> Result<(String, String, Option<String>), String> {
    if !manifest
        .capabilities
        .as_ref()
        .is_some_and(|values| values.iter().any(|value| value == "secrets.read"))
    {
        return Err("Plugin requires capability secrets.read to inject auth secrets".to_string());
    }
    let (header_name, secret_key, prefix) = match auth {
        PluginNetworkAuth::Bearer { secret_key } => (
            "authorization".to_string(),
            secret_key.as_str(),
            Some("Bearer ".to_string()),
        ),
        PluginNetworkAuth::Header {
            name,
            secret_key,
            prefix,
        } => {
            if !safe_auth_header_name(name) {
                return Err(format!("Plugin auth header is not allowed: {name}"));
            }
            (name.clone(), secret_key.as_str(), prefix.clone())
        }
    };
    if secret_key.is_empty()
        || secret_key.len() > 120
        || !secret_key
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
    {
        return Err("Plugin auth secretKey is invalid".to_string());
    }
    let is_declared_secret = manifest.settings_schema.iter().any(|entry| {
        entry.get("key").and_then(|value| value.as_str()) == Some(secret_key)
            && entry.get("secret").and_then(|value| value.as_bool()) == Some(true)
    });
    if !is_declared_secret {
        return Err(format!(
            "Plugin auth secretKey is not a declared secret setting: {secret_key}"
        ));
    }
    Ok((header_name, secret_key.to_string(), prefix))
}

fn installed_v2_manifest(workspace: &Path, plugin_id: &str) -> Result<PluginManifest, String> {
    let content = std::fs::read_to_string(
        plugins_dir_path(&workspace.to_string_lossy())
            .join(plugin_id)
            .join("manifest.json"),
    )
    .map_err(|error| error.to_string())?;
    let manifest =
        serde_json::from_str::<PluginManifest>(&content).map_err(|error| error.to_string())?;
    if manifest.id != plugin_id || manifest.execution_mode != PluginExecutionMode::SandboxedWorker {
        return Err("Network broker is available only to the matching SDK V2 plugin".to_string());
    }
    if !manifest.enabled {
        return Err("Plugin is disabled".to_string());
    }
    if !manifest
        .capabilities
        .as_ref()
        .is_some_and(|values| values.iter().any(|value| value == "network.fetch"))
    {
        return Err("Plugin requires capability network.fetch".to_string());
    }
    Ok(manifest)
}

async fn pinned_client(host: &str, port: u16) -> Result<reqwest::Client, String> {
    let lookup_host = host.trim_start_matches('[').trim_end_matches(']');
    let addresses = tokio::net::lookup_host((lookup_host, port))
        .await
        .map_err(|error| format!("Plugin network DNS lookup failed: {error}"))?
        .collect::<Vec<SocketAddr>>();
    if addresses.is_empty() || addresses.iter().any(|address| !is_public_ip(address.ip())) {
        return Err("Plugin network target resolved to a non-public address".to_string());
    }
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(30))
        .resolve_to_addrs(lookup_host, &addresses)
        .build()
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn plugin_network_fetch(
    app: tauri::AppHandle,
    workspace_path: String,
    plugin_id: String,
    request: PluginNetworkRequest,
) -> Result<PluginNetworkResponse, String> {
    const MAX_RESPONSE_BYTES: usize = 5 * 1024 * 1024;
    validate_plugin_id(&plugin_id)?;
    let workspace_path_bg = workspace_path.clone();
    let plugin_id_bg = plugin_id.clone();
    let manifest = tauri::async_runtime::spawn_blocking(move || {
        let workspace = normalize_workspace_path(&workspace_path_bg)?;
        installed_v2_manifest(&workspace, &plugin_id_bg)
    })
    .await
    .map_err(|error| error.to_string())??;
    let policy = manifest
        .network
        .as_ref()
        .ok_or_else(|| "Plugin has no declared network policy".to_string())?;
    let method = request.method.to_ascii_uppercase();
    if !policy.methods.iter().any(|value| value == &method) {
        return Err(format!("Plugin network method is not allowed: {method}"));
    }
    let parsed_method =
        reqwest::Method::from_bytes(method.as_bytes()).map_err(|error| error.to_string())?;
    let mut url = reqwest::Url::parse(&request.url).map_err(|error| error.to_string())?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return Err("Plugin network broker accepts only credential-free HTTPS URLs".to_string());
    }
    let initial_host = url
        .host_str()
        .ok_or_else(|| "Plugin network URL has no host".to_string())?
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if !host_allowed(&initial_host, &policy.hosts) {
        return Err(format!(
            "Plugin network host is not allowed: {initial_host}"
        ));
    }
    let initial_port = url.port_or_known_default().unwrap_or(443);

    let validated_auth = request
        .auth
        .as_ref()
        .map(|auth| validate_secret_auth(&manifest, auth))
        .transpose()?;
    validate_request_headers(
        &request.headers,
        validated_auth.as_ref().map(|(name, _, _)| name.as_str()),
    )?;

    let injected_auth = if let Some((header_name, secret_key, prefix)) = validated_auth {
        let store_key = format!("plugin:{plugin_id}:{secret_key}");
        let legacy_key = format!("{plugin_id}.{secret_key}");
        let app_handle = app.clone();
        let secret = tauri::async_runtime::spawn_blocking(move || {
            match crate::commands::auth::secure_store::read_plugin_secret(&app_handle, &store_key)?
            {
                Some(value) if !value.is_empty() => Ok(Some(value)),
                _ => crate::commands::auth::secure_store::read_plugin_secret(
                    &app_handle,
                    &legacy_key,
                ),
            }
        })
        .await
        .map_err(|error| error.to_string())??;
        let secret = secret
            .filter(|value| !value.is_empty())
            .ok_or_else(|| format!("Plugin secret is not configured: {secret_key}"))?;
        let header_value = match prefix {
            Some(prefix) => format!("{prefix}{secret}"),
            None => secret,
        };
        let mut sensitive_value = reqwest::header::HeaderValue::from_str(&header_value)
            .map_err(|_| "Plugin auth secret contains invalid header characters".to_string())?;
        sensitive_value.set_sensitive(true);
        Some((header_name, sensitive_value))
    } else {
        None
    };
    let body = request
        .body_base64
        .map(|value| {
            if value.len() > MAX_RESPONSE_BYTES.div_ceil(3) * 4 {
                return Err("Plugin network request body exceeds 5 MiB".to_string());
            }
            base64::engine::general_purpose::STANDARD
                .decode(value)
                .map_err(|error| error.to_string())
        })
        .transpose()?;
    if body
        .as_ref()
        .is_some_and(|value| value.len() > MAX_RESPONSE_BYTES)
    {
        return Err("Plugin network request body exceeds 5 MiB".to_string());
    }

    let mut current_method = parsed_method;
    let mut current_body = body;
    let mut current_headers = request.headers;

    for redirect_count in 0..=5 {
        if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
            return Err(
                "Plugin network broker accepts only credential-free HTTPS URLs".to_string(),
            );
        }
        let host = url
            .host_str()
            .ok_or_else(|| "Plugin network URL has no host".to_string())?;
        if !host_allowed(host, &policy.hosts) {
            return Err(format!("Plugin network host is not allowed: {host}"));
        }
        let port = url.port_or_known_default().unwrap_or(443);
        let client = pinned_client(host, port).await?;
        let mut builder = client.request(current_method.clone(), url.clone());
        for (name, value) in &current_headers {
            builder = builder.header(name, value);
        }
        if let Some((auth_name, auth_value)) = &injected_auth {
            // Strip injected credentials on cross-origin (host or port) redirects to prevent token leakage.
            if same_auth_origin(&initial_host, initial_port, host, port) {
                builder = builder.header(auth_name, auth_value.clone());
            }
        }
        if let Some(body) = &current_body {
            builder = builder.body(body.clone());
        }
        let response = builder.send().await.map_err(|error| error.to_string())?;
        let status_code = response.status().as_u16();
        if matches!(status_code, 301 | 302 | 303 | 307 | 308) {
            if redirect_count == 5 {
                return Err("Plugin network request exceeded 5 redirects".to_string());
            }
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .ok_or_else(|| "Plugin network redirect has no Location".to_string())?
                .to_str()
                .map_err(|_| "Plugin network redirect is not valid UTF-8".to_string())?;
            url = url.join(location).map_err(|error| error.to_string())?;
            if status_code == 303
                || ((status_code == 301 || status_code == 302)
                    && current_method == reqwest::Method::POST)
            {
                if !policy.methods.iter().any(|value| value == "GET") {
                    return Err(
                        "Plugin network redirect to GET is not allowed by policy".to_string()
                    );
                }
                current_method = reqwest::Method::GET;
                current_body = None;
                current_headers.retain(|name, _| {
                    !matches!(
                        name.to_ascii_lowercase().as_str(),
                        "content-type"
                            | "content-encoding"
                            | "content-language"
                            | "content-location"
                    )
                });
            }
            continue;
        }
        if response
            .content_length()
            .is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
        {
            return Err("Plugin network response exceeds 5 MiB".to_string());
        }
        let status = response.status().as_u16();
        let headers = response
            .headers()
            .iter()
            .filter_map(|(name, value)| {
                value
                    .to_str()
                    .ok()
                    .map(|value| (name.as_str().to_string(), value.to_string()))
            })
            .collect();
        let mut stream = response.bytes_stream();
        let mut bytes = Vec::new();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|error| error.to_string())?;
            if bytes.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
                return Err("Plugin network response exceeds 5 MiB".to_string());
            }
            bytes.extend_from_slice(&chunk);
        }
        return Ok(PluginNetworkResponse {
            status,
            headers,
            body_base64: base64::engine::general_purpose::STANDARD.encode(bytes),
        });
    }
    Err("Plugin network redirect loop".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_private_network_targets_and_wildcard_confusion() {
        assert!(!is_public_ip("127.0.0.1".parse().unwrap()));
        assert!(!is_public_ip("169.254.1.1".parse().unwrap()));
        assert!(!is_public_ip("10.0.0.1".parse().unwrap()));
        assert!(is_public_ip("1.1.1.1".parse().unwrap()));
        // IPv4-mapped IPv6, NAT64, documentation, and discard ranges must be blocked.
        assert!(!is_public_ip("::1".parse().unwrap()));
        assert!(!is_public_ip("::ffff:127.0.0.1".parse().unwrap()));
        assert!(!is_public_ip("::ffff:10.0.0.1".parse().unwrap()));
        assert!(!is_public_ip("64:ff9b::127.0.0.1".parse().unwrap()));
        assert!(!is_public_ip("64:ff9b::10.0.0.1".parse().unwrap()));
        assert!(is_public_ip("64:ff9b::1.1.1.1".parse().unwrap()));
        assert!(!is_public_ip("2001:db8::1".parse().unwrap()));
        assert!(!is_public_ip("100::1".parse().unwrap()));
        assert!(is_public_ip("::ffff:1.1.1.1".parse().unwrap()));
        assert!(is_public_ip("2606:4700:4700::1111".parse().unwrap()));
        assert!(host_allowed(
            "api.example.com",
            &["*.example.com".to_string()]
        ));
        assert!(!host_allowed(
            "example.com.evil.test",
            &["*.example.com".to_string()]
        ));
    }

    fn test_manifest(
        capabilities: Vec<&str>,
        settings_schema: Vec<serde_json::Value>,
    ) -> PluginManifest {
        PluginManifest {
            id: "acme.sync".to_string(),
            name: "Sync".to_string(),
            version: "1.0.0".to_string(),
            description: "Test".to_string(),
            enabled: true,
            kind: "marketplace".to_string(),
            source: "marketplace".to_string(),
            entry_point: "index.js".to_string(),
            api_version: "2.0.0".to_string(),
            execution_mode: PluginExecutionMode::SandboxedWorker,
            data_version: 1,
            capabilities: Some(capabilities.into_iter().map(String::from).collect()),
            editor_capabilities: vec![],
            ui_capabilities: vec![],
            workspace_capabilities: vec![],
            network: None,
            nevo_version_range: None,
            runtimes: None,
            default_locale: None,
            priority: None,
            settings_schema,
        }
    }

    #[test]
    fn validates_secret_auth_against_capabilities_and_schema() {
        let schema = vec![
            serde_json::json!({ "key": "apiToken", "type": "password", "secret": true }),
            serde_json::json!({ "key": "publicName", "type": "text", "secret": false }),
        ];
        let bearer = PluginNetworkAuth::Bearer {
            secret_key: "apiToken".to_string(),
        };

        // Missing secrets.read capability
        let no_cap = test_manifest(vec!["network.fetch"], schema.clone());
        assert!(validate_secret_auth(&no_cap, &bearer).is_err());

        // Non-secret setting rejected
        let with_cap = test_manifest(vec!["network.fetch", "secrets.read"], schema);
        let non_secret = PluginNetworkAuth::Bearer {
            secret_key: "publicName".to_string(),
        };
        assert!(validate_secret_auth(&with_cap, &non_secret).is_err());

        // Forbidden header name rejected
        let bad_header = PluginNetworkAuth::Header {
            name: "Cookie".to_string(),
            secret_key: "apiToken".to_string(),
            prefix: None,
        };
        assert!(validate_secret_auth(&with_cap, &bad_header).is_err());

        // Valid bearer and custom header accepted
        assert_eq!(
            validate_secret_auth(&with_cap, &bearer).unwrap(),
            (
                "authorization".to_string(),
                "apiToken".to_string(),
                Some("Bearer ".to_string())
            )
        );
        let api_key_header = PluginNetworkAuth::Header {
            name: "x-api-key".to_string(),
            secret_key: "apiToken".to_string(),
            prefix: None,
        };
        assert_eq!(
            validate_secret_auth(&with_cap, &api_key_header).unwrap(),
            ("x-api-key".to_string(), "apiToken".to_string(), None)
        );
    }

    #[test]
    fn enforces_same_auth_origin_and_header_conflicts() {
        assert!(same_auth_origin(
            "api.example.com",
            443,
            "API.EXAMPLE.COM.",
            443
        ));
        assert!(!same_auth_origin(
            "api.example.com",
            443,
            "api.example.com",
            8443
        ));
        assert!(!same_auth_origin(
            "api.example.com",
            443,
            "cdn.example.com",
            443
        ));

        let mut headers = BTreeMap::new();
        headers.insert("X-Api-Key".to_string(), "spoofed".to_string());
        assert!(validate_request_headers(&headers, Some("x-api-key")).is_err());
        assert!(validate_request_headers(&headers, Some("authorization")).is_ok());
    }

    #[test]
    fn installed_v2_manifest_rejects_disabled_plugin() {
        let root = std::env::temp_dir().join(format!("nevo-net-manifest-{}", uuid::Uuid::new_v4()));
        let plugin_dir = root.join(".nevo/plugins/acme.sync");
        std::fs::create_dir_all(&plugin_dir).unwrap();
        let mut manifest = test_manifest(vec!["network.fetch"], vec![]);
        manifest.enabled = false;
        std::fs::write(
            plugin_dir.join("manifest.json"),
            serde_json::to_string(&manifest).unwrap(),
        )
        .unwrap();

        let err = installed_v2_manifest(&root, "acme.sync").unwrap_err();
        assert!(err.contains("disabled"));

        let _ = std::fs::remove_dir_all(root);
    }
}
