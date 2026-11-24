mod codemode;
mod endpoint;
mod prompts;
mod resources;
mod tools;

use std::sync::Arc;
use std::time::Duration;

use futures_util::StreamExt;
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, GetPromptRequestParams,
    GetPromptResponse, Implementation, ListPromptsResult, ListResourceTemplatesResult,
    ListResourcesResult, ListToolsResult, PaginatedRequestParams, ReadResourceRequestParams,
    ReadResourceResponse, ReadResourceResult, ResourceContents, ServerCapabilities, ServerConfig,
    Tool,
};
use rmcp::service::{RequestContext, RoleServer};
use rmcp::{ErrorData as McpError, ServerHandler, ServiceExt};
use serde_json::{json, Value};

use self::codemode::sandbox::{RpcInvoker, RpcOutcome, SandboxLimits};

const MAX_RESPONSE_BYTES: usize = 1024 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const WRITE_REQUEST_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, Clone)]
pub struct StdioConfig {
    pub code_mode: bool,
    pub limits: SandboxLimits,
}

impl Default for StdioConfig {
    fn default() -> Self {
        Self {
            code_mode: false,
            limits: SandboxLimits::default(),
        }
    }
}

fn parse_positive_usize(flag: &str, raw: &str) -> Result<usize, String> {
    let val: usize = raw
        .parse()
        .map_err(|_| format!("Invalid value for {flag}: {raw}"))?;
    if val == 0 {
        return Err(format!("{flag} must be greater than 0"));
    }
    Ok(val)
}

fn parse_positive_u64(flag: &str, raw: &str) -> Result<u64, String> {
    let val: u64 = raw
        .parse()
        .map_err(|_| format!("Invalid value for {flag}: {raw}"))?;
    if val == 0 {
        return Err(format!("{flag} must be greater than 0"));
    }
    Ok(val)
}

impl StdioConfig {
    pub fn parse(args: &[String]) -> Result<Self, String> {
        let mut config = Self::default();
        for arg in args {
            if arg == "--code-mode" {
                config.code_mode = true;
                continue;
            }
            let Some((flag, value)) = arg.split_once('=') else {
                return Err(format!("Unknown MCP server option: {arg}"));
            };
            match flag {
                "--max-calls" => config.limits.max_calls = parse_positive_usize(flag, value)?,
                "--max-writes" => config.limits.max_writes = parse_positive_usize(flag, value)?,
                "--max-cpu-ms" => config.limits.max_cpu_ms = parse_positive_u64(flag, value)?,
                "--max-memory-mb" => {
                    let mb = parse_positive_usize(flag, value)?;
                    config.limits.max_memory_bytes = mb
                        .checked_mul(1024 * 1024)
                        .ok_or_else(|| format!("{flag} is too large"))?;
                }
                "--max-output-bytes" => {
                    config.limits.max_output_bytes = parse_positive_usize(flag, value)?;
                }
                _ => return Err(format!("Unknown MCP server option: {flag}")),
            }
        }
        Ok(config)
    }
}

struct NevoStdioServer {
    config: StdioConfig,
    definitions: Vec<tools::ToolDefinition>,
    advertised: Vec<Tool>,
}

impl NevoStdioServer {
    fn new(config: StdioConfig) -> Result<Self, String> {
        let definitions = tools::catalog().map_err(|error| error.to_string())?;
        let advertised = if config.code_mode {
            codemode::code_mode_tools(&definitions)
        } else {
            tools::as_mcp_tools().map_err(|error| error.to_string())?
        };
        Ok(Self {
            config,
            definitions,
            advertised,
        })
    }
}

impl ServerHandler for NevoStdioServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(
            ServerCapabilities::builder()
                .enable_tools()
                .enable_resources()
                .enable_prompts()
                .build(),
        )
        .with_server_info(Implementation::new("nevo", env!("CARGO_PKG_VERSION")))
    }

    fn get_tool(&self, name: &str) -> Option<Tool> {
        self.advertised
            .iter()
            .find(|tool| tool.name == name)
            .cloned()
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, McpError> {
        Ok(ListToolsResult::with_all_items(self.advertised.clone()))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, McpError> {
        if self.config.code_mode {
            let args = request.arguments.unwrap_or_default();
            let code = args.get("code").and_then(Value::as_str).unwrap_or("");
            let invoker: RpcInvoker = Arc::new(|method, params, is_write| {
                Box::pin(async move {
                    let timeout = if is_write {
                        WRITE_REQUEST_TIMEOUT
                    } else {
                        REQUEST_TIMEOUT
                    };
                    match forward_raw_with_timeout(&method, params, timeout).await {
                        Ok((status, body)) => parse_bridge_outcome(status, &body),
                        Err(message) => RpcOutcome {
                            ok: false,
                            value: Value::Null,
                            error_message: Some(message),
                            is_declined: false,
                        },
                    }
                })
            });
            let result = codemode::execute(
                &request.name,
                code,
                &self.definitions,
                &self.config.limits,
                invoker,
            )
            .await;
            return Ok(result.into());
        }

        let Some(definition) = self
            .definitions
            .iter()
            .find(|tool| tool.name == request.name)
        else {
            return Err(McpError::invalid_params("Unknown Nevo tool", None));
        };
        let params = if definition.name == "nevo_workspace_info" {
            json!({})
        } else {
            Value::Object(request.arguments.unwrap_or_default())
        };
        let result = match forward(&definition.method, params).await {
            Ok(result) => result,
            Err(message) => tool_error(message),
        };
        Ok(result.into())
    }

    async fn list_resources(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListResourcesResult, McpError> {
        Ok(ListResourcesResult::with_all_items(resources::listed()))
    }

    async fn list_resource_templates(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListResourceTemplatesResult, McpError> {
        Ok(ListResourceTemplatesResult::with_all_items(
            resources::templates(),
        ))
    }

    async fn read_resource(
        &self,
        request: ReadResourceRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<ReadResourceResponse, McpError> {
        let Some((method, params)) = resources::resolve(&request.uri) else {
            return Err(McpError::resource_not_found("Unknown Nevo resource", None));
        };
        let (status, body) = forward_raw(method, params)
            .await
            .map_err(|message| McpError::internal_error(message, None))?;
        let value = bridge_value(status, &body)
            .map_err(|message| McpError::resource_not_found(message, None))?;
        let text = serde_json::to_string(&value).unwrap_or_else(|_| "null".to_string());
        Ok(ReadResourceResult::new(vec![
            ResourceContents::text(text, request.uri).with_mime_type("application/json")
        ])
        .into())
    }

    async fn list_prompts(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListPromptsResult, McpError> {
        Ok(ListPromptsResult::with_all_items(prompts::listed()))
    }

    async fn get_prompt(
        &self,
        request: GetPromptRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<GetPromptResponse, McpError> {
        prompts::render(&request.name, request.arguments.as_ref())
            .map(Into::into)
            .map_err(|message| McpError::invalid_params(message, None))
    }
}

fn tool_error(message: impl Into<String>) -> CallToolResult {
    CallToolResult::error(vec![ContentBlock::text(message.into())])
}

/// Unwraps the bridge envelope into its result, or a caller-facing error.
fn bridge_value(status: u16, raw: &[u8]) -> Result<Value, String> {
    let Ok(mut envelope) = serde_json::from_slice::<Value>(raw) else {
        return Err("Nevo returned an invalid bridge response".to_string());
    };
    if status >= 400 || envelope["ok"] != true {
        let code = envelope["error"]["code"].as_str().unwrap_or("bridge_error");
        let message = envelope["error"]["message"]
            .as_str()
            .unwrap_or("Nevo rejected this request");
        return Err(format!("{message} ({code})"));
    }
    Ok(envelope["result"].take())
}

fn parse_bridge_outcome(status: u16, raw: &[u8]) -> RpcOutcome {
    let Ok(mut envelope) = serde_json::from_slice::<Value>(raw) else {
        return RpcOutcome {
            ok: false,
            value: Value::Null,
            error_message: Some("Nevo returned an invalid bridge response".to_string()),
            is_declined: false,
        };
    };
    if status >= 400 || envelope["ok"] != true {
        let code = envelope["error"]["code"].as_str().unwrap_or("bridge_error");
        let message = envelope["error"]["message"]
            .as_str()
            .unwrap_or("Nevo rejected this request");
        return RpcOutcome {
            ok: false,
            value: Value::Null,
            error_message: Some(format!("{message} ({code})")),
            is_declined: code == "declined",
        };
    }
    RpcOutcome {
        ok: true,
        value: envelope["result"].take(),
        error_message: None,
        is_declined: false,
    }
}

fn bridge_to_result(status: u16, raw: &[u8]) -> CallToolResult {
    match bridge_value(status, raw) {
        Ok(result) => {
            let compact = serde_json::to_string(&result).unwrap_or_else(|_| "null".to_string());
            CallToolResult::success(vec![ContentBlock::text(compact)])
        }
        Err(message) => tool_error(message),
    }
}

async fn forward(method: &str, params: Value) -> Result<CallToolResult, String> {
    let (status, body) = forward_raw(method, params).await?;
    Ok(bridge_to_result(status, &body))
}

async fn forward_raw(method: &str, params: Value) -> Result<(u16, Vec<u8>), String> {
    forward_raw_with_timeout(method, params, REQUEST_TIMEOUT).await
}

async fn forward_raw_with_timeout(
    method: &str,
    params: Value,
    timeout: Duration,
) -> Result<(u16, Vec<u8>), String> {
    let endpoint = tokio::task::spawn_blocking(endpoint::read)
        .await
        .map_err(|_| "Could not read the Nevo MCP endpoint".to_string())??;
    let payload = serde_json::to_vec(&json!({ "method": method, "params": params }))
        .map_err(|_| "Could not encode the MCP request".to_string())?;
    if payload.len() > MAX_RESPONSE_BYTES {
        return Err("MCP request is too large".to_string());
    }
    let client = reqwest::Client::builder()
        .timeout(timeout)
        .build()
        .map_err(|_| "Could not initialize the MCP bridge client".to_string())?;
    let response = client
        .post(format!("http://127.0.0.1:{}/rpc", endpoint.port))
        .header("Authorization", format!("Bearer {}", endpoint.token))
        .header("Content-Type", "application/json")
        .body(payload)
        .send()
        .await
        .map_err(|_| "Could not reach Nevo's MCP bridge".to_string())?;
    let status = response.status().as_u16();
    let mut body = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| "Could not read Nevo's MCP response".to_string())?;
        if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("Nevo's MCP response is too large".to_string());
        }
        body.extend_from_slice(&chunk);
    }
    Ok((status, body))
}

pub fn run(config: StdioConfig) -> Result<(), String> {
    let server = NevoStdioServer::new(config)?;
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|error| error.to_string())?;
    runtime.block_on(async move {
        let running = server
            .serve(rmcp::transport::stdio())
            .await
            .map_err(|error| error.to_string())?;
        running.waiting().await.map_err(|error| error.to_string())?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::tools;

    #[test]
    fn exposes_the_shared_catalog() {
        let tools = tools::catalog().expect("tool catalog");
        assert_eq!(tools.len(), 20);
        assert_eq!(tools[0].name, "nevo_workspace_info");
        assert_eq!(tools[5].method, "notes.editorSnapshot");
        assert_eq!(tools[5].access, "read");
    }

    #[test]
    fn endpoint_override_is_used_without_exposing_the_token() {
        use std::collections::HashMap;

        // The override must be absolute on the host OS, so derive it from temp_dir.
        let endpoint = std::env::temp_dir().join("custom-endpoint.json");
        let home = std::env::temp_dir().join("home-tester");
        let env = HashMap::from([
            ("HOME".to_string(), home.to_string_lossy().into_owned()),
            (
                "NEVO_MCP_ENDPOINT".to_string(),
                endpoint.to_string_lossy().into_owned(),
            ),
        ]);
        assert_eq!(
            super::endpoint::path_for(&env, "linux").expect("endpoint path"),
            endpoint
        );
        let error =
            super::endpoint::parse(r#"{"port":0,"token":"top-secret"}"#).expect_err("invalid port");
        assert!(!error.contains("top-secret"));
    }

    #[test]
    fn exported_tools_keep_the_catalog_schemas() {
        let tools = tools::as_mcp_tools().expect("MCP tools");
        assert_eq!(tools.len(), 20);
        let edit = tools
            .iter()
            .find(|tool| tool.name == "nevo_apply_edit")
            .expect("edit tool");
        assert_eq!(
            edit.input_schema["required"],
            serde_json::json!(["noteId", "revision", "operations"])
        );
    }

    #[test]
    fn bridge_refusal_becomes_a_caller_visible_tool_error() {
        let result = super::bridge_to_result(
            403,
            br#"{"ok":false,"error":{"code":"read_only","message":"Bridge is read-only"}}"#,
        );
        assert_eq!(result.is_error, Some(true));
        let raw = serde_json::to_string(&result).expect("serialize tool result");
        assert!(raw.contains("read_only"));
        assert!(raw.contains("Bridge is read-only"));
    }
}
