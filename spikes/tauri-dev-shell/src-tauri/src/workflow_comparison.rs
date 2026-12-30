//! Fixed, verification-only WebView observations. No renderer-callable entry point.
//! The inherited pipes carry only admission, three synchronization barriers and
//! the bounded observations. The sidecar has its own unrelated stdio pipes.
#[cfg(not(all(debug_assertions, target_os = "macos", target_arch = "aarch64")))]
compile_error!("workflow comparisons require a native Apple silicon debug build");

use super::{ManagedDevShell, RENDERER_SMOKE_POLL_INTERVAL, RENDERER_SMOKE_TIMEOUT};
use crate::offline_agents::{Action, Observation, Provider, Snapshot};
use crate::offline_environment;
use crate::offline_integrations;
use serde_json::{json, Value};
use std::{
    fs,
    io::{self, BufRead, Read, Write},
    net::{SocketAddr, TcpStream},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::PathBuf,
    sync::{atomic::Ordering, mpsc},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

const ROOT: &str = "HARNESS_TAURI_DEV_SHELL_ROOT";
const DRIVER: &str = include_str!("workflow_comparison.js");
const STEPS: &[&str] = &[
    "workspace",
    "files",
    "changes",
    "toolbar",
    "github",
    "project",
    "branch",
    "location",
    "prs",
    "issues",
    "usage",
    "metrics",
    "agents",
    "environment",
    "integrations",
    "theme",
    "chat",
];
const COMMAND_LIMIT: u64 = 256;

// The private driver arms exactly one sheet response at a time. No page
// action outside the scheduled selection can authorize a directory.
static REGISTRATION_PROOF: std::sync::OnceLock<String> = std::sync::OnceLock::new();
struct IntegrationsProof {
    challenge: String,
    records: Vec<Value>,
    receipt: Value,
}
static INTEGRATIONS_PROOF: std::sync::Mutex<Option<IntegrationsProof>> =
    std::sync::Mutex::new(None);
static ENVIRONMENT_PROOF: std::sync::Mutex<Option<Value>> = std::sync::Mutex::new(None);
static AGENTS_PROOF: std::sync::Mutex<Option<Value>> = std::sync::Mutex::new(None);
static PICK: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);
pub(crate) fn pick_registration(path: &str) -> Result<Option<String>, String> {
    match PICK.swap(0, Ordering::AcqRel) {
        1 => Ok(None),
        2 => Ok(Some(path.to_owned())),
        _ => Err("No scheduled selection".to_owned()),
    }
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Admission {
    fixture: String,
    challenge: String,
    device: u64,
    inode: u64,
}
type Check<T> = Result<T, ()>;

fn environment_ok(key: &str) -> bool {
    matches!(
        key,
        ROOT | crate::workspace_review::ENABLE
            | "HARNESS_TAURI_DEV_SHELL_ORDINARY_REGISTRATION"
            | "PATH"
            | "TMPDIR"
            | "HOME"
            | "LANG"
            | "__CF_USER_TEXT_ENCODING"
    )
}

fn owned(m: &fs::Metadata) -> bool {
    // SAFETY: geteuid has no preconditions and takes no pointers.
    m.uid() == unsafe { libc::geteuid() }
}

fn line(timeout: Duration) -> Check<String> {
    let (tx, rx) = mpsc::sync_channel(1);
    thread::spawn(move || {
        let mut line = String::new();
        if io::stdin()
            .lock()
            .take(COMMAND_LIMIT)
            .read_line(&mut line)
            .is_ok()
        {
            if let Some(s) = line.strip_suffix('\n') {
                let _ = tx.send(s.to_owned());
            }
        }
    });
    rx.recv_timeout(timeout).map_err(|_| ())
}

impl Admission {
    fn valid(&self) -> bool {
        matches!(self.fixture.as_str(), "clean" | "changed")
            && self.challenge.len() == 64
            && self
                .challenge
                .bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
    }
    fn root(&self) -> Check<PathBuf> {
        let root = PathBuf::from(std::env::var_os(ROOT).ok_or(())?);
        let m = fs::symlink_metadata(&root).map_err(|_| ())?;
        let tmp = std::env::temp_dir().canonicalize().map_err(|_| ())?;
        if !m.is_dir()
            || !owned(&m)
            || std::env::var_os("HOME").as_deref() != Some(root.as_os_str())
            || root.parent() != Some(&tmp)
            || !root
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|s| s.starts_with("harness-tauri-dev-shell-"))
            || m.dev() != self.device
            || m.ino() != self.inode
            || m.mode() & 0o777 != 0o700
        {
            return Err(());
        }
        Ok(root)
    }
    // Consume the proof before validating a handoff, including malformed
    // attempts. Only the original challenge and the exact final rows qualify.
    fn attach_integrations(
        &self,
        phase: &str,
        records: Option<&[Value]>,
        proof: Option<IntegrationsProof>,
        receipt: &mut Value,
    ) -> Check<()> {
        let managed =
            records.is_some_and(|rows| rows.iter().any(|row| row["outcome"] == "managed"));
        if !managed && proof.is_none() {
            return Ok(());
        }
        let proof = proof.ok_or(())?;
        let rows = records.ok_or(())?;
        if phase != "result"
            || self.fixture != "clean"
            || rows.len() != STEPS.len()
            || rows[14] != json!({"id":"clean.integrations","outcome":"managed"})
            || rows
                .iter()
                .filter(|row| row["outcome"] == "managed")
                .count()
                != 1
            || self.challenge != proof.challenge
            || proof.records != rows
        {
            return Err(());
        }
        receipt["integrations"] = proof.receipt;
        Ok(())
    }

    fn send(&self, phase: &str, records: Option<&[Value]>) -> Check<()> {
        let integrations = INTEGRATIONS_PROOF.lock().map_err(|_| ())?.take();
        self.root()?;
        let mut receipt = json!({"phase":phase,"challenge":self.challenge,"fixture":self.fixture});
        self.attach_integrations(phase, records, integrations, &mut receipt)?;
        if let Some(r) = records {
            let environment = ENVIRONMENT_PROOF.lock().map_err(|_| ())?.take();
            let proof = AGENTS_PROOF.lock().map_err(|_| ())?.take();
            receipt["records"] = Value::from(r.to_vec());
            if r.get(12)
                .is_some_and(|row| row["id"] == "clean.agents" && row["outcome"] == "cli-and-key")
            {
                if phase != "result" || self.fixture != "clean" || r.len() != STEPS.len() {
                    return Err(());
                }
                receipt["agents"] = proof.ok_or(())?;
            } else if proof.is_some() {
                return Err(());
            }
            if r.get(13)
                .is_some_and(|row| row["id"] == "clean.environment" && row["outcome"] == "editable")
            {
                if phase != "result" || self.fixture != "clean" || r.len() != STEPS.len() {
                    return Err(());
                }
                receipt["environment"] = environment.ok_or(())?;
            } else if environment.is_some() {
                return Err(());
            }
            if r.get(5)
                .is_some_and(|row| row["id"] == "clean.project" && row["outcome"] == "menu-only")
            {
                if self.fixture != "clean" || r.len() != STEPS.len() {
                    return Err(());
                }
                receipt["registration"] = json!([
                    "cancelled",
                    "added",
                    "listed",
                    "reloaded",
                    "kept",
                    "removed",
                    "registered-again",
                    "removed-again",
                    "development",
                    1,
                    5,
                    REGISTRATION_PROOF.get().ok_or(())?
                ]);
            }
            if r.get(7)
                .is_some_and(|row| row["id"] == "clean.location" && row["outcome"] == "both")
            {
                if self.fixture != "clean" || r.len() != STEPS.len() {
                    return Err(());
                }
                receipt["location"] = json!([
                    "selected",
                    "created",
                    "reloaded",
                    "archived",
                    "restored",
                    "development",
                    1,
                    1,
                    1,
                    1,
                    1,
                    1
                ]);
            }
            if r.last().is_some_and(|row| {
                row["id"] == "clean.chat" && row["outcome"] == "completed-reloaded"
            }) {
                if self.fixture != "clean" || r.len() != STEPS.len() {
                    return Err(());
                }
                receipt["chat"] = json!([
                    "empty",
                    "sent",
                    "partial",
                    1,
                    4,
                    1,
                    1,
                    "committed",
                    "reloaded"
                ]);
            }
        }
        if serde_json::to_vec(&receipt).map_err(|_| ())?.len() >= 4096 {
            return Err(());
        }
        let mut out = io::stdout().lock();
        writeln!(out, "{receipt}")
            .and_then(|()| out.flush())
            .map_err(|_| ())
    }
    fn accept(&self, phase: &str, cmd: &str) -> Check<()> {
        if cmd != format!("{phase} {}", self.challenge) {
            return Err(());
        }
        Ok(())
    }
}

fn consume(root: &std::path::Path, frame: &str) -> Check<()> {
    let control = root.join("control");
    let metadata = fs::symlink_metadata(&control).map_err(|_| ())?;
    if !metadata.is_dir() || !owned(&metadata) || metadata.mode() & 0o777 != 0o700 {
        return Err(());
    }
    if control.canonicalize().map_err(|_| ())? != control {
        return Err(());
    }
    let path = control.join("workflow.once");
    let mut file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(&path)
        .map_err(|_| ())?;
    let m = file.metadata().map_err(|_| ())?;
    if !m.is_file()
        || !owned(&m)
        || m.nlink() != 1
        || m.mode() & 0o777 != 0o600
        || m.len() != frame.len() as u64
    {
        return Err(());
    }
    let mut entry = String::new();
    (&mut file)
        .take(COMMAND_LIMIT)
        .read_to_string(&mut entry)
        .map_err(|_| ())?;
    if entry != frame {
        return Err(());
    }
    fs::remove_file(path).map_err(|_| ())?;
    if file.metadata().map_err(|_| ())?.nlink() != 0 {
        return Err(());
    }
    Ok(())
}

pub(super) fn admit() -> Check<Admission> {
    if std::env::args_os().count() != 1
        || std::env::var("PATH").as_deref() != Ok("/usr/bin:/bin:/usr/sbin:/sbin")
        || !std::env::vars_os().all(|(key, _)| key.to_str().is_some_and(environment_ok))
    {
        return Err(());
    }
    let frame = line(Duration::from_secs(5))?;
    let token: Admission = serde_json::from_str(&frame).map_err(|_| ())?;
    if !token.valid() {
        return Err(());
    }
    let root = token.root()?;
    consume(&root, &frame)?;
    // An unused loopback port returning ECONNREFUSED would *not* demonstrate
    // that the inherited OS sandbox forbids an outbound network connection.
    let probe = SocketAddr::from(([127, 0, 0, 1], 9));
    if !matches!(TcpStream::connect_timeout(&probe,Duration::from_millis(500)),Err(e) if e.kind()==io::ErrorKind::PermissionDenied)
    {
        return Err(());
    }
    Ok(token)
}

pub(super) fn start(app: AppHandle, token: Admission) {
    thread::spawn(move || {
        let state = app.state::<ManagedDevShell>();
        if run(&app, state.inner(), &token).is_err() {
            state.shutdown();
            app.exit(2);
        } else {
            app.exit(0);
        }
    });
}

// Poll one main window only. A number is a step-local enum, never page text.
fn probe(app: &AppHandle, step: &str) -> Check<u8> {
    let window = app.get_webview_window("main").ok_or(())?;
    let deadline = Instant::now() + RENDERER_SMOKE_TIMEOUT;
    let driver = DRIVER.trim().trim_end_matches(';');
    let script = format!("({driver})({step:?})");
    let mut focused = false;
    while Instant::now() < deadline {
        let (send, recv) = mpsc::sync_channel(1);
        window
            .eval_with_callback(&script, move |s| {
                let _ = send.try_send(s.parse::<u8>().ok());
            })
            .map_err(|_| ())?;
        match recv.recv_timeout(Duration::from_millis(350)) {
            Ok(Some(0)) | Err(_) => {}
            Ok(Some(250)) => {
                if !focused {
                    // An obscured WebView can stop painting between two stream
                    // frames. Only raise this private verifier after the peer
                    // has yielded. A hidden document still proves nothing.
                    if step != "ready" {
                        window.set_always_on_top(true).map_err(|_| ())?;
                    }
                    window
                        .show()
                        .and_then(|_| window.set_focus())
                        .map_err(|_| ())?;
                    focused = true;
                }
            }
            Ok(Some(code)) => return Ok(code),
            Ok(None)
                if matches!(step, "ready" | "theme")
                    || step == "chat-restored"
                    || step.starts_with("registration-reloaded:")
                    || step.starts_with("folder-reloaded:") => {}
            Ok(None) => return Err(()),
        }
        thread::sleep(RENDERER_SMOKE_POLL_INTERVAL);
    }
    Ok(252)
}

fn outcome(step: &str, code: u8) -> Check<&'static str> {
    match (step, code) {
        ("workspace", 1) => Ok("selected"),
        ("files", 1) => Ok("readme"),
        ("files" | "metrics" | "usage", 2) => Ok("capability-error"),
        ("changes", 1) => Ok("clean"),
        ("changes", 2) => Ok("modified"),
        ("changes", 3) => Ok("error-zero"),
        ("changes", 4) => Ok("error-hidden"),
        ("toolbar", 1) => Ok("browser-terminal"),
        ("toolbar", 2) => Ok("terminal-only"),
        ("github", 1) => Ok("disconnected"),
        ("github", 2) => Ok("reads-denied"),
        ("project", 2) => Ok("registration-denied"),
        ("branch", 1) => Ok("create-enabled"),
        ("location", 2) => Ok("worktree-only"),
        ("prs" | "issues", 1) => Ok("offered"),
        ("prs" | "issues", 2) => Ok("absent"),
        ("usage" | "metrics", 1) => Ok("loaded"),
        ("agents", 2) => Ok("preferences-only"),
        ("environment" | "integrations", 2) => Ok("restricted"),
        ("theme", 1) => Ok("persisted-once"),
        ("chat", 2) => Ok("composer-disabled"),
        (_, 252) => Ok("unverified"),
        (_, 253) => Ok("unsafe"),
        (_, 254) => Ok("broken"),
        _ => Err(()),
    }
}

// Validate the sidecar responses observed on the current renderer registration.
// No extra read or start here may repair a missing UI action.
fn saved_chat(tabs: &Value, history: &Value, original: &Value) -> bool {
    let tab = &tabs[0];
    let turn = &history["turns"][0];
    let prompt = "Synthetic comparison";
    let Some(events) = turn["events"].as_array() else {
        return false;
    };
    tabs.as_array().is_some_and(|a| a.len() == 1)
        && tab["id"] == *original
        && tab["workspaceId"] == "dev-workspace"
        && tab["label"] == prompt
        && history["turns"].as_array().is_some_and(|a| a.len() == 1)
        && turn["contextId"] == *original
        && turn["workspaceId"] == "dev-workspace"
        && turn["id"].as_str().is_some_and(|s| s.len() == 36)
        && turn["status"] == "completed"
        && turn["sessionId"].is_null()
        && events.len() == 5
        && events[0]["event"] == json!({"kind":"user_message","text":prompt})
        && events[1..]
            .iter()
            .zip(["Development ", "offline ", "reply ", "ready."])
            .all(|(e, d)| e["event"] == json!({"kind":"text","delta":d}))
}

fn compare_chat(app: &AppHandle, state: &ManagedDevShell) -> Check<&'static str> {
    let code = probe(app, "chat")?;
    if code != 1 {
        return outcome("chat", code);
    }
    let feed = state.chat_feed("main").ok_or(())?;
    let (tabs, empty) = state.ordinary_chat_proof(app, feed).map_err(|_| ())?;
    if tabs.as_array().is_none_or(|a| a.len() != 1)
        || tabs[0]["label"] != "Untitled"
        || tabs[0]["id"].as_str().is_none_or(|s| s.len() != 36)
        || empty["turns"] != json!([])
        || state.stream_count.load(Ordering::Acquire) != 0
        || state.chat_frame_counts() != [0; 4]
        || !state.chat_idle()
    {
        return Err(());
    }
    let code = probe(app, "chat-submit")?;
    if code != 1 {
        return outcome("chat", code);
    }
    let drained = || {
        state.stream_count.load(Ordering::Acquire) == 1
            && state.chat_frame_counts() == [1, 4, 1, 1]
            && state.chat_idle()
    };
    let committed = state.ordinary_chat_proof(app, feed).map_err(|_| ())?;
    if !drained() || !saved_chat(&committed.0, &committed.1, &tabs[0]["id"]) {
        return Err(());
    }
    app.get_webview_window("main")
        .ok_or(())?
        .eval("window.location.reload()")
        .map_err(|_| ())?;
    let code = probe(app, "chat-restored")?;
    if code != 1 {
        return outcome("chat", code);
    }
    let current = state.chat_feed("main").ok_or(())?;
    if feed == current
        || state.require_chat_feed("main", feed).is_ok()
        || !drained()
        || state.ordinary_chat_proof(app, current).map_err(|_| ())? != committed
    {
        return Err(());
    }
    Ok("completed-reloaded")
}

// Read through the sidecar after the UI has completed each transition.
// Neither the name nor the DOM can supply the authoritative workspace ID.
fn folder_row(app: &AppHandle, state: &ManagedDevShell, archived: bool) -> Check<Value> {
    let list = state
        .request(
            app,
            "main",
            "workspace:list",
            json!({"projectId":"dev-project","includeArchived":true}),
        )
        .map_err(|_| ())?;
    let rows = list.as_array().ok_or(())?;
    if rows.len() != 2
        || !rows
            .iter()
            .any(|row| row["id"] == "dev-workspace" && row["location"] == "worktree")
    {
        return Err(());
    }
    let row = rows
        .iter()
        .find(|row| row["location"] == "project")
        .ok_or(())?;
    let id = row["id"].as_str().ok_or(())?;
    if id.len() != 36
        || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
        || row["projectId"] != "dev-project"
        || row["branch"] != "main"
        || row["baseBranch"] != "main"
        || row["sourceKind"] != "branch"
        || !row["sourceRef"].is_null()
        || row["name"] != "Project sample"
        || row["worktreePath"] != format!("synthetic://dev-shell/workspace/{id}")
        || row["status"] != if archived { "archived" } else { "idle" }
        || (if archived {
            !row["archivedAt"].is_u64()
        } else {
            !row["archivedAt"].is_null()
        })
        || state
            .request(app, "main", "workspace:get", json!({"id":id}))
            .map_err(|_| ())?
            != *row
    {
        return Err(());
    }
    Ok(row.clone())
}

fn compare_folder(app: &AppHandle, state: &ManagedDevShell, chat: bool) -> Check<&'static str> {
    let feed = state.chat_feed("main").ok_or(())?;
    let history = if chat {
        Some(state.ordinary_chat_proof(app, feed).map_err(|_| ())?)
    } else {
        None
    };
    let before = state
        .request(
            app,
            "main",
            "workspace:list",
            json!({"projectId":"dev-project","includeArchived":true}),
        )
        .map_err(|_| ())?;
    if before
        .as_array()
        .is_none_or(|rows| rows.len() != 1 || rows[0]["id"] != "dev-workspace")
    {
        return Err(());
    }
    let code = probe(app, "folder-create")?;
    if code != 1 {
        return outcome("location", code);
    }
    let created = folder_row(app, state, false)?;
    let id = created["id"].as_str().ok_or(())?;
    if probe(app, &format!("folder-selected:{id}"))? != 1
        || state.project_folder_evidence(id) != Some([1, 1, 0, 0, 0, 0])
    {
        return Err(());
    }
    app.get_webview_window("main")
        .ok_or(())?
        .eval("window.location.reload()")
        .map_err(|_| ())?;
    let code = probe(app, &format!("folder-reloaded:{id}"))?;
    if code != 1 {
        return outcome("location", code);
    }
    let next = state.chat_feed("main").ok_or(())?;
    if feed == next
        || state.require_chat_feed("main", feed).is_ok()
        || folder_row(app, state, false)? != created
    {
        return Err(());
    }
    let code = probe(app, &format!("folder-archive:{id}"))?;
    if code != 1 {
        return outcome("location", code);
    }
    let archived = folder_row(app, state, true)?;
    if archived["id"] != id
        || archived["createdAt"] != created["createdAt"]
        || state.project_folder_evidence(id) != Some([1, 1, 1, 1, 0, 0])
    {
        return Err(());
    }
    let code = probe(app, &format!("folder-restore:{id}"))?;
    if code != 1 {
        return outcome("location", code);
    }
    if folder_row(app, state, false)? != created
        || state.project_folder_evidence(id) != Some([1; 6])
    {
        return Err(());
    }
    if let Some(history) = history {
        if probe(app, "chat-restored")? != 1
            || state.ordinary_chat_proof(app, next).map_err(|_| ())? != history
            || state.chat_frame_counts() != [1, 4, 1, 1]
            || !state.chat_idle()
        {
            return Err(());
        }
    } else if probe(app, "ready")? != 1 || probe(app, "workspace")? != 1 {
        return Err(());
    }
    Ok("both")
}

fn registration_step(
    app: &AppHandle,
    state: &ManagedDevShell,
    step: &str,
    events: usize,
) -> Check<()> {
    if probe(app, step)? != 1 || state.settings_smoke_counts() != (1, events) {
        return Err(());
    }
    Ok(())
}

// Check successful native operations, including the document on which each
// returned. A matching row in a cached renderer alone cannot pass this check.
fn registration_add(
    app: &AppHandle,
    state: &ManagedDevShell,
    step: &str,
    events: usize,
) -> Check<String> {
    let feed = state.chat_feed("main").ok_or(())?;
    let start = state.registration_records().len();
    PICK.compare_exchange(0, 2, Ordering::AcqRel, Ordering::Acquire)
        .map_err(|_| ())?;
    registration_step(app, state, step, events)?;
    let records = state.registration_records();
    let mut scoped = records
        .get(start..)
        .ok_or(())?
        .iter()
        .filter(|r| r.0 == feed);
    scoped
        .find(|r| r.1 == "project:pickDirectory" && r.2.as_deref() == Some("picked"))
        .ok_or(())?;
    let id = scoped
        .find(|r| r.1 == "project:add")
        .and_then(|r| r.2.clone())
        .ok_or(())?;
    if !scoped.any(|r| r.1 == "project:list" && r.2.as_ref() == Some(&id)) {
        return Err(());
    }
    registration_step(app, state, &format!("registration-listed:{id}"), events)?;
    state.require_chat_feed("main", feed).map_err(|_| ())?;
    Ok(id)
}

fn compare_registration(app: &AppHandle, state: &ManagedDevShell, challenge: &str) -> Check<()> {
    if state.settings_smoke_counts() != (1, 1) {
        return Err(());
    }
    let feed = state.chat_feed("main").ok_or(())?;
    let first = registration_add(app, state, "registration-add", 2)?;
    app.get_webview_window("main")
        .ok_or(())?
        .eval("window.location.reload()")
        .map_err(|_| ())?;
    registration_step(app, state, &format!("registration-reloaded:{first}"), 2)?;
    let next = state.chat_feed("main").ok_or(())?;
    if next == feed
        || state.require_chat_feed("main", feed).is_ok()
        || !state
            .registration_records()
            .iter()
            .any(|r| r.0 == next && r.1 == "project:list" && r.2.as_ref() == Some(&first))
    {
        return Err(());
    }
    registration_step(app, state, &format!("registration-keep:{first}"), 2)?;
    registration_step(app, state, &format!("registration-remove:{first}"), 3)?;
    let second = registration_add(app, state, "registration-again", 4)?;
    if first == second {
        return Err(());
    }
    registration_step(app, state, &format!("registration-settings:{second}"), 4)?;
    registration_step(app, state, &format!("registration-final:{second}"), 5)?;
    registration_step(app, state, "registration-return", 5)?;
    let records = state.registration_records();
    let writes: Vec<_> = records
        .iter()
        .filter(|r| matches!(r.1.as_str(), "project:add" | "project:remove"))
        .map(|r| (r.0, r.1.as_str(), r.2.as_deref()))
        .collect();
    if writes
        != [
            (feed, "project:add", Some(first.as_str())),
            (next, "project:remove", Some(first.as_str())),
            (next, "project:add", Some(second.as_str())),
            (next, "project:remove", Some(second.as_str())),
        ]
        || records
            .iter()
            .filter(|r| r.1 == "project:pickDirectory")
            .count()
            != 3
        || !records
            .iter()
            .any(|r| r.0 == next && r.1 == "settings:getProject" && r.2.as_ref() == Some(&second))
        || state.chat_feed("main") != Some(next)
    {
        return Err(());
    }
    for (i, r) in records
        .iter()
        .enumerate()
        .filter(|(_, r)| r.1 == "project:remove")
    {
        if !records[i + 1..]
            .iter()
            .take_while(|e| e.1 != "project:add")
            .any(|e| e.0 == r.0 && e.1 == "project:list" && e.2.is_none())
        {
            return Err(());
        }
    }
    use sha2::{Digest, Sha256};
    let encoded =
        serde_json::to_vec(&[challenge, first.as_str(), second.as_str()]).map_err(|_| ())?;
    REGISTRATION_PROOF
        .set(format!("{:x}", Sha256::digest(encoded)))
        .map_err(|_| ())?;
    Ok(())
}

// No synthetic requests here. These observations come from accepted replies
// on the actual Settings panel's feed, before any expected theme reload.
fn verify_agents(scope: crate::diff::Scope, trace: &[Observation]) -> Check<[u64; 3]> {
    use Action::*;
    use Provider::{ClaudeCode as Claude, Codex};
    let clean = Snapshot {
        revision: 0,
        installed: true,
        cli: false,
        configured: false,
        pending: false,
        error: false,
    };
    let pending = Snapshot {
        pending: true,
        ..clean
    };
    let cli = Snapshot {
        revision: 1,
        cli: true,
        ..clean
    };
    let key = Snapshot {
        revision: 2,
        configured: true,
        ..cli
    };
    let restored = Snapshot { revision: 3, ..cli };
    let disconnected = Snapshot {
        revision: 4,
        ..clean
    };
    let expected = [
        (Claude, Read, clean),
        (Claude, Begin, pending),
        (Claude, Cancel, clean),
        (Claude, Read, clean),
        (Claude, Begin, pending),
        (Claude, Complete, cli),
        (Claude, Configure, key),
        (Claude, Read, key),
        (Codex, Read, clean),
        (Codex, Begin, pending),
        (Codex, Complete, cli),
        (Codex, Configure, key),
        (Codex, Read, key),
        (Claude, Read, key),
        (Claude, Remove, restored),
        (Claude, Disconnect, disconnected),
        (Codex, Read, key),
        (Codex, Remove, restored),
        (Codex, Disconnect, disconnected),
        (Codex, Read, disconnected),
    ];
    let mut observed = trace.iter().copied().peekable();
    let mut revisions = [0_u64; 3];
    for (provider, action, state) in expected {
        let row = (scope, provider, action, state);
        if observed.next() != Some(row) {
            return Err(());
        }
        // React StrictMode can mount twice. A duplicate identical read
        // grants no credit toward a later refresh or a different provider.
        if action == Read {
            while observed.peek() == Some(&row) {
                observed.next();
            }
        }
        let index = usize::from(provider == Codex);
        revisions[2] += state.revision - revisions[index];
        revisions[index] = state.revision;
    }
    observed.next().is_none().then_some(revisions).ok_or(())
}

// A Prepare proves both the unchanged committed state and the exact proposal.
// Check the prefix while the invalid draft is still visible, before correction.
fn verify_environment(
    scope: crate::diff::Scope,
    trace: &[offline_environment::Observation],
    at_duplicate: bool,
) -> Check<()> {
    use offline_environment::{Action::*, Snapshot as State};
    let variable = json!([[1, 2]]);
    let edited = json!([{"server":2,"args":[3,2],"env":[[1,1]]}]);
    let states = [
        State::default(),
        State {
            revision: 1,
            env: json!([[1, 1]]),
            mcp: json!([]),
        },
        State {
            revision: 2,
            env: variable.clone(),
            mcp: json!([]),
        },
        State {
            revision: 3,
            env: variable.clone(),
            mcp: json!([{"server":1,"args":[1,2],"env":[[1,1],[2,1]]}]),
        },
        State {
            revision: 4,
            env: variable,
            mcp: edited.clone(),
        },
        State {
            revision: 5,
            env: json!([]),
            mcp: edited,
        },
        State {
            revision: 6,
            ..State::default()
        },
    ];
    let mut observed = trace.iter().peekable();
    let mut require = |action, before: usize, proposed: Option<usize>| {
        let row = (
            scope,
            action,
            states[before].clone(),
            proposed.map(|i| states[i].clone()),
        );
        if observed.next() != Some(&row) {
            return Err(());
        }
        // Only initial mount and the revision-four reopen can mount twice.
        if action == Read
            && (before == 4 || (before == 0 && observed.len() == trace.len() - 1))
            && observed.peek() == Some(&&row)
        {
            observed.next();
        }
        Ok(())
    };
    require(Read, 0, None)?;
    require(Prepare, 0, Some(1))?;
    require(Cancel, 0, None)?;
    require(Read, 0, None)?;
    for revision in 1..=if at_duplicate { 2 } else { 6 } {
        require(Prepare, revision - 1, Some(revision))?;
        require(Commit, revision, None)?;
        require(Read, revision, None)?;
    }
    observed.next().is_none().then_some(()).ok_or(())
}

fn environment_receipt(challenge: &str, marker: &str) -> Check<Value> {
    use sha2::{Digest, Sha256};
    let bytes = serde_json::to_vec(&(challenge, "environment", marker, 6, 6, 1)).map_err(|_| ())?;
    Ok(json!([
        1,
        6,
        6,
        1,
        1,
        format!("{:x}", Sha256::digest(bytes))
    ]))
}

// A Refresh is user-visible work. A second mount read can never stand in
// for one, and a cancellation must preserve the exact committed connection.
fn verify_integrations(
    scope: crate::diff::Scope,
    trace: &[offline_integrations::Observation],
    prefix: bool,
) -> Check<()> {
    use offline_integrations::{Action::*, Snapshot as State};
    let mut observed = trace.iter().peekable();
    let mut require = |action, revision, status| {
        let row = (scope, action, State { revision, status }, action == Begin);
        if observed.next() != Some(&row) {
            return Err(());
        }
        if action == Read && observed.peek() == Some(&&row) {
            observed.next();
        }
        Ok(())
    };
    require(Read, 0, 0)?;
    require(Refresh, 0, 0)?;
    require(Sample(1), 1, 1)?;
    require(Sample(0), 2, 0)?;
    require(Begin, 2, 0)?;
    require(Cancel, 2, 0)?;
    require(Refresh, 2, 0)?;
    if !prefix {
        require(Begin, 2, 0)?;
        require(Complete, 3, 4)?;
        require(Refresh, 3, 4)?;
        require(Read, 3, 4)?;
        require(Begin, 3, 4)?;
        require(Cancel, 3, 4)?;
        require(Begin, 3, 4)?;
        require(Complete, 4, 4)?;
        require(Refresh, 4, 4)?;
        require(Logout, 5, 0)?;
        require(Refresh, 5, 0)?;
        require(Read, 5, 0)?;
    }
    observed.next().is_none().then_some(()).ok_or(())
}

fn integrations_receipt(challenge: &str, marker: &str) -> Check<Value> {
    use sha2::{Digest, Sha256};
    let bytes =
        serde_json::to_vec(&(challenge, "integrations", marker, 5, 5, 2, 2)).map_err(|_| ())?;
    Ok(json!([
        1,
        5,
        5,
        2,
        2,
        format!("{:x}", Sha256::digest(bytes))
    ]))
}

fn run(app: &AppHandle, state: &ManagedDevShell, token: &Admission) -> Check<()> {
    if super::runtime_mode() != "synthetic"
        || state.github_fixture_enabled()
        || !state.project_registration_enabled()
        || state.agent_sign_in_enabled()
        || state.chat_enabled()
        || state.review_enabled()
        || !state.workspace_review_enabled()
    {
        return Err(());
    }
    if probe(app, "ready")? != 1 {
        return Err(());
    }
    let evidence = state.renderer_smoke_evidence();
    if !evidence.renderer_booted || !evidence.renderer_event_feed_registered {
        return Err(());
    }
    let destination = state.destination_root().ok_or(())?;
    token.send("ready", None)?;
    token.accept("start", &line(Duration::from_secs(100))?)?;
    // The Electron peer has finished its turn. Reclaim the existing window
    // before asking WebKit to resolve a visible workspace and click it.
    let window = app.get_webview_window("main").ok_or(())?;
    window
        .show()
        .and_then(|_| window.set_focus())
        .map_err(|_| ())?;
    let count = if token.fixture == "changed" {
        3
    } else {
        STEPS.len()
    };
    let mut records = Vec::new();
    let mut stop = false;
    let mut pending_location = None;
    let mut pending_registration = None;
    let mut agents = None;
    let mut environment = None;
    let mut integrations = None;
    let mut saved = false;
    for &step in &STEPS[..count] {
        token.root()?;
        if state.snapshot()["restartCount"] != 0 || state.snapshot()["running"] != true {
            return Err(());
        }
        if step == "agents" && !stop {
            let scope = (
                state.chat_feed("main").ok_or(())?,
                state.edit_generation().ok_or(())?,
            );
            if token.fixture != "clean" || !state.agents_evidence().ok_or(())?.1.is_empty() {
                return Err(());
            }
            let code = probe(app, step)?;
            let (marker, trace) = state.agents_evidence().ok_or(())?;
            if state.chat_feed("main") != Some(scope.0) || state.edit_generation() != Some(scope.1)
            {
                return Err(());
            }
            let value = if code == 1 {
                // Admission and sealing share the ledger lock. No later
                // document may extend the evidence or publish another write.
                state.seal_agents().ok_or(())?;
                let counts = verify_agents(scope, &trace)?;
                agents = Some((marker, trace, counts));
                "cli-and-key"
            } else {
                if code == 2 && !trace.is_empty() {
                    return Err(());
                }
                outcome(step, code)?
            };
            records.push(json!({"id":"clean.agents","outcome":value}));
            stop |= matches!(value, "unsafe" | "unverified");
            continue;
        }
        if step == "environment" && !stop {
            let scope = (
                state.chat_feed("main").ok_or(())?,
                state.edit_generation().ok_or(())?,
            );
            let (marker, prior) = state.environment_evidence().ok_or(())?;
            if token.fixture != "clean" || records.len() != 13 || !prior.is_empty() {
                return Err(());
            }
            let first = probe(app, step)?;
            let code = if first == 3 {
                let (current, prefix) = state.environment_evidence().ok_or(())?;
                if marker != current || state.settings_smoke_counts() != (0, 0) {
                    return Err(());
                }
                verify_environment(scope, &prefix, true)?;
                probe(app, "environment-correct")?
            } else {
                first
            };
            state.seal_environment(scope).ok_or(())?;
            let (current, trace) = state.environment_evidence().ok_or(())?;
            if marker != current || state.settings_smoke_counts() != (0, 0) {
                return Err(());
            }
            let value = if first == 3 && code == 1 {
                verify_environment(scope, &trace, false)?;
                environment = Some((marker, trace));
                "editable"
            } else {
                if code == 2 && !trace.is_empty() {
                    return Err(());
                }
                outcome(step, code)?
            };
            records.push(json!({"id":"clean.environment","outcome":value}));
            stop |= matches!(value, "unsafe" | "unverified");
            continue;
        }
        if step == "integrations" && !stop {
            let scope = (
                state.chat_feed("main").ok_or(())?,
                state.edit_generation().ok_or(())?,
            );
            let (marker, prior) = state.integrations_evidence().ok_or(())?;
            if token.fixture != "clean"
                || records.len() != 14
                || state.integrations_requested()
                || !prior.is_empty()
            {
                return Err(());
            }
            let first = probe(app, step)?;
            let code = if first == 3 {
                let (current, prefix) = state.integrations_evidence().ok_or(())?;
                if marker != current
                    || state.settings_smoke_counts() != (0, 0)
                    || state.chat_feed("main") != Some(scope.0)
                    || state.edit_generation() != Some(scope.1)
                {
                    return Err(());
                }
                verify_integrations(scope, &prefix, true)?;
                probe(app, "integrations-finish")?
            } else {
                first
            };
            state.seal_integrations(scope, code == 254).ok_or(())?;
            let (current, trace) = state.integrations_evidence().ok_or(())?;
            if marker != current
                || state.settings_smoke_counts() != (0, 0)
                || state.chat_feed("main") != Some(scope.0)
                || state.edit_generation() != Some(scope.1)
            {
                return Err(());
            }
            let value = if first == 3 && code == 1 {
                verify_integrations(scope, &trace, false)?;
                integrations = Some((scope, marker, trace));
                "managed"
            } else {
                if code == 2 && (state.integrations_requested() || !trace.is_empty()) {
                    return Err(());
                }
                outcome(step, code)?
            };
            records.push(json!({"id":"clean.integrations","outcome":value}));
            stop |= matches!(value, "unsafe" | "unverified");
            continue;
        }
        if step == "chat" && !stop {
            let value = compare_chat(app, state)?;
            records.push(json!({"id":"clean.chat","outcome":value}));
            continue;
        }
        if step == "project" && !stop {
            let feed = state.chat_feed("main").ok_or(())?;
            PICK.store(1, Ordering::Release);
            let code = probe(app, step)?;
            if code == 1 {
                if !state
                    .registration_records()
                    .iter()
                    .any(|r| r.0 == feed && r.1 == "project:pickDirectory" && r.2.is_none())
                    || state.settings_smoke_counts() != (0, 0)
                {
                    return Err(());
                }
                pending_registration = Some(records.len());
                records.push(json!({"id":"clean.project","outcome":"unverified"}));
                continue;
            }
            PICK.store(0, Ordering::Release);
            let value = outcome(step, code)?;
            records.push(json!({"id":"clean.project","outcome":value}));
            stop |= matches!(value, "unsafe" | "unverified");
            continue;
        }
        let code = if stop {
            252
        } else if step == "theme" {
            if state.settings_smoke_counts() != (0, 0) {
                return Err(());
            }
            let save = probe(app, "save")?;
            if save == 1 {
                if state.settings_smoke_counts() != (1, 1) {
                    return Err(());
                }
                saved = true;
                app.get_webview_window("main")
                    .ok_or(())?
                    .eval("window.location.reload()")
                    .map_err(|_| ())?;
                probe(app, step)?
            } else {
                save
            }
        } else {
            let mut code = probe(app, step)?;
            if step == "files" && code == 1 {
                code = probe(
                    app,
                    if token.fixture == "changed" {
                        "preview-changed"
                    } else {
                        "preview-clean"
                    },
                )?;
            }
            if step == "workspace" && code == 1 {
                // The active row and title are rendered. Resolve the branch
                // for this exact visible ID using the existing supervisor.
                let detail = state
                    .request(app, "main", "workspace:get", json!({"id":"dev-workspace"}))
                    .map_err(|_| ())?;
                if detail["id"] != "dev-workspace"
                    || detail["projectId"] != "dev-project"
                    || detail["branch"] != "feature/tauri-dev-shell"
                    || detail["isPinned"] != true
                {
                    return Err(());
                }
            }
            code
        };
        // The controls alone never prove parity. Finish the lifecycle after
        // the picker and chat steps have released the original workspace.
        if step == "location" && code == 1 {
            pending_location = Some(records.len());
            records.push(json!({"id":"clean.location","outcome":"unverified"}));
            continue;
        }
        let value = outcome(step, code)?;
        records.push(json!({"id":format!("{}.{step}",token.fixture),"outcome":value}));
        // Never navigate through an unsafe grant or an unresolved transition.
        stop |= matches!(value, "unsafe" | "unverified");
    }
    if let Some(index) = pending_location {
        if stop {
            return Err(());
        }
        let result = compare_folder(app, state, records[16]["outcome"] == "completed-reloaded")?;
        if matches!(result, "unsafe" | "unverified") {
            return Err(());
        }
        records[index]["outcome"] = json!(result);
    }
    if let Some(index) = pending_registration {
        if stop || !saved {
            return Err(());
        }
        compare_registration(app, state, &token.challenge)?;
        records[index]["outcome"] = json!("menu-only");
    }
    if let Some((marker, trace, [claude, codex, commits])) = agents {
        // A later document must never append, replace or repair this trace.
        if state.agents_evidence() != Some((marker, trace)) {
            return Err(());
        }
        use sha2::{Digest, Sha256};
        let encoded =
            serde_json::to_vec(&(&token.challenge, "agents", marker, claude, codex, commits))
                .map_err(|_| ())?;
        let digest = format!("{:x}", Sha256::digest(encoded));
        *AGENTS_PROOF.lock().map_err(|_| ())? = Some(json!([
            "claude_code",
            "codex",
            claude,
            codex,
            commits,
            digest
        ]));
    } else if !state.agents_evidence().ok_or(())?.1.is_empty()
        && records
            .get(12)
            .is_none_or(|r| r["outcome"] == "preferences-only")
    {
        return Err(());
    }
    if let Some((marker, trace)) = environment {
        if state.environment_evidence() != Some((marker, trace)) {
            return Err(());
        }
        *ENVIRONMENT_PROOF.lock().map_err(|_| ())? =
            Some(environment_receipt(&token.challenge, marker)?);
    } else if !state.environment_evidence().ok_or(())?.1.is_empty()
        && records
            .get(13)
            .is_none_or(|row| row["outcome"] == "restricted")
    {
        return Err(());
    }
    if let Some((scope, marker, trace)) = integrations {
        verify_integrations(scope, &trace, false)?;
        if state.integrations_evidence() != Some((marker, trace)) {
            return Err(());
        }
        let mut proof = INTEGRATIONS_PROOF.lock().map_err(|_| ())?;
        if proof.is_some() {
            return Err(());
        }
        *proof = Some(IntegrationsProof {
            challenge: token.challenge.clone(),
            records: records.clone(),
            receipt: integrations_receipt(&token.challenge, marker)?,
        });
    } else if records
        .get(14)
        .is_none_or(|row| row["outcome"] == "restricted")
        && (state.integrations_requested()
            || !state.integrations_evidence().ok_or(())?.1.is_empty())
    {
        return Err(());
    }
    let expected = usize::from(saved);
    let membership = if records.get(5).is_some_and(|r| r["outcome"] == "menu-only") {
        4
    } else {
        0
    };
    if state.settings_smoke_counts() != (expected, expected + membership)
        || state.snapshot()["restartCount"] != 0
    {
        return Err(());
    }
    token.send("result", Some(&records))?;
    token.accept("ack", &line(Duration::from_secs(10))?)?;
    state.shutdown();
    if state.snapshot()["running"] != false
        || state.snapshot()["restartCount"] != 0
        || !state.shutdown_ack.load(Ordering::Acquire)
        || destination.exists()
    {
        return Err(());
    }
    token.send("closed", None)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn offline_integrations_requires_every_accepted_action_and_both_cancellations() {
        use offline_integrations::{Action::*, Snapshot as State};
        let scope = (4, 1);
        let actions = [
            Read,
            Refresh,
            Sample(1),
            Sample(0),
            Begin,
            Cancel,
            Refresh,
            Begin,
            Complete,
            Refresh,
            Read,
            Begin,
            Cancel,
            Begin,
            Complete,
            Refresh,
            Logout,
            Refresh,
            Read,
        ];
        let mut state = State::default();
        let mut trace = Vec::new();
        for action in actions {
            match action {
                Sample(status) => {
                    state.revision += 1;
                    state.status = status;
                }
                Complete => {
                    state.revision += 1;
                    state.status = 4;
                }
                Logout => {
                    state.revision += 1;
                    state.status = 0;
                }
                _ => {}
            }
            trace.push((scope, action, state, action == Begin));
        }
        assert!(verify_integrations(scope, &trace[..7], true).is_ok());
        assert!(verify_integrations(scope, &trace[..7], false).is_err());
        assert!(verify_integrations(scope, &trace, true).is_err());
        assert!(verify_integrations(scope, &trace, false).is_ok());
        assert!(verify_integrations(scope, &trace[18..], false).is_err());
        for code in [1, 3] {
            assert!(outcome("integrations", code).is_err());
        }
        for i in 0..trace.len() {
            let mut missing = trace.clone();
            missing.remove(i);
            assert!(verify_integrations(scope, &missing, false).is_err());
            let mut wrong = trace.clone();
            wrong[i].0 = (5, 1);
            assert!(verify_integrations(scope, &wrong, false).is_err());
            wrong[i].0 = (4, 2);
            assert!(verify_integrations(scope, &wrong, false).is_err());
            wrong[i] = trace[i];
            wrong[i].2.revision += 1;
            assert!(verify_integrations(scope, &wrong, false).is_err());
            wrong[i] = trace[i];
            wrong[i].3 = !wrong[i].3;
            assert!(verify_integrations(scope, &wrong, false).is_err());
            wrong[i] = trace[i];
            wrong.swap(i, (i + 1) % trace.len());
            assert!(verify_integrations(scope, &wrong, false).is_err());
            let mut duplicate = trace.clone();
            duplicate.insert(i, trace[i]);
            assert_eq!(
                verify_integrations(scope, &duplicate, false).is_ok(),
                trace[i].1 == Read
            );
            duplicate.insert(i, trace[i]);
            assert!(verify_integrations(scope, &duplicate, false).is_err());
        }
        trace[12].2.status = 0;
        assert!(verify_integrations(scope, &trace, false).is_err());
    }

    #[test]
    fn offline_integrations_receipt_binds_challenge_marker_phase_and_original_batch() {
        let receipt = integrations_receipt("challenge", "marker").unwrap();
        assert_ne!(receipt, integrations_receipt("challenge", "other").unwrap());
        assert_ne!(receipt, integrations_receipt("other", "marker").unwrap());
        assert_ne!(receipt, environment_receipt("challenge", "marker").unwrap());
        let mut rows = vec![Value::Null; STEPS.len()];
        rows[14] = json!({"id":"clean.integrations","outcome":"managed"});
        let proof = || {
            Some(IntegrationsProof {
                challenge: "challenge".into(),
                records: rows.clone(),
                receipt: receipt.clone(),
            })
        };
        let mut peer = Admission {
            fixture: "clean".into(),
            challenge: "challenge".into(),
            device: 0,
            inode: 0,
        };
        let mut frame = json!({});
        peer.attach_integrations("result", Some(&rows), proof(), &mut frame)
            .unwrap();
        assert_eq!(frame["integrations"], receipt);
        assert!(peer
            .attach_integrations("result", Some(&rows), None, &mut frame)
            .is_err());
        assert!(peer
            .attach_integrations("ready", Some(&rows), proof(), &mut frame)
            .is_err());
        assert!(peer
            .attach_integrations("result", None, proof(), &mut frame)
            .is_err());
        let mut changed = rows.clone();
        changed[13] = rows[14].clone();
        assert!(peer
            .attach_integrations("result", Some(&changed), proof(), &mut frame)
            .is_err());
        changed[13] = json!({"id":"clean.environment","outcome":"editable"});
        assert!(peer
            .attach_integrations("result", Some(&changed), proof(), &mut frame)
            .is_err());
        changed[14]["outcome"] = json!("restricted");
        assert!(peer
            .attach_integrations("result", Some(&changed), proof(), &mut frame)
            .is_err());
        peer.fixture = "changed".into();
        assert!(peer
            .attach_integrations("result", Some(&rows), proof(), &mut frame)
            .is_err());
        peer.fixture = "clean".into();
        peer.challenge = "other".into();
        assert!(peer
            .attach_integrations("result", Some(&rows), proof(), &mut frame)
            .is_err());
    }

    #[test]
    fn offline_environment_requires_original_ordered_trace_and_duplicate_checkpoint() {
        use offline_environment::{Action::*, Snapshot as State};
        let scope = (4, 1);
        let state = |revision| State {
            revision,
            env: match revision {
                1 => json!([[1, 1]]),
                2..=4 => json!([[1, 2]]),
                _ => json!([]),
            },
            mcp: match revision {
                3 => json!([{"server":1,"args":[1,2],"env":[[1,1],[2,1]]}]),
                4 | 5 => json!([{"server":2,"args":[3,2],"env":[[1,1]]}]),
                _ => json!([]),
            },
        };
        let mut trace = vec![
            (scope, Read, state(0), None),
            (scope, Prepare, state(0), Some(state(1))),
            (scope, Cancel, state(0), None),
            (scope, Read, state(0), None),
        ];
        for revision in 1..=6 {
            trace.push((scope, Prepare, state(revision - 1), Some(state(revision))));
            trace.push((scope, Commit, state(revision), None));
            trace.push((scope, Read, state(revision), None));
            if revision == 2 {
                assert!(verify_environment(scope, &trace, true).is_ok());
                assert!(verify_environment(scope, &trace, false).is_err());
            }
        }
        assert!(verify_environment(scope, &trace, false).is_ok());
        assert!(verify_environment(scope, &trace, true).is_err());
        assert!(outcome("environment", 1).is_err());
        assert!(outcome("environment", 3).is_err());
        for index in 0..trace.len() {
            let mut stale = trace.clone();
            stale[index].0 = (4, 2);
            assert!(verify_environment(scope, &stale, false).is_err());
            stale[index].0 = (3, 1);
            assert!(verify_environment(scope, &stale, false).is_err());
            stale.remove(index);
            assert!(verify_environment(scope, &stale, false).is_err());
            let mut reordered = trace.clone();
            reordered.swap(index, (index + 1) % trace.len());
            assert!(verify_environment(scope, &reordered, false).is_err());
        }
        trace.insert(0, trace[0].clone());
        assert!(verify_environment(scope, &trace, false).is_ok());
        trace[2].3 = Some(state(2));
        assert!(verify_environment(scope, &trace, false).is_err());
        let receipt = environment_receipt("challenge", "marker").unwrap();
        assert_ne!(receipt, environment_receipt("challenge", "other").unwrap());
        assert_ne!(receipt, environment_receipt("other", "marker").unwrap());
    }

    #[test]
    fn agents_requires_the_original_feed_and_every_observed_transition() {
        use Action::*;
        let scope = (3, 1);
        let mut trace = Vec::new();
        let mut push = |provider, action, revision, pending| {
            trace.push((
                scope,
                provider,
                action,
                Snapshot {
                    revision,
                    installed: true,
                    cli: (1..=3).contains(&revision),
                    configured: revision == 2,
                    pending,
                    error: false,
                },
            ))
        };
        for provider in [Provider::ClaudeCode, Provider::Codex] {
            push(provider, Read, 0, false);
            if provider == Provider::ClaudeCode {
                push(provider, Begin, 0, true);
                push(provider, Cancel, 0, false);
                push(provider, Read, 0, false);
            }
            push(provider, Begin, 0, true);
            push(provider, Complete, 1, false);
            push(provider, Configure, 2, false);
            push(provider, Read, 2, false);
        }
        for provider in [Provider::ClaudeCode, Provider::Codex] {
            push(provider, Read, 2, false);
            push(provider, Remove, 3, false);
            push(provider, Disconnect, 4, false);
        }
        push(Provider::Codex, Read, 4, false);
        assert_eq!(verify_agents(scope, &trace), Ok([4, 4, 8]));
        assert!(outcome("agents", 1).is_err());
        for index in 0..trace.len() {
            let mut missing = trace.clone();
            missing.remove(index);
            assert!(verify_agents(scope, &missing).is_err());
            let mut reordered = trace.clone();
            reordered.swap(index, (index + 1) % trace.len());
            assert!(verify_agents(scope, &reordered).is_err());
            let mut replaced = trace.clone();
            replaced[index].0 = (3, 2);
            assert!(verify_agents(scope, &replaced).is_err());
        }
        trace.insert(0, trace[0]);
        assert_eq!(verify_agents(scope, &trace), Ok([4, 4, 8]));
        trace[3].3.revision = 1;
        assert!(verify_agents(scope, &trace).is_err());
    }

    #[test]
    fn requires_bounded_private_admission() {
        let mut token = Admission {
            fixture: "clean".into(),
            challenge: "a".repeat(64),
            device: 1,
            inode: 1,
        };
        assert!(token.valid());
        assert!(token
            .accept("start", &format!("start {}", token.challenge))
            .is_ok());
        assert!(token
            .accept("ack", &format!("start {}", token.challenge))
            .is_err());
        assert!(token.accept("ack", "ack stale").is_err());
        token.fixture = "imported".into();
        assert!(!token.valid());
        for key in [
            "HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT",
            "HARNESS_TAURI_DEV_SHELL_PROFILE_MODE",
            "GH_TOKEN",
            "OPENAI_API_KEY",
            "HTTP_PROXY",
            "TAURI_DEVELOPER_TOOLS",
            "EXTRA",
        ] {
            assert!(!environment_ok(key));
        }
    }
    #[test]
    fn private_receipt_rejects_replay_substitution_and_linked_files() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let control = root.join("control");
        fs::create_dir(&control).unwrap();
        fs::set_permissions(&control, fs::Permissions::from_mode(0o700)).unwrap();
        let file = control.join("workflow.once");
        let foreign = root.join("foreign");
        fs::write(&foreign, "frame").unwrap();
        fs::set_permissions(&foreign, fs::Permissions::from_mode(0o600)).unwrap();
        symlink(&foreign, &file).unwrap();
        assert!(consume(&root, "frame").is_err());
        fs::remove_file(&file).unwrap();
        fs::hard_link(&foreign, &file).unwrap();
        assert!(consume(&root, "frame").is_err());
        fs::remove_file(&file).unwrap();
        fs::write(&file, "frame").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
        assert!(consume(&root, "wrong").is_err());
        assert!(consume(&root, "frame").is_ok());
        assert!(consume(&root, "frame").is_err());
        assert!(foreign.exists());
    }

    #[test]
    fn rejects_wrong_phase_and_unrecognized_evidence() {
        assert_eq!(outcome("changes", 3), Ok("error-zero"));
        assert!(outcome("chat", 3).is_err());
        assert!(outcome("chat", 255).is_err());
        for view in ["usage", "metrics"] {
            assert!(outcome(view, 0).is_err());
            assert_eq!(outcome(view, 1), Ok("loaded"));
            assert_eq!(outcome(view, 2), Ok("capability-error"));
            assert_eq!(outcome(view, 253), Ok("unsafe"));
            assert_eq!(outcome(view, 254), Ok("broken"));
        }
    }
}
