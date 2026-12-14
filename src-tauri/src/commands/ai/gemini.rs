use serde::Deserialize;

use super::http::{
    attach_sensitive_header, drive_stream, endpoint_url, extract_error_message,
    response_bytes_limited, StreamChunk,
};
use super::{AiCompleteRequest, AiStreamEvent};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GeminiModel {
    name: String,
    supported_generation_methods: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct GeminiModelsResponse {
    models: Vec<GeminiModel>,
}

#[derive(Deserialize)]
struct GeminiPart {
    text: Option<String>,
    thought: Option<bool>,
}

#[derive(Deserialize)]
struct GeminiContent {
    parts: Option<Vec<GeminiPart>>,
}

#[derive(Deserialize)]
struct GeminiCandidate {
    content: Option<GeminiContent>,
}

#[derive(Deserialize)]
struct GeminiGenerateResponse {
    candidates: Option<Vec<GeminiCandidate>>,
}

fn attach_auth(
    builder: reqwest::RequestBuilder,
    api_key: Option<&str>,
) -> Result<reqwest::RequestBuilder, String> {
    // Always use the header rather than ?key= so URLs and error messages never carry the secret.
    if let Some(key) = api_key.filter(|k| !k.is_empty()) {
        attach_sensitive_header(builder, "x-goog-api-key", key)
    } else {
        Ok(builder)
    }
}

pub(super) fn normalize_gemini_model_id(raw: &str) -> Result<&str, String> {
    let trimmed = raw.trim();
    let id = trimmed.strip_prefix("models/").unwrap_or(trimmed);
    if id.is_empty()
        || id.contains('/')
        || id.contains('?')
        || id.contains('#')
        || id.chars().any(char::is_whitespace)
    {
        return Err("Invalid Gemini model identifier".to_string());
    }
    Ok(id)
}

fn filter_gemini_models(models: Vec<GeminiModel>) -> Vec<String> {
    models
        .into_iter()
        .filter(|model| {
            model
                .supported_generation_methods
                .as_ref()
                .is_none_or(|methods| methods.iter().any(|m| m == "generateContent"))
        })
        .map(|model| {
            model
                .name
                .strip_prefix("models/")
                .unwrap_or(&model.name)
                .to_string()
        })
        .collect()
}

fn build_gemini_body(req: &AiCompleteRequest) -> serde_json::Value {
    let mut body = serde_json::json!({
        "contents": [{
            "role": "user",
            "parts": [{ "text": req.prompt }]
        }],
        "generationConfig": {
            "maxOutputTokens": req.max_tokens
        }
    });
    if let Some(system) = req.system.as_deref().filter(|s| !s.trim().is_empty()) {
        body["systemInstruction"] = serde_json::json!({
            "parts": [{ "text": system }]
        });
    }
    body
}

fn extract_gemini_text(response: GeminiGenerateResponse) -> Option<String> {
    let parts = response.candidates?.into_iter().next()?.content?.parts?;
    let joined: String = parts
        .into_iter()
        .filter(|part| part.thought != Some(true))
        .filter_map(|part| part.text)
        .collect();
    if joined.is_empty() {
        None
    } else {
        Some(joined)
    }
}

pub(super) fn parse_gemini_sse_line(line: &str) -> StreamChunk {
    let line = line.trim();
    if line.is_empty() || !line.starts_with("data:") {
        return StreamChunk::Ignore;
    }
    let payload = line["data:".len()..].trim();
    if payload == "[DONE]" {
        return StreamChunk::Done;
    }
    let response: GeminiGenerateResponse = match serde_json::from_str(payload) {
        Ok(r) => r,
        Err(_) => {
            if let Some(msg) = extract_error_message(payload.as_bytes()) {
                return StreamChunk::Error(msg);
            }
            return StreamChunk::Ignore;
        }
    };
    match extract_gemini_text(response) {
        Some(text) => StreamChunk::Token(text),
        None => {
            if let Some(msg) = extract_error_message(payload.as_bytes()) {
                StreamChunk::Error(msg)
            } else {
                StreamChunk::Ignore
            }
        }
    }
}

pub(super) async fn list_models(
    client: &reqwest::Client,
    base_url: &str,
    api_key: Option<&str>,
) -> Result<Vec<String>, String> {
    let url = endpoint_url(base_url, "models?pageSize=100")?;
    let request_builder = attach_auth(client.get(url), api_key)?;
    let resp = request_builder.send().await.map_err(|e| e.to_string())?;
    let bytes = response_bytes_limited(resp).await?;
    let body: GeminiModelsResponse = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    Ok(filter_gemini_models(body.models))
}

pub(super) async fn complete(
    client: &reqwest::Client,
    req: &AiCompleteRequest,
) -> Result<String, String> {
    let model_id = normalize_gemini_model_id(&req.model)?;
    let url = endpoint_url(
        &req.base_url,
        &format!("models/{}:generateContent", model_id),
    )?;
    let body = build_gemini_body(req);
    let request_builder = attach_auth(client.post(url).json(&body), req.api_key.as_deref())?;

    let resp = request_builder.send().await.map_err(|e| e.to_string())?;
    let bytes = response_bytes_limited(resp).await?;
    let parsed: GeminiGenerateResponse =
        serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;

    extract_gemini_text(parsed).ok_or_else(|| "empty response from Gemini endpoint".to_string())
}

pub(super) async fn complete_stream(
    client: &reqwest::Client,
    req: &AiCompleteRequest,
    on_event: &tauri::ipc::Channel<AiStreamEvent>,
) -> Result<(), String> {
    let model_id = normalize_gemini_model_id(&req.model)?;
    let url = endpoint_url(
        &req.base_url,
        &format!("models/{}:streamGenerateContent?alt=sse", model_id),
    )?;
    let body = build_gemini_body(req);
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

    drive_stream(resp, on_event, parse_gemini_sse_line).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_and_validates_model_id() {
        assert_eq!(
            normalize_gemini_model_id("models/gemini-2.5-flash").unwrap(),
            "gemini-2.5-flash"
        );
        assert_eq!(
            normalize_gemini_model_id("  gemini-2.5-pro  ").unwrap(),
            "gemini-2.5-pro"
        );
        assert!(normalize_gemini_model_id("").is_err());
        assert!(normalize_gemini_model_id("gemini/../../secret").is_err());
        assert!(normalize_gemini_model_id("gemini?key=1").is_err());
    }

    #[test]
    fn filters_to_generate_content_models_and_strips_prefix() {
        let models = vec![
            GeminiModel {
                name: "models/gemini-2.5-flash".to_string(),
                supported_generation_methods: Some(vec!["generateContent".to_string()]),
            },
            GeminiModel {
                name: "models/text-embedding-004".to_string(),
                supported_generation_methods: Some(vec!["embedContent".to_string()]),
            },
        ];
        assert_eq!(
            filter_gemini_models(models),
            vec!["gemini-2.5-flash".to_string()]
        );
    }

    #[test]
    fn extracts_non_thought_text_from_response_and_sse() {
        let sse = r#"data: {"candidates":[{"content":{"parts":[{"text":"think","thought":true},{"text":"Hello "},{"text":"Gemini"}]}}]}"#;
        assert_eq!(
            parse_gemini_sse_line(sse),
            StreamChunk::Token("Hello Gemini".to_string())
        );
    }

    #[test]
    fn parses_midstream_gemini_sse_error() {
        let sse = r#"data: {"error":{"code":429,"message":"Quota exceeded"}}"#;
        assert_eq!(
            parse_gemini_sse_line(sse),
            StreamChunk::Error("Quota exceeded".to_string())
        );
    }

    #[test]
    fn attach_auth_rejects_control_chars() {
        let client = reqwest::Client::new();
        assert!(attach_auth(
            client.get("https://generativelanguage.googleapis.com/v1beta/models"),
            Some("bad\rkey")
        )
        .is_err());
    }

    #[test]
    fn builds_gemini_body_with_system_instruction_and_max_tokens() {
        let req = AiCompleteRequest {
            base_url: "https://generativelanguage.googleapis.com/v1beta".to_string(),
            model: "gemini-2.5-flash".to_string(),
            prompt: "Hello".to_string(),
            system: Some("Sys".to_string()),
            max_tokens: 256,
            privacy_mode: false,
            provider_kind: "gemini".to_string(),
            api_key: None,
        };
        let body = build_gemini_body(&req);
        assert_eq!(body["contents"][0]["parts"][0]["text"], "Hello");
        assert_eq!(body["generationConfig"]["maxOutputTokens"], 256);
        assert_eq!(body["systemInstruction"]["parts"][0]["text"], "Sys");
    }
}
