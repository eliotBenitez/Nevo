use std::time::Duration;

use serde_json::json;

use super::*;
use crate::mcp_stdio::codemode::dts::build_method_specs;
use crate::mcp_stdio::tools;

fn mock_specs() -> Vec<MethodSpec> {
    build_method_specs(&tools::catalog().expect("catalog"))
}

fn noop_invoker() -> RpcInvoker {
    Arc::new(|_, _, _| {
        Box::pin(async {
            RpcOutcome {
                ok: true,
                value: Value::Null,
                error_message: None,
                is_declined: false,
            }
        })
    })
}

#[tokio::test]
async fn aggregates_notes_via_read_note_markdown_and_captures_console() {
    let specs = mock_specs();
    let invoker: RpcInvoker = Arc::new(|method, params, _| {
        Box::pin(async move {
            match method.as_str() {
                "notes.list" => RpcOutcome {
                    ok: true,
                    value: json!({
                        "notes": [
                            { "id": "n1", "title": "Tasks" },
                            { "id": "n2", "title": "Sketch" }
                        ]
                    }),
                    error_message: None,
                    is_declined: false,
                },
                "notes.read" => {
                    let id = params["noteId"].as_str().unwrap_or("");
                    if id == "n1" {
                        RpcOutcome {
                            ok: true,
                            value: json!({
                                "id": "n1",
                                "title": "Tasks",
                                "icon": "",
                                "folderId": null,
                                "updatedAt": "2026-11-23",
                                "format": "document",
                                "content": {
                                    "type": "doc",
                                    "content": [{
                                        "type": "checklist_item",
                                        "attrs": { "checked": false },
                                        "content": [{ "type": "text", "text": "Ship built-in Code Mode" }]
                                    }]
                                }
                            }),
                            error_message: None,
                            is_declined: false,
                        }
                    } else {
                        RpcOutcome {
                            ok: true,
                            value: json!({
                                "id": "n2",
                                "title": "Sketch",
                                "icon": "",
                                "folderId": null,
                                "updatedAt": "2026-11-23",
                                "format": "notebook",
                                "notebook": { "version": 1, "pages": [{ "objects": [1, 2, 3] }] },
                                "content": { "type": "doc", "content": [] }
                            }),
                            error_message: None,
                            is_declined: false,
                        }
                    }
                }
                _ => RpcOutcome {
                    ok: false,
                    value: Value::Null,
                    error_message: Some("unexpected".to_string()),
                    is_declined: false,
                },
            }
        })
    });

    let out = execute_in_sandbox(
        r#"
        const { notes } = await nevo.listNotes({ limit: 10 });
        const out = [];
        for (const n of notes) {
            const md = await nevo.readNoteMarkdown(n.id);
            console.log("scanned", n.id, md.isNotebook);
            if (!md.isNotebook && md.markdown.includes("- [ ]")) {
                out.push({ id: md.id, markdown: md.markdown });
            }
        }
        return out;
        "#,
        SandboxMode::Query,
        &specs,
        &SandboxLimits::default(),
        invoker,
    )
    .await;

    assert!(!out.is_error, "{}", out.text);
    assert!(
        out.text.contains("- [ ] Ship built-in Code Mode"),
        "{}",
        out.text
    );
    assert!(!out.text.contains("\"pages\""), "{}", out.text);
    assert!(
        out.text
            .contains("[console]\nscanned n1 false\nscanned n2 true"),
        "{}",
        out.text
    );
}

#[tokio::test]
async fn isolates_host_globals_and_handles_empty_specs() {
    let specs = mock_specs();
    let out = execute_in_sandbox(
        r#"
        return {
            hasCall: typeof globalThis.__call !== "undefined",
            hasFinish: typeof globalThis.__finish !== "undefined",
            hasProcess: typeof process !== "undefined",
            hasRequire: typeof require !== "undefined",
            hasFetch: typeof fetch !== "undefined",
        };
        "#,
        SandboxMode::Query,
        &specs,
        &SandboxLimits::default(),
        noop_invoker(),
    )
    .await;
    assert!(!out.is_error, "{}", out.text);
    assert_eq!(
        serde_json::from_str::<Value>(&out.text).expect("json"),
        json!({
            "hasCall": false,
            "hasFinish": false,
            "hasProcess": false,
            "hasRequire": false,
            "hasFetch": false,
        })
    );

    let empty_out = execute_in_sandbox(
        r#"return nevo.pmToText({ type: "paragraph", content: [{ type: "text", text: "ok" }] });"#,
        SandboxMode::Query,
        &[],
        &SandboxLimits::default(),
        noop_invoker(),
    )
    .await;
    assert!(!empty_out.is_error, "{}", empty_out.text);
    assert_eq!(empty_out.text, "\"ok\"");
}

#[tokio::test]
async fn interrupts_infinite_loops_without_timing_out_slow_rpc() {
    let specs = mock_specs();
    let limits = SandboxLimits {
        max_cpu_ms: 120,
        ..Default::default()
    };

    let loop_out = execute_in_sandbox(
        "while (true) {}",
        SandboxMode::Query,
        &specs,
        &limits,
        noop_invoker(),
    )
    .await;
    assert!(loop_out.is_error, "{}", loop_out.text);
    assert!(loop_out.text.contains("timed out"), "{}", loop_out.text);

    let slow_invoker: RpcInvoker = Arc::new(|_, _, _| {
        Box::pin(async {
            tokio::time::sleep(Duration::from_millis(250)).await;
            RpcOutcome {
                ok: true,
                value: json!({ "notes": [] }),
                error_message: None,
                is_declined: false,
            }
        })
    });
    let slow_out = execute_in_sandbox(
        "return await nevo.listNotes();",
        SandboxMode::Query,
        &specs,
        &limits,
        slow_invoker,
    )
    .await;
    assert!(!slow_out.is_error, "{}", slow_out.text);
    assert_eq!(slow_out.text, "{\"notes\":[]}");
}

#[tokio::test]
async fn enforces_memory_limit_without_crashing() {
    let specs = mock_specs();
    let limits = SandboxLimits {
        max_memory_bytes: 1024 * 1024,
        ..Default::default()
    };
    let out = execute_in_sandbox(
        r#"
        const arr = [];
        for (let i = 0; i < 100000; i++) {
            arr.push({ i, s: "abc" + i });
        }
        return arr.length;
        "#,
        SandboxMode::Query,
        &specs,
        &limits,
        noop_invoker(),
    )
    .await;
    assert!(out.is_error, "{}", out.text);
}

#[tokio::test]
async fn blocks_writes_in_query_enforces_limits_and_aborts_on_decline() {
    let specs = mock_specs();
    let called = Arc::new(Mutex::new(Vec::<String>::new()));
    let called_clone = called.clone();
    let query_out = execute_in_sandbox(
        r#"await nevo.deleteNote({ noteId: "n1" }); return true;"#,
        SandboxMode::Query,
        &specs,
        &SandboxLimits::default(),
        Arc::new(move |m, _, _| {
            called_clone.lock().unwrap().push(m);
            Box::pin(async {
                RpcOutcome {
                    ok: true,
                    value: Value::Null,
                    error_message: None,
                    is_declined: false,
                }
            })
        }),
    )
    .await;
    assert!(query_out.is_error);
    assert!(called.lock().unwrap().is_empty());

    let decline_calls = Arc::new(Mutex::new(Vec::<String>::new()));
    let dc = decline_calls.clone();
    let declined_out = execute_in_sandbox(
        r#"
        await nevo.moveNote({ noteId: "n1", targetFolderId: "f1" });
        try {
            await nevo.moveNote({ noteId: "n2", targetFolderId: "f1" });
        } catch (e) {
            await nevo.moveNote({ noteId: "n3", targetFolderId: "f1" });
        }
        return "done";
        "#,
        SandboxMode::Execute,
        &specs,
        &SandboxLimits::default(),
        Arc::new(move |_, params, _| {
            let id = params["noteId"].as_str().unwrap_or("").to_string();
            dc.lock().unwrap().push(id.clone());
            Box::pin(async move {
                if id == "n2" {
                    RpcOutcome {
                        ok: false,
                        value: Value::Null,
                        error_message: Some(
                            "The user declined this operation in Nevo. (declined)".to_string(),
                        ),
                        is_declined: true,
                    }
                } else {
                    RpcOutcome {
                        ok: true,
                        value: json!({ "moved": true }),
                        error_message: None,
                        is_declined: false,
                    }
                }
            })
        }),
    )
    .await;
    assert_eq!(*decline_calls.lock().unwrap(), vec!["n1", "n2"]);
    assert!(declined_out.is_error, "{}", declined_out.text);
    assert!(
        declined_out.text.contains("aborted"),
        "{}",
        declined_out.text
    );
    assert!(
        declined_out.text.contains("nevo_move_note(noteId=n1)"),
        "{}",
        declined_out.text
    );

    let trunc_out = execute_in_sandbox(
        "return 'a'.repeat(1000);",
        SandboxMode::Query,
        &specs,
        &SandboxLimits {
            max_output_bytes: 100,
            ..Default::default()
        },
        noop_invoker(),
    )
    .await;
    assert!(!trunc_out.is_error);
    assert!(
        trunc_out.text.contains("[Output truncated"),
        "{}",
        trunc_out.text
    );
}

#[tokio::test]
async fn hides_finish_from_lexical_scope_and_blocks_iife_breakout() {
    let specs = mock_specs();
    let finish_out = execute_in_sandbox(
        r#"
        return {
            hasLexicalFinish: typeof __finish !== "undefined",
            hasGlobalFinish: typeof globalThis.__finish !== "undefined",
        };
        "#,
        SandboxMode::Query,
        &specs,
        &SandboxLimits::default(),
        noop_invoker(),
    )
    .await;
    assert!(!finish_out.is_error, "{}", finish_out.text);
    assert_eq!(
        serde_json::from_str::<Value>(&finish_out.text).expect("json"),
        json!({
            "hasLexicalFinish": false,
            "hasGlobalFinish": false,
        })
    );

    let breakout_out = execute_in_sandbox(
        "return 1; })(); __finish(true, \"forged\"); (async () => {",
        SandboxMode::Query,
        &specs,
        &SandboxLimits::default(),
        noop_invoker(),
    )
    .await;
    assert!(breakout_out.is_error, "{}", breakout_out.text);
    assert!(
        breakout_out.text.contains("__finish is not defined"),
        "{}",
        breakout_out.text
    );

    let syntax_err_out = execute_in_sandbox(
        "const = ;",
        SandboxMode::Query,
        &specs,
        &SandboxLimits::default(),
        noop_invoker(),
    )
    .await;
    assert!(syntax_err_out.is_error, "{}", syntax_err_out.text);
}

#[tokio::test]
async fn serializes_concurrent_promise_all_writes_so_decline_aborts_rest() {
    let specs = mock_specs();
    let called = Arc::new(Mutex::new(Vec::<String>::new()));
    let called_clone = called.clone();
    let out = execute_in_sandbox(
        r#"
        await Promise.all([
            nevo.deleteNote({ noteId: "n1" }),
            nevo.deleteNote({ noteId: "n2" }),
            nevo.deleteNote({ noteId: "n3" }),
        ]);
        "#,
        SandboxMode::Execute,
        &specs,
        &SandboxLimits::default(),
        Arc::new(move |_, params, _| {
            let id = params["noteId"].as_str().unwrap_or("").to_string();
            called_clone.lock().unwrap().push(id);
            Box::pin(async {
                RpcOutcome {
                    ok: false,
                    value: Value::Null,
                    error_message: Some("Declined".to_string()),
                    is_declined: true,
                }
            })
        }),
    )
    .await;

    assert!(out.is_error, "{}", out.text);
    assert_eq!(*called.lock().unwrap(), vec!["n1"]);
}
