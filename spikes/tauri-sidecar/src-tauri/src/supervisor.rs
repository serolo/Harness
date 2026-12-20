use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Runtime};
use tauri_plugin_shell::{process::CommandEvent, ShellExt};

use crate::{
    process_group::OwnedSidecar,
    protocol::{
        encode_authenticated_frame, encode_bootstrap, Bootstrap, FrameBody, FrameDecoder,
        ProtocolError, MAX_LIVE_REQUESTS, PROTOCOL_VERSION,
    },
};

const MAX_RESTARTS: u8 = 1;
const MAX_STDERR_BYTES: usize = 8 * 1024;
const EXPECTED_NODE_VERSION: &str = "v22.12.0";
const EXPECTED_NODE_ABI: &str = "127";
const PTY_CHUNK_BYTES: usize = 32 * 1024;
const PTY_STREAM_BYTES: usize = 10 * 1024 * 1024;

type PendingResult = Result<Value, SidecarError>;
type PreparedRequest = (String, Vec<u8>, mpsc::Receiver<PendingResult>);

#[derive(Clone, Copy)]
struct LaunchOptions {
    expected_architecture: &'static str,
    fault_mode: Option<&'static str>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SupervisorPhase {
    Starting,
    Ready,
    Recovering,
    Failed,
    ShuttingDown,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SupervisorSnapshot {
    pub phase: SupervisorPhase,
    pub generation: u64,
    pub restart_count: u8,
    pub pending_count: usize,
    pub last_failure_category: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RuntimeReadiness {
    pub protocol_version: u32,
    pub node_version: String,
    pub node_module_abi: String,
    pub architecture: String,
    pub platform: String,
    pub better_sqlite3: bool,
    pub better_sqlite3_version: String,
    pub node_pty: bool,
    pub node_pty_version: String,
}

impl RuntimeReadiness {
    pub fn validate(&self, expected_architecture: &str) -> Result<(), SidecarError> {
        if self.protocol_version != PROTOCOL_VERSION {
            return Err(SidecarError::new("protocol-version"));
        }
        if self.node_version != EXPECTED_NODE_VERSION || self.node_module_abi != EXPECTED_NODE_ABI {
            return Err(SidecarError::new("runtime-abi"));
        }
        if self.platform != "darwin" || self.architecture != expected_architecture {
            return Err(SidecarError::new("runtime-architecture"));
        }
        if !self.better_sqlite3
            || self.better_sqlite3_version != "12.11.1"
            || !self.node_pty
            || self.node_pty_version != "1.1.0"
        {
            return Err(SidecarError::new("native-readiness"));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SidecarError {
    category: &'static str,
}

impl SidecarError {
    pub const fn new(category: &'static str) -> Self {
        Self { category }
    }

    pub const fn category(&self) -> &'static str {
        self.category
    }
}

impl std::fmt::Display for SidecarError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "sidecar unavailable ({})", self.category)
    }
}

impl std::error::Error for SidecarError {}

#[derive(Debug)]
pub struct FailureOutcome {
    pub failed_request_ids: Vec<String>,
    pub restart_allowed: bool,
}

#[derive(Debug)]
pub struct SupervisorState {
    phase: SupervisorPhase,
    generation: u64,
    restart_count: u8,
    pending: HashSet<String>,
    last_failure_category: Option<String>,
}

impl Default for SupervisorState {
    fn default() -> Self {
        Self {
            phase: SupervisorPhase::Stopped,
            generation: 0,
            restart_count: 0,
            pending: HashSet::new(),
            last_failure_category: None,
        }
    }
}

impl SupervisorState {
    pub fn snapshot(&self) -> SupervisorSnapshot {
        SupervisorSnapshot {
            phase: self.phase,
            generation: self.generation,
            restart_count: self.restart_count,
            pending_count: self.pending.len(),
            last_failure_category: self.last_failure_category.clone(),
        }
    }

    pub fn begin_launch(&mut self) -> Result<u64, SidecarError> {
        if !matches!(
            self.phase,
            SupervisorPhase::Stopped | SupervisorPhase::Recovering
        ) {
            return Err(SidecarError::new("invalid-state"));
        }
        if self.phase == SupervisorPhase::Stopped {
            self.restart_count = 0;
            self.last_failure_category = None;
        }
        self.generation = self
            .generation
            .checked_add(1)
            .ok_or_else(|| SidecarError::new("generation-exhausted"))?;
        self.phase = SupervisorPhase::Starting;
        Ok(self.generation)
    }

    pub fn mark_ready(&mut self, generation: u64) -> Result<(), SidecarError> {
        if self.phase != SupervisorPhase::Starting || self.generation != generation {
            return Err(SidecarError::new("stale-generation"));
        }
        self.phase = SupervisorPhase::Ready;
        Ok(())
    }

    pub fn begin_request(&mut self, request_id: &str) -> Result<(), SidecarError> {
        if self.phase != SupervisorPhase::Ready {
            return Err(SidecarError::new("not-ready"));
        }
        if request_id.is_empty() || request_id.len() > 128 {
            return Err(SidecarError::new("request-id"));
        }
        if self.pending.contains(request_id) {
            return Err(SidecarError::new("duplicate-id"));
        }
        if self.pending.len() >= MAX_LIVE_REQUESTS {
            return Err(SidecarError::new("request-capacity"));
        }
        self.pending.insert(request_id.to_owned());
        Ok(())
    }

    pub fn finish_request(&mut self, generation: u64, request_id: &str) -> bool {
        generation == self.generation && self.pending.remove(request_id)
    }

    pub fn fail_generation(&mut self, generation: u64) -> FailureOutcome {
        if generation != self.generation
            || matches!(
                self.phase,
                SupervisorPhase::Recovering | SupervisorPhase::Failed | SupervisorPhase::Stopped
            )
        {
            return FailureOutcome {
                failed_request_ids: Vec::new(),
                restart_allowed: false,
            };
        }
        let failed_request_ids = self.pending.drain().collect();
        let restart_allowed = !matches!(
            self.phase,
            SupervisorPhase::ShuttingDown | SupervisorPhase::Stopped
        ) && self.restart_count < MAX_RESTARTS;
        if restart_allowed {
            self.restart_count += 1;
            self.phase = SupervisorPhase::Recovering;
        } else if self.phase == SupervisorPhase::ShuttingDown {
            self.phase = SupervisorPhase::Stopped;
        } else {
            self.phase = SupervisorPhase::Failed;
        }
        FailureOutcome {
            failed_request_ids,
            restart_allowed,
        }
    }

    pub fn begin_shutdown(&mut self) -> Vec<String> {
        if self.phase == SupervisorPhase::Stopped {
            return Vec::new();
        }
        self.phase = SupervisorPhase::ShuttingDown;
        self.pending.drain().collect()
    }

    pub fn mark_stopped(&mut self) {
        self.pending.clear();
        self.phase = SupervisorPhase::Stopped;
    }

    pub fn mark_failed(&mut self) {
        self.pending.clear();
        self.phase = SupervisorPhase::Failed;
    }

    pub fn record_failure(&mut self, category: &str) {
        self.last_failure_category = Some(category.to_owned());
    }
}

#[derive(Clone, Default)]
pub struct SidecarSupervisor {
    state: Arc<Mutex<SupervisorState>>,
    transport: Arc<Mutex<SessionTransport>>,
    owned_pids: Arc<Mutex<Vec<u32>>>,
    descendant_pids: Arc<Mutex<Vec<u32>>>,
}

#[derive(Default)]
struct SessionTransport {
    key: Option<[u8; 32]>,
    generation: u64,
    next_sequence: u64,
    next_request: u64,
    pending: HashMap<String, mpsc::Sender<PendingResult>>,
}

#[derive(Clone)]
pub struct ManagedSidecar {
    supervisor: SidecarSupervisor,
    process: Arc<Mutex<Option<OwnedSidecar>>>,
    temp_root: Arc<Mutex<Option<PathBuf>>>,
}

impl Default for ManagedSidecar {
    fn default() -> Self {
        Self {
            supervisor: SidecarSupervisor::new(),
            process: Arc::new(Mutex::new(None)),
            temp_root: Arc::new(Mutex::new(None)),
        }
    }
}

impl ManagedSidecar {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn snapshot(&self) -> SupervisorSnapshot {
        self.supervisor.snapshot()
    }

    pub fn start<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        resource_root: &Path,
        script_path: &Path,
        temp_root: &Path,
        expected_architecture: &'static str,
    ) -> Result<(), SidecarError> {
        self.start_with_fault(
            app,
            resource_root,
            script_path,
            temp_root,
            expected_architecture,
            None,
        )
    }

    pub fn start_fault<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        resource_root: &Path,
        script_path: &Path,
        temp_root: &Path,
        expected_architecture: &'static str,
        fault_mode: &'static str,
    ) -> Result<(), SidecarError> {
        self.start_with_fault(
            app,
            resource_root,
            script_path,
            temp_root,
            expected_architecture,
            Some(fault_mode),
        )
    }

    fn start_with_fault<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        resource_root: &Path,
        script_path: &Path,
        temp_root: &Path,
        expected_architecture: &'static str,
        fault_mode: Option<&'static str>,
    ) -> Result<(), SidecarError> {
        let process = self
            .process
            .lock()
            .map_err(|_| SidecarError::new("process-state"))?;
        if process.is_some() {
            return Err(SidecarError::new("already-running"));
        }
        drop(process);
        *self
            .temp_root
            .lock()
            .map_err(|_| SidecarError::new("temp-state"))? = Some(temp_root.to_path_buf());
        self.supervisor.launch(
            app,
            resource_root,
            script_path,
            temp_root,
            Arc::clone(&self.process),
            LaunchOptions {
                expected_architecture,
                fault_mode,
            },
        )?;
        Ok(())
    }

    pub fn wait_ready(&self, timeout: Duration) -> Result<(), SidecarError> {
        let deadline = Instant::now() + timeout;
        loop {
            match self.snapshot().phase {
                SupervisorPhase::Ready => return Ok(()),
                SupervisorPhase::Failed | SupervisorPhase::Stopped => {
                    return Err(SidecarError::new("startup-failed"));
                }
                _ if Instant::now() >= deadline => {
                    return Err(SidecarError::new("startup-timeout"));
                }
                _ => thread::sleep(Duration::from_millis(20)),
            }
        }
    }

    pub fn request(&self, route: &str, timeout: Duration) -> Result<Value, SidecarError> {
        self.supervisor.request(&self.process, route, timeout)
    }

    pub fn stream_throughput(&self, timeout: Duration) -> Result<Value, SidecarError> {
        self.supervisor.stream_throughput(&self.process, timeout)
    }

    pub fn pid(&self) -> Option<u32> {
        self.process
            .lock()
            .ok()
            .and_then(|process| process.as_ref().map(OwnedSidecar::pid))
    }

    pub fn owned_pids(&self) -> Vec<u32> {
        let mut owned = self
            .supervisor
            .owned_pids
            .lock()
            .map(|pids| pids.clone())
            .unwrap_or_default();
        if let Ok(descendants) = self.supervisor.descendant_pids.lock() {
            owned.extend(descendants.iter().copied());
        }
        owned.sort_unstable();
        owned.dedup();
        owned
    }

    pub fn process_groups(&self) -> Vec<u32> {
        self.supervisor
            .owned_pids
            .lock()
            .map(|pids| pids.clone())
            .unwrap_or_default()
    }

    pub fn shutdown(&self) -> bool {
        self.supervisor.begin_shutdown();
        let _ = self
            .supervisor
            .send_shutdown(&self.process, Duration::from_millis(750));
        let graceful_deadline = Instant::now() + Duration::from_millis(500);
        while self.pid().is_some() && Instant::now() < graceful_deadline {
            thread::sleep(Duration::from_millis(10));
        }
        let process = self.process.lock().ok().and_then(|mut owner| owner.take());
        let mut stopped = true;
        if let Some(process) = process {
            if !process.wait_for_group_exit(Duration::from_millis(50)) {
                let _ = process.terminate_group();
            }
            let _ = process.wait_for_group_exit(Duration::from_millis(500));
            stopped = process.kill_and_reap().is_ok();
        }
        if let Ok(mut state) = self.supervisor.lock() {
            state.mark_stopped();
        }
        if let Ok(mut root) = self.temp_root.lock() {
            if let Some(path) = root.take() {
                stopped &= match std::fs::remove_dir_all(path) {
                    Ok(()) => true,
                    Err(error) => error.kind() == std::io::ErrorKind::NotFound,
                };
            }
        }
        stopped && self.pid().is_none() && self.snapshot().phase == SupervisorPhase::Stopped
    }
}

impl SidecarSupervisor {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> Result<MutexGuard<'_, SupervisorState>, SidecarError> {
        self.state
            .lock()
            .map_err(|_| SidecarError::new("state-unavailable"))
    }

    pub fn snapshot(&self) -> SupervisorSnapshot {
        self.lock()
            .map(|state| state.snapshot())
            .unwrap_or(SupervisorSnapshot {
                phase: SupervisorPhase::Failed,
                generation: 0,
                restart_count: 0,
                pending_count: 0,
                last_failure_category: None,
            })
    }

    pub fn begin_shutdown(&self) {
        let failed = self
            .lock()
            .map(|mut state| state.begin_shutdown())
            .unwrap_or_default();
        if let Ok(mut transport) = self.transport.lock() {
            for request_id in failed {
                if let Some(sender) = transport.pending.remove(&request_id) {
                    let _ = sender.send(Err(SidecarError::new("sidecar-unavailable")));
                }
            }
        }
    }

    fn launch<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        resource_root: &Path,
        script_path: &Path,
        temp_root: &Path,
        process_owner: Arc<Mutex<Option<OwnedSidecar>>>,
        options: LaunchOptions,
    ) -> Result<(), SidecarError> {
        let script = confined_existing_path(resource_root, script_path)?;
        let temp = temp_root
            .canonicalize()
            .map_err(|_| SidecarError::new("temp-root"))?;
        let generation = self.lock()?.begin_launch()?;
        let mut key = [0_u8; 32];
        rand::thread_rng().fill_bytes(&mut key);
        {
            let mut transport = self
                .transport
                .lock()
                .map_err(|_| SidecarError::new("transport-state"))?;
            transport.key = Some(key);
            transport.generation = generation;
            transport.next_sequence = 1;
            transport.pending.clear();
        }
        let command = app
            .shell()
            .sidecar("harness-node")
            .map_err(|_| SidecarError::new("runtime-missing"))?
            .arg(script.as_os_str());
        let command = if let Some(mode) = options.fault_mode {
            command.arg(format!("--fault-mode={mode}"))
        } else {
            command
        };
        let command = command
            .env_clear()
            .set_raw_out(true)
            .set_process_group(true)
            .kill_on_drop(true);
        let (mut receiver, child) = command
            .spawn()
            .map_err(|_| SidecarError::new("spawn-failed"))?;
        let mut owned = OwnedSidecar::new(child);
        let launched_pid = owned.pid();
        self.owned_pids
            .lock()
            .map_err(|_| SidecarError::new("process-state"))?
            .push(owned.pid());
        let bootstrap = encode_bootstrap(&Bootstrap {
            generation,
            key_base64: BASE64.encode(key),
            temp_root: temp.to_string_lossy().into_owned(),
        })
        .map_err(|_| SidecarError::new("bootstrap"))?;
        owned
            .write(&bootstrap)
            .map_err(|_| SidecarError::new("bootstrap-write"))?;
        *process_owner
            .lock()
            .map_err(|_| SidecarError::new("process-state"))? = Some(owned);

        let timeout_supervisor = self.clone();
        let timeout_app = app.clone();
        let timeout_resource_root = resource_root.to_path_buf();
        let timeout_script_path = script_path.to_path_buf();
        let timeout_temp_root = temp_root.to_path_buf();
        let timeout_owner = Arc::clone(&process_owner);
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(1));
            let snapshot = timeout_supervisor.snapshot();
            if snapshot.phase != SupervisorPhase::Starting || snapshot.generation != generation {
                return;
            }
            if let Ok(mut state) = timeout_supervisor.lock() {
                state.record_failure("startup-timeout");
            }
            let outcome = timeout_supervisor.fail_generation(generation);
            if let Ok(mut owner) = timeout_owner.lock() {
                if owner.as_ref().map(OwnedSidecar::pid) == Some(launched_pid) {
                    if let Some(process) = owner.take() {
                        let _ = process.kill_and_reap();
                    }
                }
            }
            if outcome.restart_allowed
                && timeout_supervisor
                    .launch(
                        &timeout_app,
                        &timeout_resource_root,
                        &timeout_script_path,
                        &timeout_temp_root,
                        Arc::clone(&timeout_owner),
                        options,
                    )
                    .is_err()
            {
                if let Ok(mut state) = timeout_supervisor.lock() {
                    state.mark_failed();
                }
                let _ = std::fs::remove_dir_all(timeout_temp_root);
            }
        });

        let supervisor = self.clone();
        let app = app.clone();
        let resource_root = resource_root.to_path_buf();
        let script_path = script_path.to_path_buf();
        let temp_root = temp_root.to_path_buf();
        let restart_owner = Arc::clone(&process_owner);
        tauri::async_runtime::spawn(async move {
            let mut decoder = FrameDecoder::new(key, generation, 1);
            let mut stderr_bytes = 0_usize;
            while let Some(event) = receiver.recv().await {
                let result = match event {
                    CommandEvent::Stdout(bytes) => process_stdout(
                        &supervisor,
                        &mut decoder,
                        generation,
                        options.expected_architecture,
                        &bytes,
                    ),
                    CommandEvent::Stderr(bytes) => {
                        stderr_bytes = stderr_bytes.saturating_add(bytes.len());
                        if stderr_bytes > MAX_STDERR_BYTES {
                            Err(SidecarError::new("stderr-limit"))
                        } else {
                            Ok(())
                        }
                    }
                    CommandEvent::Error(_) => Err(SidecarError::new("process-event")),
                    CommandEvent::Terminated(_) => Err(SidecarError::new("terminated")),
                    _ => Ok(()),
                };
                if let Err(error) = result {
                    let snapshot = supervisor.snapshot();
                    if snapshot.generation == generation
                        && !matches!(
                            snapshot.phase,
                            SupervisorPhase::Recovering
                                | SupervisorPhase::Failed
                                | SupervisorPhase::Stopped
                        )
                    {
                        if let Ok(mut state) = supervisor.lock() {
                            state.record_failure(error.category());
                        }
                    }
                    let outcome = supervisor.fail_generation(generation);
                    if let Ok(mut owner) = restart_owner.lock() {
                        if owner.as_ref().map(OwnedSidecar::pid) == Some(launched_pid) {
                            let process = owner.take().expect("matching process owner");
                            let _ = process.kill_and_reap();
                        }
                    }
                    if outcome.restart_allowed {
                        if supervisor
                            .launch(
                                &app,
                                &resource_root,
                                &script_path,
                                &temp_root,
                                Arc::clone(&restart_owner),
                                options,
                            )
                            .is_err()
                        {
                            if let Ok(mut state) = supervisor.lock() {
                                state.mark_failed();
                            }
                            let _ = std::fs::remove_dir_all(&temp_root);
                        }
                    } else if supervisor.snapshot().phase == SupervisorPhase::Failed {
                        let _ = std::fs::remove_dir_all(&temp_root);
                    }
                    break;
                }
            }
        });
        Ok(())
    }

    fn request(
        &self,
        process_owner: &Arc<Mutex<Option<OwnedSidecar>>>,
        route: &str,
        timeout: Duration,
    ) -> Result<Value, SidecarError> {
        let (request_id, encoded, receiver) = self.prepare_request(route, "request")?;
        process_owner
            .lock()
            .map_err(|_| SidecarError::new("process-state"))?
            .as_mut()
            .ok_or_else(|| SidecarError::new("process-unavailable"))?
            .write(&encoded)
            .map_err(|_| SidecarError::new("request-write"))?;
        match receiver.recv_timeout(timeout) {
            Ok(result) => result,
            Err(_) => {
                self.remove_pending(&request_id);
                Err(SidecarError::new("request-timeout"))
            }
        }
    }

    fn send_shutdown(
        &self,
        process_owner: &Arc<Mutex<Option<OwnedSidecar>>>,
        timeout: Duration,
    ) -> Result<Value, SidecarError> {
        let (request_id, encoded, receiver) = self.prepare_request("shutdown", "shutdown")?;
        process_owner
            .lock()
            .map_err(|_| SidecarError::new("process-state"))?
            .as_mut()
            .ok_or_else(|| SidecarError::new("process-unavailable"))?
            .write(&encoded)
            .map_err(|_| SidecarError::new("shutdown-write"))?;
        match receiver.recv_timeout(timeout) {
            Ok(result) => result,
            Err(_) => {
                self.remove_pending(&request_id);
                Err(SidecarError::new("shutdown-timeout"))
            }
        }
    }

    fn stream_throughput(
        &self,
        process_owner: &Arc<Mutex<Option<OwnedSidecar>>>,
        timeout: Duration,
    ) -> Result<Value, SidecarError> {
        let (request_id, encoded, receiver) =
            self.prepare_request("pty_credit_stream", "request")?;
        process_owner
            .lock()
            .map_err(|_| SidecarError::new("process-state"))?
            .as_mut()
            .ok_or_else(|| SidecarError::new("process-unavailable"))?
            .write(&encoded)
            .map_err(|_| SidecarError::new("request-write"))?;

        // Deliberately withhold credit so the packaged producer must pause.
        thread::sleep(Duration::from_millis(50));
        self.send_control(
            process_owner,
            &request_id,
            "stream_credit",
            json!({ "count": 8 }),
        )?;
        let deadline = Instant::now() + timeout;
        let mut bytes = 0_usize;
        let mut hash = Sha256::new();
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            let event = receiver.recv_timeout(remaining).map_err(|_| {
                let _ = self.send_control(process_owner, &request_id, "stream_cancel", json!({}));
                self.remove_pending(&request_id);
                SidecarError::new("stream-timeout")
            })??;
            match event.get("event").and_then(Value::as_str) {
                Some("chunk") => {
                    let encoded = event
                        .get("dataBase64")
                        .and_then(Value::as_str)
                        .ok_or_else(|| SidecarError::new("stream-shape"))?;
                    let chunk = BASE64
                        .decode(encoded)
                        .map_err(|_| SidecarError::new("stream-shape"))?;
                    if chunk.is_empty()
                        || chunk.len() > PTY_CHUNK_BYTES
                        || bytes.saturating_add(chunk.len()) > PTY_STREAM_BYTES
                    {
                        return Err(SidecarError::new("stream-bounds"));
                    }
                    bytes += chunk.len();
                    hash.update(&chunk);
                    self.send_control(
                        process_owner,
                        &request_id,
                        "stream_credit",
                        json!({ "count": 1 }),
                    )?;
                }
                Some("start") => {}
                Some("end") => {
                    if bytes != PTY_STREAM_BYTES {
                        return Err(SidecarError::new("stream-length"));
                    }
                    let payload = event
                        .get("payload")
                        .cloned()
                        .ok_or_else(|| SidecarError::new("stream-shape"))?;
                    return Ok(json!({
                        "bytes": bytes,
                        "sha256": format!("{:x}", hash.finalize()),
                        "maxInFlightBytes": payload.get("maxInFlightBytes").and_then(Value::as_u64),
                        "paused": payload.get("paused").and_then(Value::as_bool),
                        "cancelled": payload.get("cancelled").and_then(Value::as_bool),
                        "pids": payload.get("pids").cloned(),
                    }));
                }
                _ => return Err(SidecarError::new("stream-event")),
            }
        }
    }

    fn send_control(
        &self,
        process_owner: &Arc<Mutex<Option<OwnedSidecar>>>,
        request_id: &str,
        kind: &str,
        payload: Value,
    ) -> Result<(), SidecarError> {
        let encoded = {
            let mut transport = self
                .transport
                .lock()
                .map_err(|_| SidecarError::new("transport-state"))?;
            if !transport.pending.contains_key(request_id) {
                return Err(SidecarError::new("stream-closed"));
            }
            let key = transport
                .key
                .ok_or_else(|| SidecarError::new("not-ready"))?;
            let frame = FrameBody {
                version: PROTOCOL_VERSION,
                generation: transport.generation,
                sequence: transport.next_sequence,
                request_id: request_id.to_owned(),
                kind: kind.to_owned(),
                payload,
            };
            transport.next_sequence = transport
                .next_sequence
                .checked_add(1)
                .ok_or_else(|| SidecarError::new("sequence-exhausted"))?;
            encode_authenticated_frame(&frame, &key)?
        };
        process_owner
            .lock()
            .map_err(|_| SidecarError::new("process-state"))?
            .as_mut()
            .ok_or_else(|| SidecarError::new("process-unavailable"))?
            .write(&encoded)
            .map_err(|_| SidecarError::new("control-write"))
    }

    fn prepare_request(&self, route: &str, kind: &str) -> Result<PreparedRequest, SidecarError> {
        let mut transport = self
            .transport
            .lock()
            .map_err(|_| SidecarError::new("transport-state"))?;
        let key = transport
            .key
            .ok_or_else(|| SidecarError::new("not-ready"))?;
        transport.next_request = transport
            .next_request
            .checked_add(1)
            .ok_or_else(|| SidecarError::new("request-exhausted"))?;
        let request_id = format!(
            "request-{}-{}",
            transport.generation, transport.next_request
        );
        if kind != "shutdown" {
            self.lock()?.begin_request(&request_id)?;
        }
        let frame = FrameBody {
            version: PROTOCOL_VERSION,
            generation: transport.generation,
            sequence: transport.next_sequence,
            request_id: request_id.clone(),
            kind: kind.to_owned(),
            payload: json!({ "route": route }),
        };
        transport.next_sequence = transport
            .next_sequence
            .checked_add(1)
            .ok_or_else(|| SidecarError::new("sequence-exhausted"))?;
        let encoded = encode_authenticated_frame(&frame, &key)?;
        let (sender, receiver) = mpsc::channel();
        transport.pending.insert(request_id.clone(), sender);
        Ok((request_id, encoded, receiver))
    }

    fn remove_pending(&self, request_id: &str) {
        if let Ok(mut transport) = self.transport.lock() {
            transport.pending.remove(request_id);
            if let Ok(mut state) = self.lock() {
                state.finish_request(transport.generation, request_id);
            }
        }
    }

    fn fail_generation(&self, generation: u64) -> FailureOutcome {
        let outcome = self
            .lock()
            .map(|mut state| state.fail_generation(generation))
            .unwrap_or(FailureOutcome {
                failed_request_ids: Vec::new(),
                restart_allowed: false,
            });
        if let Ok(mut transport) = self.transport.lock() {
            for request_id in &outcome.failed_request_ids {
                if let Some(sender) = transport.pending.remove(request_id) {
                    let _ = sender.send(Err(SidecarError::new("sidecar-unavailable")));
                }
            }
        }
        outcome
    }
}

fn process_stdout(
    supervisor: &SidecarSupervisor,
    decoder: &mut FrameDecoder,
    generation: u64,
    expected_architecture: &str,
    bytes: &[u8],
) -> Result<(), SidecarError> {
    for frame in decoder
        .push(bytes)
        .map_err(|_| SidecarError::new("protocol"))?
    {
        if frame.kind == "ready" && frame.request_id == "ready" {
            let readiness: RuntimeReadiness = serde_json::from_value(frame.payload)
                .map_err(|_| SidecarError::new("readiness-shape"))?;
            readiness.validate(expected_architecture)?;
            supervisor.lock()?.mark_ready(generation)?;
        } else if frame.kind == "stream_start" {
            if supervisor.snapshot().phase != SupervisorPhase::Ready {
                return Err(SidecarError::new("readiness-required"));
            }
            let pid = frame
                .payload
                .get("pid")
                .and_then(Value::as_u64)
                .and_then(|value| u32::try_from(value).ok())
                .filter(|value| *value > 0)
                .ok_or_else(|| SidecarError::new("stream-shape"))?;
            supervisor
                .descendant_pids
                .lock()
                .map_err(|_| SidecarError::new("process-state"))?
                .push(pid);
            let sender = supervisor
                .transport
                .lock()
                .map_err(|_| SidecarError::new("transport-state"))?
                .pending
                .get(&frame.request_id)
                .cloned()
                .ok_or_else(|| SidecarError::new("unknown-response"))?;
            let _ = sender.send(Ok(json!({ "event": "start" })));
        } else if frame.kind == "stream_chunk" {
            if supervisor.snapshot().phase != SupervisorPhase::Ready {
                return Err(SidecarError::new("readiness-required"));
            }
            let sender = supervisor
                .transport
                .lock()
                .map_err(|_| SidecarError::new("transport-state"))?
                .pending
                .get(&frame.request_id)
                .cloned()
                .ok_or_else(|| SidecarError::new("unknown-response"))?;
            let data_base64 = frame
                .payload
                .get("dataBase64")
                .and_then(Value::as_str)
                .ok_or_else(|| SidecarError::new("stream-shape"))?;
            let _ = sender.send(Ok(json!({
                "event": "chunk",
                "dataBase64": data_base64,
            })));
        } else if frame.kind == "stream_end" {
            let sender = supervisor
                .transport
                .lock()
                .map_err(|_| SidecarError::new("transport-state"))?
                .pending
                .remove(&frame.request_id)
                .ok_or_else(|| SidecarError::new("unknown-response"))?;
            let _ = sender.send(Ok(json!({ "event": "end", "payload": frame.payload })));
            supervisor
                .lock()?
                .finish_request(generation, &frame.request_id);
        } else if matches!(frame.kind.as_str(), "response" | "error" | "shutdown_ack") {
            if supervisor.snapshot().phase == SupervisorPhase::Starting {
                return Err(SidecarError::new("readiness-required"));
            }
            let sender = supervisor
                .transport
                .lock()
                .map_err(|_| SidecarError::new("transport-state"))?
                .pending
                .remove(&frame.request_id);
            let sender = sender.ok_or_else(|| SidecarError::new("unknown-response"))?;
            let result = if frame.kind == "error" {
                Err(SidecarError::new("request-failed"))
            } else {
                Ok(frame.payload)
            };
            let _ = sender.send(result);
            supervisor
                .lock()?
                .finish_request(generation, &frame.request_id);
        } else {
            return Err(SidecarError::new("unexpected-frame"));
        }
    }
    Ok(())
}

pub fn confined_existing_path(root: &Path, candidate: &Path) -> Result<PathBuf, SidecarError> {
    let canonical_root = root
        .canonicalize()
        .map_err(|_| SidecarError::new("resource-root"))?;
    let canonical_candidate = candidate
        .canonicalize()
        .map_err(|_| SidecarError::new("resource-missing"))?;
    if canonical_candidate == canonical_root || !canonical_candidate.starts_with(&canonical_root) {
        return Err(SidecarError::new("resource-escape"));
    }
    Ok(canonical_candidate)
}

impl From<ProtocolError> for SidecarError {
    fn from(_: ProtocolError) -> Self {
        Self::new("protocol")
    }
}
