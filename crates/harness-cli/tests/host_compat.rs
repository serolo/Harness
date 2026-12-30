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
        Command::new(env!("CARGO_BIN_EXE_harness"))
            .env_clear()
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
            .args(args.iter().filter(|&&arg| arg != "--jsonl"))
            .output()
            .unwrap()
    }

    fn serve(
        &self,
        args: &[&str],
        method: &'static str,
        params: Value,
        response: Option<Value>,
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
                        && matches!(method, "project.remove" | "workspace.archive")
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
                    let mut hello =
                        harness_tauri_dev::respond_with_workspaces(&parsed, &granted, &workspaces);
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
                            "doctor" | "project.list" | "workspace.list" | "workspace.get"
                        ),
                        "unsupported mutation sent to adapter"
                    );
                }
                let reply = response.unwrap_or_else(|| {
                    harness_tauri_dev::respond_with_workspaces(&parsed, &granted, &workspaces)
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
        let output = self.cli(&[&["--profile", "dev"][..], args].concat());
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
        json!(["doctor", "project.list", "workspace.list", "workspace.get"])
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
