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
                "--json",
                "--no-start",
                "--request-id",
                "req1",
                "--timeout",
                "2",
            ])
            .args(args)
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
                    return negotiated && method == "project.remove" && response.is_none();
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
                    let mut hello = harness_tauri_dev::respond(&parsed, &granted);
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
                        matches!(method, "doctor" | "project.list"),
                        "unsupported mutation sent to adapter"
                    );
                }
                let reply =
                    response.unwrap_or_else(|| harness_tauri_dev::respond(&parsed, &granted));
                writeln!(stream, "{reply}").unwrap();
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
        json!(["doctor", "project.list"])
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
