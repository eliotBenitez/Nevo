mod anthropic;
mod gemini;
mod http;
mod ollama;
mod openai;

use serde::{Deserialize, Serialize};

use super::ai_credentials::resolve_access;

fn default_provider_kind() -> String {
    "ollama".to_string()
}

#[derive(Debug, Clone, Deserialize)]
pub struct AiCompleteRequest {
    #[serde(rename = "baseUrl")]
    pub base_url: String,
    pub model: String,
    pub prompt: String,
    pub system: Option<String>,
    #[serde(rename = "maxTokens")]
    pub max_tokens: u32,
    #[serde(rename = "privacyMode")]
    pub privacy_mode: bool,
    #[serde(rename = "providerKind", default = "default_provider_kind")]
    pub provider_kind: String,
    /// Filled in Rust from the secret store; never accepted from the webview.
    #[serde(skip)]
    pub api_key: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AiStreamEvent {
    Token { text: String },
    Done,
    Error { message: String },
}

/// Applies the Rust-resolved privacy mode and endpoint-bound key to a webview request.
async fn with_access(
    app: &tauri::AppHandle,
    mut req: AiCompleteRequest,
) -> Result<AiCompleteRequest, String> {
    let (privacy_mode, api_key) =
        resolve_access(app, &req.base_url, &req.provider_kind, req.privacy_mode).await?;
    req.privacy_mode = privacy_mode;
    req.api_key = api_key;
    Ok(req)
}

#[tauri::command]
pub async fn ai_list_models(
    app: tauri::AppHandle,
    base_url: String,
    provider_kind: String,
    // Required, not defaulted: a caller that omits it is rejected instead of bypassing privacy mode.
    privacy_mode: bool,
) -> Result<Vec<String>, String> {
    let (privacy_mode, api_key) =
        resolve_access(&app, &base_url, &provider_kind, privacy_mode).await?;
    // Same gate as completions: in privacy mode neither the listing nor the key leaves the machine.
    http::enforce_privacy_for(&base_url, privacy_mode)?;
    let client = http::build_ai_client(&base_url, privacy_mode)?;

    match provider_kind.as_str() {
        "openai" => openai::list_models(&client, &base_url, api_key.as_deref()).await,
        "anthropic" => anthropic::list_models(&client, &base_url, api_key.as_deref()).await,
        "gemini" => gemini::list_models(&client, &base_url, api_key.as_deref()).await,
        _ => ollama::list_models(&client, &base_url).await,
    }
}

#[tauri::command]
pub async fn ai_complete(app: tauri::AppHandle, req: AiCompleteRequest) -> Result<String, String> {
    let req = with_access(&app, req).await?;
    http::enforce_privacy(&req)?;

    let client = http::build_ai_client(&req.base_url, req.privacy_mode)?;

    match req.provider_kind.as_str() {
        "openai" => openai::complete(&client, &req).await,
        "anthropic" => anthropic::complete(&client, &req).await,
        "gemini" => gemini::complete(&client, &req).await,
        _ => ollama::complete(&client, &req).await,
    }
}

#[tauri::command]
pub async fn ai_complete_stream(
    app: tauri::AppHandle,
    req: AiCompleteRequest,
    on_event: tauri::ipc::Channel<AiStreamEvent>,
) -> Result<(), String> {
    let req = match with_access(&app, req).await {
        Ok(req) => req,
        Err(e) => {
            let _ = on_event.send(AiStreamEvent::Error { message: e.clone() });
            return Err(e);
        }
    };
    if let Err(e) = http::enforce_privacy(&req) {
        let _ = on_event.send(AiStreamEvent::Error { message: e.clone() });
        return Err(e);
    }

    let client = match http::build_ai_client(&req.base_url, req.privacy_mode) {
        Ok(client) => client,
        Err(e) => {
            let _ = on_event.send(AiStreamEvent::Error { message: e.clone() });
            return Err(e);
        }
    };

    match req.provider_kind.as_str() {
        "openai" => openai::complete_stream(&client, &req, &on_event).await,
        "anthropic" => anthropic::complete_stream(&client, &req, &on_event).await,
        "gemini" => gemini::complete_stream(&client, &req, &on_event).await,
        _ => ollama::complete_stream(&client, &req, &on_event).await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_provider_kind_is_ollama() {
        assert_eq!(default_provider_kind(), "ollama");
    }
}
