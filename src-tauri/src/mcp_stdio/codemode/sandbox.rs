//! QuickJS-NG sandbox for executing LLM-generated JavaScript in Code Mode.

use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rquickjs::function::{Async, Func};
use rquickjs::{async_with, AsyncContext, AsyncRuntime, CatchResultExt, Function};
use serde_json::{json, Value};

use super::budget::{CpuBudget, WaitGuard};
use super::dts::MethodSpec;
use super::prosemirror::{pm_to_markdown, pm_to_text};

const MAX_PM_INPUT_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SandboxMode {
    Query,
    Execute,
}

#[derive(Debug, Clone)]
pub struct SandboxLimits {
    pub max_memory_bytes: usize,
    pub max_stack_bytes: usize,
    pub max_cpu_ms: u64,
    pub max_wall_ms: u64,
    pub max_code_bytes: usize,
    pub max_calls: usize,
    pub max_writes: usize,
    pub max_output_bytes: usize,
    pub max_log_bytes: usize,
}

impl Default for SandboxLimits {
    fn default() -> Self {
        Self {
            max_memory_bytes: 64 * 1024 * 1024,
            max_stack_bytes: 512 * 1024,
            max_cpu_ms: 5_000,
            max_wall_ms: 180_000,
            max_code_bytes: 256 * 1024,
            max_calls: 50,
            max_writes: 20,
            max_output_bytes: 32 * 1024,
            max_log_bytes: 4 * 1024,
        }
    }
}

#[derive(Debug, Clone)]
pub struct RpcOutcome {
    pub ok: bool,
    pub value: Value,
    pub error_message: Option<String>,
    pub is_declined: bool,
}

pub type RpcInvoker = Arc<
    dyn Fn(String, Value, bool) -> Pin<Box<dyn Future<Output = RpcOutcome> + Send>> + Send + Sync,
>;

#[derive(Debug, Clone)]
pub struct SandboxOutput {
    pub is_error: bool,
    pub text: String,
}

#[derive(Default)]
struct SharedExecutionState {
    call_count: usize,
    write_count: usize,
    write_aborted: bool,
    log_bytes: usize,
    logs: Vec<String>,
    completed_writes: Vec<String>,
    finished: bool,
    script_ok: bool,
    script_output: String,
}

fn format_write_summary(tool_name: &str, args: &Value) -> String {
    let Some(obj) = args.as_object() else {
        return tool_name.to_string();
    };
    let mut parts = Vec::new();
    for key in ["noteId", "folderId", "itemId", "snapshotId", "mode"] {
        if let Some(val) = obj.get(key).and_then(Value::as_str) {
            if !val.is_empty() {
                parts.push(format!("{key}={val}"));
            }
        }
    }
    if parts.is_empty() {
        tool_name.to_string()
    } else {
        format!("{tool_name}({})", parts.join(", "))
    }
}

fn truncate_utf8(text: &str, max_bytes: usize) -> String {
    let original_bytes = text.len();
    if original_bytes <= max_bytes {
        return text.to_string();
    }
    let mut end = max_bytes.min(original_bytes);
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    let slice = &text[..end];
    format!(
        "{slice}\n...[Output truncated ({original_bytes} bytes -> {max_bytes} bytes). Filter, map, or summarize data in JS before returning.]"
    )
}

fn to_note_markdown_summary(raw_note: &Value) -> Value {
    let Some(obj) = raw_note.as_object() else {
        return json!({
            "id": "",
            "title": "",
            "icon": "",
            "folderId": Value::Null,
            "updatedAt": "",
            "format": "unknown",
            "markdown": raw_note.as_str().unwrap_or(""),
            "isNotebook": false,
        });
    };
    let format = obj
        .get("format")
        .and_then(Value::as_str)
        .unwrap_or("document");
    let is_notebook =
        format == "notebook" || obj.get("notebook").is_some_and(|value| !value.is_null());
    let markdown = if is_notebook {
        String::new()
    } else {
        obj.get("content").map(pm_to_markdown).unwrap_or_default()
    };
    json!({
        "id": obj.get("id").and_then(Value::as_str).unwrap_or(""),
        "title": obj.get("title").and_then(Value::as_str).unwrap_or(""),
        "icon": obj.get("icon").and_then(Value::as_str).unwrap_or(""),
        "folderId": obj.get("folderId").cloned().unwrap_or(Value::Null),
        "updatedAt": obj.get("updatedAt").and_then(Value::as_str).unwrap_or(""),
        "format": format,
        "markdown": markdown,
        "isNotebook": is_notebook,
    })
}

fn build_bootstrap_script(specs: &[MethodSpec], has_read_note: bool) -> String {
    let mut entries: Vec<String> = specs
        .iter()
        .map(|spec| {
            let method_lit = serde_json::to_string(&spec.method_name).unwrap_or_default();
            let tool_lit = serde_json::to_string(&spec.tool_name).unwrap_or_default();
            format!(
                "{method_lit}: async (args = {{}}) => {{\n\
                 const env = JSON.parse(await __call({tool_lit}, JSON.stringify(args ?? {{}})));\n\
                 if (!env.ok) throw new Error(env.error || \"Bridge call failed\");\n\
                 return env.value;\n\
                 }}"
            )
        })
        .collect();

    if has_read_note {
        entries.push(
            "readNoteMarkdown: async (noteId) => {\n\
             const env = JSON.parse(await __readNoteMarkdown(String(noteId ?? \"\")));\n\
             if (!env.ok) throw new Error(env.error || \"Bridge call failed\");\n\
             return env.value;\n\
             }"
            .to_string(),
        );
    }

    entries.push(
        "pmToMarkdown: (doc) => __pmToMarkdown(typeof doc === \"string\" ? doc : JSON.stringify(doc ?? null))"
            .to_string(),
    );
    entries.push(
        "pmToText: (doc) => __pmToText(typeof doc === \"string\" ? doc : JSON.stringify(doc ?? null))"
            .to_string(),
    );

    format!(
        "(() => {{\n\
         const __call = globalThis.__call;\n\
         const __pmToMarkdown = globalThis.__pmToMarkdown;\n\
         const __pmToText = globalThis.__pmToText;\n\
         const __readNoteMarkdown = globalThis.__readNoteMarkdown;\n\
         const __log = globalThis.__log;\n\
         delete globalThis.__call;\n\
         delete globalThis.__pmToMarkdown;\n\
         delete globalThis.__pmToText;\n\
         delete globalThis.__readNoteMarkdown;\n\
         delete globalThis.__log;\n\
         globalThis.nevo = Object.freeze({{\n  {}\n}});\n\
         const logFn = (level) => (...items) => {{\n\
           const line = items.map((item) => {{\n\
             if (typeof item === \"string\") return item;\n\
             try {{ return JSON.stringify(item); }} catch {{ return String(item); }}\n\
           }}).join(\" \");\n\
           __log(level, line);\n\
         }};\n\
         globalThis.console = Object.freeze({{\n\
           log: logFn(\"log\"),\n\
           info: logFn(\"info\"),\n\
           warn: logFn(\"warn\"),\n\
           error: logFn(\"error\")\n\
         }});\n\
         }})();",
        entries.join(",\n  ")
    )
}

fn format_error_text(
    state: &SharedExecutionState,
    message: &str,
    max_output_bytes: usize,
) -> String {
    let mut sections = vec![format!("Error: {message}")];
    if !state.completed_writes.is_empty() {
        let writes_json =
            serde_json::to_string(&state.completed_writes).unwrap_or_else(|_| "[]".to_string());
        sections.push(format!("Completed writes before error: {writes_json}"));
    }
    if !state.logs.is_empty() {
        sections.push(format!("Console output:\n{}", state.logs.join("\n")));
    }
    truncate_utf8(&sections.join("\n\n"), max_output_bytes)
}

fn envelope_err(message: &str) -> String {
    json!({ "ok": false, "error": message }).to_string()
}

pub async fn execute_in_sandbox(
    code: &str,
    mode: SandboxMode,
    specs: &[MethodSpec],
    limits: &SandboxLimits,
    invoker: RpcInvoker,
) -> SandboxOutput {
    if code.len() > limits.max_code_bytes {
        return SandboxOutput {
            is_error: true,
            text: format!(
                "Error: Script exceeds maximum size ({} bytes > {} bytes).",
                code.len(),
                limits.max_code_bytes
            ),
        };
    }

    let runtime = match AsyncRuntime::new() {
        Ok(rt) => rt,
        Err(error) => {
            return SandboxOutput {
                is_error: true,
                text: format!("Error: Could not initialize JS runtime: {error}"),
            };
        }
    };
    runtime.set_memory_limit(limits.max_memory_bytes).await;
    runtime.set_max_stack_size(limits.max_stack_bytes).await;

    let budget = Arc::new(CpuBudget::new(limits.max_cpu_ms));
    {
        let budget_for_handler = budget.clone();
        runtime
            .set_interrupt_handler(Some(Box::new(move || budget_for_handler.check_interrupt())))
            .await;
    }

    let ctx = match AsyncContext::full(&runtime).await {
        Ok(ctx) => ctx,
        Err(error) => {
            return SandboxOutput {
                is_error: true,
                text: format!("Error: Could not initialize JS context: {error}"),
            };
        }
    };

    let visible_specs: Vec<MethodSpec> = match mode {
        SandboxMode::Query => specs.iter().filter(|s| s.read_only).cloned().collect(),
        SandboxMode::Execute => specs.to_vec(),
    };
    let specs_by_tool: Arc<std::collections::HashMap<String, MethodSpec>> = Arc::new(
        specs
            .iter()
            .map(|s| (s.tool_name.clone(), s.clone()))
            .collect(),
    );
    let has_read_note = specs
        .iter()
        .any(|s| s.tool_name == "nevo_read_note" || s.method_name == "readNote");
    let read_note_bridge_method = specs
        .iter()
        .find(|s| s.tool_name == "nevo_read_note" || s.method_name == "readNote")
        .map(|s| s.bridge_method.clone());

    let state = Arc::new(Mutex::new(SharedExecutionState::default()));
    let write_lock = Arc::new(tokio::sync::Mutex::new(()));
    let max_calls = limits.max_calls;
    let max_writes = limits.max_writes;
    let max_log_bytes = limits.max_log_bytes;
    let max_output_bytes = limits.max_output_bytes;
    let max_cpu_ms = limits.max_cpu_ms;
    let max_wall_ms = limits.max_wall_ms;

    let bootstrap = build_bootstrap_script(&visible_specs, has_read_note);
    let code_lit = match serde_json::to_string(code) {
        Ok(lit) => lit,
        Err(err) => {
            return SandboxOutput {
                is_error: true,
                text: format!("Error: Failed to encode script: {err}"),
            };
        }
    };
    let wrapped_code = format!(
        "(() => {{\n\
         const __finish = globalThis.__finish;\n\
         delete globalThis.__finish;\n\
         const __stringify = JSON.stringify;\n\
         const __then = Promise.prototype.then;\n\
         const __AsyncFunction = Object.getPrototypeOf(async function () {{}}).constructor;\n\
         const __formatErr = (err) => err && typeof err === \"object\"\n\
           ? (err.message ? (err.stack ? err.message + \"\\n\" + err.stack : String(err.message)) : String(err))\n\
           : String(err);\n\
         let __fn;\n\
         try {{\n\
           __fn = new __AsyncFunction({code_lit});\n\
         }} catch (err) {{\n\
           __finish(false, __formatErr(err));\n\
           return;\n\
         }}\n\
         __then.call(\n\
           __fn(),\n\
           (value) => {{\n\
             let serialized;\n\
             try {{ serialized = __stringify(value); }} catch {{ serialized = String(value); }}\n\
             __finish(true, serialized === undefined ? \"null\" : serialized);\n\
           }},\n\
           (err) => {{\n\
             __finish(false, __formatErr(err));\n\
           }}\n\
         );\n\
         }})();"
    );

    let eval_error: Option<String> = {
        let state = state.clone();
        let budget = budget.clone();
        async_with!(ctx => |ctx| {
            let globals = ctx.globals();

        {
            let state = state.clone();
            let log_fn = Func::from(move |level: String, line: String| {
                let entry = if level == "log" {
                    line
                } else {
                    format!("[{level}] {line}")
                };
                let entry_bytes = entry.len() + 1;
                if let Ok(mut guard) = state.lock() {
                    if guard.log_bytes + entry_bytes <= max_log_bytes {
                        guard.log_bytes += entry_bytes;
                        guard.logs.push(entry);
                    }
                }
            });
            if let Err(err) = globals.set("__log", log_fn) {
                return Some(format!("Failed to bind __log: {err}"));
            }
        }

        {
            let pm_md = Func::from(|raw: String| -> String {
                if raw.len() > MAX_PM_INPUT_BYTES {
                    return String::new();
                }
                let val = Value::String(raw);
                pm_to_markdown(&val)
            });
            let pm_txt = Func::from(|raw: String| -> String {
                if raw.len() > MAX_PM_INPUT_BYTES {
                    return String::new();
                }
                let val = Value::String(raw);
                pm_to_text(&val)
            });
            if let Err(err) = globals.set("__pmToMarkdown", pm_md) {
                return Some(format!("Failed to bind __pmToMarkdown: {err}"));
            }
            if let Err(err) = globals.set("__pmToText", pm_txt) {
                return Some(format!("Failed to bind __pmToText: {err}"));
            }
        }

        {
            let state = state.clone();
            let finish_fn = Func::from(move |ok: bool, payload: String| {
                if let Ok(mut guard) = state.lock() {
                    guard.finished = true;
                    guard.script_ok = ok;
                    guard.script_output = payload;
                }
            });
            if let Err(err) = globals.set("__finish", finish_fn) {
                return Some(format!("Failed to bind __finish: {err}"));
            }
        }

        {
            let state = state.clone();
            let write_lock = write_lock.clone();
            let specs_by_tool = specs_by_tool.clone();
            let invoker = invoker.clone();
            let budget = budget.clone();
            let call_fn = match Function::new(
                ctx.clone(),
                Async(move |tool_name: String, args_json: String| {
                    let state = state.clone();
                    let write_lock = write_lock.clone();
                    let specs_by_tool = specs_by_tool.clone();
                    let invoker = invoker.clone();
                    let budget = budget.clone();
                    async move {
                        let Some(spec) = specs_by_tool.get(&tool_name).cloned() else {
                            return envelope_err(&format!("Unknown tool: {tool_name}"));
                        };
                        if mode == SandboxMode::Query && !spec.read_only {
                            return envelope_err(&format!(
                                "Write method {} is not allowed in nevo_query. Use nevo_execute.",
                                spec.method_name
                            ));
                        }

                        let parsed_args: Value = match serde_json::from_str(&args_json) {
                            Ok(Value::Object(map)) => Value::Object(map),
                            Ok(Value::Null) => json!({}),
                            Ok(_) => json!({}),
                            Err(_) => {
                                return envelope_err(&format!(
                                    "Invalid arguments JSON for {}",
                                    spec.method_name
                                ));
                            }
                        };

                        let _write_guard = if !spec.read_only {
                            Some(write_lock.lock().await)
                        } else {
                            None
                        };

                        {
                            let Ok(mut guard) = state.lock() else {
                                return envelope_err("Internal state lock poisoned");
                            };
                            if !spec.read_only && guard.write_aborted {
                                return envelope_err(
                                    "Write aborted because a previous write was declined by the user in Nevo.",
                                );
                            }
                            guard.call_count += 1;
                            if guard.call_count > max_calls {
                                return envelope_err(&format!(
                                    "Call limit exceeded ({max_calls} calls max per script)."
                                ));
                            }
                            if !spec.read_only {
                                guard.write_count += 1;
                                if guard.write_count > max_writes {
                                    return envelope_err(&format!(
                                        "Write limit exceeded ({max_writes} writes max per script)."
                                    ));
                                }
                            }
                        }

                        let outcome = {
                            let _wait = WaitGuard::new(budget);
                            invoker(
                                spec.bridge_method.clone(),
                                parsed_args.clone(),
                                !spec.read_only,
                            )
                            .await
                        };

                        if !outcome.ok {
                            if !spec.read_only && outcome.is_declined {
                                if let Ok(mut guard) = state.lock() {
                                    guard.write_aborted = true;
                                }
                            }
                            return envelope_err(
                                outcome
                                    .error_message
                                    .as_deref()
                                    .unwrap_or("Bridge call failed"),
                            );
                        }

                        if !spec.read_only {
                            if let Ok(mut guard) = state.lock() {
                                guard
                                    .completed_writes
                                    .push(format_write_summary(&spec.tool_name, &parsed_args));
                            }
                        }
                        json!({ "ok": true, "value": outcome.value }).to_string()
                    }
                }),
            ) {
                Ok(func) => func,
                Err(err) => return Some(format!("Failed to build __call: {err}")),
            };
            if let Err(err) = globals.set("__call", call_fn) {
                return Some(format!("Failed to bind __call: {err}"));
            }
        }

        {
            let state = state.clone();
            let invoker = invoker.clone();
            let budget = budget.clone();
            let read_method = read_note_bridge_method.clone();
            let read_md_fn = match Function::new(
                ctx.clone(),
                Async(move |note_id: String| {
                    let state = state.clone();
                    let invoker = invoker.clone();
                    let budget = budget.clone();
                    let read_method = read_method.clone();
                    async move {
                        let Some(bridge_method) = read_method else {
                            return envelope_err("nevo_read_note is not available");
                        };
                        let trimmed = note_id.trim().to_string();
                        if trimmed.is_empty() {
                            return envelope_err("readNoteMarkdown requires a non-empty noteId.");
                        }
                        {
                            let Ok(mut guard) = state.lock() else {
                                return envelope_err("Internal state lock poisoned");
                            };
                            guard.call_count += 1;
                            if guard.call_count > max_calls {
                                return envelope_err(&format!(
                                    "Call limit exceeded ({max_calls} calls max per script)."
                                ));
                            }
                        }
                        let outcome = {
                            let _wait = WaitGuard::new(budget);
                            invoker(bridge_method, json!({ "noteId": trimmed }), false).await
                        };
                        if !outcome.ok {
                            return envelope_err(
                                outcome
                                    .error_message
                                    .as_deref()
                                    .unwrap_or("Failed to read note"),
                            );
                        }
                        let summary = to_note_markdown_summary(&outcome.value);
                        json!({ "ok": true, "value": summary }).to_string()
                    }
                }),
            ) {
                Ok(func) => func,
                Err(err) => return Some(format!("Failed to build __readNoteMarkdown: {err}")),
            };
            if let Err(err) = globals.set("__readNoteMarkdown", read_md_fn) {
                return Some(format!("Failed to bind __readNoteMarkdown: {err}"));
            }
        }

        budget.start_js();
        let boot_res = ctx.eval::<(), _>(bootstrap.as_str()).catch(&ctx);
        budget.stop_js();
        if let Err(caught) = boot_res {
            return Some(format!("Sandbox initialization failed: {caught}"));
        }

        budget.start_js();
        let eval_res = ctx.eval::<(), _>(wrapped_code.as_str()).catch(&ctx);
        budget.stop_js();
        if let Err(caught) = eval_res {
            if budget.is_timed_out() {
                return Some(format!("Execution timed out after {max_cpu_ms}ms of JS CPU time."));
            }
            return Some(caught.to_string());
        }
        None
    })
    .await
    };

    let lock_err = || SandboxOutput {
        is_error: true,
        text: "Error: Internal execution state lock poisoned.".to_string(),
    };

    if let Some(err_msg) = eval_error {
        let Ok(guard) = state.lock() else {
            return lock_err();
        };
        return SandboxOutput {
            is_error: true,
            text: format_error_text(&guard, &err_msg, max_output_bytes),
        };
    }

    let already_finished = match state.lock() {
        Ok(guard) => guard.finished,
        Err(_) => return lock_err(),
    };

    if !already_finished {
        budget.start_js();
        let idle_res =
            tokio::time::timeout(Duration::from_millis(max_wall_ms), runtime.idle()).await;
        budget.stop_js();

        if idle_res.is_err() {
            let Ok(guard) = state.lock() else {
                return lock_err();
            };
            return SandboxOutput {
                is_error: true,
                text: format_error_text(
                    &guard,
                    &format!("Execution timed out after {max_wall_ms}ms wall time."),
                    max_output_bytes,
                ),
            };
        }

        if budget.is_timed_out() {
            let Ok(guard) = state.lock() else {
                return lock_err();
            };
            return SandboxOutput {
                is_error: true,
                text: format_error_text(
                    &guard,
                    &format!("Execution timed out after {max_cpu_ms}ms of JS CPU time."),
                    max_output_bytes,
                ),
            };
        }
    }

    let Ok(guard) = state.lock() else {
        return lock_err();
    };
    if !guard.finished {
        return SandboxOutput {
            is_error: true,
            text: format_error_text(
                &guard,
                "Script returned a promise that never settled.",
                max_output_bytes,
            ),
        };
    }
    if !guard.script_ok {
        return SandboxOutput {
            is_error: true,
            text: format_error_text(&guard, &guard.script_output, max_output_bytes),
        };
    }

    let final_text = if guard.logs.is_empty() {
        guard.script_output.clone()
    } else {
        format!(
            "{}\n\n[console]\n{}",
            guard.script_output,
            guard.logs.join("\n")
        )
    };
    SandboxOutput {
        is_error: false,
        text: truncate_utf8(&final_text, max_output_bytes),
    }
}

#[cfg(test)]
#[path = "sandbox_tests.rs"]
mod tests;
