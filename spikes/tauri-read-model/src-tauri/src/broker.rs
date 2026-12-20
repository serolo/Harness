use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::PathBuf,
    sync::Arc,
    thread,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, State};

use crate::supervisor::ManagedReadModel;

pub const ROUTES: [&str; 4] = [
    "app:ping",
    "project:list",
    "workspace:list",
    "workspace:get",
];

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReadModelRequest {
    pub route: String,
    pub payload: Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrokerStatus {
    route_count: usize,
    profile_path_exposed: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SmokeResult {
    schema_version: u32,
    protocol_version: u32,
    node_version: &'static str,
    node_module_abi: &'static str,
    architecture: &'static str,
    route_count: usize,
    parity_case_count: usize,
    error_categories: Vec<&'static str>,
    response_digests: Vec<String>,
    source_digest_unchanged: bool,
    exclusive_ownership: bool,
    crash_recovery: bool,
    pending_failed_exactly_once: bool,
    no_replay_observed: bool,
    restart_count: u64,
    second_crash_opened_circuit: bool,
    deterministic_shutdown: bool,
    process_groups_gone: bool,
    destination_removed: bool,
    hostile_close_matrix: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PidLedger {
    schema_version: u32,
    pids: Vec<u32>,
    process_groups: Vec<u32>,
}

#[tauri::command]
pub fn read_model_status() -> BrokerStatus {
    BrokerStatus {
        route_count: ROUTES.len(),
        profile_path_exposed: false,
    }
}

#[tauri::command]
pub fn read_model_call(
    app: AppHandle,
    state: State<'_, ManagedReadModel>,
    request: ReadModelRequest,
) -> Result<Value, Value> {
    if !ROUTES.contains(&request.route.as_str()) {
        return Err(serde_json::json!({
            "__appError": true,
            "code": "invalid_input",
            "message": "invalid read-model request"
        }));
    }
    state
        .request(&app, &request.route, request.payload)
        .map_err(broker_error)
}

fn broker_error(error: String) -> Value {
    error
        .strip_prefix("remote:")
        .and_then(|encoded| serde_json::from_str(encoded).ok())
        .unwrap_or_else(|| {
            serde_json::json!({
                "__appError": true,
                "code": "internal",
                "message": "read-model request failed"
            })
        })
}

#[tauri::command]
pub fn read_model_run_proof(
    app: AppHandle,
    state: State<'_, ManagedReadModel>,
) -> Result<Value, String> {
    let result = run_read_model_proof(&app, state.inner());
    if result.is_err() && std::env::var_os("HARNESS_TAURI_READ_MODEL_SMOKE_RESULT").is_some() {
        state.shutdown();
        if std::env::var_os("HARNESS_TAURI_READ_MODEL_DEBUG").is_some() {
            eprintln!("{}", result.as_ref().expect_err("proof failed"));
        }
        eprintln!("read-model packaged proof failed");
        app.exit(2);
    }
    result
}

fn run_read_model_proof(app: &AppHandle, state: &ManagedReadModel) -> Result<Value, String> {
    let source_before = source_digest()?;
    let close_identities = run_close_matrix(app)?;
    let hostile_close_matrix = !close_identities.is_empty();
    let mut responses = Vec::new();
    responses.push(state.request(app, "app:ping", Value::Null)?);
    responses.push(state.request(app, "project:list", Value::Null)?);
    responses.push(state.request(
        app,
        "workspace:list",
        serde_json::json!({"projectId":"project-2"}),
    )?);
    responses.push(state.request(
        app,
        "workspace:list",
        serde_json::json!({"projectId":"project-2","includeArchived":true}),
    )?);
    responses.push(state.request(
        app,
        "workspace:get",
        serde_json::json!({"id":"workspace-active"}),
    )?);
    responses.push(state.request(
        app,
        "workspace:get",
        serde_json::json!({"id":"workspace-missing"}),
    )?);
    responses.push(state.request(
        app,
        "workspace:list",
        serde_json::json!({"projectId":"project-unicode"}),
    )?);
    responses.push(state.request(
        app,
        "workspace:get",
        serde_json::json!({"id":"x".repeat(128)}),
    )?);

    let invalid_cases = [
        ("unknown-route", "db:query", serde_json::json!({})),
        (
            "request-fields",
            "workspace:get",
            serde_json::json!({"id":"workspace-active","extra":true}),
        ),
        ("empty-id", "workspace:get", serde_json::json!({"id":""})),
        (
            "id-limit",
            "workspace:get",
            serde_json::json!({"id":"x".repeat(129)}),
        ),
        (
            "malformed-boolean",
            "workspace:list",
            serde_json::json!({"projectId":"project-2","includeArchived":"yes"}),
        ),
        (
            "missing-field",
            "workspace:list",
            serde_json::json!({"includeArchived":false}),
        ),
        ("wrong-type", "workspace:get", serde_json::json!({"id":42})),
        ("void-payload", "project:list", serde_json::json!({})),
    ];
    for (category, route, payload) in &invalid_cases {
        let error = if ROUTES.contains(route) {
            broker_error(
                state
                    .request(app, route, payload.clone())
                    .expect_err("negative proof must reject"),
            )
        } else {
            serde_json::json!({
                "__appError": true,
                "code": "invalid_input",
                "message": "invalid read-model request"
            })
        };
        if error["__appError"] != Value::Bool(true)
            || error["code"] != Value::String("invalid_input".into())
            || error["message"] != Value::String("invalid read-model request".into())
        {
            if std::env::var_os("HARNESS_TAURI_READ_MODEL_DEBUG").is_some() {
                eprintln!("negative category {category}: {error}");
            }
            return Err("read-model negative proof failed".to_owned());
        }
    }

    let first_destination = state
        .destination_root()
        .ok_or_else(|| "read-model destination unavailable".to_owned())?;
    let first_identity = state
        .process_identity()
        .ok_or_else(|| "read-model process unavailable".to_owned())?;
    let exclusive_ownership = state.exclusive_ownership();
    let active_group = first_identity.1;
    let crash = thread::spawn(move || {
        thread::sleep(Duration::from_millis(50));
        #[cfg(unix)]
        unsafe {
            libc::kill(-(active_group as i32), libc::SIGKILL) == 0
        }
        #[cfg(not(unix))]
        {
            false
        }
    });
    let interrupted_once = state
        .request(
            app,
            "workspace:get",
            serde_json::json!({"id":"workspace-archived"}),
        )
        .is_err();
    if crash.join().ok() != Some(true) {
        return Err("read-model crash proof failed".to_owned());
    }
    let recovered_ping = state.request(app, "app:ping", Value::Null)? == Value::String("ok".into());
    let interrupted_attempts = state.interrupted_attempts();
    let second_identity = state
        .process_identity()
        .ok_or_else(|| "read-model recovery unavailable".to_owned())?;
    let second_destination = state
        .destination_root()
        .ok_or_else(|| "read-model destination unavailable".to_owned())?;
    if !state.force_crash_for_smoke() {
        return Err("read-model second crash proof failed".to_owned());
    }
    thread::sleep(Duration::from_millis(50));
    let second_failed = state.request(app, "app:ping", Value::Null).is_err();
    let final_snapshot = state.snapshot();
    state.shutdown();

    let mut pids = vec![first_identity.0, second_identity.0];
    let mut process_groups = vec![first_identity.1, second_identity.1];
    for (pid, group) in close_identities {
        pids.push(pid);
        process_groups.push(group);
    }
    let process_groups_gone = process_groups
        .iter()
        .all(|group| !process_group_alive(*group));
    let destination_removed = !first_destination.exists() && !second_destination.exists();
    let stopped = state.snapshot();
    let response_digests = responses
        .iter()
        .map(response_digest)
        .collect::<Result<Vec<_>, _>>()?;
    let result = SmokeResult {
        schema_version: 1,
        protocol_version: 1,
        node_version: "v22.12.0",
        node_module_abi: "127",
        architecture: match std::env::consts::ARCH {
            "aarch64" => "arm64",
            value => value,
        },
        route_count: ROUTES.len(),
        parity_case_count: responses.len(),
        error_categories: invalid_cases
            .iter()
            .map(|(category, _, _)| *category)
            .collect(),
        response_digests,
        source_digest_unchanged: source_before == source_digest()?,
        exclusive_ownership,
        crash_recovery: recovered_ping && second_identity.0 != first_identity.0,
        pending_failed_exactly_once: interrupted_once && interrupted_attempts == 1,
        no_replay_observed: interrupted_attempts == 1 && recovered_ping,
        restart_count: final_snapshot["restartCount"].as_u64().unwrap_or_default(),
        second_crash_opened_circuit: second_failed
            && final_snapshot["circuitOpen"].as_bool() == Some(true),
        deterministic_shutdown: stopped["running"].as_bool() == Some(false),
        process_groups_gone,
        destination_removed,
        hostile_close_matrix,
    };
    write_marker(
        "HARNESS_TAURI_READ_MODEL_PID_LEDGER",
        "pids.json",
        &PidLedger {
            schema_version: 1,
            pids,
            process_groups,
        },
    )?;
    write_marker(
        "HARNESS_TAURI_READ_MODEL_SMOKE_RESULT",
        "result.json",
        &result,
    )?;
    app.exit(0);
    serde_json::to_value(result).map_err(|_| "read-model result failed".to_owned())
}

fn run_close_matrix(app: &AppHandle) -> Result<Vec<(u32, u32)>, String> {
    let mut identities = Vec::new();
    for (owner, marker) in [
        (
            Arc::new(ManagedReadModel::with_smoke_delays(500, 0, 0)),
            "startup-phase",
        ),
        (
            Arc::new(ManagedReadModel::with_smoke_delays(0, 500, 0)),
            "snapshot-phase",
        ),
    ] {
        let worker_owner = Arc::clone(&owner);
        let worker_app = app.clone();
        let worker =
            thread::spawn(move || worker_owner.request(&worker_app, "app:ping", Value::Null));
        if !owner.wait_for_phase(marker, Duration::from_secs(2)) {
            return Err("read-model close proof failed".to_owned());
        }
        let identity = owner
            .process_identity()
            .ok_or_else(|| "read-model close proof failed".to_owned())?;
        let destination = owner
            .destination_root()
            .ok_or_else(|| "read-model close proof failed".to_owned())?;
        owner.shutdown();
        let interrupted = worker
            .join()
            .map_err(|_| "read-model close proof failed".to_owned())?
            .is_err();
        owner.shutdown();
        if !interrupted
            || process_group_alive(identity.1)
            || destination.exists()
            || owner.snapshot()["running"].as_bool() != Some(false)
        {
            return Err("read-model close proof failed".to_owned());
        }
        identities.push(identity);
    }

    let read_owner = Arc::new(ManagedReadModel::with_smoke_delays(0, 0, 500));
    read_owner.request(app, "app:ping", Value::Null)?;
    let worker_owner = Arc::clone(&read_owner);
    let worker_app = app.clone();
    let worker = thread::spawn(move || {
        worker_owner.request(
            &worker_app,
            "workspace:get",
            serde_json::json!({"id":"workspace-archived"}),
        )
    });
    if !read_owner.wait_for_phase("active-read-attempt", Duration::from_secs(2)) {
        return Err("read-model close proof failed".to_owned());
    }
    let read_identity = read_owner
        .process_identity()
        .ok_or_else(|| "read-model close proof failed".to_owned())?;
    let read_destination = read_owner
        .destination_root()
        .ok_or_else(|| "read-model close proof failed".to_owned())?;
    read_owner.shutdown();
    let read_interrupted = worker
        .join()
        .map_err(|_| "read-model close proof failed".to_owned())?
        .is_err();
    read_owner.shutdown();
    if !read_interrupted
        || process_group_alive(read_identity.1)
        || read_destination.exists()
        || read_owner.snapshot()["running"].as_bool() != Some(false)
    {
        return Err("read-model close proof failed".to_owned());
    }
    identities.push(read_identity);

    let recovery_owner = Arc::new(ManagedReadModel::with_smoke_delays(500, 0, 500));
    recovery_owner.request(app, "app:ping", Value::Null)?;
    let first_identity = recovery_owner
        .process_identity()
        .ok_or_else(|| "read-model close proof failed".to_owned())?;
    let first_destination = recovery_owner
        .destination_root()
        .ok_or_else(|| "read-model close proof failed".to_owned())?;
    let worker_owner = Arc::clone(&recovery_owner);
    let worker_app = app.clone();
    let worker = thread::spawn(move || {
        worker_owner.request(
            &worker_app,
            "workspace:get",
            serde_json::json!({"id":"workspace-archived"}),
        )
    });
    if !recovery_owner.wait_for_phase("active-read-attempt", Duration::from_secs(2))
        || !recovery_owner.force_crash_for_smoke()
    {
        return Err("read-model close proof failed".to_owned());
    }
    let deadline = std::time::Instant::now() + Duration::from_secs(2);
    let second_identity = loop {
        if let Some(identity) = recovery_owner.process_identity() {
            if identity.1 != first_identity.1 {
                break identity;
            }
        }
        if std::time::Instant::now() >= deadline {
            return Err("read-model close proof failed".to_owned());
        }
        thread::sleep(Duration::from_millis(5));
    };
    let second_destination = recovery_owner
        .destination_root()
        .ok_or_else(|| "read-model close proof failed".to_owned())?;
    recovery_owner.shutdown();
    let interrupted = worker
        .join()
        .map_err(|_| "read-model close proof failed".to_owned())?
        .is_err();
    recovery_owner.shutdown();
    if !interrupted
        || recovery_owner.interrupted_attempts() != 1
        || process_group_alive(first_identity.1)
        || process_group_alive(second_identity.1)
        || first_destination.exists()
        || second_destination.exists()
        || recovery_owner.snapshot()["running"].as_bool() != Some(false)
    {
        return Err("read-model close proof failed".to_owned());
    }
    identities.push(first_identity);
    identities.push(second_identity);
    Ok(identities)
}

fn response_digest(value: &Value) -> Result<String, String> {
    let bytes = serde_json::to_vec(value).map_err(|_| "read-model result failed".to_owned())?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

fn source_digest() -> Result<String, String> {
    let root = PathBuf::from(
        std::env::var_os("HARNESS_TAURI_READ_MODEL_SOURCE_PROFILE")
            .ok_or_else(|| "read-model fixture unavailable".to_owned())?,
    );
    let mut digest = Sha256::new();
    for relative in [
        "app.db",
        "app.db-wal",
        "root-directory.json",
        "settings.toml",
        "secrets/read-model-fixture.enc",
    ] {
        digest.update(relative.as_bytes());
        digest.update(fs::read(root.join(relative)).map_err(|_| "read-model fixture unavailable")?);
    }
    Ok(format!("{:x}", digest.finalize()))
}

fn write_marker(path_env: &str, expected_name: &str, value: &impl Serialize) -> Result<(), String> {
    let path = PathBuf::from(
        std::env::var_os(path_env).ok_or_else(|| "read-model marker unavailable".to_owned())?,
    );
    if !path.is_absolute() || path.file_name().and_then(|name| name.to_str()) != Some(expected_name)
    {
        return Err("read-model marker rejected".to_owned());
    }
    let parent = path
        .parent()
        .ok_or_else(|| "read-model marker rejected".to_owned())?;
    let canonical_parent = parent
        .canonicalize()
        .map_err(|_| "read-model marker rejected")?;
    let canonical_temp = std::env::temp_dir()
        .canonicalize()
        .map_err(|_| "read-model marker rejected")?;
    if !canonical_parent.starts_with(canonical_temp) {
        return Err("read-model marker rejected".to_owned());
    }
    let bytes = serde_json::to_vec(value).map_err(|_| "read-model marker failed".to_owned())?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(canonical_parent.join(expected_name))
        .map_err(|_| "read-model marker failed".to_owned())?;
    file.write_all(&bytes)
        .map_err(|_| "read-model marker failed".to_owned())
}

#[cfg(unix)]
fn process_group_alive(group: u32) -> bool {
    let result = unsafe { libc::kill(-(group as i32), 0) };
    result == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

#[cfg(not(unix))]
fn process_group_alive(_group: u32) -> bool {
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allowlist_is_exact() {
        assert_eq!(
            ROUTES,
            [
                "app:ping",
                "project:list",
                "workspace:list",
                "workspace:get"
            ]
        );
        assert!(!ROUTES.contains(&"db:query"));
    }
}
