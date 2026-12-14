use serde::Deserialize;

use super::http::{
    attach_sensitive_header, drive_stream, endpoint_url, extract_error_message,
    response_bytes_limited, validated_base_url, StreamChunk,
};
use super::{AiCompleteRequest, AiStreamEvent};

#[derive(Deserialize)]
struct OpenAiModel {
    id: String,
}

#[derive(Deserialize)]
struct OpenAiModelsResponse {
    data: Vec<OpenAiModel>,
}

#[derive(Deserialize)]
struct OpenAiMessageContent {
    content: Option<String>,
}

#[derive(Deserialize)]
struct OpenAiChoice {
    message: OpenAiMessageContent,
}

#[derive(Deserialize)]
struct OpenAiCompleteResponse {
    choices: Vec<OpenAiChoice>,
}

#[derive(Deserialize)]
struct OpenAiDelta {
    content: Option<String>,
}

#[derive(Deserialize)]
struct OpenAiStreamChoice {
    delta: OpenAiDelta,
}

#[derive(Deserialize)]
struct OpenAiStreamChunk {
    choices: Vec<OpenAiStreamChoice>,
}

/// Parse one line from an OpenAI-compatible SSE stream.
#[derive(Debug, PartialEq)]
pub(super) enum SseParsed {
    Token(String),
    Done,
    Error(String),
    Ignore,
}

pub(super) fn parse_sse_line(line: &str) -> SseParsed {
    let line = line.trim();
    if line.is_empty() || !line.starts_with("data:") {
        return SseParsed::Ignore;
    }

    let payload = line["data:".len()..].trim();

    if payload == "[DONE]" {
        return SseParsed::Done;
    }

    let chunk: OpenAiStreamChunk = match serde_json::from_str(payload) {
        Ok(c) => c,
        Err(_) => {
            if let Some(msg) = extract_error_message(payload.as_bytes()) {
                return SseParsed::Error(msg);
            }
            return SseParsed::Ignore;
        }
    };

    if let Some(choice) = chunk.choices.into_iter().next() {
        if let Some(text) = choice.delta.content {
            if !text.is_empty() {
                return SseParsed::Token(text);
            }
        }
        return SseParsed::Ignore;
    }

    if let Some(msg) = extract_error_message(payload.as_bytes()) {
        return SseParsed::Error(msg);
    }

    SseParsed::Ignore
}

pub(super) fn uses_max_completion_tokens(base_url: &str, model: &str) -> bool {
    let is_official_openai = validated_base_url(base_url)
        .ok()
        .and_then(|url| {
            url.host_str()
                .map(|h| h.eq_ignore_ascii_case("api.openai.com"))
        })
        .unwrap_or(false);
    if !is_official_openai {
        return false;
    }
    let lower = model.trim().to_ascii_lowercase();
    lower.starts_with("o1")
        || lower.starts_with("o3")
        || lower.starts_with("o4")
        || lower.starts_with("gpt-5")
}

fn attach_auth(
    builder: reqwest::RequestBuilder,
    api_key: Option<&str>,
) -> Result<reqwest::RequestBuilder, String> {
    if let Some(key) = api_key.filter(|k| !k.is_empty()) {
        attach_sensitive_header(builder, "Authorization", &format!("Bearer {}", key))
    } else {
        Ok(builder)
    }
}

fn build_chat_body(req: &AiCompleteRequest, stream: bool) -> serde_json::Value {
    let mut messages = Vec::new();
    if let Some(system) = &req.system {
        messages.push(serde_json::json!({ "role": "system", "content": system }));
    }
    messages.push(serde_json::json!({ "role": "user", "content": req.prompt }));

    let mut body = serde_json::json!({
        "model": req.model,
        "messages": messages,
        "stream": stream,
    });
    if uses_max_completion_tokens(&req.base_url, &req.model) {
        body["max_completion_tokens"] = serde_json::json!(req.max_tokens);
    } else {
        body["max_tokens"] = serde_json::json!(req.max_tokens);
    }
    body
}

pub(super) async fn list_models(
    client: &reqwest::Client,
    base_url: &str,
    api_key: Option<&str>,
) -> Result<Vec<String>, String> {
    let url = endpoint_url(base_url, "models")?;
    let request_builder = attach_auth(client.get(url), api_key)?;
    let resp = request_builder.send().await.map_err(|e| e.to_string())?;
    let bytes = response_bytes_limited(resp).await?;
    let body: OpenAiModelsResponse = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    Ok(body.data.into_iter().map(|m| m.id).collect())
}

pub(super) async fn complete(
    client: &reqwest::Client,
    req: &AiCompleteRequest,
) -> Result<String, String> {
    let url = endpoint_url(&req.base_url, "chat/completions")?;
    let body = build_chat_body(req, false);
    let request_builder = attach_auth(client.post(url).json(&body), req.api_key.as_deref())?;

    let resp = request_builder.send().await.map_err(|e| e.to_string())?;
    let bytes = response_bytes_limited(resp).await?;
    let parsed: OpenAiCompleteResponse =
        serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;

    parsed
        .choices
        .into_iter()
        .next()
        .and_then(|c| c.message.content)
        .ok_or_else(|| "empty response from OpenAI-compatible endpoint".to_string())
}

pub(super) async fn complete_stream(
    client: &reqwest::Client,
    req: &AiCompleteRequest,
    on_event: &tauri::ipc::Channel<AiStreamEvent>,
) -> Result<(), String> {
    let url = endpoint_url(&req.base_url, "chat/completions")?;
    let body = build_chat_body(req, true);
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

    drive_stream(resp, on_event, |line| match parse_sse_line(line) {
        SseParsed::Token(text) => StreamChunk::Token(text),
        SseParsed::Done => StreamChunk::Done,
        SseParsed::Error(msg) => StreamChunk::Error(msg),
        SseParsed::Ignore => StreamChunk::Ignore,
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sse_token_line() {
        let result = parse_sse_line(r#"data: {"choices":[{"delta":{"content":"Hi"}}]}"#);
        assert_eq!(result, SseParsed::Token("Hi".to_string()));
    }

    #[test]
    fn sse_done_line() {
        assert_eq!(parse_sse_line("data: [DONE]"), SseParsed::Done);
    }

    #[test]
    fn sse_blank_line() {
        assert_eq!(parse_sse_line(""), SseParsed::Ignore);
        assert_eq!(parse_sse_line("   "), SseParsed::Ignore);
    }

    #[test]
    fn sse_empty_delta_line() {
        let result = parse_sse_line(r#"data: {"choices":[{"delta":{}}]}"#);
        assert_eq!(result, SseParsed::Ignore);
    }

    #[test]
    fn sse_non_data_line() {
        assert_eq!(parse_sse_line("event: ping"), SseParsed::Ignore);
        assert_eq!(parse_sse_line(": keep-alive"), SseParsed::Ignore);
    }

    #[test]
    fn sse_midstream_error_line() {
        let result = parse_sse_line(r#"data: {"error":{"message":"Rate limit exceeded"}}"#);
        assert_eq!(result, SseParsed::Error("Rate limit exceeded".to_string()));
    }

    #[test]
    fn attach_auth_rejects_control_chars_and_marks_sensitive() {
        let client = reqwest::Client::new();
        let err = attach_auth(
            client.get("https://api.openai.com/v1/models"),
            Some("bad\nkey"),
        )
        .unwrap_err();
        assert!(!err.contains("bad"));
        let req = attach_auth(
            client.get("https://api.openai.com/v1/models"),
            Some("sk-ok"),
        )
        .unwrap()
        .build()
        .unwrap();
        assert!(req.headers().get("authorization").unwrap().is_sensitive());
    }

    #[test]
    fn detects_reasoning_models_on_official_openai_only() {
        assert!(uses_max_completion_tokens(
            "https://api.openai.com/v1",
            "o4-mini"
        ));
        assert!(uses_max_completion_tokens(
            "https://api.openai.com/v1",
            "gpt-5-mini"
        ));
        assert!(!uses_max_completion_tokens(
            "https://api.openai.com/v1",
            "gpt-4o-mini"
        ));
        assert!(!uses_max_completion_tokens(
            "https://openrouter.ai/api/v1",
            "openai/o3-mini"
        ));
    }

    #[test]
    fn builds_chat_body_with_appropriate_token_limit_field() {
        let reasoning_req = AiCompleteRequest {
            base_url: "https://api.openai.com/v1".to_string(),
            model: "o4-mini".to_string(),
            prompt: "Hi".to_string(),
            system: Some("Sys".to_string()),
            max_tokens: 300,
            privacy_mode: false,
            provider_kind: "openai".to_string(),
            api_key: None,
        };
        let reasoning_body = build_chat_body(&reasoning_req, false);
        assert_eq!(reasoning_body["max_completion_tokens"], 300);
        assert!(reasoning_body.get("max_tokens").is_none());

        let deepseek_req = AiCompleteRequest {
            base_url: "https://api.deepseek.com/v1".to_string(),
            model: "deepseek-chat".to_string(),
            prompt: "Hi".to_string(),
            system: None,
            max_tokens: 300,
            privacy_mode: false,
            provider_kind: "openai".to_string(),
            api_key: None,
        };
        let deepseek_body = build_chat_body(&deepseek_req, true);
        assert_eq!(deepseek_body["max_tokens"], 300);
        assert!(deepseek_body.get("max_completion_tokens").is_none());
    }
}
