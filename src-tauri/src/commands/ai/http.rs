use futures_util::StreamExt;
use serde_json::Value;
use std::net::IpAddr;
use std::time::Duration;

use super::{AiCompleteRequest, AiStreamEvent};

pub(super) const AI_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
pub(super) const AI_REQUEST_TIMEOUT: Duration = Duration::from_secs(90);
pub(super) const MAX_AI_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
pub(super) const MAX_AI_STREAM_BUFFER_BYTES: usize = 1024 * 1024;
const MAX_AI_ERROR_BYTES: usize = 4096;
const MAX_AI_REDIRECTS: usize = 5;

#[derive(Debug, PartialEq)]
pub(super) enum StreamChunk {
    Token(String),
    TokenAndDone(String),
    Done,
    Error(String),
    Ignore,
}

pub(super) fn normalize_base_url(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        "http://localhost:11434".to_string()
    } else {
        trimmed.to_string()
    }
}

#[cfg(test)]
pub(super) fn is_loopback_host(base_url: &str) -> bool {
    validated_base_url(base_url)
        .map(|url| url_is_loopback(&url))
        .unwrap_or(false)
}

pub(super) fn enforce_privacy(req: &AiCompleteRequest) -> Result<(), String> {
    enforce_privacy_for(&req.base_url, req.privacy_mode)
}

pub(super) fn enforce_privacy_for(base_url: &str, privacy_mode: bool) -> Result<(), String> {
    let url = validated_base_url(base_url)?;
    if privacy_mode && !url_is_loopback(&url) {
        Err("AI privacy mode blocks non-local endpoints".to_string())
    } else {
        Ok(())
    }
}

pub(super) fn validated_base_url(raw: &str) -> Result<reqwest::Url, String> {
    let normalized = normalize_base_url(raw);
    let url =
        reqwest::Url::parse(&normalized).map_err(|_| "Invalid AI endpoint URL".to_string())?;
    validate_http_url(&url)?;
    Ok(url)
}

fn validate_http_url(url: &reqwest::Url) -> Result<(), String> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err("AI endpoint must use http or https".to_string());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("AI endpoint must not contain user information".to_string());
    }
    if url.host().is_none() {
        return Err("AI endpoint must include a host".to_string());
    }
    Ok(())
}

fn url_is_loopback(url: &reqwest::Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host
        .strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
        .unwrap_or(host);
    host.eq_ignore_ascii_case("localhost")
        || host
            .parse::<IpAddr>()
            .map(|address| address.is_loopback())
            .unwrap_or(false)
}

pub(super) fn endpoint_url(base_url: &str, endpoint: &str) -> Result<reqwest::Url, String> {
    let mut base = validated_base_url(base_url)?;
    if !base.path().ends_with('/') {
        let path = format!("{}/", base.path());
        base.set_path(&path);
    }
    base.join(endpoint)
        .map_err(|_| "Invalid AI endpoint path".to_string())
}

pub(super) fn is_same_origin(base: &reqwest::Url, target: &reqwest::Url) -> bool {
    let base_origin = base.origin();
    let target_origin = target.origin();
    base_origin.is_tuple() && base_origin == target_origin
}

pub(super) fn build_ai_client(
    base_url: &str,
    privacy_mode: bool,
) -> Result<reqwest::Client, String> {
    let base = validated_base_url(base_url)?;
    let loopback = url_is_loopback(&base);
    let redirect = reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() >= MAX_AI_REDIRECTS {
            return attempt.error("too many AI endpoint redirects");
        }
        if let Err(message) = validate_http_url(attempt.url()) {
            return attempt.error(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                message,
            ));
        }
        if !is_same_origin(&base, attempt.url()) {
            return attempt.error("AI endpoint redirect to a different origin is not allowed");
        }
        if privacy_mode && !url_is_loopback(attempt.url()) {
            return attempt.error("AI privacy mode blocked a redirect to a non-local endpoint");
        }
        attempt.follow()
    });

    let mut builder = reqwest::Client::builder()
        .connect_timeout(AI_CONNECT_TIMEOUT)
        .timeout(AI_REQUEST_TIMEOUT)
        .redirect(redirect);
    if privacy_mode || loopback {
        builder = builder.no_proxy();
    }
    builder.build().map_err(|error| error.to_string())
}

pub(super) fn attach_sensitive_header(
    builder: reqwest::RequestBuilder,
    header_name: &'static str,
    value: &str,
) -> Result<reqwest::RequestBuilder, String> {
    let mut header_value = reqwest::header::HeaderValue::from_str(value)
        .map_err(|_| "Invalid API key header value".to_string())?;
    header_value.set_sensitive(true);
    Ok(builder.header(header_name, header_value))
}

pub(super) fn extract_error_message(body: &[u8]) -> Option<String> {
    if let Ok(value) = serde_json::from_slice::<Value>(body) {
        if let Some(msg) = value
            .get("error")
            .and_then(|err| err.get("message"))
            .and_then(|m| m.as_str())
        {
            let trimmed = msg.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
        if let Some(msg) = value.get("message").and_then(|m| m.as_str()) {
            let trimmed = msg.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

pub(super) async fn ensure_success(
    response: reqwest::Response,
) -> Result<reqwest::Response, String> {
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }
    let mut bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let Ok(chunk) = chunk else {
            break;
        };
        let remaining = MAX_AI_ERROR_BYTES.saturating_sub(bytes.len());
        if remaining == 0 {
            break;
        }
        let take = chunk.len().min(remaining);
        bytes.extend_from_slice(&chunk[..take]);
        if bytes.len() >= MAX_AI_ERROR_BYTES {
            break;
        }
    }
    if let Some(detail) = extract_error_message(&bytes) {
        Err(format!("HTTP {}: {}", status.as_u16(), detail))
    } else {
        Err(format!("HTTP {}", status))
    }
}

pub(super) async fn response_bytes_limited(response: reqwest::Response) -> Result<Vec<u8>, String> {
    let response = ensure_success(response).await?;
    if response
        .content_length()
        .is_some_and(|len| len > MAX_AI_RESPONSE_BYTES as u64)
    {
        return Err("AI response exceeds the 8 MiB limit".to_string());
    }
    let mut bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| error.to_string())?;
        if bytes.len().saturating_add(chunk.len()) > MAX_AI_RESPONSE_BYTES {
            return Err("AI response exceeds the 8 MiB limit".to_string());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

/// Drain all complete `\n`-terminated lines from a byte buffer, decoding each
/// as UTF-8 (lossy). Any trailing partial line — including an incomplete
/// multibyte character split across network chunks — stays in the buffer.
/// Splitting on the `\n` byte (0x0A) is safe: it never appears inside a UTF-8
/// multibyte sequence.
pub(super) fn drain_complete_lines(buf: &mut Vec<u8>) -> Vec<String> {
    let mut lines = Vec::new();
    while let Some(pos) = buf.iter().position(|&b| b == b'\n') {
        let line: Vec<u8> = buf.drain(..=pos).collect();
        lines.push(String::from_utf8_lossy(&line).into_owned());
    }
    lines
}

pub(super) async fn drive_stream<F>(
    resp: reqwest::Response,
    on_event: &tauri::ipc::Channel<AiStreamEvent>,
    mut parse_line: F,
) -> Result<(), String>
where
    F: FnMut(&str) -> StreamChunk,
{
    let resp = match ensure_success(resp).await {
        Ok(r) => r,
        Err(msg) => {
            let _ = on_event.send(AiStreamEvent::Error {
                message: msg.clone(),
            });
            return Err(msg);
        }
    };

    let mut stream = resp.bytes_stream();
    let mut buf: Vec<u8> = Vec::new();
    let mut received = 0usize;

    while let Some(chunk_result) = stream.next().await {
        let chunk = match chunk_result {
            Ok(c) => c,
            Err(e) => {
                let msg = e.to_string();
                let _ = on_event.send(AiStreamEvent::Error {
                    message: msg.clone(),
                });
                return Err(msg);
            }
        };

        received = received.saturating_add(chunk.len());
        if received > MAX_AI_RESPONSE_BYTES
            || buf.len().saturating_add(chunk.len()) > MAX_AI_STREAM_BUFFER_BYTES
        {
            let msg = "AI stream exceeds the configured size limit".to_string();
            let _ = on_event.send(AiStreamEvent::Error {
                message: msg.clone(),
            });
            return Err(msg);
        }
        buf.extend_from_slice(&chunk);

        for line in drain_complete_lines(&mut buf) {
            match parse_line(&line) {
                StreamChunk::Token(text) => {
                    if !text.is_empty() {
                        on_event
                            .send(AiStreamEvent::Token { text })
                            .map_err(|e| e.to_string())?;
                    }
                }
                StreamChunk::TokenAndDone(text) => {
                    if !text.is_empty() {
                        on_event
                            .send(AiStreamEvent::Token { text })
                            .map_err(|e| e.to_string())?;
                    }
                    on_event
                        .send(AiStreamEvent::Done)
                        .map_err(|e| e.to_string())?;
                    return Ok(());
                }
                StreamChunk::Done => {
                    on_event
                        .send(AiStreamEvent::Done)
                        .map_err(|e| e.to_string())?;
                    return Ok(());
                }
                StreamChunk::Error(message) => {
                    let _ = on_event.send(AiStreamEvent::Error {
                        message: message.clone(),
                    });
                    return Err(message);
                }
                StreamChunk::Ignore => {}
            }
        }
    }

    if !buf.is_empty() {
        let line = String::from_utf8_lossy(&buf);
        match parse_line(&line) {
            StreamChunk::Token(text) | StreamChunk::TokenAndDone(text) if !text.is_empty() => {
                on_event
                    .send(AiStreamEvent::Token { text })
                    .map_err(|e| e.to_string())?;
            }
            StreamChunk::Error(message) => {
                let _ = on_event.send(AiStreamEvent::Error {
                    message: message.clone(),
                });
                return Err(message);
            }
            _ => {}
        }
    }

    on_event
        .send(AiStreamEvent::Done)
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_localhost() {
        assert!(is_loopback_host("http://localhost:11434"));
    }

    #[test]
    fn loopback_127() {
        assert!(is_loopback_host("http://127.0.0.1:11434"));
    }

    #[test]
    fn loopback_ipv6() {
        assert!(!is_loopback_host("http://::1:11434"));
    }

    #[test]
    fn loopback_ipv6_bracketed() {
        assert!(is_loopback_host("http://[::1]:11434"));
        assert!(is_loopback_host("http://[::1]"));
        assert!(is_loopback_host("http://[::1]/api"));
    }

    #[test]
    fn not_loopback_remote() {
        assert!(!is_loopback_host("http://example.com"));
        assert!(!is_loopback_host("http://example.com:11434"));
        assert!(!is_loopback_host("http://localhost:password@evil.example"));
        assert!(!is_loopback_host("ftp://localhost/model"));
    }

    #[test]
    fn privacy_rejects_userinfo_even_when_host_is_loopback() {
        let req = AiCompleteRequest {
            base_url: "http://user:password@localhost:11434".to_string(),
            model: "llama3".to_string(),
            prompt: "hi".to_string(),
            system: None,
            max_tokens: 100,
            privacy_mode: true,
            provider_kind: "ollama".to_string(),
            api_key: None,
        };
        assert!(enforce_privacy(&req).is_err());
    }

    #[test]
    fn all_ipv4_loopback_addresses_are_local() {
        assert!(is_loopback_host("http://127.42.0.9:11434"));
    }

    #[test]
    fn normalize_strips_trailing_slash() {
        assert_eq!(
            normalize_base_url("http://localhost:11434/"),
            "http://localhost:11434"
        );
    }

    #[test]
    fn normalize_strips_multiple_slashes() {
        assert_eq!(
            normalize_base_url("http://localhost:11434///"),
            "http://localhost:11434"
        );
    }

    #[test]
    fn normalize_empty_returns_default() {
        assert_eq!(normalize_base_url(""), "http://localhost:11434");
        assert_eq!(normalize_base_url("   "), "http://localhost:11434");
    }

    #[test]
    fn normalize_no_trailing_slash_unchanged() {
        assert_eq!(
            normalize_base_url("http://localhost:11434"),
            "http://localhost:11434"
        );
    }

    #[test]
    fn privacy_mode_remote_is_err() {
        let req = AiCompleteRequest {
            base_url: "http://example.com:11434".to_string(),
            model: "llama3".to_string(),
            prompt: "hi".to_string(),
            system: None,
            max_tokens: 100,
            privacy_mode: true,
            provider_kind: "ollama".to_string(),
            api_key: None,
        };
        assert!(enforce_privacy(&req).is_err());
    }

    #[test]
    fn model_listing_respects_privacy_mode() {
        assert!(enforce_privacy_for("https://openrouter.ai/api/v1", true).is_err());
        assert!(enforce_privacy_for("http://localhost:11434", true).is_ok());
        assert!(enforce_privacy_for("https://openrouter.ai/api/v1", false).is_ok());
    }

    #[test]
    fn privacy_mode_localhost_is_ok() {
        let req = AiCompleteRequest {
            base_url: "http://localhost:11434".to_string(),
            model: "llama3".to_string(),
            prompt: "hi".to_string(),
            system: None,
            max_tokens: 100,
            privacy_mode: true,
            provider_kind: "ollama".to_string(),
            api_key: None,
        };
        assert!(enforce_privacy(&req).is_ok());
    }

    #[test]
    fn no_privacy_mode_remote_is_ok() {
        let req = AiCompleteRequest {
            base_url: "http://example.com:11434".to_string(),
            model: "llama3".to_string(),
            prompt: "hi".to_string(),
            system: None,
            max_tokens: 100,
            privacy_mode: false,
            provider_kind: "ollama".to_string(),
            api_key: None,
        };
        assert!(enforce_privacy(&req).is_ok());
    }

    #[test]
    fn drain_lines_keeps_partial_trailing() {
        let mut buf = b"{\"a\":1}\n{\"b\"".to_vec();
        let lines = drain_complete_lines(&mut buf);
        assert_eq!(lines, vec!["{\"a\":1}\n".to_string()]);
        assert_eq!(buf, b"{\"b\"".to_vec());
    }

    #[test]
    fn drain_lines_handles_multibyte_split_across_chunks() {
        let full = "привет\n".as_bytes().to_vec();
        let split = full.len() - 3;
        let mut buf: Vec<u8> = Vec::new();

        buf.extend_from_slice(&full[..split]);
        assert!(drain_complete_lines(&mut buf).is_empty());

        buf.extend_from_slice(&full[split..]);
        let lines = drain_complete_lines(&mut buf);
        assert_eq!(lines, vec!["привет\n".to_string()]);
        assert!(buf.is_empty());
    }

    #[test]
    fn extracts_error_message_from_provider_json_and_falls_back_on_text() {
        assert_eq!(
            extract_error_message(br#"{"error":{"message":"Invalid API key"}}"#).as_deref(),
            Some("Invalid API key")
        );
        assert_eq!(
            extract_error_message(br#"{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}"#).as_deref(),
            Some("invalid x-api-key")
        );
        assert_eq!(
            extract_error_message(br#"{"message":"Rate limit exceeded"}"#).as_deref(),
            Some("Rate limit exceeded")
        );
        assert_eq!(extract_error_message(b"plain text error"), None);
    }

    #[test]
    fn checks_same_origin_for_redirects() {
        let base = validated_base_url("https://api.anthropic.com/v1").unwrap();
        assert!(is_same_origin(
            &base,
            &reqwest::Url::parse("https://api.anthropic.com/v1/messages").unwrap()
        ));
        assert!(!is_same_origin(
            &base,
            &reqwest::Url::parse("https://evil.example/v1/messages").unwrap()
        ));
        assert!(!is_same_origin(
            &base,
            &reqwest::Url::parse("http://api.anthropic.com/v1/messages").unwrap()
        ));
        assert!(!is_same_origin(
            &base,
            &reqwest::Url::parse("https://api.anthropic.com:8443/v1/messages").unwrap()
        ));
    }
}
