use serde::Deserialize;

use super::http::{drive_stream, endpoint_url, response_bytes_limited, StreamChunk};
use super::{AiCompleteRequest, AiStreamEvent};

#[derive(Deserialize)]
struct OllamaGenChunk {
    response: Option<String>,
    done: Option<bool>,
}

#[derive(Deserialize)]
struct OllamaModel {
    name: String,
}

#[derive(Deserialize)]
struct OllamaTagsResponse {
    models: Vec<OllamaModel>,
}

#[derive(Deserialize)]
struct OllamaCompleteResponse {
    response: String,
}

/// Parse one NDJSON line from the Ollama /api/generate stream.
/// Returns Some((response_text, done)) on success, None for blank/garbage lines.
pub(super) fn parse_ollama_line(line: &str) -> Option<(String, bool)> {
    let line = line.trim();
    if line.is_empty() {
        return None;
    }
    let chunk: OllamaGenChunk = serde_json::from_str(line).ok()?;
    let text = chunk.response.unwrap_or_default();
    let done = chunk.done.unwrap_or(false);
    Some((text, done))
}

pub(super) async fn list_models(
    client: &reqwest::Client,
    base_url: &str,
) -> Result<Vec<String>, String> {
    let url = endpoint_url(base_url, "api/tags")?;
    let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
    let bytes = response_bytes_limited(resp).await?;
    let body: OllamaTagsResponse = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    Ok(body.models.into_iter().map(|m| m.name).collect())
}

fn build_generate_body(req: &AiCompleteRequest, stream: bool) -> serde_json::Value {
    let mut body = serde_json::json!({
        "model": req.model,
        "prompt": req.prompt,
        "stream": stream,
        "options": { "num_predict": req.max_tokens }
    });
    if let Some(system) = &req.system {
        body["system"] = serde_json::Value::String(system.clone());
    }
    body
}

pub(super) async fn complete(
    client: &reqwest::Client,
    req: &AiCompleteRequest,
) -> Result<String, String> {
    let url = endpoint_url(&req.base_url, "api/generate")?;
    let body = build_generate_body(req, false);

    let resp = client
        .post(url)
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let bytes = response_bytes_limited(resp).await?;
    let parsed: OllamaCompleteResponse =
        serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    Ok(parsed.response)
}

pub(super) async fn complete_stream(
    client: &reqwest::Client,
    req: &AiCompleteRequest,
    on_event: &tauri::ipc::Channel<AiStreamEvent>,
) -> Result<(), String> {
    let url = endpoint_url(&req.base_url, "api/generate")?;
    let body = build_generate_body(req, true);

    let resp = match client.post(url).json(&body).send().await {
        Ok(r) => r,
        Err(e) => {
            let msg = e.to_string();
            let _ = on_event.send(AiStreamEvent::Error {
                message: msg.clone(),
            });
            return Err(msg);
        }
    };

    drive_stream(resp, on_event, |line| match parse_ollama_line(line) {
        Some((text, true)) => {
            if text.is_empty() {
                StreamChunk::Done
            } else {
                StreamChunk::TokenAndDone(text)
            }
        }
        Some((text, false)) => StreamChunk::Token(text),
        None => StreamChunk::Ignore,
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_token_line() {
        let result = parse_ollama_line(r#"{"response":"Hello","done":false}"#);
        assert_eq!(result, Some(("Hello".to_string(), false)));
    }

    #[test]
    fn parse_final_line() {
        let result = parse_ollama_line(r#"{"response":"","done":true}"#);
        assert_eq!(result, Some(("".to_string(), true)));
    }

    #[test]
    fn parse_blank_line() {
        assert_eq!(parse_ollama_line(""), None);
        assert_eq!(parse_ollama_line("   "), None);
    }

    #[test]
    fn parse_garbage_line() {
        assert_eq!(parse_ollama_line("not json at all"), None);
    }
}
