use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};

use rand::RngCore;
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use crate::{
    process_group::process_group_is_alive,
    supervisor::{ManagedSidecar, SupervisorSnapshot},
};

#[tauri::command]
pub fn sidecar_status(state: State<'_, ManagedSidecar>) -> SupervisorSnapshot {
    state.snapshot()
}

#[tauri::command]
pub fn sidecar_start(
    app: AppHandle,
    state: State<'_, ManagedSidecar>,
) -> Result<SupervisorSnapshot, String> {
    let resource_root = app
        .path()
        .resource_dir()
        .map_err(|_| "sidecar resource root unavailable".to_owned())?;
    let script_path = resource_root.join("sidecar/main.js");
    let temp_root = isolated_temp_root()?;
    if let Err(error) = state.start(
        &app,
        &resource_root,
        &script_path,
        &temp_root,
        expected_architecture(),
    ) {
        let _ = fs::remove_dir_all(&temp_root);
        return Err(error.to_string());
    }
    Ok(state.snapshot())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmokeResult {
    schema_version: u32,
    protocol_version: u32,
    node_version: String,
    node_module_abi: String,
    architecture: String,
    better_sqlite3_version: String,
    node_pty_version: String,
    native_modules: bool,
    sqlite: bool,
    pty_input: bool,
    pty_unicode: bool,
    pty_resize: bool,
    pty_exit: bool,
    pty_nonzero: bool,
    pty_bytes: u64,
    pty_sha256: String,
    max_in_flight_bytes: u64,
    backpressure_paused: bool,
    cancellation: bool,
    crash_recovery: bool,
    restart_count: u8,
    deterministic_shutdown: bool,
    pty_command_helper: bool,
    mcp_launcher_helper: bool,
    claude_hook_helper: bool,
    helper_grandchild: bool,
    helper_environment_clean: bool,
    temp_root_removed: bool,
    lifecycle_scenario: String,
    cancel_in_progress_at_close: bool,
    recovery_in_progress_at_close: bool,
    active_crash_observed: bool,
    pending_failed_exactly_once: bool,
    no_replay_observed: bool,
    old_process_group_gone: bool,
    fault_failure_observed: bool,
    fault_category: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PidLedger {
    schema_version: u32,
    pids: Vec<u32>,
    process_groups: Vec<u32>,
}

#[tauri::command]
pub async fn sidecar_run_proof(
    app: AppHandle,
    state: State<'_, ManagedSidecar>,
) -> Result<SmokeResult, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || run_sidecar_proof(app, state))
        .await
        .map_err(|_| "sidecar proof task failed".to_owned())?
}

fn run_sidecar_proof(app: AppHandle, state: ManagedSidecar) -> Result<SmokeResult, String> {
    eprintln!("[tauri-sidecar] proof:readiness");
    state
        .wait_ready(Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    eprintln!("[tauri-sidecar] proof:native");
    let readiness = state
        .request("native_probe", Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    eprintln!("[tauri-sidecar] proof:sqlite");
    let sqlite = state
        .request("sqlite_roundtrip", Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    eprintln!("[tauri-sidecar] proof:pty-semantics");
    let semantics = state
        .request("pty_semantics", Duration::from_secs(10))
        .map_err(|error| error.to_string())?;
    eprintln!("[tauri-sidecar] proof:pty-throughput");
    let throughput = state
        .stream_throughput(Duration::from_secs(30))
        .map_err(|error| error.to_string())?;
    eprintln!("[tauri-sidecar] proof:pty-cancel");
    let cancellation = state
        .request("pty_cancel", Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    eprintln!("[tauri-sidecar] proof:helpers");
    let helpers = state
        .request("helper_proof", Duration::from_secs(10))
        .map_err(|error| error.to_string())?;

    eprintln!("[tauri-sidecar] proof:crash-recovery");
    let first_generation = state.snapshot().generation;
    if state.request("crash", Duration::from_secs(5)).is_ok() {
        return Err("sidecar crash fixture did not terminate".to_owned());
    }
    state
        .wait_ready(Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    let recovered = state.snapshot();
    let scenario = lifecycle_scenario()?;
    let mut result = SmokeResult {
        schema_version: 1,
        protocol_version: required_u64(&readiness, "protocolVersion")? as u32,
        node_version: required_str(&readiness, "nodeVersion")?.to_owned(),
        node_module_abi: required_str(&readiness, "nodeModuleAbi")?.to_owned(),
        architecture: required_str(&readiness, "architecture")?.to_owned(),
        better_sqlite3_version: required_str(&readiness, "betterSqlite3Version")?.to_owned(),
        node_pty_version: required_str(&readiness, "nodePtyVersion")?.to_owned(),
        native_modules: required_bool(&readiness, "betterSqlite3")?
            && required_bool(&readiness, "nodePty")?,
        sqlite: required_bool(&sqlite, "written")?
            && required_bool(&sqlite, "read")?
            && required_bool(&sqlite, "closed")?,
        pty_input: required_bool(&semantics, "input")?,
        pty_unicode: required_bool(&semantics, "unicode")?,
        pty_resize: required_bool(&semantics, "resize")?,
        pty_exit: required_bool(&semantics, "cleanExit")?,
        pty_nonzero: required_bool(&semantics, "nonzeroExit")?,
        pty_bytes: required_u64(&throughput, "bytes")?,
        pty_sha256: required_str(&throughput, "sha256")?.to_owned(),
        max_in_flight_bytes: required_u64(&throughput, "maxInFlightBytes")?,
        backpressure_paused: required_bool(&throughput, "paused")?,
        cancellation: required_bool(&cancellation, "cancelled")?,
        crash_recovery: recovered.phase == crate::supervisor::SupervisorPhase::Ready
            && recovered.generation > first_generation,
        restart_count: recovered.restart_count,
        deterministic_shutdown: false,
        pty_command_helper: required_bool(&helpers, "ptyCommand")?,
        mcp_launcher_helper: required_bool(&helpers, "mcpLauncher")?,
        claude_hook_helper: required_bool(&helpers, "claudeHook")?,
        helper_grandchild: required_bool(&helpers, "grandchild")?,
        helper_environment_clean: required_bool(&helpers, "environmentClean")?,
        temp_root_removed: false,
        lifecycle_scenario: scenario.clone(),
        cancel_in_progress_at_close: false,
        recovery_in_progress_at_close: false,
        active_crash_observed: false,
        pending_failed_exactly_once: false,
        no_replay_observed: false,
        old_process_group_gone: false,
        fault_failure_observed: false,
        fault_category: None,
    };
    eprintln!("[tauri-sidecar] proof:shutdown");
    let mut pids = vec![std::process::id()];
    append_pids(&mut pids, &semantics)?;
    append_pids(&mut pids, &throughput)?;
    append_pids(&mut pids, &cancellation)?;
    append_pids(&mut pids, &helpers)?;
    let lifecycle = exercise_lifecycle(&app, &state, &scenario, &mut pids)?;
    let process_groups = state.process_groups();
    pids.extend(state.owned_pids());
    pids.sort_unstable();
    pids.dedup();
    result.deterministic_shutdown = lifecycle.shutdown_observed;
    result.temp_root_removed = lifecycle.shutdown_observed;
    result.cancel_in_progress_at_close = lifecycle.cancel_in_progress_at_close;
    result.recovery_in_progress_at_close = lifecycle.recovery_in_progress_at_close;
    result.active_crash_observed = lifecycle.active_crash_observed;
    result.pending_failed_exactly_once = lifecycle.pending_failed_exactly_once;
    result.no_replay_observed = lifecycle.no_replay_observed;
    result.old_process_group_gone = lifecycle.old_process_group_gone;
    result.fault_failure_observed = lifecycle.fault_failure_observed;
    result.fault_category = lifecycle.fault_category;
    write_pid_ledger(&pids, &process_groups)?;
    write_smoke_result(&result)?;
    app.exit(0);
    Ok(result)
}

struct LifecycleOutcome {
    shutdown_observed: bool,
    cancel_in_progress_at_close: bool,
    recovery_in_progress_at_close: bool,
    active_crash_observed: bool,
    pending_failed_exactly_once: bool,
    no_replay_observed: bool,
    old_process_group_gone: bool,
    fault_failure_observed: bool,
    fault_category: Option<String>,
}

impl LifecycleOutcome {
    fn stopped(shutdown_observed: bool) -> Self {
        Self {
            shutdown_observed,
            cancel_in_progress_at_close: false,
            recovery_in_progress_at_close: false,
            active_crash_observed: false,
            pending_failed_exactly_once: false,
            no_replay_observed: false,
            old_process_group_gone: false,
            fault_failure_observed: false,
            fault_category: None,
        }
    }
}

fn exercise_lifecycle(
    app: &AppHandle,
    state: &ManagedSidecar,
    scenario: &str,
    pids: &mut Vec<u32>,
) -> Result<LifecycleOutcome, String> {
    let first_shutdown = state.shutdown();
    if scenario == "normal" {
        return Ok(LifecycleOutcome::stopped(first_shutdown));
    }

    let resource_root = app
        .path()
        .resource_dir()
        .map_err(|_| "sidecar resource root unavailable".to_owned())?;
    let script_path = resource_root.join("sidecar/main.js");
    let temp_root = isolated_temp_root()?;
    let fault = fault_mode_for_scenario(scenario);
    let start_result = if let Some((mode, _)) = fault {
        state.start_fault(
            app,
            &resource_root,
            &script_path,
            &temp_root,
            expected_architecture(),
            mode,
        )
    } else {
        state.start(
            app,
            &resource_root,
            &script_path,
            &temp_root,
            expected_architecture(),
        )
    };
    if let Err(error) = start_result {
        let _ = fs::remove_dir_all(temp_root);
        return Err(error.to_string());
    }

    if let Some((_, expected_category)) = fault {
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while state.snapshot().phase != crate::supervisor::SupervisorPhase::Failed
            && std::time::Instant::now() < deadline
        {
            std::thread::sleep(Duration::from_millis(10));
        }
        let snapshot = state.snapshot();
        let observed = snapshot.phase == crate::supervisor::SupervisorPhase::Failed
            && snapshot.restart_count == 1
            && snapshot.last_failure_category.as_deref() == Some(expected_category);
        let stopped = state.shutdown();
        return Ok(LifecycleOutcome {
            shutdown_observed: first_shutdown && stopped,
            fault_failure_observed: observed,
            fault_category: snapshot.last_failure_category,
            ..LifecycleOutcome::stopped(false)
        });
    }

    if scenario == "startup" {
        return Ok(LifecycleOutcome {
            shutdown_observed: first_shutdown && state.shutdown(),
            ..LifecycleOutcome::stopped(false)
        });
    }
    state
        .wait_ready(Duration::from_secs(5))
        .map_err(|error| error.to_string())?;

    if scenario == "helper-grandchild" {
        let held = state
            .request("lifecycle_helper_hold", Duration::from_secs(5))
            .map_err(|error| error.to_string())?;
        append_pids(pids, &held)?;
        return Ok(LifecycleOutcome {
            shutdown_observed: first_shutdown && state.shutdown(),
            ..LifecycleOutcome::stopped(false)
        });
    }

    if scenario == "cancelling-pty" {
        let held = state
            .request("lifecycle_cancellation_hold", Duration::from_secs(5))
            .map_err(|error| error.to_string())?;
        append_pids(pids, &held)?;
        let synchronized = required_bool(&held, "cancelInProgress")?;
        return Ok(LifecycleOutcome {
            shutdown_observed: first_shutdown && state.shutdown(),
            cancel_in_progress_at_close: synchronized,
            ..LifecycleOutcome::stopped(false)
        });
    }

    if scenario == "recovery" {
        let generation = state.snapshot().generation;
        let crash_state = state.clone();
        let crash =
            std::thread::spawn(move || crash_state.request("crash", Duration::from_secs(5)));
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        let mut observed = false;
        while std::time::Instant::now() < deadline {
            let snapshot = state.snapshot();
            if snapshot.phase == crate::supervisor::SupervisorPhase::Starting
                && snapshot.generation > generation
            {
                observed = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        let stopped = state.shutdown();
        let interrupted = crash
            .join()
            .map_err(|_| "sidecar lifecycle task failed".to_owned())?
            .is_err();
        return Ok(LifecycleOutcome {
            shutdown_observed: first_shutdown && stopped && interrupted,
            recovery_in_progress_at_close: observed,
            ..LifecycleOutcome::stopped(false)
        });
    }

    if let Some((route, marker_name)) = crash_spec(scenario) {
        let old_generation = state.snapshot().generation;
        let old_group = state
            .pid()
            .ok_or_else(|| "sidecar lifecycle process unavailable".to_owned())?;
        let crash_state = state.clone();
        let worker =
            std::thread::spawn(move || crash_state.request(route, Duration::from_secs(10)));
        let marker = wait_for_marker(&temp_root, marker_name, Duration::from_secs(3))?;
        append_pids(pids, &marker)?;
        let failed_once = worker
            .join()
            .map_err(|_| "sidecar lifecycle task failed".to_owned())?
            .is_err();
        state
            .wait_ready(Duration::from_secs(5))
            .map_err(|error| error.to_string())?;
        let recovered = state.snapshot();
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while process_group_is_alive(old_group) && std::time::Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        let descendants_gone = marker
            .get("pids")
            .and_then(Value::as_array)
            .is_some_and(|values| {
                values.iter().all(|value| {
                    value
                        .as_u64()
                        .and_then(|pid| u32::try_from(pid).ok())
                        .is_none_or(|pid| !pid_is_alive(pid))
                })
            });
        let no_replay = recovered.phase == crate::supervisor::SupervisorPhase::Ready
            && recovered.generation > old_generation
            && recovered.pending_count == 0
            && recovered.restart_count == 1;
        let group_gone = !process_group_is_alive(old_group) && descendants_gone;
        let stopped = state.shutdown();
        return Ok(LifecycleOutcome {
            shutdown_observed: first_shutdown && stopped,
            active_crash_observed: true,
            pending_failed_exactly_once: failed_once && recovered.pending_count == 0,
            no_replay_observed: no_replay,
            old_process_group_gone: group_gone,
            ..LifecycleOutcome::stopped(false)
        });
    }

    let worker_state = state.clone();
    let worker = if scenario == "database" {
        std::thread::spawn(move || {
            worker_state.request("lifecycle_database_hold", Duration::from_secs(10))
        })
    } else if scenario == "paused-pty" {
        std::thread::spawn(move || worker_state.stream_throughput(Duration::from_secs(10)))
    } else {
        return Err("sidecar lifecycle scenario rejected".to_owned());
    };
    std::thread::sleep(Duration::from_millis(100));
    let stopped = state.shutdown();
    let interrupted = worker
        .join()
        .map_err(|_| "sidecar lifecycle task failed".to_owned())?
        .is_err();
    Ok(LifecycleOutcome {
        shutdown_observed: first_shutdown && stopped && interrupted,
        ..LifecycleOutcome::stopped(false)
    })
}

fn crash_spec(scenario: &str) -> Option<(&'static str, &'static str)> {
    match scenario {
        "crash-database" => Some(("crash_database_active", "crash-database.json")),
        "crash-paused-pty" => Some(("crash_paused_pty", "crash-paused-pty.json")),
        "crash-helper-grandchild" => Some(("crash_helper_active", "crash-helper.json")),
        _ => None,
    }
}

fn fault_mode_for_scenario(scenario: &str) -> Option<(&'static str, &'static str)> {
    match scenario {
        "fault-startup-timeout" => Some(("startup-timeout", "startup-timeout")),
        "fault-early-exit" => Some(("early-exit", "terminated")),
        "fault-stderr-flood" => Some(("stderr-flood", "stderr-limit")),
        "fault-native-readiness" => Some(("native-failure", "native-readiness")),
        "fault-stdout-contamination" => Some(("stdout-contamination", "protocol")),
        _ => None,
    }
}

fn wait_for_marker(root: &Path, name: &str, timeout: Duration) -> Result<Value, String> {
    let path = root.join(name);
    let deadline = std::time::Instant::now() + timeout;
    while std::time::Instant::now() < deadline {
        match fs::read(&path) {
            Ok(bytes) => {
                return serde_json::from_slice(&bytes)
                    .map_err(|_| "sidecar lifecycle marker invalid".to_owned())
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(_) => return Err("sidecar lifecycle marker unavailable".to_owned()),
        }
    }
    Err("sidecar lifecycle synchronization timed out".to_owned())
}

#[cfg(unix)]
fn pid_is_alive(pid: u32) -> bool {
    let result = unsafe { libc::kill(pid as libc::pid_t, 0) };
    result == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

#[cfg(not(unix))]
fn pid_is_alive(_pid: u32) -> bool {
    true
}

fn required_bool(value: &Value, key: &str) -> Result<bool, String> {
    value
        .get(key)
        .and_then(Value::as_bool)
        .ok_or_else(|| "sidecar proof response invalid".to_owned())
}

fn required_u64(value: &Value, key: &str) -> Result<u64, String> {
    value
        .get(key)
        .and_then(Value::as_u64)
        .ok_or_else(|| "sidecar proof response invalid".to_owned())
}

fn required_str<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| "sidecar proof response invalid".to_owned())
}

fn append_pids(destination: &mut Vec<u32>, value: &Value) -> Result<(), String> {
    let pids = value
        .get("pids")
        .and_then(Value::as_array)
        .ok_or_else(|| "sidecar proof response invalid".to_owned())?;
    for pid in pids {
        let pid = pid
            .as_u64()
            .and_then(|value| u32::try_from(value).ok())
            .filter(|value| *value > 0)
            .ok_or_else(|| "sidecar proof response invalid".to_owned())?;
        destination.push(pid);
    }
    Ok(())
}

fn write_pid_ledger(pids: &[u32], process_groups: &[u32]) -> Result<(), String> {
    let path = smoke_path("HARNESS_TAURI_SIDECAR_PID_LEDGER", "pids.json")?;
    write_json_create_new(
        &path,
        &PidLedger {
            schema_version: 1,
            pids: pids.to_vec(),
            process_groups: process_groups.to_vec(),
        },
    )
}

fn write_smoke_result(result: &SmokeResult) -> Result<(), String> {
    let path = smoke_path("HARNESS_TAURI_SIDECAR_SMOKE_RESULT", "result.json")?;
    write_json_create_new(&path, result)
}

fn smoke_path(variable: &str, expected_name: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(
        std::env::var_os(variable).ok_or_else(|| "smoke marker unavailable".to_owned())?,
    );
    if !path.is_absolute() || path.file_name().and_then(|name| name.to_str()) != Some(expected_name)
    {
        return Err("smoke marker rejected".to_owned());
    }
    let parent = path
        .parent()
        .ok_or_else(|| "smoke marker rejected".to_owned())?;
    let canonical_parent = parent
        .canonicalize()
        .map_err(|_| "smoke marker rejected".to_owned())?;
    let canonical_temp = std::env::temp_dir()
        .canonicalize()
        .map_err(|_| "smoke marker rejected".to_owned())?;
    if !canonical_parent.starts_with(canonical_temp) {
        return Err("smoke marker rejected".to_owned());
    }
    Ok(canonical_parent.join(expected_name))
}

fn write_json_create_new(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let encoded = serde_json::to_vec(value).map_err(|_| "smoke result invalid".to_owned())?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|_| "smoke marker write failed".to_owned())?;
    file.write_all(&encoded)
        .map_err(|_| "smoke marker write failed".to_owned())
}

fn isolated_temp_root() -> Result<PathBuf, String> {
    #[cfg(unix)]
    use std::os::unix::fs::DirBuilderExt;

    for _ in 0..8 {
        let mut random = [0_u8; 16];
        rand::thread_rng().fill_bytes(&mut random);
        let suffix = random
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        let path = std::env::temp_dir().join(format!("harness-tauri-sidecar-spike-{suffix}"));
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        builder.mode(0o700);
        match builder.create(&path) {
            Ok(()) => {
                return path
                    .canonicalize()
                    .map_err(|_| "sidecar temp root unavailable".to_owned())
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err("sidecar temp root unavailable".to_owned()),
        }
    }
    Err("sidecar temp root unavailable".to_owned())
}

fn lifecycle_scenario() -> Result<String, String> {
    let scenario =
        std::env::var("HARNESS_TAURI_SIDECAR_SCENARIO").unwrap_or_else(|_| "normal".to_owned());
    if matches!(
        scenario.as_str(),
        "normal"
            | "startup"
            | "database"
            | "paused-pty"
            | "recovery"
            | "helper-grandchild"
            | "cancelling-pty"
            | "crash-database"
            | "crash-paused-pty"
            | "crash-helper-grandchild"
            | "fault-startup-timeout"
            | "fault-early-exit"
            | "fault-stderr-flood"
            | "fault-native-readiness"
            | "fault-stdout-contamination"
    ) {
        Ok(scenario)
    } else {
        Err("sidecar lifecycle scenario rejected".to_owned())
    }
}

#[cfg(target_arch = "aarch64")]
fn expected_architecture() -> &'static str {
    "arm64"
}

#[cfg(target_arch = "x86_64")]
fn expected_architecture() -> &'static str {
    "x64"
}
