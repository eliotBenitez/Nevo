//! Built-in QuickJS-NG Code Mode for `nevo --mcp-server --code-mode`.

mod budget;
pub mod dts;
pub mod prosemirror;
pub mod sandbox;

use rmcp::model::{CallToolResult, ContentBlock, Tool, ToolAnnotations};
use serde_json::{json, Map, Value};

use self::dts::{build_method_specs, build_tool_description};
use self::sandbox::{execute_in_sandbox, RpcInvoker, SandboxLimits, SandboxMode};
use crate::mcp_stdio::tools::ToolDefinition;

fn code_input_schema() -> Map<String, Value> {
    let schema = json!({
        "type": "object",
        "properties": {
            "code": {
                "type": "string",
                "minLength": 1,
                "description": "Async JavaScript body executed in QuickJS against the `nevo` object. Use `return` for the final value."
            }
        },
        "required": ["code"],
        "additionalProperties": false
    });
    schema.as_object().cloned().unwrap_or_default()
}

pub fn code_mode_tools(definitions: &[ToolDefinition]) -> Vec<Tool> {
    let specs = build_method_specs(definitions);
    let schema = code_input_schema();

    let query_tool = Tool::new(
        "nevo_query",
        build_tool_description(SandboxMode::Query, &specs),
        schema.clone(),
    )
    .with_title("Query Nevo via Code Mode")
    .with_annotations(
        ToolAnnotations::new()
            .read_only(true)
            .destructive(false)
            .idempotent(true),
    );

    let execute_tool = Tool::new(
        "nevo_execute",
        build_tool_description(SandboxMode::Execute, &specs),
        schema,
    )
    .with_title("Execute Nevo mutations via Code Mode")
    .with_annotations(ToolAnnotations::new().read_only(false).destructive(true));

    vec![query_tool, execute_tool]
}

pub async fn execute(
    tool_name: &str,
    code: &str,
    definitions: &[ToolDefinition],
    limits: &SandboxLimits,
    invoker: RpcInvoker,
) -> CallToolResult {
    let mode = match tool_name {
        "nevo_query" => SandboxMode::Query,
        "nevo_execute" => SandboxMode::Execute,
        _ => {
            return CallToolResult::error(vec![ContentBlock::text(format!(
                "Unknown Nevo Code Mode tool: {tool_name}"
            ))]);
        }
    };

    if code.trim().is_empty() {
        return CallToolResult::error(vec![ContentBlock::text(
            "Missing non-empty \"code\" string argument.",
        )]);
    }

    let specs = build_method_specs(definitions);
    let output = execute_in_sandbox(code, mode, &specs, limits, invoker).await;
    if output.is_error {
        CallToolResult::error(vec![ContentBlock::text(output.text)])
    } else {
        CallToolResult::success(vec![ContentBlock::text(output.text)])
    }
}
