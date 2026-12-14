use serde::Deserialize;

use super::http::{
    attach_sensitive_header, drive_stream, endpoint_url, response_bytes_limited, StreamChunk,
};
use super::{AiCompleteRequest, AiStreamEvent};

const ANTHROPIC_VERSION: &str = "2023-06-01";

#[derive(Deserialize)]
struct AnthropicModel {
    id: String,
}

#[derive(Deserialize)]
struct AnthropicModelsResponse {
    data: Vec<AnthropicModel>,
}

#[derive(Deserialize)]
struct AnthropicContentBlock {
    #[serde(rename = "type")]
    kind: String,
    text: Option<String>,
}

#[derive(Deserialize)]
struct AnthropicCompleteResponse {
    content: Vec<AnthropicContentBlock>,
}

#[derive(Deserialize)]
struct AnthropicDelta {
    #[serde(rename = "type")]
    kind: Option<String>,
    text: Option<String>,
}

#[derive(Deserialize)]
struct AnthropicStreamError {
    message: Option<String>,
}

#[derive(Deserialize)]
struct AnthropicStreamEvent {
    #[serde(rename = "type")]
    kind: String,
    delta: Option<AnthropicDelta>,
    error: Option<AnthropicStreamError>,
}

fn attach_auth(
    builder: reqwest::RequestBuilder,
    api_key: Option<&str>,
) -> Result<reqwest::RequestBuilder, String> {
    let builder = builder.header("anthropic-version", ANTHROPIC_VERSION);
    if let Some(key) = api_key.filter(|k| !k.is_empty()) {
        attach_sensitive_header(builder, "x-api-key", key)
    } else {
        Ok(builder)
    }
}

fn build_messages_body(req: &AiCompleteRequest, stream: bool) -> serde_json::Value {
    let mut body = serde_json::json!({
        "model": req.model,
        "max_tokens": req.max_tokens,
        "messages": [{ "role": "user", "content": req.prompt }],
        "stream": stream,
    });
    if let Some(system) = req.system.as_deref().filter(|s| !s.trim().is_empty()) {
        body["system"] = serde_json::Value::String(system.to_string());
    }
    body
}

fn extract_anthropic_text(blocks: Vec<AnthropicContentBlock>) -> Option<String> {
    let joined: String = blocks
        .into_iter()
        .filter(|block| block.kind == "text")
        .filter_map(|block| block.text)
        .collect();
    if joined.is_empty() {
        None
    } else {
        Some(joined)
    }
}

pub(super) fn parse_anthropic_sse_line(line: &str) -> StreamChunk {
    let line = line.trim();
    if line.is_empty() || !line.starts_with("data:") {
        return StreamChunk::Ignore;
    }

    let payload = line["data:".len()..].trim();
    let event: AnthropicStreamEvent = match serde_json::from_str(payload) {
        Ok(e) => e,
        Err(_) => return StreamChunk::Ignore,
    };

    match event.kind.as_str() {
        "content_block_delta" => {
            if let Some(delta) = event.delta {
                if delta.kind.as_deref() == Some("text_delta") {
                    if let Some(text) = delta.text.filter(|t| !t.is_empty()) {
                        return StreamChunk::Token(text);
                    }
                }
            }
            StreamChunk::Ignore
        }
        "message_stop" => StreamChunk::Done,
        "error" => {
            let msg = event
                .error
                .and_then(|err| err.message)
                .filter(|m| !m.trim().is_empty())
                .unwrap_or_else(|| "Anthropic stream error".to_string());
            StreamChunk::Error(msg)
        }
        _ => StreamChunk::Ignore,
    }
}

pub(super) async fn list_models(
    client: &reqwest::Client,
    base_url: &str,
    api_key: Option<&str>,
) -> Result<Vec<String>, String> {
    let url = endpoint_url(base_url, "models?limit=100")?;
    let request_builder = attach_auth(client.get(url), api_key)?;
    let resp = request_builder.send().await.map_err(|e| e.to_string())?;
    let bytes = response_bytes_limited(resp).await?;
    let body: AnthropicModelsResponse =
        serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    Ok(body.data.into_iter().map(|m| m.id).collect())
}

pub(super) async fn complete(
    client: &reqwest::Client,
    req: &AiCompleteRequest,
) -> Result<String, String> {
    let url = endpoint_url(&req.base_url, "messages")?;
    let body = build_messages_body(req, false);
    let request_builder = attach_auth(client.post(url).json(&body), req.api_key.as_deref())?;

    let resp = request_builder.send().await.map_err(|e| e.to_string())?;
    let bytes = response_bytes_limited(resp).await?;
    let parsed: AnthropicCompleteResponse =
        serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;

    extract_anthropic_text(parsed.content)
        .ok_or_else(|| "empty response from Anthropic endpoint".to_string())
}

pub(super) async fn complete_stream(
    client: &reqwest::Client,
    req: &AiCompleteRequest,
    on_event: &tauri::ipc::Channel<AiStreamEvent>,
) -> Result<(), String> {
    let url = endpoint_url(&req.base_url, "messages")?;
    let body = build_messages_body(req, true);
    let request_builder = match attach_auth(client.post(url).json(&body), req.api_key.as_deref()) {
        Ok(b) => b,
        Err(msg) => {
            let _ = on_event.send(AiStreamEvent::Error {
                message: msg.clone(),
            });
            return Err(msg);
        }
    };

    let resp = match request_builder.send().await {
        Ok(r) => r,
        Err(e) => {
            let msg = e.to_string();
            let _ = on_event.send(AiStreamEvent::Error {
                message: msg.clone(),
            });
            return Err(msg);
        }
    };

    drive_stream(resp, on_event, parse_anthropic_sse_line).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_text_delta() {
        let line = r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello"}}"#;
        assert_eq!(
            parse_anthropic_sse_line(line),
            StreamChunk::Token("Hello".to_string())
        );
    }

    #[test]
    fn ignores_thinking_delta_and_non_data_lines() {
        let thinking = r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"..."}}"#;
        assert_eq!(parse_anthropic_sse_line(thinking), StreamChunk::Ignore);
        assert_eq!(
            parse_anthropic_sse_line("event: content_block_delta"),
            StreamChunk::Ignore
        );
        assert_eq!(
            parse_anthropic_sse_line(r#"data: {"type":"ping"}"#),
            StreamChunk::Ignore
        );
    }

    #[test]
    fn parses_message_stop_and_error() {
        assert_eq!(
            parse_anthropic_sse_line(r#"data: {"type":"message_stop"}"#),
            StreamChunk::Done
        );
        assert_eq!(
            parse_anthropic_sse_line(
                r#"data: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}"#
            ),
            StreamChunk::Error("Overloaded".to_string())
        );
    }

    #[test]
    fn extracts_text_blocks_only() {
        let blocks = vec![
            AnthropicContentBlock {
                kind: "thinking".to_string(),
                text: Some("secret".to_string()),
            },
            AnthropicContentBlock {
                kind: "text".to_string(),
                text: Some("Hello ".to_string()),
            },
            AnthropicContentBlock {
                kind: "text".to_string(),
                text: Some("world".to_string()),
            },
        ];
        assert_eq!(
            extract_anthropic_text(blocks).as_deref(),
            Some("Hello world")
        );
    }

    #[test]
    fn builds_messages_body_with_optional_system() {
        let req = AiCompleteRequest {
            base_url: "https://api.anthropic.com/v1".to_string(),
            model: "claude-sonnet-4-5".to_string(),
            prompt: "Summarize".to_string(),
            system: Some("Be brief".to_string()),
            max_tokens: 512,
            privacy_mode: false,
            provider_kind: "anthropic".to_string(),
            api_key: None,
        };
        let body = build_messages_body(&req, true);
        assert_eq!(body["model"], "claude-sonnet-4-5");
        assert_eq!(body["max_tokens"], 512);
        assert_eq!(body["stream"], true);
        assert_eq!(body["system"], "Be brief");
        assert_eq!(body["messages"][0]["role"], "user");
        assert_eq!(body["messages"][0]["content"], "Summarize");
    }
}
