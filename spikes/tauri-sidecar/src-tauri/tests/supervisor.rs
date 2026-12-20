use std::fs;

use harness_tauri_sidecar_spike::supervisor::{
    confined_existing_path, RuntimeReadiness, SupervisorPhase, SupervisorState,
};
use tempfile::tempdir;

fn readiness() -> RuntimeReadiness {
    RuntimeReadiness {
        protocol_version: 1,
        node_version: "v22.12.0".into(),
        node_module_abi: "127".into(),
        architecture: "arm64".into(),
        platform: "darwin".into(),
        better_sqlite3: true,
        better_sqlite3_version: "12.11.1".into(),
        node_pty: true,
        node_pty_version: "1.1.0".into(),
    }
}

#[test]
fn accepts_only_the_expected_runtime_and_both_native_modules() {
    readiness().validate("arm64").expect("valid readiness");

    let variants = [
        (
            "protocol",
            RuntimeReadiness {
                protocol_version: 2,
                ..readiness()
            },
        ),
        (
            "node",
            RuntimeReadiness {
                node_version: "v22.11.0".into(),
                ..readiness()
            },
        ),
        (
            "abi",
            RuntimeReadiness {
                node_module_abi: "130".into(),
                ..readiness()
            },
        ),
        (
            "arch",
            RuntimeReadiness {
                architecture: "x64".into(),
                ..readiness()
            },
        ),
        (
            "platform",
            RuntimeReadiness {
                platform: "linux".into(),
                ..readiness()
            },
        ),
        (
            "sqlite",
            RuntimeReadiness {
                better_sqlite3: false,
                ..readiness()
            },
        ),
        (
            "pty",
            RuntimeReadiness {
                node_pty: false,
                ..readiness()
            },
        ),
    ];
    for (label, invalid) in variants {
        assert!(
            invalid.validate("arm64").is_err(),
            "accepted invalid {label}"
        );
    }
}

#[test]
fn launch_ready_request_and_terminal_paths_have_one_owner() {
    let mut state = SupervisorState::default();
    assert_eq!(state.snapshot().phase, SupervisorPhase::Stopped);
    let generation = state.begin_launch().expect("begin launch");
    assert_eq!(generation, 1);
    assert_eq!(state.snapshot().phase, SupervisorPhase::Starting);
    assert!(state.mark_ready(generation + 1).is_err());
    state.mark_ready(generation).expect("ready");

    state.begin_request("request-1").expect("begin request");
    assert!(state.begin_request("request-1").is_err());
    assert!(!state.finish_request(generation + 1, "request-1"));
    assert_eq!(state.snapshot().pending_count, 1);
    assert!(state.finish_request(generation, "request-1"));
    assert!(!state.finish_request(generation, "request-1"));
}

#[test]
fn crash_fails_pending_once_restarts_once_and_never_replays() {
    let mut state = SupervisorState::default();
    let first = state.begin_launch().expect("first launch");
    state.mark_ready(first).expect("first ready");
    state.begin_request("one").expect("one");
    state.begin_request("two").expect("two");

    let mut failed = state.fail_generation(first).failed_request_ids;
    failed.sort();
    assert_eq!(failed, ["one", "two"]);
    assert_eq!(state.snapshot().phase, SupervisorPhase::Recovering);
    assert_eq!(state.snapshot().restart_count, 1);
    assert!(state.fail_generation(first).failed_request_ids.is_empty());

    let second = state.begin_launch().expect("replacement launch");
    assert_ne!(first, second);
    state.mark_ready(second).expect("replacement ready");
    assert_eq!(state.snapshot().pending_count, 0, "work must not replay");
    state.begin_request("fresh").expect("fresh request");
    let outcome = state.fail_generation(second);
    assert!(!outcome.restart_allowed);
    assert_eq!(outcome.failed_request_ids, ["fresh"]);
    assert_eq!(state.snapshot().phase, SupervisorPhase::Failed);
}

#[test]
fn shutdown_is_idempotent_and_disables_restart() {
    let mut state = SupervisorState::default();
    let generation = state.begin_launch().expect("launch");
    state.mark_ready(generation).expect("ready");
    state.begin_request("pending").expect("pending");

    assert_eq!(state.begin_shutdown(), ["pending"]);
    assert!(state.begin_shutdown().is_empty());
    let outcome = state.fail_generation(generation);
    assert!(!outcome.restart_allowed);
    assert!(outcome.failed_request_ids.is_empty());
    assert_eq!(state.snapshot().phase, SupervisorPhase::Stopped);
    state.mark_stopped();
    state.mark_stopped();
    assert_eq!(state.snapshot().phase, SupervisorPhase::Stopped);
}

#[test]
fn resource_paths_are_canonical_and_confined() {
    let root = tempdir().expect("resource root");
    let inside = root.path().join("app/main.js");
    fs::create_dir_all(inside.parent().expect("parent")).expect("create app dir");
    fs::write(&inside, "synthetic").expect("write fixture");
    assert_eq!(
        confined_existing_path(root.path(), &inside).expect("inside resource"),
        inside.canonicalize().expect("canonical fixture")
    );

    let outside = tempdir().expect("outside root");
    let escaped = outside.path().join("escaped.js");
    fs::write(&escaped, "synthetic").expect("write outside fixture");
    assert_eq!(
        confined_existing_path(root.path(), &escaped)
            .expect_err("escaped path")
            .category(),
        "resource-escape"
    );
    assert_eq!(
        confined_existing_path(root.path(), &root.path().join("missing.js"))
            .expect_err("missing path")
            .category(),
        "resource-missing"
    );
    assert!(confined_existing_path(root.path(), root.path()).is_err());
}

#[cfg(unix)]
#[test]
fn symlink_escape_is_rejected_after_canonicalization() {
    use std::os::unix::fs::symlink;

    let root = tempdir().expect("resource root");
    let outside = tempdir().expect("outside root");
    let escaped = outside.path().join("escaped.js");
    fs::write(&escaped, "synthetic").expect("write outside fixture");
    let link = root.path().join("linked.js");
    symlink(&escaped, &link).expect("create symlink");

    assert_eq!(
        confined_existing_path(root.path(), &link)
            .expect_err("symlink escape")
            .category(),
        "resource-escape"
    );
}
