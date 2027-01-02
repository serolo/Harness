//! Black-box process tests against a disposable Rust peer for the Tauri migration.
//! This peer is intentionally read-only. It cannot access Desktop or any profile data.
#![cfg(all(unix, debug_assertions))]

use harness_protocol::Request;
use serde_json::{Value, json};
use std::{
    fs::{self, Permissions},
    io::{BufRead, BufReader, Write},
    os::unix::{fs::PermissionsExt, net::UnixListener},
    path::PathBuf,
    process::{Command, Output},
    thread,
    time::Duration,
};

struct Profile(PathBuf);

impl Profile {
    fn new() -> Self {
        // macOS TMPDIR can exceed the sockaddr_un path limit.
        let home = PathBuf::from("/tmp").join(format!("h-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&home).unwrap();
        let dir = home.join(".harness/control");
        fs::create_dir_all(&dir).unwrap();
        fs::set_permissions(&dir, Permissions::from_mode(0o700)).unwrap();
        Self(home)
    }

    fn cli(&self, args: &[&str]) -> Output {
        self.cli_input(args, None)
    }
    fn cli_input(&self, args: &[&str], input: Option<&[u8]>) -> Output {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_harness"));
        cmd.env_clear()
            .env("HOME", &self.0)
            .env("HARNESS_TEST_FIXTURE", "2")
            .args([
                if args.contains(&"--jsonl") {
                    "--jsonl"
                } else {
                    "--json"
                },
                "--no-start",
                "--request-id",
                "req1",
                "--timeout",
                "2",
            ])
            .args(args.iter().filter(|&&arg| arg != "--jsonl"));
        if let Some(bytes) = input {
            use std::process::Stdio;
            let mut child = cmd
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .unwrap();
            child.stdin.take().unwrap().write_all(bytes).unwrap();
            child.wait_with_output().unwrap()
        } else {
            cmd.output().unwrap()
        }
    }

    fn serve(
        &self,
        args: &[&str],
        method: &'static str,
        params: Value,
        response: Option<Value>,
    ) -> Output {
        self.serve_input(args, method, params, response, None)
    }
    fn serve_input(
        &self,
        args: &[&str],
        method: &'static str,
        params: Value,
        response: Option<Value>,
        input: Option<&[u8]>,
    ) -> Output {
        let path = self.0.join(".harness/control/dev.sock");
        let listener = UnixListener::bind(&path).unwrap();
        fs::set_permissions(&path, Permissions::from_mode(0o600)).unwrap();
        let worker = thread::spawn(move || {
            let granted = [harness_protocol::Project {
                project_id: "p1".into(),
                name: "Demo".into(),
            }];
            let workspaces = [harness_protocol::Workspace {
                project_id: "p1".into(),
                workspace_id: "w1".into(),
                name: "Review".into(),
                status: "idle".into(),
                remediation: None,
                progress: None,
            }];
            let chats = [harness_protocol::Chat {
                workspace_id: "w1".into(),
                chat_id: "c1".into(),
                name: "Example".into(),
                resumed: false,
                agent: None,
                model: None,
            }];
            let mut negotiated = false;
            loop {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut line = String::new();
                BufReader::new(&stream).read_line(&mut line).unwrap();
                // The test driver sends a blank line on exit if negotiation ended early.
                if line.trim().is_empty() {
                    return negotiated
                        && matches!(
                            method,
                            "project.remove"
                                | "workspace.archive"
                                | "chat.send"
                                | "session.finish"
                                | "task.run"
                                | "session.watch"
                                | "run.start"
                        )
                        && response.is_none();
                }
                let parsed: Request = serde_json::from_str(&line).unwrap();
                assert!(parsed.validate());
                let raw: Value = serde_json::from_str(&line).unwrap();
                assert_eq!(raw["version"], 1);
                assert!(raw["token"].is_null());
                if raw["requestId"] == "hello" {
                    assert!(!negotiated);
                    assert_eq!(raw["method"], "doctor");
                    assert_eq!(raw["params"], json!({}));
                    let mut hello = harness_tauri_dev::respond_with_chats(
                        &parsed,
                        &granted,
                        &workspaces,
                        &chats,
                    );
                    // Malformed-reply tests simulate a host that advertises the requested method.
                    if response.is_some() {
                        hello["data"]["features"] = json!(["doctor", method]);
                    }
                    writeln!(stream, "{hello}").unwrap();
                    negotiated = true;
                    continue;
                }
                assert!(negotiated);
                assert_eq!(raw["requestId"], "req1");
                assert_eq!(raw["method"], method);
                assert_eq!(raw["params"], params);
                if response.is_none() {
                    assert!(
                        matches!(
                            method,
                            "doctor"
                                | "project.list"
                                | "workspace.list"
                                | "workspace.get"
                                | "chat.list"
                                | "chat.get"
                        ),
                        "unsupported mutation sent to adapter"
                    );
                }
                let reply = response.unwrap_or_else(|| {
                    harness_tauri_dev::respond_with_chats(&parsed, &granted, &workspaces, &chats)
                });
                if method == "workspace.create" {
                    let frame = json!({"version":1,"requestId":"req1","progress":"Checkout ready"});
                    writeln!(stream, "{frame}\n{reply}").unwrap();
                } else {
                    writeln!(stream, "{reply}").unwrap();
                }
                return true;
            }
        });
        let output = self.cli_input(&[&["--profile", "dev"][..], args].concat(), input);
        let mut stop = std::os::unix::net::UnixStream::connect(path).ok();
        if let Some(socket) = stop.as_mut() {
            let _ = writeln!(socket);
        }
        assert!(worker.join().unwrap(), "{output:?}");
        output
    }
}

impl Drop for Profile {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn assert_output(output: &Output, exit: i32) -> Value {
    assert_eq!(output.status.code(), Some(exit), "{output:?}");
    serde_json::from_slice(&output.stdout).unwrap()
}

#[test]
fn tauri_fixture_negotiates_and_lists_the_granted_project() {
    let output = Profile::new().serve(&["doctor"], "doctor", json!({}), None);
    let result = assert_output(&output, 0);
    assert_eq!(result["requestId"], "req1");
    assert_eq!(result["data"]["host"], "tauri");
    assert_eq!(result["data"]["paired"], false);
    assert_eq!(
        result["data"]["features"],
        json!([
            "doctor",
            "project.list",
            "workspace.list",
            "workspace.get",
            "chat.list",
            "chat.get"
        ])
    );
    let output = Profile::new().serve(&["project", "list"], "project.list", json!({}), None);
    let result = assert_output(&output, 0);
    assert_eq!(result["requestId"], "req1");
    assert_eq!(
        result["data"],
        json!({"projects":[{"projectId":"p1","name":"Demo"}]})
    );
}

#[test]
fn denied_project_is_a_machine_readable_permission_error() {
    let reply = json!({"version":1,"requestId":"req1","ok":false,
        "error":{"code":"denied","message":"Not granted","retryable":false}});
    let output = Profile::new().serve(
        &["project", "get", "p2"],
        "project.get",
        json!({"projectId":"p2"}),
        Some(reply),
    );
    assert_eq!(assert_output(&output, 3)["error"]["code"], "denied");
}

#[test]
fn never_accept_a_foreign_response_as_the_result_of_a_write() {
    let reply = json!({"version":1,"requestId":"another","ok":true,
        "data":{"projectId":"p1","name":"other-private-project"}});
    let output = Profile::new().serve(
        &["project", "remove", "p1"],
        "project.remove",
        json!({"projectId":"p1"}),
        Some(reply),
    );
    assert!(!output.status.success());
    assert!(!String::from_utf8_lossy(&output.stdout).contains("other-private-project"));
}

#[test]
fn reject_bad_input_before_connecting_and_report_missing_hosts() {
    let profile = Profile::new();
    for bad in [
        vec!["--profile", "../escape", "doctor"],
        vec!["project", "get"],
        vec!["project", "list", "--token", "bad"],
    ] {
        assert_eq!(profile.cli(&bad).status.code(), Some(2));
    }
    assert_eq!(profile.cli(&["project", "list"]).status.code(), Some(7));
}

#[test]
fn rejects_unsafe_socket_permissions_and_symlinks() {
    let profile = Profile::new();
    let dir = profile.0.join(".harness/control");
    let endpoint = dir.join("default.sock");
    let _listener = UnixListener::bind(&endpoint).unwrap();
    fs::set_permissions(&endpoint, Permissions::from_mode(0o666)).unwrap();
    assert_eq!(profile.cli(&["project", "list"]).status.code(), Some(3));
    fs::set_permissions(&endpoint, Permissions::from_mode(0o600)).unwrap();
    std::os::unix::fs::symlink(&endpoint, dir.join("dev.sock")).unwrap();
    assert_eq!(
        profile
            .cli(&["--profile", "dev", "project", "list"])
            .status
            .code(),
        Some(3)
    );
}

#[test]
fn credential_like_extra_fields_are_never_printed() {
    let reply = json!({"version":1,"requestId":"req1","ok":true,
        "data":{"projects":[],"token":"secret-do-not-log"}});
    let output = Profile::new().serve(&["project", "list"], "project.list", json!({}), Some(reply));
    assert_eq!(output.status.code(), Some(7));
    for bytes in [output.stdout, output.stderr] {
        assert!(!String::from_utf8_lossy(&bytes).contains("secret-do-not-log"));
    }
}

#[test]
fn tauri_fixture_rejects_mutations_without_cross_host_fallback() {
    let output = Profile::new().serve(
        &["project", "remove", "p1"],
        "project.remove",
        json!({"projectId":"p1"}),
        None,
    );
    assert_eq!(
        assert_output(&output, 7)["error"]["code"],
        "unsupported_capability"
    );
}

#[test]
fn tauri_workspace_reads_are_grant_bound_and_archive_is_never_sent() {
    let listed = Profile::new().serve(
        &["workspace", "list", "--project", "p1"],
        "workspace.list",
        json!({"projectId":"p1"}),
        None,
    );
    let workspace = assert_output(&listed, 0)["data"]["workspaces"][0].clone();
    assert_eq!(workspace["workspaceId"], "w1");
    let get = |project: &str| {
        Profile::new().serve(
            &["workspace", "get", "w1", "--project", project],
            "workspace.get",
            json!({"projectId":project,"workspaceId":"w1"}),
            None,
        )
    };
    assert_eq!(assert_output(&get("p1"), 0)["data"], workspace);
    let denied = get("p2");
    assert!(!denied.status.success());
    assert!(!String::from_utf8_lossy(&denied.stdout).contains("Review"));
    let archive = Profile::new().serve(
        &["workspace", "archive", "w1", "--project", "p1"],
        "workspace.archive",
        json!({"projectId":"p1","workspaceId":"w1"}),
        None,
    );
    assert_eq!(
        assert_output(&archive, 7)["error"]["code"],
        "unsupported_capability"
    );
}
#[test]
fn workspace_create_preserves_source_and_setup_intent_on_the_wire() {
    for (args, params) in [
        (
            vec![
                "--base",
                "main",
                "--branch",
                "topic",
                "--no-setup",
                "--wait",
            ],
            json!({"projectId":"p1","base":"main","branch":"topic","setup":[]}),
        ),
        (vec!["--current"], json!({"projectId":"p1","current":true})),
        (
            vec!["--jira", "EX-123", "--name", "Fix"],
            json!({"projectId":"p1","jira":"EX-123","name":"Fix"}),
        ),
        (
            vec![
                "--pr",
                "23",
                "--setup",
                "api",
                "--setup",
                "web",
                "--ready-port",
                "8080",
            ],
            json!({"projectId":"p1","pr":23,"setup":["api","web"],"readyPort":8080}),
        ),
    ] {
        let mut command = vec!["workspace", "create", "--project", "p1"];
        command.extend(args);
        let response = json!({"version":1,"requestId":"req1","ok":true,"data":{"workspaceId":"w1","projectId":"p1","name":"Fix","status":"needs_attention","remediation":"Install Yarn","progress":["Checkout ready"]}});
        let result = Profile::new().serve(&command, "workspace.create", params, Some(response));
        let data = assert_output(&result, 0)["data"].clone();
        assert_eq!(data["workspaceId"], "w1");
        assert_eq!(data["remediation"], "Install Yarn");
        assert_eq!(data["progress"][0], "Checkout ready");
    }
}

#[test]
fn workspace_invalid_source_and_setup_combinations_fail_offline() {
    let profile = Profile::new();
    for args in [
        vec![],
        vec!["--pr", "0"],
        vec!["--current", "--jira", "EX-1"],
        vec!["--base", "main", "--pr", "2"],
        vec!["--base", "main", "--ready-port", "8080"],
        vec!["--jira", "EX-1", "--setup", "test", "--no-setup"],
        vec!["--branch", "topic"],
    ] {
        let mut command = vec!["workspace", "create", "--project", "p1"];
        command.extend(args);
        assert_eq!(profile.cli(&command).status.code(), Some(2), "{command:?}");
    }
}

#[test]
fn jsonl_keeps_progress_separate_from_the_terminal_response() {
    let output=Profile::new().serve(&["--jsonl","workspace","create","--project","p1","--base","main"],"workspace.create",json!({"projectId":"p1","base":"main"}),Some(json!({"version":1,"requestId":"req1","ok":true,"data":{"workspaceId":"w1","projectId":"p1","name":"Fix","status":"idle"}})));
    assert!(output.status.success(), "{output:?}");
    let frames: Vec<Value> = String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(frames.len(), 2);
    assert_eq!(
        frames[0],
        json!({"version":1,"requestId":"req1","progress":"Checkout ready"})
    );
    assert_eq!(frames[1]["data"]["workspaceId"], "w1");
}

#[test]
fn tauri_reads_chat_metadata_but_never_receives_instructions() {
    let list = Profile::new().serve(
        &["chat", "list", "--workspace", "w1"],
        "chat.list",
        json!({"workspaceId":"w1"}),
        None,
    );
    assert_eq!(assert_output(&list, 0)["data"]["chats"][0]["chatId"], "c1");
    let get = Profile::new().serve(
        &["chat", "get", "--chat", "c1"],
        "chat.get",
        json!({"chatId":"c1"}),
        None,
    );
    assert_eq!(assert_output(&get, 0)["data"]["resumed"], false);
    let send = Profile::new().serve(
        &["chat", "send", "--chat", "c1", "test"],
        "chat.send",
        Value::Null,
        None,
    );
    assert_eq!(
        assert_output(&send, 7)["error"]["code"],
        "unsupported_capability"
    );
}

#[test]
fn chat_messages_are_bounded_and_never_echoed_on_invalid_input() {
    let profile = Profile::new();
    for args in [
        vec![],
        vec!["--stdin", "private"],
        vec![" "],
        vec!["/clear"],
        vec!["\u{7}private"],
    ] {
        let out = profile.cli(&[&["chat", "send", "--chat", "c1"][..], &args].concat());
        assert_output(&out, 2);
        assert!(!String::from_utf8_lossy(&out.stdout).contains("private"));
    }
    for bytes in [
        vec![b'a'; 65537],
        vec![255],
        vec![0],
        vec![],
        b"\t /clear".to_vec(),
        b"hello\nworld".to_vec(),
        vec![b'b'; 65536],
    ] {
        let mut child = Command::new(env!("CARGO_BIN_EXE_harness"))
            .env_clear()
            .env("HOME", &profile.0)
            .env("HARNESS_TEST_FIXTURE", "2")
            .args([
                "chat",
                "send",
                "--chat",
                "c1",
                "--stdin",
                "--profile",
                "dev",
                "--no-start",
                "--json",
            ])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(&bytes).unwrap();
        // Valid input passes validation and tries to reach the absent host.
        assert_output(
            &child.wait_with_output().unwrap(),
            if bytes.len() == 65536 || bytes.starts_with(b"hello") {
                7
            } else {
                2
            },
        );
    }
}

#[test]
fn send_returns_turn_and_busy_conflict_reports_active_turn() {
    let args = [
        "chat", "send", "--chat", "c1", "Review", "--agent", "claude",
    ];
    let params = json!({"chatId":"c1","message":"Review","agent":"claude"});
    let out = Profile::new().serve(
        &args,
        "chat.send",
        params.clone(),
        Some(json!({"version":1,"requestId":"req1","ok":true,"data":{"turnId":"t1"}})),
    );
    assert_eq!(assert_output(&out, 0)["data"]["turnId"], "t1");
    let busy=Profile::new().serve(&args,"chat.send",params,Some(json!({"version":1,"requestId":"req1","ok":false,"error":{"code":"conflict","message":"Busy","retryable":false,"activeTurnId":"t1"}})));
    assert_eq!(assert_output(&busy, 5)["error"]["activeTurnId"], "t1");
}

#[test]
fn reject_hidden_history_fields_and_mismatched_turn() {
    let turn = json!({"turnId":"t1","user":"Hello","assistant":"OK","status":"completed"});
    for extra in [false, true] {
        let mut data = json!({"turns":[turn],"nextCursor":"older"});
        if extra {
            data["turns"][0]["hiddenPrompt"] = json!("private");
        }
        let out = Profile::new().serve(
            &[
                "chat", "history", "--chat", "c1", "--last", "1", "--cursor", "current",
            ],
            "chat.history",
            json!({"chatId":"c1","last":1,"cursor":"current"}),
            Some(json!({"version":1,"requestId":"req1","ok":true,"data":data})),
        );
        assert_output(&out, if extra { 7 } else { 0 });
        assert!(!String::from_utf8_lossy(&out.stdout).contains("private"));
    }
    let out=Profile::new().serve(&["session","status","--turn","t1"],"session.status",json!({"turnId":"t1"}),Some(json!({"version":1,"requestId":"req1","ok":true,"data":{"turnId":"t2","chatId":"c1","workspaceId":"w1","status":"running"}})));
    assert_output(&out, 7);
}

#[test]
fn context_mutations_keep_explicit_targets_and_provider_defaults() {
    let chat = json!({"chatId":"c1","workspaceId":"w1","name":"Fix","agent":"codex","model":"example","resumed":false});
    for (args, method, params) in [
        (
            vec![
                "create",
                "--workspace",
                "w1",
                "--name",
                "Fix",
                "--agent",
                "codex",
                "--model",
                "example",
            ],
            "chat.create",
            json!({"workspaceId":"w1","name":"Fix","agent":"codex","model":"example"}),
        ),
        (
            vec!["rename", "--chat", "c1", "--name", "Fix"],
            "chat.rename",
            json!({"chatId":"c1","name":"Fix"}),
        ),
        (
            vec!["fork", "--chat", "c0", "--turn", "t1"],
            "chat.fork",
            json!({"chatId":"c0","turnId":"t1"}),
        ),
        (
            vec!["close", "--chat", "c1"],
            "chat.close",
            json!({"chatId":"c1"}),
        ),
    ] {
        let out = Profile::new().serve(
            &[&["chat"][..], &args].concat(),
            method,
            params,
            Some(json!({"version":1,"requestId":"req1","ok":true,"data":chat})),
        );
        assert_eq!(assert_output(&out, 0)["data"], chat);
    }
}

fn reply(data: Value) -> Value {
    json!({"version":1,"requestId":"req1","ok":true,"data":data})
}

#[test]
fn exact_turn_controls_and_saved_tasks_validate_ownership() {
    let task =
        json!({"workspaceId":"w","taskId":"saved","status":"running","turnId":"t","runId":"r"});
    for (args, method, params, data) in [
        (
            ["session", "finish", "--turn", "t"],
            "session.finish",
            json!({"turnId":"t"}),
            json!({"turnId":"t"}),
        ),
        (
            ["session", "stop", "--turn", "t"],
            "session.stop",
            json!({"turnId":"t"}),
            json!({"turnId":"t"}),
        ),
        (
            ["task", "list", "--workspace", "w"],
            "task.list",
            json!({"workspaceId":"w"}),
            json!({"tasks":[task]}),
        ),
        (
            ["task", "run", "--task", "saved"],
            "task.run",
            json!({"taskId":"saved"}),
            task.clone(),
        ),
        (
            ["task", "status", "--task", "saved"],
            "task.status",
            json!({"taskId":"saved"}),
            task.clone(),
        ),
    ] {
        let output = Profile::new().serve(&args, method, params, Some(reply(data.clone())));
        assert_eq!(assert_output(&output, 0)["data"], data);
    }
    let out = Profile::new().serve(
        &["task", "run", "--task", "other"],
        "task.run",
        json!({"taskId":"other"}),
        Some(reply(task)),
    );
    assert_output(&out, 7);
    let out = Profile::new().serve(
        &["session", "finish", "--turn", "t"],
        "session.finish",
        json!({"turnId":"t"}),
        Some(reply(json!({"turnId":"other"}))),
    );
    assert_output(&out, 7);
}

#[test]
fn answer_reads_ordered_json_and_rejects_duplicate_indices_without_echoing_text() {
    let q = "q1.t.1234567890abcdef1234567890abcdef";
    let args = ["question", "answer", "--question", q, "--stdin"];
    let input = br#"[{"choices":[0,1]},{"text":"private"}]"#;
    let out = Profile::new().serve_input(
        &args,
        "question.answer",
        json!({"questionId":q,"answers":[{"choices":[0,1]},{"text":"private"}]}),
        Some(reply(json!({"turnId":"follow-up"}))),
        Some(input),
    );
    assert_eq!(assert_output(&out, 0)["data"]["turnId"], "follow-up");
    let rejected =
        Profile::new().cli_input(&args, Some(br#"[{"choices":[1,1]},{"text":"private"}]"#));
    assert_output(&rejected, 2);
    assert!(!String::from_utf8_lossy(&rejected.stdout).contains("private"));
    let questions = json!({"questions":[{"questionId":q,"turnId":"t","chatId":"c","inferred":true,"items":[{"question":"Which?","multiSelect":false,"options":[{"label":"A"}]}]}]});
    let output = Profile::new().serve(
        &["question", "list", "--chat", "c", "--include-inferred"],
        "question.list",
        json!({"chatId":"c","includeInferred":true}),
        Some(reply(questions.clone())),
    );
    assert_eq!(assert_output(&output, 0)["data"], questions);
    let output = Profile::new().serve(
        &["question", "list", "--chat", "c"],
        "question.list",
        json!({"chatId":"c"}),
        Some(reply(questions)),
    );
    assert_output(&output, 7);
}

#[test]
fn session_status_preserves_the_pending_question_id() {
    let pending = json!({
        "workspaceId": "w", "turnId": "t", "chatId": "c",
        "status": "needs_input", "questionId": "q1.t.1234567890abcdef1234567890abcdef"
    });
    let out = Profile::new().serve(
        &["session", "status", "--turn", "t"],
        "session.status",
        json!({"turnId":"t"}),
        Some(reply(pending.clone())),
    );
    assert_eq!(assert_output(&out, 0)["data"], pending);
}

#[test]
fn session_commands_follow_a_scheduled_turn_without_a_chat_id() {
    let status = json!({"turnId":"scheduled", "workspaceId":"w", "status":"completed"});
    let out = Profile::new().serve(
        &["session", "status", "--turn", "scheduled"],
        "session.status",
        json!({"turnId":"scheduled"}),
        Some(reply(status.clone())),
    );
    assert_eq!(assert_output(&out, 0)["data"], status);
    let event = json!({
        "version":1,"instanceId":"host","cursor":"epoch:1","sequence":1,
        "type":"terminal","turnId":"scheduled","workspaceId":"w","status":"completed",
        "usage":{"outputTokens":42}
    });
    let page = json!({"events":[event],"cursor":"epoch:1","done":true});
    for (command, method, expected) in [
        ("wait", "session.wait", &event),
        ("watch", "session.watch", &page),
    ] {
        let out = Profile::new().serve(
            &["session", command, "--turn", "scheduled"],
            method,
            json!({"turnId":"scheduled"}),
            Some(reply(page.clone())),
        );
        assert_eq!(&assert_output(&out, 0)["data"], expected);
    }
}

#[test]
fn waits_for_durable_result_and_validates_watch_scope_and_privacy() {
    let event = json!({"version":1,"instanceId":"host","cursor":"epoch:3","sequence":3,"type":"terminal","turnId":"t","status":"completed","usage":{"inputTokens":42}});
    let page = json!({"events":[event],"cursor":"epoch:3","done":true});
    let out = Profile::new().serve(
        &["session", "wait", "--turn", "t"],
        "session.wait",
        json!({"turnId":"t"}),
        Some(reply(page.clone())),
    );
    assert_eq!(assert_output(&out, 0)["data"], event);
    let out = Profile::new().serve(
        &[
            "session", "watch", "--turn", "t", "--jsonl", "--cursor", "epoch:2",
        ],
        "session.watch",
        json!({"turnId":"t","cursor":"epoch:2"}),
        Some(reply(page.clone())),
    );
    assert_eq!(assert_output(&out, 0), event);
    let out = Profile::new().serve(
        &["watch", "--workspace", "w"],
        "workspace.watch",
        json!({"workspaceId":"w"}),
        Some(reply(page.clone())),
    );
    assert_output(&out, 7);
    let mut unsafe_page = page;
    unsafe_page["events"][0]["text"] = json!("secret");
    let out = Profile::new().serve(
        &["session", "watch", "--turn", "t", "--jsonl"],
        "session.watch",
        json!({"turnId":"t"}),
        Some(reply(unsafe_page)),
    );
    assert_output(&out, 7);
    assert!(!String::from_utf8_lossy(&out.stdout).contains("secret"));
}

#[test]
fn unsupported_phase_four_commands_never_reach_read_only_tauri_adapter() {
    for (args, method) in [
        (["session", "finish", "--turn", "t"], "session.finish"),
        (["session", "watch", "--turn", "t"], "session.watch"),
        (["task", "run", "--task", "saved"], "task.run"),
    ] {
        let out = Profile::new().serve(&args, method, json!({}), None);
        assert_eq!(
            assert_output(&out, 7)["error"]["code"],
            "unsupported_capability"
        );
    }
}

#[test]
fn operation_watch_resumes_from_page_cursor_and_outputs_each_event_once() {
    let profile = Profile::new();
    let path = profile.0.join(".harness/control/default.sock");
    let listener = UnixListener::bind(&path).unwrap();
    fs::set_permissions(&path, Permissions::from_mode(0o600)).unwrap();
    let worker = thread::spawn(move || {
        let first = json!({"version":1,"instanceId":"h","sequence":1,"cursor":"epoch:1","type":"snapshot","operationId":"op","status":"running"});
        let last = json!({"version":1,"instanceId":"h","sequence":2,"cursor":"epoch:2","type":"terminal","operationId":"op","status":"idle","workspaceId":"w"});
        for done in [false, true] {
            for hello in [true, false] {
                let (mut s, _) = listener.accept().unwrap();
                s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
                let mut line = String::new();
                BufReader::new(&s).read_line(&mut line).unwrap();
                let req: Request = serde_json::from_str(&line).unwrap();
                if hello {
                    assert_eq!(req.method, harness_protocol::Method::Doctor);
                    let info = json!({"version":1,"requestId":"hello","ok":true,"data":{"host":"electron","version":"1","instanceId":"h","paired":false,"features":["operation.watch"]}});
                    writeln!(s, "{info}").unwrap();
                } else {
                    assert_eq!(req.method, harness_protocol::Method::OperationWatch);
                    assert_eq!(req.params["operationId"], "op");
                    assert_eq!(req.params.get("cursor").is_some(), done);
                    let page = if done {
                        assert_eq!(req.params["cursor"], "epoch:1");
                        json!({"events":[first,last],"cursor":"epoch:2","done":true})
                    } else {
                        json!({"events":[first],"cursor":"epoch:1","done":false})
                    };
                    writeln!(s, "{}", reply(page)).unwrap();
                }
            }
        }
    });
    let out = profile.cli(&["operation", "watch", "--operation", "op", "--jsonl"]);
    let _ = std::os::unix::net::UnixStream::connect(path);
    worker.join().unwrap();
    assert!(out.status.success());
    let rows = out
        .stdout
        .lines()
        .map(|l| {
            serde_json::from_str::<Value>(&l.unwrap()).unwrap()["sequence"]
                .as_u64()
                .unwrap()
        })
        .collect::<Vec<_>>();
    assert_eq!(rows, vec![1, 2]);
}

#[test]
fn mcp_discovers_only_synthetic_tauri_metadata_grants() {
    use std::process::Stdio;
    let profile = Profile::new();
    let path = profile.0.join(".harness/control/default.sock");
    let listener = UnixListener::bind(&path).unwrap();
    fs::set_permissions(&path, Permissions::from_mode(0o600)).unwrap();
    let worker = thread::spawn(move || {
        let projects = [harness_protocol::Project {
            project_id: "p1".into(),
            name: "Demo".into(),
        }];
        for grants in [&projects[..], &[][..]] {
            for params in [json!({}), json!({"includeScopes": true})] {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut line = String::new();
                BufReader::new(&socket).read_line(&mut line).unwrap();
                let mut req: Request = serde_json::from_str(&line).unwrap();
                assert_eq!(req.method, harness_protocol::Method::Doctor);
                assert_eq!(req.params, params);
                assert!(req.token.is_none());
                let reply = harness_tauri_dev::respond(&req, grants);
                writeln!(socket, "{reply}").unwrap();
                let paired = !grants.is_empty() && params["includeScopes"] == true;
                assert_eq!(reply["data"]["paired"], paired);
                if paired {
                    assert_eq!(reply["data"]["scopes"], json!(["metadata"]));
                } else {
                    assert!(reply["data"].get("scopes").is_none());
                }
                req.token = Some("synthetic-rejected-credential".into());
                assert_eq!(
                    harness_tauri_dev::respond(&req, grants)["error"]["code"],
                    "denied"
                );
            }
        }
    });
    let mut child = Command::new(env!("CARGO_BIN_EXE_harness"))
        .env_clear()
        .env("HOME", &profile.0)
        .env("HARNESS_TEST_FIXTURE", "2")
        .args(["mcp", "--no-start"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut next = || serde_json::from_str::<Value>(&lines.next().unwrap().unwrap()).unwrap();
    writeln!(input, "{}", json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{
        "protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"fixture","version":"1"}
    }})).unwrap();
    assert_eq!(next()["id"], 1);
    writeln!(
        input,
        "{}",
        json!({"jsonrpc":"2.0","method":"notifications/initialized"})
    )
    .unwrap();
    for (id, expected) in [
        (2, vec!["list_chats", "list_projects", "list_workspaces"]),
        (3, vec![]),
    ] {
        writeln!(
            input,
            "{}",
            json!({"jsonrpc":"2.0","id":id,"method":"tools/list","params":{}})
        )
        .unwrap();
        let response = next();
        assert_eq!(response["id"], id);
        let mut names: Vec<_> = response["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        names.sort_unstable();
        assert_eq!(names, expected);
    }
    drop(input);
    assert!(child.wait().unwrap().success());
    worker.join().unwrap();
}

#[test]
fn batch_plan_reads_a_local_manifest_and_keeps_the_path_off_the_wire() {
    let profile = Profile::new();
    let file = profile.0.join("private-path.json");
    let manifest = json!({
        "items":[{"id":"a","projectId":"p1","source":{"jira":"ABC-123"},"provider":"codex",
        "instructions":"Review","dependsOn":[],"access":"read-only"}],
        "concurrency":2,"timeoutSeconds":600,"maxTurns":32,"failurePolicy":"continue"
    });
    fs::write(&file, manifest.to_string()).unwrap();
    let args = ["run", "plan", "--file", file.to_str().unwrap()];
    let plan = json!({"planId":"plan1","digest":"a".repeat(64),"manifest":manifest,"approvals":["Review"],"setup":[]});
    let out = profile.serve(
        &args,
        "run.plan",
        json!({"manifest":manifest}),
        Some(reply(plan.clone())),
    );
    assert_eq!(assert_output(&out, 0)["data"], plan);
    let mut escalated = plan;
    escalated["manifest"]["items"][0]["access"] = json!("workspace-write");
    let out = Profile::new().serve(
        &args,
        "run.plan",
        json!({"manifest":manifest}),
        Some(reply(escalated)),
    );
    assert_output(&out, 7);
    for invalid in [
        "{secret".into(),
        "secret".repeat(23000),
        json!({"items":manifest["items"], "script":"secret"}).to_string(),
    ] {
        fs::write(&file, invalid).unwrap();
        let out = profile.cli(&args);
        assert_output(&out, 2);
        assert!(!String::from_utf8_lossy(&out.stdout).contains("secret"));
        assert!(!String::from_utf8_lossy(&out.stderr).contains("secret"));
    }
}

#[test]
fn batch_commands_bind_exact_plan_and_run_ids_without_falling_back_to_tauri() {
    let run = json!({"runId":"r1","planId":"plan1","status":"completed",
        "items":[{"id":"a","projectId":"p1","status":"completed","workspaceId":"w1",
        "chatId":"c1","turnId":"t1","attemptId":"attempt1","costMicros":42}]});
    let start = ["run", "start", "--plan", "plan1"];
    let out = Profile::new().serve(&start, "run.start", json!({"planId":"plan1"}), None);
    assert_eq!(
        assert_output(&out, 7)["error"]["code"],
        "unsupported_capability"
    );
    let out = Profile::new().serve(
        &start,
        "run.start",
        json!({"planId":"plan1"}),
        Some(reply(run.clone())),
    );
    assert_eq!(assert_output(&out, 0)["data"], run);
    for (name, method) in [
        ("status", "run.status"),
        ("wait", "run.wait"),
        ("retry", "run.retry"),
        ("resume", "run.resume"),
        ("cancel", "run.cancel"),
    ] {
        let out = Profile::new().serve(
            &["run", name, "--run", "r1"],
            method,
            json!({"runId":"r1"}),
            Some(reply(run.clone())),
        );
        assert_eq!(assert_output(&out, 0)["data"], run);
    }
    let out = Profile::new().serve(
        &["run", "status", "--run", "other"],
        "run.status",
        json!({"runId":"other"}),
        Some(reply(run)),
    );
    assert_output(&out, 7);
}

#[test]
fn automation_doctor_negotiates_scopes_without_changing_default_doctor() {
    let result = Profile::new().serve(
        &["doctor", "--automation"],
        "doctor",
        json!({"includeScopes":true}),
        None,
    );
    let data = &assert_output(&result, 0)["data"];
    assert_eq!(data["automation"]["clientApproval"], "unknown");
    assert_eq!(data["automation"]["writeTools"], json!([]));
}

#[test]
fn existing_setup_targets_one_workspace_and_returns_only_the_operation() {
    let args = ["workspace", "setup", "w1", "--project", "p1"];
    for (options, params) in [
        (vec![], json!({"projectId":"p1","workspaceId":"w1"})),
        (
            vec!["--default"],
            json!({"projectId":"p1","workspaceId":"w1","default":true}),
        ),
        (
            vec!["--setup", "build", "--setup", "api", "--ready-port", "8080"],
            json!({"projectId":"p1","workspaceId":"w1","setup":["build","api"],"readyPort":8080}),
        ),
    ] {
        let command = [args.as_slice(), &options].concat();
        let response =
            json!({"version":1,"requestId":"req1","ok":true,"data":{"operationId":"op1"}});
        let result = Profile::new().serve(&command, "workspace.setup", params, Some(response));
        assert_eq!(
            assert_output(&result, 0)["data"],
            json!({"operationId":"op1"})
        );
    }
    for options in [
        vec!["--default", "--setup", "api"],
        vec!["--ready-port", "8080"],
        vec!["--setup", "api", "--ready-port", "80"],
        vec!["--setup", "api", "--setup", "api"],
        vec!["--command", "false"],
        vec!["--env", "X=y"],
    ] {
        let command = [args.as_slice(), &options].concat();
        assert_eq!(
            Profile::new().cli(&command).status.code(),
            Some(2),
            "{command:?}"
        );
    }
}
