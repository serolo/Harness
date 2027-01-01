use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::{ErrorKind, Read, Write},
    os::{fd::AsRawFd, unix::fs::MetadataExt},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicI32, AtomicUsize, Ordering},
        mpsc, Arc, Mutex, OnceLock,
    },
    thread,
    time::{Duration, Instant},
};

use base64::{
    engine::general_purpose::{STANDARD as BASE64, URL_SAFE_NO_PAD},
    Engine as _,
};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{ipc::Channel, AppHandle, Manager, WebviewWindow};

use crate::agent_sign_in::{self, Provider};
use crate::analytics;
use crate::combined_diff;
use crate::diff;
use crate::fixture_runs;
use crate::git_staging::{self, DENIED as STAGING_DENIED};
use crate::git_workbench;
use crate::knowledge;
use crate::offline_agents;
use crate::offline_environment;
use crate::offline_github;
use crate::offline_integrations;
use crate::ordinary_chat;
use crate::project_registration::{self, ProjectRegistration};
use crate::protocol::{
    encode, Decoder, Frame, MAX_REQUEST_FRAME_BYTES, MAX_RESPONSE_FRAME_BYTES, PROTOCOL_VERSION,
};
use crate::verified_repository::{RepositoryReadError, VerifiedRepository};
use crate::workspace_review::{self, DENIED as WORKSPACE_REVIEW_DENIED};
use crate::{chat, chat_actions, chat_edit, chat_fork_stream, chat_resume, chat_stream};

#[path = "project_folder.rs"]
mod project_folder;

const ROOT_ENV: &str = "HARNESS_TAURI_DEV_SHELL_ROOT";
pub(crate) const PROFILE_MODE_ENV: &str = "HARNESS_TAURI_DEV_SHELL_PROFILE_MODE";
pub(crate) const IMPORTED_PROFILE_MODE: &str = "imported-read-only";
pub(crate) const IMPORTED_REPOSITORY_MODE: &str = "imported-repository-read-only";
const IMPORTED_PROFILE_ENV: &str = "HARNESS_TAURI_IMPORTED_PROFILE_ROOT";
const IMPORTED_OWNER_ENV: &str = "HARNESS_TAURI_IMPORTED_OWNER_ROOT";
const INSPECT_REPOSITORY_ENV: &str = "HARNESS_TAURI_INSPECT_REPOSITORY";
const REPOSITORY_SMOKE_ENV: &str = "HARNESS_TAURI_REPOSITORY_SMOKE";
pub(crate) const REPOSITORY_SMOKE_EXPECTED_BRANCH: &str = "fixture-live-branch";
const AUTHORIZE_REPOSITORY_ROUTE: &str = "__harness:authorizedRepositoryProject";
const REPOSITORY_UNAVAILABLE: &str = "local checkout branch unavailable";
const KNOWLEDGE_APPROVAL_ENV: &str = "HARNESS_TAURI_DEV_SHELL_FIXTURE_KNOWLEDGE_APPROVAL";
const KNOWLEDGE_REJECTION_ENV: &str = "HARNESS_TAURI_DEV_SHELL_FIXTURE_KNOWLEDGE_REJECTION";
const INITIAL_GENERATION: u64 = 1;
const GITHUB_FIXTURE_ENV: &str = "HARNESS_TAURI_DEV_SHELL_GITHUB_FIXTURE_B64";
const ROOT_PREFIX: &str = "harness-tauri-dev-shell-";
const IO_TIMEOUT: Duration = Duration::from_secs(5);
const GITHUB_IO_TIMEOUT: Duration = Duration::from_secs(30);
const AGENT_IO_TIMEOUT: Duration = Duration::from_secs(30);
const STARTUP_TIMEOUT: Duration = Duration::from_secs(5);
const SHUTDOWN_ACK_TIMEOUT: Duration = Duration::from_secs(5);
const GRACEFUL_EXIT_TIMEOUT: Duration = Duration::from_millis(500);
const TERMINATION_TIMEOUT: Duration = Duration::from_millis(500);
const MAX_STREAMS_PER_OWNER: usize = 4;
const MAX_STREAMS_GLOBAL: usize = 8;
const MAX_EVENT_FEEDS_GLOBAL: usize = 8;
const MAX_FIXTURE_BYTES: usize = 24 * 1024;
const MAX_PATH_BYTES: usize = 4 * 1024;
const MAX_BRANCH_BYTES: usize = 255;
const WORKSPACE_SENTINEL_PREFIX: &str = "synthetic://dev-shell/workspace/";
const WORKSPACE_PATH_REGISTRY: &str = "workspace-paths.json";

const GITHUB_READ_ROUTES: [&str; 7] = [
    "github:getWorkspacePr",
    "github:getPrWorkspace",
    "github:getPrActivityPage",
    "github:listPrs",
    "github:listIssues",
    "github:findOpenPr",
    "github:listWorkspacePrs",
];

// Both ls-files and check-attr read the candidate during the before proof.
// Only the latter is deliberately held. Inspect just the owned child and
// compare fixed arguments in memory, never logging process data.
#[cfg(target_os = "macos")]
fn staging_barrier_child(pid: i32) -> bool {
    const ARGS: &[u8] = b"\0check-attr\0--cached\0--stdin\0-z\0--all\0";
    let mut mib = [libc::CTL_KERN, libc::KERN_PROCARGS2, pid];
    let mut buffer = [0u8; 16 * 1024];
    let mut size = buffer.len();
    // SAFETY: sysctl receives the exact input and output capacities and
    // no new value. This read occurs only after checking group and name.
    let status = unsafe {
        libc::sysctl(
            mib.as_mut_ptr(),
            mib.len() as u32,
            buffer.as_mut_ptr().cast(),
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    };
    status == 0
        && buffer
            .get(..size)
            .is_some_and(|bytes| bytes.windows(ARGS.len()).any(|w| w == ARGS))
}

fn request_timeout(route: &str) -> Duration {
    if matches!(
        route,
        diff::MENU
            | diff::QUERY
            | diff::FILE
            | git_workbench::LIST
            | git_workbench::FILE
            | git_staging::STAGE
            | git_staging::UNSTAGE
    ) {
        Duration::from_secs(11)
    } else if route == offline_environment::ROUTE {
        offline_environment::REQUEST_TIMEOUT
    } else if route == offline_integrations::ROUTE {
        offline_integrations::REQUEST_TIMEOUT
    } else if matches!(route, agent_sign_in::STATUS | agent_sign_in::DISCONNECT) {
        AGENT_IO_TIMEOUT
    } else if GITHUB_READ_ROUTES.contains(&route) {
        GITHUB_IO_TIMEOUT
    } else {
        IO_TIMEOUT
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct GithubAuthConfig {
    #[serde(skip_serializing_if = "Option::is_none")]
    home: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    gh_config_dir: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    xdg_config_home: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum GithubResolutionMode {
    Number,
    Branch,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct GithubFixture {
    owner: String,
    name: String,
    pr_number: u64,
    branch: String,
    resolution_mode: GithubResolutionMode,
    gh_executable: String,
    auth_config: GithubAuthConfig,
}

enum StreamKind {
    Chat(chat_stream::Job),
    Pty { pty_id: Option<String> },
    WorkspaceCreate,
    WorkspaceArchive,
    FixtureRun { label: &'static str, stage: u8 },
    AgentLogin { provider: Provider, finished: bool },
}

impl StreamKind {
    fn from_route(route: &str, argument: &Value) -> Option<Self> {
        match route {
            "pty:open" => Some(Self::Pty { pty_id: None }),
            "workspace:create" => Some(Self::WorkspaceCreate),
            "workspace:archiveStream" => Some(Self::WorkspaceArchive),
            "run:start" => fixture_runs::action(&argument["scriptName"])
                .map(|label| Self::FixtureRun { label, stage: 0 }),
            agent_sign_in::LOGIN => {
                agent_sign_in::login_provider(argument).map(|provider| Self::AgentLogin {
                    provider,
                    finished: false,
                })
            }
            _ => None,
        }
    }

    fn failure_message(&self) -> &'static str {
        match self {
            Self::Chat(_) => "Offline reply unavailable",
            Self::Pty { .. } => "terminal stream failed",
            Self::WorkspaceCreate | Self::WorkspaceArchive => "workspace stream failed",
            Self::FixtureRun { .. } => "disposable action did not complete",
            Self::AgentLogin { .. } => "disposable agent sign-in did not complete",
        }
    }
}

struct StreamTarget {
    owner: String,
    generation: u64,
    channel: Channel<Value>,
    kind: StreamKind,
    lifecycle: Option<project_folder::Operation>,
}

struct EventTarget {
    registration: usize,
    id: String,
    channel: Channel<Value>,
}

struct SendState<W> {
    writer: W,
    next_sequence: u64,
}

struct AuthenticatedWriter<W> {
    state: Mutex<SendState<W>>,
    key: [u8; 32],
    generation: u64,
}

impl<W: Write> AuthenticatedWriter<W> {
    fn new(writer: W, key: [u8; 32], generation: u64) -> Self {
        Self {
            state: Mutex::new(SendState {
                writer,
                next_sequence: 1,
            }),
            key,
            generation,
        }
    }

    fn send(&self, request_id: &str, kind: &str, payload: Value) -> Result<(), String> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| "development shell unavailable".to_owned())?;
        let sequence = state.next_sequence;
        state.next_sequence = state
            .next_sequence
            .checked_add(1)
            .ok_or_else(|| "development shell protocol failed".to_owned())?;
        let integrations = kind == "request" && payload["route"] == offline_integrations::ROUTE;
        let encoded = encode(
            &Frame {
                version: PROTOCOL_VERSION,
                generation: self.generation,
                sequence,
                request_id: request_id.to_owned(),
                kind: kind.to_owned(),
                payload,
            },
            &self.key,
        )
        .map_err(|_| "development shell protocol failed".to_owned())?;
        if integrations && encoded.len() > offline_integrations::MAX_FRAME_BYTES {
            return Err("development shell protocol failed".to_owned());
        }
        state
            .writer
            .write_all(&encoded)
            .map_err(|_| "development shell transport failed".to_owned())
    }
}

struct ProcessHandle {
    child: Mutex<Child>,
    sender: AuthenticatedWriter<ChildStdin>,
    process_group: u32,
    alive: AtomicBool,
}

impl ProcessHandle {
    fn send(&self, request_id: &str, kind: &str, payload: Value) -> Result<(), String> {
        if !self.alive.load(Ordering::Acquire) {
            return Err("development shell unavailable".to_owned());
        }
        self.sender.send(request_id, kind, payload)
    }
}

struct RuntimeState {
    process: Option<Arc<ProcessHandle>>,
    generation: u64,
    restart_count: u8,
    circuit_open: bool,
    next_request: u64,
    destination_root: Option<PathBuf>,
    synthetic_database: Option<SyntheticDatabaseIdentity>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct SyntheticDatabaseIdentity {
    profile: (u64, u64),
    database: (u64, u64),
}

impl SyntheticDatabaseIdentity {
    fn inspect(root: &Path) -> Result<Self, String> {
        let rejected = || "development shell runtime database rejected".to_owned();
        let directory = fs::symlink_metadata(root).map_err(|_| rejected())?;
        let database = fs::symlink_metadata(root.join("app.db")).map_err(|_| rejected())?;
        if !directory.is_dir()
            || directory.mode() & 0o077 != 0
            || directory.uid() != unsafe { libc::geteuid() }
            || !database.is_file()
            || database.nlink() != 1
            || database.uid() != directory.uid()
        {
            return Err(rejected());
        }
        for name in ["app.db-wal", "app.db-shm", "app.db-journal"] {
            match fs::symlink_metadata(root.join(name)) {
                Ok(file)
                    if file.is_file() && file.nlink() == 1 && file.uid() == directory.uid() => {}
                Err(error) if error.kind() == ErrorKind::NotFound => {}
                _ => return Err(rejected()),
            }
        }
        Ok(Self {
            profile: (directory.dev(), directory.ino()),
            database: (database.dev(), database.ino()),
        })
    }
}

struct Control {
    process_group: AtomicI32,
    shutting_down: AtomicBool,
    destination_root: Mutex<Option<PathBuf>>,
}

struct StartupGuard {
    child: Option<Child>,
    process_group: u32,
    destination_root: Option<PathBuf>,
    control: Arc<Control>,
}

impl StartupGuard {
    fn new(destination_root: PathBuf, control: Arc<Control>) -> Self {
        Self {
            child: None,
            process_group: 0,
            destination_root: Some(destination_root),
            control,
        }
    }

    fn install_child(&mut self, child: Child) {
        self.process_group = child.id();
        self.control
            .process_group
            .store(self.process_group as i32, Ordering::Release);
        self.child = Some(child);
    }

    fn child_mut(&mut self) -> Result<&mut Child, String> {
        self.child
            .as_mut()
            .ok_or_else(|| "development shell launch failed".to_owned())
    }

    fn commit(mut self) -> Result<(Child, PathBuf), String> {
        let child = self
            .child
            .take()
            .ok_or_else(|| "development shell launch failed".to_owned())?;
        let destination = self
            .destination_root
            .take()
            .ok_or_else(|| "development shell destination unavailable".to_owned())?;
        // Ownership has transferred to ProcessHandle/RuntimeState; Drop must no longer clear the
        // registered process group for this committed generation.
        self.process_group = 0;
        Ok((child, destination))
    }
}

impl Drop for StartupGuard {
    fn drop(&mut self) {
        if let Some(child) = self.child.as_mut() {
            terminate_child_group(child, self.process_group, false);
        }
        self.control.clear_process_group(self.process_group);
        if let Some(destination) = self.destination_root.take() {
            let _ = fs::remove_dir_all(destination);
        }
    }
}

#[derive(Default)]
struct RendererActivity {
    #[cfg(feature = "workflow-comparison")]
    project_folder: Mutex<project_folder::Evidence>,
    #[cfg(feature = "workflow-comparison")]
    registrations: Mutex<Vec<project_registration::Record>>,
    project_list: AtomicBool,
    workspace_list: AtomicBool,
    workspace_detail: AtomicBool,
    repository_branch_observed: AtomicBool,
    repository_dom_observed: AtomicBool,
    terminal_started: AtomicBool,
    github_workspace_pr: AtomicBool,
    github_workspace: AtomicBool,
    event_feed_registered: AtomicBool,
    lifecycle_branch_list: AtomicBool,
    lifecycle_current_branch: AtomicBool,
    lifecycle_created: AtomicBool,
    lifecycle_renamed: AtomicBool,
    lifecycle_dom_observed: AtomicBool,
    lifecycle_archived: AtomicBool,
    settings_write_count: AtomicUsize,
    chat_views: AtomicUsize,
    chat_starts: AtomicUsize,
    chat_deltas: AtomicUsize,
    chat_terminals: AtomicUsize,
    chat_ends: AtomicUsize,
    settings_event_count: AtomicUsize,
    rejection_write_count: AtomicUsize,
    rejection_event_count: AtomicUsize,
    sound_started: AtomicUsize,
    sound_stopped: AtomicUsize,
}

impl RendererActivity {
    fn lifecycle_observed(&self) -> bool {
        self.lifecycle_branch_list.load(Ordering::Acquire)
            && self.lifecycle_current_branch.load(Ordering::Acquire)
            && self.lifecycle_created.load(Ordering::Acquire)
            && self.lifecycle_renamed.load(Ordering::Acquire)
            && self.lifecycle_dom_observed.load(Ordering::Acquire)
            && self.lifecycle_archived.load(Ordering::Acquire)
    }
}

#[derive(Clone, Copy, Debug)]
pub struct RendererSmokeEvidence {
    pub renderer_booted: bool,
    pub renderer_workspace_detail: bool,
    pub renderer_repository_branch_observed: bool,
    pub renderer_repository_dom_observed: bool,
    pub renderer_terminal_opened: bool,
    pub renderer_github_workspace_pr_read: bool,
    pub renderer_github_workspace_read: bool,
    pub renderer_event_feed_registered: bool,
    pub renderer_lifecycle_observed: bool,
}

// A workspace switch detaches the chat channel immediately. The same
// document's sidebar still needs the committed terminal status. Retain
// only the identities of the busy interval, never reply channels.
struct ChatStatusOwner {
    scope: diff::Scope,
    requests: Vec<String>,
    working: bool,
    expected: Option<(String, &'static str)>,
    draining: bool,
}

// One lock linearizes owner loss across all ordinary review reads. Their
// query slots and counters stay independent, including on failed admission.
#[derive(Default)]
struct ReviewLedgers {
    agents: offline_agents::Ledger,
    environment: offline_environment::Ledger,
    integrations: offline_integrations::Ledger,
    checkout: workspace_review::Ledger,
    combined: combined_diff::Ledger,
    analytics: analytics::Ledger,
    github: offline_github::Ledger,
    chat: ordinary_chat::Ledger,
    chat_status: Option<ChatStatusOwner>,
}

impl ReviewLedgers {
    #[cfg(feature = "workflow-comparison")]
    fn seal_integrations(&mut self, scope: diff::Scope, broken: bool) -> Option<()> {
        // A disabled Finish or Cancel can leave the last acknowledged Begin
        // pending. Check the unmodified ledger first so retirement cannot hide
        // an unfinished request or manufacture a successful cancellation.
        if broken {
            let trace = self.integrations.evidence()?;
            if trace.iter().any(|row| row.0 != scope) {
                return None;
            }
            if trace.last().is_some_and(|row| row.3) {
                self.integrations.lease_for(scope)?;
                self.integrations.retire(|owner| owner == scope);
            }
        }
        self.integrations.seal()
    }

    fn begin_chat_status(&mut self, scope: diff::Scope, request: &str) {
        if self.chat.multi() {
            if let Some(owner) = self.chat_status.as_mut().filter(|o| o.scope == scope) {
                owner.requests.push(request.to_owned());
                return;
            }
        }
        self.chat_status = Some(ChatStatusOwner {
            scope,
            requests: vec![request.to_owned()],
            working: false,
            expected: None,
            draining: false,
        });
    }

    fn chat_draining(&self, scope: diff::Scope) -> bool {
        self.chat_status
            .as_ref()
            .is_some_and(|o| o.scope == scope && o.draining)
    }

    fn chat_delivery_allowed(&mut self, scope: diff::Scope, request: &str, checkout: bool) -> bool {
        let Some(owner) = self.chat_status.as_mut() else {
            // Exclusive operations retire status before their terminal frame.
            return checkout && !self.chat.ordinary_running();
        };
        if owner.scope != scope || !owner.requests.iter().any(|id| id == request) {
            return false;
        }
        // A transient seal read failure revokes both owners for this busy
        // interval. A later successful check cannot reactivate either.
        if !checkout {
            owner.draining = true;
            self.chat.revoke_grants(|s| s == scope);
        }
        !owner.draining
    }

    // A checkout edit revokes delivery, but an already bound job must still
    // account for its committed insertion and interruption before release.
    // The reader checks the original launch marker even for private drains.
    fn receive_chat_commit(
        &mut self,
        scope: diff::Scope,
        request: &str,
        payload: &Value,
        checkout: bool,
    ) -> bool {
        let Some(owner) = self.chat_status.as_mut().filter(|o| {
            o.scope == scope && o.expected.is_none() && o.requests.iter().any(|id| id == request)
        }) else {
            return false;
        };
        let Some(context) = payload["contextId"].as_str() else {
            return false;
        };
        if !checkout {
            owner.draining = true;
            self.chat.revoke_grants(|s| s == scope);
        }
        // Only turn insertion and terminal persistence may move status.
        // A and C are private lower bounds on this specific first message.
        if payload["ordinaryCommit"] == "claim" {
            return exact_object(payload, &["ordinaryCommit", "contextId", "sourceTurnId"])
                .is_some()
                && payload["sourceTurnId"]
                    .as_str()
                    .is_some_and(|source| self.chat.claim(scope, request, context, source));
        }
        if exact_object(payload, &["ordinaryCommit", "contextId", "turnId"]).is_none() {
            return false;
        }
        let Some(turn) = payload["turnId"].as_str() else {
            return false;
        };
        let admit = match payload["ordinaryCommit"].as_str() {
            Some("capture") => return self.chat.capture_child(scope, request, context, turn),
            Some("admit") => true,
            Some("settle") => false,
            _ => return false,
        };
        if !self.chat.commit(scope, request, context, turn, admit) {
            return false;
        }
        // Transactions serialize their receipt and any resulting workspace
        // edge together. A reserved sibling is not yet a committed owner.
        if admit && !owner.working {
            owner.expected = Some((request.to_owned(), "working"));
        } else if !admit && self.chat.can_finish_status(request) {
            owner.expected = Some((request.to_owned(), "needs_attention"));
        }
        true
    }

    fn receive_chat_status(
        &mut self,
        scope: diff::Scope,
        request: &str,
        status: &Value,
        checkout: bool,
    ) -> bool {
        if status == "idle" {
            return checkout
                && !self.chat_draining(scope)
                && self.accept_chat_status(scope, request, status);
        }
        if !self.chat_delivery_allowed(scope, request, checkout) {
            // Only the exact expected edge of a scoped receipt may drain.
            // An idle read, exclusive action or other owner's event cannot.
            if self
                .chat_status
                .as_ref()
                .is_some_and(|o| o.scope == scope && o.expected.is_some())
            {
                self.accept_chat_status(scope, request, status);
            }
            return false;
        }
        self.accept_chat_status(scope, request, status)
    }

    fn accept_chat_status(&mut self, scope: diff::Scope, request: &str, status: &Value) -> bool {
        if status == "idle" {
            return !self.chat_status.as_ref().is_some_and(|owner| {
                owner.scope == scope && (owner.working || owner.expected.is_some())
            }) && self.chat.viewed(scope, request);
        }
        let Some(owner) = self
            .chat_status
            .as_mut()
            .filter(|o| o.scope == scope && o.requests.iter().any(|id| id == request))
        else {
            return false;
        };
        let scoped = self.chat.ordinary_running();
        if scoped
            && !owner
                .expected
                .as_ref()
                .is_some_and(|(id, edge)| id == request && status.as_str() == Some(*edge))
        {
            return false;
        }
        match status.as_str() {
            Some("working") if !owner.working => {
                owner.expected = None;
                owner.working = true;
                self.chat.begin_work(request);
            }
            Some("needs_attention") if owner.working && self.chat.can_finish_status(request) => {
                if scoped {
                    owner.working = false;
                    owner.expected = None;
                } else {
                    self.chat_status = None;
                }
            }
            _ => return false,
        }
        true
    }

    fn retire(&mut self, owner: impl Fn(diff::Scope) -> bool) {
        self.environment.retire(&owner);
        self.integrations.retire(&owner);
        self.combined.retire_publication(&owner);
        self.retire_checkout(owner);
    }

    // Environment and Integrations belong to the User document. Checkout
    // changes leave pending work intact until the feed or sidecar generation itself retires.
    fn retire_checkout(&mut self, owner: impl Fn(diff::Scope) -> bool) {
        if self.chat_status.as_ref().is_some_and(|o| owner(o.scope)) {
            self.chat_status = None;
        }
        self.checkout.retire(&owner);
        self.combined.retire(&owner);
        self.analytics.retire(&owner);
        self.github.retire(&owner);
        self.agents.retire(&owner);
        self.chat.retire(owner);
    }
}

// The decoder enforces the shared transport cap. Preserve the wire size
// through dispatch too, since re-encoding JSON can shrink an oversized reply.
struct PendingReply {
    lifecycle: Option<project_folder::Operation>,
    sender: mpsc::Sender<Frame>,
    max_bytes: Option<usize>,
    compact_reply: bool,
}

impl PendingReply {
    fn new(sender: mpsc::Sender<Frame>, route: Option<&str>) -> Self {
        Self {
            sender,
            lifecycle: None,
            compact_reply: matches!(
                route,
                Some(offline_environment::ROUTE | offline_integrations::ROUTE)
            ),
            max_bytes: match route {
                Some(offline_integrations::ROUTE) => Some(offline_integrations::MAX_FRAME_BYTES),
                Some(offline_environment::ROUTE) => Some(offline_environment::MAX_FRAME_BYTES),
                Some(analytics::DASHBOARD) => Some(analytics::MAX_FRAME_BYTES),
                Some(offline_agents::ROUTE) => Some(offline_agents::MAX_FRAME_BYTES),
                _ => None,
            },
        }
    }

    fn deliver(self, mut frame: Frame, wire_bytes: usize) {
        // Both Settings grammars use compact ASCII with decimal IDs only.
        // Reordering keys cannot change its length, but an overwritten duplicate
        // key would shrink the decoded reply and must never reach the ledger.
        if self.max_bytes.is_some_and(|limit| wire_bytes > limit)
            || (self.compact_reply
                && frame.kind == "response"
                && !serde_json::to_vec(&frame)
                    .is_ok_and(|bytes| bytes.len() + crate::protocol::FRAME_OVERHEAD == wire_bytes))
        {
            // Fail this request without publishing its payload or marking
            // the entire authenticated generation as disconnected.
            frame.kind = "error".into();
            frame.payload = Value::Null;
        }
        let _ = self.sender.send(frame);
    }
}

pub struct ManagedDevShell {
    imported_owner_token: String,
    repository: Arc<Mutex<Option<VerifiedRepository>>>,
    repository_request: Mutex<()>,
    repository_window_closed: AtomicBool,
    project_registration: Mutex<Option<ProjectRegistration>>,
    agent_sign_in: AtomicBool,
    fixture_runs: AtomicBool,
    review_grant: OnceLock<ReviewGrant>,
    workspace_review: OnceLock<Arc<workspace_review::Grant>>,
    workspace_reviews: Arc<Mutex<ReviewLedgers>>,
    agents_dispatch: Mutex<()>,
    environment_dispatch: Mutex<()>,
    integrations_dispatch: Mutex<()>,
    integrations_requested: AtomicBool,
    analytics_epoch: OnceLock<u64>,
    diff_ledger: Mutex<diff::Ledger>,
    workbench_ledger: Mutex<git_workbench::Ledger>,
    staging: OnceLock<git_staging::Session>,
    fixture_chat: AtomicBool,
    stream_grant: OnceLock<StreamGrant>,
    stream_ledger: Mutex<chat_stream::Ledger>,
    pub(crate) stream_count: AtomicUsize,
    pub(crate) shutdown_ack: AtomicBool,
    edit_grant: OnceLock<EditGrant>,
    edit_ledger: Mutex<chat_edit::Ledger>,
    pub(crate) edit_writes: AtomicUsize,
    pub(crate) chat_membership: chat::Membership,
    pub(crate) chat_reads: AtomicUsize,
    fixture_knowledge: AtomicBool,
    knowledge_rejection_pins: OnceLock<Value>,
    knowledge_approval: AtomicBool,
    pub(crate) knowledge_revision: OnceLock<Value>,
    pub(crate) knowledge_searches: AtomicUsize,
    pub(crate) knowledge_errors: AtomicUsize,
    state: Mutex<RuntimeState>,
    launch_lock: Mutex<()>,
    pending: Arc<Mutex<HashMap<String, PendingReply>>>,
    streams: Arc<Mutex<HashMap<String, StreamTarget>>>,
    registration_serial: Mutex<usize>,
    event_feeds: Arc<Mutex<HashMap<String, EventTarget>>>,
    control: Arc<Control>,
    renderer_activity: Arc<RendererActivity>,
}

impl Default for ManagedDevShell {
    fn default() -> Self {
        let mut owner_token = [0_u8; 16];
        rand::rngs::OsRng.fill_bytes(&mut owner_token);
        Self {
            imported_owner_token: BASE64.encode(owner_token),
            repository: Arc::new(Mutex::new(None)),
            repository_request: Mutex::new(()),
            repository_window_closed: AtomicBool::new(false),
            project_registration: Mutex::new(None),
            agent_sign_in: AtomicBool::new(false),
            fixture_runs: AtomicBool::new(false),
            review_grant: OnceLock::new(),
            workspace_review: OnceLock::new(),
            workspace_reviews: Arc::default(),
            agents_dispatch: Mutex::new(()),
            environment_dispatch: Mutex::new(()),
            integrations_dispatch: Mutex::new(()),
            integrations_requested: AtomicBool::new(false),
            analytics_epoch: OnceLock::new(),
            diff_ledger: Mutex::default(),
            workbench_ledger: Mutex::default(),
            staging: OnceLock::new(),
            fixture_chat: AtomicBool::new(false),
            stream_grant: OnceLock::new(),
            stream_ledger: Mutex::default(),
            stream_count: AtomicUsize::new(0),
            shutdown_ack: AtomicBool::new(false),
            edit_grant: OnceLock::new(),
            edit_ledger: Mutex::default(),
            edit_writes: AtomicUsize::new(0),
            chat_membership: chat::Membership::default(),
            chat_reads: AtomicUsize::new(0),
            fixture_knowledge: AtomicBool::new(false),
            knowledge_rejection_pins: OnceLock::new(),
            knowledge_approval: AtomicBool::new(false),
            knowledge_revision: OnceLock::new(),
            knowledge_searches: AtomicUsize::new(0),
            knowledge_errors: AtomicUsize::new(0),
            state: Mutex::new(RuntimeState {
                process: None,
                generation: INITIAL_GENERATION,
                restart_count: 0,
                circuit_open: false,
                next_request: 1,
                destination_root: None,
                synthetic_database: None,
            }),
            launch_lock: Mutex::new(()),
            pending: Arc::new(Mutex::new(HashMap::new())),
            streams: Arc::new(Mutex::new(HashMap::new())),
            registration_serial: Mutex::new(0),
            event_feeds: Arc::new(Mutex::new(HashMap::new())),
            control: Arc::new(Control {
                process_group: AtomicI32::new(0),
                shutting_down: AtomicBool::new(false),
                destination_root: Mutex::new(None),
            }),
            renderer_activity: Arc::new(RendererActivity::default()),
        }
    }
}

impl Drop for ManagedDevShell {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[derive(PartialEq, Eq)]
struct EditGrant {
    markers: [(u64, u64); 2],
    actions: Option<(u64, u64)>,
    smoke: Option<String>,
}

fn pin_chat_marker(
    fixture: &FixturePaths,
    name: &str,
    expected: &[u8],
) -> Result<(u64, u64), String> {
    let inspect = || {
        fs::symlink_metadata(fixture.control.join(name))
            .map(|m| (m.dev(), m.ino()))
            .map_err(|_| "chat grant changed".to_owned())
    };
    let id = inspect()?;
    if !pinned_grant(&fixture.root, &fixture.control, name, expected) || inspect()? != id {
        return Err("chat grant changed".to_owned());
    }
    Ok(id)
}
#[derive(PartialEq, Eq)]
struct StreamGrant {
    base: (u64, u64),
    stream: (u64, u64),
    resume: Option<((u64, u64), SyntheticDatabaseIdentity)>,
    fork: Option<((u64, u64), SyntheticDatabaseIdentity)>,
    phase: Option<String>,
}
impl StreamGrant {
    fn inspect(f: &FixturePaths) -> Result<Self, String> {
        let resume = match std::env::var_os(chat_resume::ENABLE) {
            Some(v) if v == "1" => Some((
                pin_chat_marker(f, ".fixture-chat-resume", b"fixture-chat-resume-v1\n")?,
                SyntheticDatabaseIdentity::inspect(&f.source_profile)?,
            )),
            None if f
                .control
                .join(".fixture-chat-resume")
                .symlink_metadata()
                .is_err_and(|e| e.kind() == ErrorKind::NotFound) =>
            {
                None
            }
            _ => return Err("unexpected chat resume grant".into()),
        };
        let fork = match std::env::var_os(chat_fork_stream::ENABLE) {
            Some(v) if v == "1" && resume.is_none() => Some((
                pin_chat_marker(
                    f,
                    ".fixture-chat-fork-stream",
                    b"fixture-chat-fork-stream-v1\n",
                )?,
                SyntheticDatabaseIdentity::inspect(&f.source_profile)?,
            )),
            None if f
                .control
                .join(".fixture-chat-fork-stream")
                .symlink_metadata()
                .is_err_and(|e| e.kind() == ErrorKind::NotFound) =>
            {
                None
            }
            _ => return Err("unexpected chat fork grant".into()),
        };
        let phase = std::env::var_os(chat_stream::SMOKE)
            .map(|s| s.into_string().map_err(|_| "bad stream phase"))
            .transpose()?;
        if std::env::var(chat_stream::ENABLE).as_deref() != Ok("1")
            || std::env::var(chat::ENABLE).as_deref() != Ok("1")
            || phase.is_some() != std::env::var_os(chat::SMOKE).is_some()
            || phase.as_deref().is_some_and(|p| {
                if fork.is_some() {
                    return !chat_fork_stream::phase(p);
                }
                !matches!(p, "before" | "started" | "delta" | "terminal" | "workflow")
                    && !(resume.is_some()
                        && matches!(
                            p,
                            "delivery-before"
                                | "delivery-started"
                                | "delivery-delta"
                                | "delivery-terminal"
                        ))
            })
            || [".fixture-chat-edit", ".fixture-chat-actions"]
                .iter()
                .any(|k| f.control.join(k).symlink_metadata().is_ok())
        {
            return Err("unexpected stream controls".into());
        }
        Ok(Self {
            resume,
            fork,
            base: pin_chat_marker(f, ".fixture-chat", b"fixture-chat-v1\n")?,
            stream: pin_chat_marker(f, ".fixture-chat-stream", b"fixture-chat-stream-v1\n")?,
            phase,
        })
    }
}
impl EditGrant {
    fn inspect(fixture: &FixturePaths) -> Result<Self, String> {
        let pin = |name: &str, expected: &[u8]| pin_chat_marker(fixture, name, expected);
        let actions = match std::env::var_os(chat_actions::ENABLE) {
            None => None,
            Some(flag) if flag == "1" => {
                Some(pin(".fixture-chat-actions", b"fixture-chat-actions-v1\n")?)
            }
            _ => return Err("invalid actions grant".into()),
        };
        let smoke = if actions.is_some() {
            std::env::var_os(chat_actions::SMOKE)
        } else {
            std::env::var_os(chat_edit::SMOKE)
        };
        if std::env::var(chat_edit::ENABLE).as_deref() != Ok("1")
            || smoke.is_some() != std::env::var_os(chat::SMOKE).is_some()
            || (actions.is_some() && std::env::var_os(chat_edit::SMOKE).is_some())
            || smoke.as_ref().is_some_and(|s| {
                if actions.is_some() {
                    !s.to_str().is_some_and(chat_actions::smoke)
                } else {
                    s != "before" && s != "after"
                }
            })
        {
            return Err("unexpected chat edit controls".into());
        }
        Ok(Self {
            actions,
            markers: [
                pin(".fixture-chat", b"fixture-chat-v1\n")?,
                pin(".fixture-chat-edit", b"fixture-chat-edit-v1\n")?,
            ],
            smoke: smoke.map(|s| s.to_string_lossy().into_owned()),
        })
    }
}

#[derive(PartialEq, Eq)]
struct ReviewGrant {
    workbench: bool,
    staging: Option<git_staging::Seal>,
    marker: (u64, u64),
    marker_changed: Option<(i64, i64)>,
    digest: String,
    phase: Option<String>,
    db: SyntheticDatabaseIdentity,
}

impl ReviewGrant {
    fn inspect(f: &FixturePaths) -> Result<Self, String> {
        // Only one selector can supply a private marker and a smoke phase.
        let modes = [
            (diff::ENABLE, diff::SMOKE, ".fixture-diff"),
            (
                git_workbench::ENABLE,
                git_workbench::SMOKE,
                ".fixture-git-workbench",
            ),
            (git_staging::ENABLE, git_staging::SMOKE, git_staging::MARKER),
        ];
        let mut selected = modes
            .into_iter()
            .filter(|(key, _, _)| std::env::var_os(key).is_some());
        let (enable, smoke, marker) = selected.next().ok_or("missing review grant")?;
        let workbench = enable == git_workbench::ENABLE;
        let staging = enable == git_staging::ENABLE;
        if selected.next().is_some()
            || std::env::var_os(git_staging::IDENTITY).is_some() != staging
            || modes
                .iter()
                .any(|(_, s, _)| *s != smoke && std::env::var_os(s).is_some())
            || (staging
                && (std::env::var_os(ROOT_ENV).as_deref() != Some(f.root.as_os_str())
                    || std::env::var_os("GIT_INDEX_FILE").is_some()))
        {
            return Err("conflicting review grants".into());
        }
        let digest = std::env::var(enable).map_err(|_| "missing diff digest")?;
        let phase = std::env::var_os(smoke)
            .map(|s| s.into_string().map_err(|_| "invalid diff smoke"))
            .transpose()?;
        if staging
            && phase.is_some()
            && [
                ("HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT", "smoke-result.json"),
                ("HARNESS_TAURI_DEV_SHELL_PID_LEDGER", "pid-ledger.json"),
            ]
            .iter()
            .any(|(key, file)| {
                std::env::var_os(key).as_deref() != Some(f.control.join(file).as_os_str())
            })
        {
            return Err(STAGING_DENIED.into());
        }
        let controls = fs::read_dir(&f.control).map_err(|_| "invalid diff controls")?;
        if !cfg!(all(target_os = "macos", target_arch = "aarch64"))
            || digest.len() != 64
            || !digest
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            || phase.as_deref().is_some_and(|s| {
                if staging {
                    !matches!(
                        s,
                        "workflow"
                            | "before"
                            | "prepared"
                            | "after"
                            | "replace-before"
                            | "replace-after"
                    )
                } else {
                    !matches!(s, "workflow" | "restart")
                }
            })
            || std::env::var_os(PROFILE_MODE_ENV).is_some_and(|m| m != "synthetic")
            || [
                GITHUB_FIXTURE_ENV,
                IMPORTED_PROFILE_ENV,
                IMPORTED_OWNER_ENV,
                INSPECT_REPOSITORY_ENV,
                REPOSITORY_SMOKE_ENV,
                "HARNESS_TAURI_DEV_SHELL_SETTINGS_SMOKE",
                "HARNESS_TAURI_DEV_SHELL_SETTINGS_BEHAVIOR_SMOKE",
                "HARNESS_TAURI_DEV_SHELL_PROJECT_REGISTRATION_SMOKE",
                agent_sign_in::ENABLE_ENV,
                project_registration::ENABLE_ENV,
                chat::ENABLE,
                chat::SMOKE,
                chat_edit::ENABLE,
                chat_edit::SMOKE,
                chat_actions::ENABLE,
                chat_actions::SMOKE,
                chat_stream::ENABLE,
                chat_stream::SMOKE,
                chat_fork_stream::ENABLE,
                chat_resume::ENABLE,
                fixture_runs::ENABLE,
                fixture_runs::SMOKE,
                knowledge::ENABLE,
                knowledge::SMOKE,
                KNOWLEDGE_APPROVAL_ENV,
                KNOWLEDGE_REJECTION_ENV,
            ]
            .iter()
            .any(|k| std::env::var_os(k).is_some())
            || [
                "HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT",
                "HARNESS_TAURI_DEV_SHELL_PID_LEDGER",
            ]
            .iter()
            .any(|k| std::env::var_os(k).is_some() != phase.is_some())
            || f.control != f.root.join("control")
            || f.repository != f.root.join("repository")
            || f.managed_worktrees != f.root.join("managed-worktrees")
            || f.initial_worktree.as_ref() != Some(&f.managed_worktrees.join("development"))
            || f.lifecycle_journal != f.control.join("lifecycle-journal")
            || !controls.into_iter().all(|entry| {
                entry.is_ok_and(|e| {
                    let n = e.file_name();
                    (n == marker || !n.as_encoded_bytes().starts_with(b".fixture-"))
                        && (staging || n != git_staging::DIRECTORY)
                })
            })
        {
            return Err("invalid diff launch".into());
        }
        let staging = if staging {
            let seal = git_staging::Seal::inspect(&f.root, &digest).ok_or(STAGING_DENIED)?;
            if std::env::var(git_staging::IDENTITY).ok().as_ref() != Some(&seal.launch_identity()) {
                return Err(STAGING_DENIED.into());
            }
            Some(seal)
        } else {
            None
        };
        Ok(Self {
            workbench,
            marker_changed: if let Some(seal) = &staging {
                Some(seal.changed)
            } else if workbench {
                let m = fs::symlink_metadata(f.control.join(marker))
                    .map_err(|_| "invalid workbench marker")?;
                Some((m.ctime(), m.ctime_nsec()))
            } else {
                None
            },
            marker: if let Some(seal) = &staging {
                seal.marker
            } else {
                pin_chat_marker(
                    f,
                    marker,
                    format!("{}-v1\n{digest}\n", marker.trim_start_matches('.')).as_bytes(),
                )?
            },
            staging,
            db: SyntheticDatabaseIdentity::inspect(&f.runtime_profile)?,
            digest,
            phase,
        })
    }
}

impl ManagedDevShell {
    pub(crate) fn pin_workspace_review(&self) -> Result<(), String> {
        let registration_digest = std::env::var_os(project_registration::ORDINARY_ENV);
        let Some(digest) = std::env::var_os(workspace_review::ENABLE) else {
            if registration_digest.is_some()
                || std::env::var_os(ROOT_ENV).is_some_and(|root| {
                    !PathBuf::from(root)
                        .join(workspace_review::MARKER)
                        .symlink_metadata()
                        .is_err_and(|e| e.kind() == ErrorKind::NotFound)
                })
            {
                return Err(WORKSPACE_REVIEW_DENIED.into());
            }
            return Ok(());
        };
        if !cfg!(all(target_os = "macos", target_arch = "aarch64"))
            || self.review_enabled()
            || std::env::vars_os()
                .any(|(k, _)| !workspace_review::allowed_key(&k.to_string_lossy()))
        {
            return Err(WORKSPACE_REVIEW_DENIED.into());
        }
        let fixture = fixture_paths()?;
        if fixture.initial_worktree.is_none() {
            return Err(WORKSPACE_REVIEW_DENIED.into());
        }
        let grant = workspace_review::Grant::pin(
            &fixture.root,
            digest.to_str().ok_or(WORKSPACE_REVIEW_DENIED)?,
        )
        .ok_or(WORKSPACE_REVIEW_DENIED)?;
        if !offline_integrations::authorized(&grant) {
            return Err(WORKSPACE_REVIEW_DENIED.into());
        }
        // The second checkout never joins the workspace execution roots.
        // Its independent seal is mandatory and remains pinned on restart.
        let digest = registration_digest
            .and_then(|d| d.into_string().ok())
            .filter(|s| {
                s.len() == 64
                    && s.bytes()
                        .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
            })
            .ok_or(WORKSPACE_REVIEW_DENIED)?;
        let mut project =
            ProjectRegistration::pin(&fixture.control.join(project_registration::FIXTURE_NAME))?;
        project.digest = Some(digest);
        project.verify_fixture()?;
        *self
            .project_registration
            .lock()
            .map_err(|_| WORKSPACE_REVIEW_DENIED)? = Some(project);
        // This belongs to the launch, never to a WebView or sidecar
        // generation. An unusable clock denies only the overview.
        if let Some(epoch) = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .ok()
            .and_then(|elapsed| u64::try_from(elapsed.as_millis()).ok())
            .filter(|ms| *ms <= diff::MAX_SAFE)
        {
            self.analytics_epoch
                .set(epoch)
                .map_err(|_| WORKSPACE_REVIEW_DENIED)?;
        }
        self.workspace_review
            .set(Arc::new(grant))
            .map_err(|_| WORKSPACE_REVIEW_DENIED.into())
    }

    pub(crate) fn workspace_review_enabled(&self) -> bool {
        self.workspace_review.get().is_some()
    }

    fn workspace_review_open(&self) -> bool {
        self.workspace_review_enabled()
            && !self.repository_window_closed.load(Ordering::Acquire)
            && !self.control.shutting_down.load(Ordering::Acquire)
    }

    pub(crate) fn workspace_review_navigation(&self) {
        // A page can disappear without issuing its usual cancellation.
        // Require another main-channel registration even in that case.
        if self.workspace_review_enabled() {
            if let Ok(mut feeds) = self.event_feeds.lock() {
                let retired = feeds.remove("main");
                self.renderer_activity
                    .event_feed_registered
                    .store(false, Ordering::Release);
                if let Ok(mut ledger) = self.workspace_reviews.lock() {
                    ledger.retire(|_| true);
                }
                drop(feeds);
                if let Some(old) = retired {
                    self.retire_feed("main", old.registration);
                }
            }
        }
    }

    pub(crate) fn offline_agents_ticket(
        &self,
        owner: &str,
        payload: &Value,
    ) -> Option<(offline_agents::Ticket, Option<diff::Permit>)> {
        if owner != "main"
            || !self.workspace_review_open()
            || self.agent_sign_in_enabled()
            || self.review_enabled()
            || self.chat_enabled()
            || self.fixture_knowledge.load(Ordering::Acquire)
            || self.fixture_runs.load(Ordering::Acquire)
            || std::env::vars_os()
                .any(|(k, _)| !workspace_review::allowed_key(&k.to_string_lossy()))
        {
            return None;
        }
        let permit = offline_agents::admission(payload)?;
        let feeds = self.event_feeds.lock().ok()?;
        let feed = feeds.get(owner)?.registration;
        let generation = if payload["action"] == "read" {
            self.review_generation()?
        } else {
            self.edit_generation()?
        };
        let ticket = self
            .workspace_reviews
            .lock()
            .ok()?
            .agents
            .begin((feed, generation), payload)?;
        Some((ticket, permit))
    }

    pub(crate) fn offline_agents_request(
        &self,
        app: &AppHandle,
        ticket: offline_agents::Ticket,
        payload: Value,
    ) -> Option<Value> {
        let grant = self.workspace_review.get()?;
        let current = || {
            self.chat_feed("main") == Some(ticket.scope.0)
                && self.review_generation() == Some(ticket.scope.1)
                && self
                    .workspace_reviews
                    .lock()
                    .is_ok_and(|l| l.agents.current(ticket))
        };
        if !current() || !offline_agents::authorized(grant) {
            return None;
        }
        let process = if ticket.action == offline_agents::Action::Read {
            self.ensure_process(app, false).ok()?
        } else {
            self.current_process()?
        };
        let (process, id) = self.with_request_id(process).ok()?;
        // Workers may start out of order. Serialize only the final ticket
        // check and frame send so a replacement or Cancel can interrupt
        // the operation without waiting for its reply.
        let dispatch = self.agents_dispatch.lock().ok()?;
        if process.sender.generation != ticket.scope.1
            || !process.alive.load(Ordering::Acquire)
            || !offline_agents::authorized(grant)
            || !current()
        {
            return None;
        }
        self.request_with_receipt(
            &process,
            &id,
            &format!("main:{}", ticket.scope.0),
            offline_agents::ROUTE,
            payload,
            || drop(dispatch),
        )
        .ok()
    }

    pub(crate) fn finish_offline_agents(
        &self,
        ticket: offline_agents::Ticket,
        result: Option<Value>,
    ) -> Option<Value> {
        let result = result.filter(|_| {
            self.workspace_review
                .get()
                .is_some_and(|grant| offline_agents::authorized(grant))
        });
        let feeds = self.event_feeds.lock().ok()?;
        let mut ledger = self.workspace_reviews.lock().ok()?;
        let current = self.workspace_review_open()
            && feeds
                .get("main")
                .is_some_and(|f| f.registration == ticket.scope.0)
            && self.edit_generation() == Some(ticket.scope.1);
        ledger.agents.finish(ticket, result.filter(|_| current))
    }

    #[cfg(feature = "workflow-comparison")]
    pub(crate) fn seal_agents(&self) -> Option<()> {
        self.workspace_reviews.lock().ok()?.agents.seal()
    }

    #[cfg(feature = "workflow-comparison")]
    pub(crate) fn agents_evidence(&self) -> Option<(&str, Vec<offline_agents::Observation>)> {
        let grant = self.workspace_review.get()?;
        if !self.workspace_review_open() || !offline_agents::authorized(grant) {
            return None;
        }
        let ledger = self.workspace_reviews.lock().ok()?;
        Some((&grant.digest, ledger.agents.evidence()?.to_owned()))
    }

    fn user_simulation_open(&self) -> bool {
        self.workspace_review_open()
            && !self.agent_sign_in_enabled()
            && !self.review_enabled()
            && !self.chat_enabled()
            && !self.fixture_knowledge.load(Ordering::Acquire)
            && !self.fixture_runs.load(Ordering::Acquire)
            && std::env::vars_os()
                .all(|(key, _)| workspace_review::allowed_key(&key.to_string_lossy()))
    }

    pub(crate) fn offline_environment_ticket(
        &self,
        owner: &str,
        payload: &Value,
    ) -> Option<(offline_environment::Ticket, Option<diff::Permit>)> {
        if owner != "main" || !self.user_simulation_open() {
            return None;
        }
        let permit = offline_environment::admission(payload)?;
        let feeds = self.event_feeds.lock().ok()?;
        let feed = feeds.get(owner)?.registration;
        let generation = if payload["action"] == "read" {
            self.review_generation()?
        } else {
            self.edit_generation()?
        };
        let ticket = self
            .workspace_reviews
            .lock()
            .ok()?
            .environment
            .begin((feed, generation), payload)?;
        Some((ticket, permit))
    }

    pub(crate) fn offline_environment_request(
        &self,
        app: &AppHandle,
        ticket: offline_environment::Ticket,
        payload: Value,
    ) -> Option<Value> {
        let grant = self.workspace_review.get()?;
        let current = || {
            self.user_simulation_open()
                && self.chat_feed("main") == Some(ticket.scope.0)
                && self.review_generation() == Some(ticket.scope.1)
                && self
                    .workspace_reviews
                    .lock()
                    .is_ok_and(|l| l.environment.current(ticket))
        };
        if !current() || !offline_environment::authorized(grant) {
            return None;
        }
        let process = if ticket.action == offline_environment::Action::Read {
            self.ensure_process(app, false).ok()?
        } else {
            self.current_process()?
        };
        let (process, id) = self.with_request_id(process).ok()?;
        // Workers may start out of order. Serialize only the final ticket
        // check and frame send so a replacement or Cancel can interrupt
        // the operation without waiting for its reply.
        let dispatch = self.environment_dispatch.lock().ok()?;
        if process.sender.generation != ticket.scope.1
            || !process.alive.load(Ordering::Acquire)
            || !offline_environment::authorized(grant)
            || !current()
        {
            return None;
        }
        self.workspace_reviews
            .lock()
            .ok()?
            .environment
            .dispatch(ticket)?;
        self.request_with_receipt(
            &process,
            &id,
            &format!("main:{}", ticket.scope.0),
            offline_environment::ROUTE,
            payload,
            || drop(dispatch),
        )
        .ok()
    }

    pub(crate) fn finish_offline_environment(
        &self,
        ticket: offline_environment::Ticket,
        result: Option<Value>,
    ) -> Option<Value> {
        let result = result.filter(|_| {
            self.workspace_review
                .get()
                .is_some_and(|grant| offline_environment::authorized(grant))
        });
        let feeds = self.event_feeds.lock().ok()?;
        let mut ledger = self.workspace_reviews.lock().ok()?;
        let current = self.user_simulation_open()
            && feeds
                .get("main")
                .is_some_and(|f| f.registration == ticket.scope.0)
            && self.edit_generation() == Some(ticket.scope.1);
        ledger
            .environment
            .finish(ticket, result.filter(|_| current))
    }

    #[cfg(feature = "workflow-comparison")]
    pub(crate) fn seal_environment(&self, scope: diff::Scope) -> Option<()> {
        let feeds = self.event_feeds.lock().ok()?;
        let mut ledger = self.workspace_reviews.lock().ok()?;
        if !self.user_simulation_open()
            || feeds.get("main")?.registration != scope.0
            || self.edit_generation()? != scope.1
        {
            return None;
        }
        ledger.environment.seal()
    }

    #[cfg(feature = "workflow-comparison")]
    pub(crate) fn environment_evidence(
        &self,
    ) -> Option<(&str, Vec<offline_environment::Observation>)> {
        let grant = self.workspace_review.get()?;
        if !self.user_simulation_open() || !offline_environment::authorized(grant) {
            return None;
        }
        let ledger = self.workspace_reviews.lock().ok()?;
        Some((&grant.digest, ledger.environment.evidence()?.to_owned()))
    }

    pub(crate) fn integrations_requested(&self) -> bool {
        self.integrations_requested.load(Ordering::Acquire)
    }

    pub(crate) fn offline_integrations_ticket(
        &self,
        owner: &str,
        payload: &Value,
    ) -> Option<(offline_integrations::Ticket, Option<diff::Permit>)> {
        self.integrations_requested.store(true, Ordering::Release);
        if owner != "main" || !self.user_simulation_open() {
            return None;
        }
        let permit = offline_integrations::admission(payload)?;
        let feeds = self.event_feeds.lock().ok()?;
        let feed = feeds.get(owner)?.registration;
        let generation = if payload["action"] == "read" {
            self.review_generation()?
        } else {
            self.edit_generation()?
        };
        let ticket = self
            .workspace_reviews
            .lock()
            .ok()?
            .integrations
            .begin((feed, generation), payload)?;
        Some((ticket, permit))
    }

    pub(crate) fn offline_integrations_request(
        &self,
        app: &AppHandle,
        ticket: offline_integrations::Ticket,
        payload: Value,
    ) -> Option<Value> {
        let grant = self.workspace_review.get()?;
        let current = || {
            self.user_simulation_open()
                && self.chat_feed("main") == Some(ticket.scope.0)
                && self.review_generation() == Some(ticket.scope.1)
                && self
                    .workspace_reviews
                    .lock()
                    .is_ok_and(|l| l.integrations.current(ticket))
        };
        if !current() || !offline_integrations::authorized(grant) {
            return None;
        }
        let process = if ticket.action == offline_integrations::Action::Read {
            self.ensure_process(app, false).ok()?
        } else {
            self.current_process()?
        };
        let (process, id) = self.with_request_id(process).ok()?;
        // Workers may start out of order. Serialize only the final ticket
        // check and frame send so a replacement or Cancel can interrupt
        // the operation without waiting for its reply.
        let dispatch = self.integrations_dispatch.lock().ok()?;
        if process.sender.generation != ticket.scope.1
            || !process.alive.load(Ordering::Acquire)
            || !offline_integrations::authorized(grant)
            || !current()
        {
            return None;
        }
        self.workspace_reviews
            .lock()
            .ok()?
            .integrations
            .dispatch(ticket)?;
        self.request_with_receipt(
            &process,
            &id,
            &format!("main:{}", ticket.scope.0),
            offline_integrations::ROUTE,
            payload,
            || drop(dispatch),
        )
        .ok()
    }

    pub(crate) fn finish_offline_integrations(
        &self,
        ticket: offline_integrations::Ticket,
        result: Option<Value>,
    ) -> Option<Value> {
        let result = result.filter(|_| {
            self.workspace_review
                .get()
                .is_some_and(|grant| offline_integrations::authorized(grant))
        });
        let feeds = self.event_feeds.lock().ok()?;
        let mut ledger = self.workspace_reviews.lock().ok()?;
        let current = self.user_simulation_open()
            && feeds
                .get("main")
                .is_some_and(|f| f.registration == ticket.scope.0)
            && self.edit_generation() == Some(ticket.scope.1);
        ledger
            .integrations
            .finish(ticket, result.filter(|_| current))
    }

    #[cfg(feature = "workflow-comparison")]
    pub(crate) fn seal_integrations(&self, scope: diff::Scope, broken: bool) -> Option<()> {
        let feeds = self.event_feeds.lock().ok()?;
        let mut ledger = self.workspace_reviews.lock().ok()?;
        if !self.user_simulation_open()
            || feeds.get("main")?.registration != scope.0
            || self.edit_generation()? != scope.1
        {
            return None;
        }
        ledger.seal_integrations(scope, broken)
    }

    #[cfg(feature = "workflow-comparison")]
    pub(crate) fn integrations_evidence(
        &self,
    ) -> Option<(&str, Vec<offline_integrations::Observation>)> {
        let grant = self.workspace_review.get()?;
        if !self.user_simulation_open() || !offline_integrations::authorized(grant) {
            return None;
        }
        let ledger = self.workspace_reviews.lock().ok()?;
        Some((&grant.digest, ledger.integrations.evidence()?.to_owned()))
    }

    pub(crate) fn ordinary_chat_ticket<'a>(
        &self,
        owner: &str,
        route: &str,
        arg: &Value,
        binding: impl Into<ordinary_chat::Binding<'a>>,
    ) -> Option<(ordinary_chat::Ticket, diff::Permit)> {
        let binding = binding.into();
        if owner != "main"
            || !self.workspace_review_open()
            || matches!(binding, ordinary_chat::Binding::Regular(None))
                == ordinary_chat::write(route)
        {
            return None;
        }
        // Take the stream lock before the feed lock, as in start_chat.
        // Do not confirm a predecessor while its successor is starting.
        let streams = self.streams.lock().ok()?;
        let live = streams
            .values()
            .any(|s| matches!(s.kind, StreamKind::Chat(_)));
        let feeds = self.event_feeds.lock().ok()?;
        let feed = feeds.get(owner)?.registration;
        // A fresh list may recover after a crash. History cannot start a
        // replacement and inherit the last generation's tab authorization.
        let generation = if route == chat::TABS {
            self.review_generation()?
        } else {
            self.edit_generation()?
        };
        let permit = diff::try_acquire()?;
        let mut reviews = self.workspace_reviews.lock().ok()?;
        let scope = (feed, generation);
        // Only ledger-backed runs permit mid-stream reads or scoped close.
        // A scoped first Send has a ledger reservation even before its
        // claim commits. Missing-handle recovery still stays exclusive.
        if reviews.chat_draining(scope) || (live && !reviews.chat.ordinary_running()) {
            return None;
        }
        let ticket = match binding {
            ordinary_chat::Binding::Regular(key) => reviews.chat.admit(scope, route, arg, key),
            ordinary_chat::Binding::Example(key) => {
                reviews.chat.admit_example(scope, route, arg, key)
            }
        }?;
        Some((ticket, permit))
    }

    pub(crate) fn ordinary_chat_request(
        &self,
        app: &AppHandle,
        t: ordinary_chat::Ticket,
        payload: Value,
    ) -> Option<Value> {
        if !self.workspace_review.get()?.valid()
            || self.chat_feed("main") != Some(t.scope.0)
            || self.review_generation() != Some(t.scope.1)
            || !self.workspace_reviews.lock().ok()?.chat.current(t)
        {
            return None;
        }
        let process = if t.route == chat::TABS {
            self.ensure_process(app, false).ok()?
        } else {
            self.current_process()?
        };
        let (process, id) = self.with_request_id(process).ok()?;
        if process.sender.generation != t.scope.1
            || !process.alive.load(Ordering::Acquire)
            || !self.workspace_review.get()?.valid()
            || self.chat_feed("main") != Some(t.scope.0)
            || !self.workspace_reviews.lock().ok()?.chat.bind(t, &id)
        {
            return None;
        }
        // Only a native example ticket can supply this private discriminator.
        let payload = if t.example {
            json!({"workspaceId":chat::PRIMARY, "ordinaryExample":true})
        } else if let Some(turn) = self.workspace_reviews.lock().ok()?.chat.pending_close(t) {
            json!({"contextId":payload["contextId"],"ordinaryCloseTurnId":turn})
        } else {
            payload
        };
        self.request_on_process(
            &process,
            &id,
            &format!("main:{}", t.scope.0),
            t.route,
            payload,
        )
        .ok()
    }

    pub(crate) fn finish_ordinary_chat(
        &self,
        t: ordinary_chat::Ticket,
        result: Option<Value>,
    ) -> Option<Value> {
        let result = result.filter(|v| {
            self.workspace_review.get().is_some_and(|g| g.valid())
                && (t.route != chat::HISTORY || v.get("ordinaryRevision").is_some())
        });
        let feeds = self.event_feeds.lock().ok()?;
        let mut ledger = self.workspace_reviews.lock().ok()?;
        let current = self.workspace_review_open()
            && feeds
                .get("main")
                .is_some_and(|r| r.registration == t.scope.0)
            && self.edit_generation() == Some(t.scope.1);
        ledger.chat.finish(t, result.filter(|_| current))
    }

    #[cfg(feature = "workflow-comparison")]
    pub(crate) fn ordinary_chat_proof(
        &self,
        _app: &AppHandle,
        feed: usize,
    ) -> Result<(Value, Value), String> {
        self.require_chat_feed("main", feed)?;
        let generation = self.edit_generation().ok_or("chat proof")?;
        self.workspace_reviews
            .lock()
            .map_err(|_| "chat proof")?
            .chat
            .proof((feed, generation))
            .ok_or_else(|| "chat proof".to_owned())
    }

    #[cfg(feature = "workflow-comparison")]
    pub(crate) fn chat_idle(&self) -> bool {
        self.streams
            .lock()
            .is_ok_and(|s| !s.values().any(|t| matches!(t.kind, StreamKind::Chat(_))))
    }

    pub(crate) fn analytics_ticket(
        &self,
        owner: &str,
        arg: &Value,
    ) -> Option<(analytics::Ticket, diff::Permit)> {
        if owner != "main" || !self.workspace_review_open() {
            return None;
        }
        self.analytics_epoch.get()?;
        let feeds = self.event_feeds.lock().ok()?;
        let feed = feeds.get(owner)?.registration;
        let scope = self
            .review_generation()
            .map(|generation| (feed, generation));
        self.workspace_reviews
            .lock()
            .ok()?
            .analytics
            .admit(scope, arg)
    }

    pub(crate) fn analytics_request(&self, app: &AppHandle, t: analytics::Ticket) -> Option<Value> {
        let epoch = *self.analytics_epoch.get()?;
        self.ordinary_request(
            app,
            t.scope,
            analytics::DASHBOARD,
            json!({"feed":t.scope.0,"ticket":t.sequence,"epoch":epoch,"arg":t.arg()}),
            |l| l.analytics.current(t),
        )
    }

    pub(crate) fn offline_github_ticket(
        &self,
        owner: &str,
        read: offline_github::Read,
        arg: &Value,
    ) -> Option<(offline_github::Ticket, diff::Permit)> {
        if owner != "main" || !self.workspace_review_open() {
            return None;
        }
        let feeds = self.event_feeds.lock().ok()?;
        let feed = feeds.get(owner)?.registration;
        let scope = self
            .review_generation()
            .map(|generation| (feed, generation));
        self.workspace_reviews
            .lock()
            .ok()?
            .github
            .admit(scope, read, arg)
    }

    pub(crate) fn offline_github_request(
        &self,
        app: &AppHandle,
        t: offline_github::Ticket,
    ) -> Option<Value> {
        self.ordinary_request(
            app,
            t.scope,
            t.read.channel(),
            json!({"feed":t.scope.0,"ticket":t.sequence,"arg":t.read.arg()}),
            |l| l.github.current(t),
        )
    }

    pub(crate) fn finish_offline_github(
        &self,
        t: offline_github::Ticket,
        result: Option<Value>,
    ) -> Option<Value> {
        let result = result.filter(|_| {
            self.workspace_review
                .get()
                .is_some_and(|grant| grant.valid())
        });
        let feeds = self.event_feeds.lock().ok()?;
        let mut ledgers = self.workspace_reviews.lock().ok()?;
        let current = self.workspace_review_open()
            && feeds
                .get("main")
                .is_some_and(|r| r.registration == t.scope.0)
            && self.edit_generation() == Some(t.scope.1);
        ledgers.github.consume(t, result.filter(|_| current))
    }

    fn ordinary_request(
        &self,
        app: &AppHandle,
        scope: diff::Scope,
        route: &str,
        payload: Value,
        owns: impl Fn(&mut ReviewLedgers) -> bool,
    ) -> Option<Value> {
        let grant = self.workspace_review.get()?;
        let current = || {
            self.workspace_review_open()
                && self.review_generation() == Some(scope.1)
                && self.event_feeds.lock().is_ok_and(|feeds| {
                    feeds.get("main").is_some_and(|r| r.registration == scope.0)
                        && self
                            .workspace_reviews
                            .lock()
                            .is_ok_and(|mut l| owns(&mut l))
                })
        };
        if !current() || !grant.valid() {
            return None;
        }
        // A fresh ordinary read may start the single allowed replacement. Never
        // replay an outstanding request across a generation boundary.
        let (process, id) = self.process_and_request_id(app).ok()?;
        if process.sender.generation != scope.1
            || !process.alive.load(Ordering::Acquire)
            || !grant.valid()
            || !current()
        {
            return None;
        }
        let reply = self
            .request_on_process(&process, &id, "main", route, payload)
            .ok()?;
        (grant.valid() && current()).then_some(reply)
    }

    pub(crate) fn finish_analytics(
        &self,
        t: analytics::Ticket,
        result: Option<Value>,
    ) -> Option<Value> {
        let epoch = *self.analytics_epoch.get()?;
        // The checkout can change while a completed worker is queued. Keep
        // filesystem checks outside the locks, then consume even denied tickets.
        let result = result.filter(|_| {
            self.workspace_review
                .get()
                .is_some_and(|grant| grant.valid())
        });
        let feeds = self.event_feeds.lock().ok()?;
        let mut ledgers = self.workspace_reviews.lock().ok()?;
        let current = self.workspace_review_open()
            && feeds
                .get("main")
                .is_some_and(|r| r.registration == t.scope.0)
            && self.edit_generation() == Some(t.scope.1);
        if let Some(value) = result.filter(|_| current) {
            if t.matches_epoch(epoch, &value) && ledgers.analytics.accept(t, &value) {
                return Some(value);
            }
        }
        ledgers.analytics.fail(t);
        None
    }

    pub(crate) fn combined_only(&self) -> bool {
        self.workspace_review
            .get()
            .is_some_and(|grant| grant.combined_only())
    }

    pub(crate) fn combined_ticket(
        &self,
        owner: &str,
        read: combined_diff::Read,
        arg: &Value,
    ) -> Option<(combined_diff::Ticket, diff::Permit)> {
        if owner != "main" || !self.workspace_review_open() {
            return None;
        }
        let proof = self.workspace_review.get()?.combined.as_ref()?;
        let feeds = self.event_feeds.lock().ok()?;
        let scope = feeds.get(owner).and_then(|feed| {
            let generation = if read.listing() {
                self.review_generation()
            } else {
                self.edit_generation()
            };
            generation.map(|g| (feed.registration, g))
        });
        let ledger = &mut self.workspace_reviews.lock().ok()?.combined;
        let ticket = ledger.reserve(scope, read, arg, proof)?;
        let Some(permit) = diff::try_acquire() else {
            ledger.fail(ticket);
            return None;
        };
        Some((ticket, permit))
    }

    // Keep filesystem checks outside the feed and ledger locks. Node separately
    // validates the registered workspace in the serialized read transaction.
    fn combined_owner_valid(&self) -> bool {
        self.workspace_review_open()
            && self.project_registration.lock().is_ok_and(|pin| {
                pin.as_ref()
                    .is_some_and(ProjectRegistration::combined_intact)
            })
            && self
                .workspace_review
                .get()
                .is_some_and(|g| g.checkout_intact())
    }

    pub(crate) fn combined_request(
        &self,
        app: &AppHandle,
        t: combined_diff::Ticket,
    ) -> Option<Value> {
        let proof = self.workspace_review.get()?.combined.as_ref()?;
        let current = || {
            self.workspace_review_open()
                && self.event_feeds.lock().is_ok_and(|feeds| {
                    feeds
                        .get("main")
                        .is_some_and(|feed| feed.registration == t.scope.0)
                })
                && self
                    .workspace_reviews
                    .lock()
                    .is_ok_and(|ledger| ledger.combined.current(t))
        };
        if !current() || !self.combined_owner_valid() || !current() {
            return None;
        }
        // Never turn a stale preview into an implicit process restart.
        let (process, id) = if t.read.listing() {
            self.process_and_request_id(app).ok()?
        } else {
            self.with_request_id(self.current_process()?).ok()?
        };
        if process.sender.generation != t.scope.1
            || !process.alive.load(Ordering::Acquire)
            || !current()
        {
            return None;
        }
        let reply = self
            .request_on_process(&process, &id, "main", t.read.channel(), t.request(proof)?)
            .ok()?;
        // Finish both disk checks on the blocking worker. After the join,
        // even failed workers must retire their ticket under the ledger lock.
        (current() && self.combined_owner_valid()).then_some(reply)
    }

    pub(crate) fn finish_combined(
        &self,
        t: combined_diff::Ticket,
        reply: Option<Value>,
    ) -> Option<Value> {
        let proof = self.workspace_review.get()?.combined.as_ref()?;
        let feeds = self.event_feeds.lock().ok()?;
        let ledger = &mut self.workspace_reviews.lock().ok()?.combined;
        if let Some(value) = reply.filter(|_| {
            self.workspace_review_open()
                && feeds
                    .get("main")
                    .is_some_and(|feed| feed.registration == t.scope.0)
                && self.edit_generation() == Some(t.scope.1)
        }) {
            return ledger.accept(t, proof, &value);
        }
        ledger.fail(t);
        None
    }

    pub(crate) fn workspace_review_ticket(
        &self,
        owner: &str,
        read: workspace_review::Read,
        arg: &Value,
    ) -> Option<(workspace_review::Ticket, diff::Permit)> {
        if owner != "main" || !self.workspace_review_open() {
            return None;
        }
        let feeds = self.event_feeds.lock().ok()?;
        let feed = feeds.get(owner)?.registration;
        let generation = if read.listing() {
            self.review_generation()
        } else {
            self.edit_generation()
        };
        self.workspace_reviews
            .lock()
            .ok()?
            .checkout
            .admit(generation.map(|g| (feed, g)), read, arg)
    }

    pub(crate) fn workspace_review_request(
        &self,
        app: &AppHandle,
        t: workspace_review::Ticket,
    ) -> Option<Value> {
        let grant = self.workspace_review.get()?;
        let current = || {
            self.workspace_review_open()
                && self
                    .event_feeds
                    .lock()
                    .is_ok_and(|f| f.get("main").is_some_and(|r| r.registration == t.scope.0))
                && self
                    .workspace_reviews
                    .lock()
                    .is_ok_and(|mut l| l.checkout.current(t))
        };
        if !current() || !grant.valid() {
            return None;
        }
        // Only a list may start a process. A stale selection must never
        // consume the restart budget or be replayed into the next session.
        let (process, id) = if t.read.listing() {
            self.process_and_request_id(app).ok()?
        } else {
            self.with_request_id(self.current_process()?).ok()?
        };
        if process.sender.generation != t.scope.1
            || !process.alive.load(Ordering::Acquire)
            || !current()
        {
            return None;
        }
        let reply = self
            .request_on_process(
                &process,
                &id,
                "main",
                t.read.channel(),
                json!({"feed":t.scope.0,"ticket":t.sequence,"arg":t.read.arg()}),
            )
            .ok()?;
        grant.valid().then_some(reply)
    }

    // Linearize response consumption with feed replacement and job failure
    // after the worker has completed, immediately before WebView delivery.
    pub(crate) fn finish_workspace_review(
        &self,
        t: workspace_review::Ticket,
        result: Option<Value>,
    ) -> Option<Value> {
        let feeds = self.event_feeds.lock().ok()?;
        let ledger = &mut self.workspace_reviews.lock().ok()?.checkout;
        let current = self.workspace_review_open()
            && feeds
                .get("main")
                .is_some_and(|r| r.registration == t.scope.0)
            && self.edit_generation() == Some(t.scope.1);
        if let Some(value) = result.filter(|_| current) {
            if ledger.accept(t, self.workspace_review.get()?, &value) {
                return Some(value);
            }
        }
        ledger.fail(t);
        None
    }

    pub(crate) fn pin_review(&self) -> Result<(), String> {
        if std::env::var_os(diff::ENABLE).is_none()
            && std::env::var_os(git_workbench::ENABLE).is_none()
            && std::env::var_os(git_staging::ENABLE).is_none()
        {
            if std::env::var_os(diff::SMOKE).is_some()
                || std::env::var_os(git_workbench::SMOKE).is_some()
                || std::env::var_os(git_staging::SMOKE).is_some()
                || std::env::var_os(git_staging::IDENTITY).is_some()
                || std::env::var_os(ROOT_ENV).is_some_and(|root| {
                    let control = PathBuf::from(root).join("control");
                    [
                        ".fixture-diff",
                        ".fixture-git-workbench",
                        git_staging::MARKER,
                        git_staging::DIRECTORY,
                    ]
                    .iter()
                    .any(|marker| {
                        !control
                            .join(marker)
                            .symlink_metadata()
                            .is_err_and(|e| e.kind() == ErrorKind::NotFound)
                    })
                })
            {
                return Err("orphan diff grant".into());
            }
            return Ok(());
        }
        let grant = ReviewGrant::inspect(&fixture_paths()?)?;
        if let Some(seal) = &grant.staging {
            self.staging
                .set(git_staging::Session::new(seal).ok_or(STAGING_DENIED)?)
                .map_err(|_| STAGING_DENIED)?;
        }
        self.review_grant
            .set(grant)
            .map_err(|_| "duplicate diff grant".into())
    }
    pub(crate) fn review_enabled(&self) -> bool {
        self.review_grant.get().is_some()
    }
    pub(crate) fn workbench_enabled(&self) -> bool {
        self.review_grant.get().is_some_and(|g| g.workbench)
    }
    pub(crate) fn staging_enabled(&self) -> bool {
        self.staging.get().is_some()
    }
    pub(crate) fn review_phase(&self) -> Option<&str> {
        self.review_grant.get()?.phase.as_deref()
    }
    pub(crate) fn review_authorized(&self, owner: &str) -> bool {
        owner == "main"
            && self.review_enabled()
            && !self.repository_window_closed.load(Ordering::Acquire)
            && !self.control.shutting_down.load(Ordering::Acquire)
    }
    pub(crate) fn review_feed(&self, owner: &str) -> Option<usize> {
        if !self.review_authorized(owner) {
            return None;
        }
        Some(self.event_feeds.lock().ok()?.get(owner)?.registration)
    }
    pub(crate) fn bootstrap_read_allowed(&self) -> bool {
        self.staging.get().is_none_or(|session| {
            let feed = self.review_feed("main");
            session
                .ledger
                .lock()
                .is_ok_and(|ledger| ledger.bootstrap_allowed(feed))
        })
    }

    pub(crate) fn staging_ticket(
        &self,
        owner: &str,
        route: &str,
        payload: &Value,
    ) -> Option<git_staging::Reservation> {
        let session = self.staging.get()?;
        let feeds = self.event_feeds.lock().ok()?;
        let feed = feeds.get(owner)?.registration;
        if !self.review_authorized(owner) {
            return None;
        }
        let generation = if route == git_workbench::LIST {
            let state = self.state.lock().ok()?;
            state.generation
                + u64::from(
                    state
                        .process
                        .as_ref()
                        .is_some_and(|p| !p.alive.load(Ordering::Acquire)),
                )
        } else {
            self.edit_generation()?
        };
        session.reserve((feed, generation), route, payload)
    }

    fn staging_seal(&self, ledger: &mut git_staging::Ledger) -> Result<&git_staging::Seal, String> {
        let grant = self.review_grant.get().ok_or(STAGING_DENIED)?;
        if fixture_paths()
            .and_then(|f| ReviewGrant::inspect(&f))
            .as_ref()
            .ok()
            != Some(grant)
        {
            return Err(ledger.refuse());
        }
        grant.staging.as_ref().ok_or_else(|| ledger.refuse())
    }

    pub(crate) fn staging_request(
        &self,
        app: &AppHandle,
        reservation: git_staging::Reservation,
    ) -> Result<Value, String> {
        let session = self.staging.get().ok_or(STAGING_DENIED)?;
        let _drain = session.io.lock().map_err(|_| STAGING_DENIED)?;
        // Release the reservation before waking a replacement page that
        // is waiting to run its first bootstrap read on this I/O guard.
        let operation = reservation;
        let r = &operation.request;
        let (feed, generation) = r.scope;
        if self.review_feed("main") != Some(feed)
            || !session.ledger.lock().is_ok_and(|ledger| ledger.current(r))
        {
            return Err(STAGING_DENIED.into());
        }
        let process = if r.route == git_workbench::LIST {
            self.ensure_process(app, true)?
        } else {
            self.current_process().ok_or(STAGING_DENIED)?
        };
        let (process, id) = self.with_request_id(process)?;
        {
            let mut ledger = session.ledger.lock().map_err(|_| STAGING_DENIED)?;
            let seal = self.staging_seal(&mut ledger)?;
            ledger.verify(seal)?;
            if !ledger.current(r) {
                return Err(STAGING_DENIED.into());
            }
            if r.writing() {
                ledger.begin_write(r, &id)?;
            }
        }
        if self.review_feed("main") != Some(feed)
            || self.edit_generation() != Some(generation)
            || process.sender.generation != generation
        {
            return Err(STAGING_DENIED.into());
        }
        let crash = self
            .review_phase()
            .filter(|_| r.writing() && generation == INITIAL_GENERATION);
        let mut interrupted = false;
        let result = self.request_with_receipt(&process, &id, "main", &r.route, r.wire(), || {
            if crash == Some("before") {
                interrupted = self.interrupt_staging_git(&process);
            }
        });

        // Reload without a feed or ledger guard so the new WebView can
        // register. Its ordinary bootstrap reads wait for this worker.
        let replacement = if crash == Some("replace-before") && result.is_ok() {
            self.reload_staging_owner(app, feed)
        } else {
            None
        };

        // Do not hold these locks during Git I/O. Feed replacement, owner
        // loss, shutdown and process exit all serialize on the feed guard.
        let feeds = self.event_feeds.lock().map_err(|_| STAGING_DENIED)?;
        let mut ledger = session.ledger.lock().map_err(|_| STAGING_DENIED)?;
        if !ledger.current(r) {
            return Err(STAGING_DENIED.into());
        }
        let seal = self.staging_seal(&mut ledger)?;
        let prepared = if r.writing() {
            ledger.finish_write(seal, r, &result)?
        } else {
            ledger.verify(seal)?;
            None
        };
        if crash == Some("before") {
            ledger.interrupted = interrupted && result.is_err();
            return Err(STAGING_DENIED.into());
        }
        if crash == Some("replace-before") {
            ledger.interrupted = prepared.is_some()
                && replacement.is_some_and(|id| {
                    feeds
                        .get("main")
                        .is_some_and(|current| current.registration == id)
                });
            if !ledger.interrupted {
                return Err(STAGING_DENIED.into());
            }
            // Fall through to the normal owner check. The old reservation
            // must not publish even though Node returned a valid receipt.
        }
        // Never promote an authenticated scratch slot from a previous feed.
        let target = feeds
            .get("main")
            .filter(|f| f.registration == feed)
            .ok_or(STAGING_DENIED)?;
        if !self.review_authorized("main")
            || !process.alive.load(Ordering::Acquire)
            || self.control.process_group.load(Ordering::Acquire) != process.process_group as i32
            || self.edit_generation() != Some(generation)
        {
            return Err(STAGING_DENIED.into());
        }
        let value = result?;
        let Some(prepared) = prepared else {
            return ledger.accept_read(r, value);
        };
        if crash != Some("prepared") {
            ledger.publish(prepared)?;
        }
        if matches!(crash, Some("prepared" | "after")) {
            ledger.interrupted = self.force_crash_for_smoke();
            process.alive.store(false, Ordering::Release);
            return Err(STAGING_DENIED.into());
        }
        if crash == Some("replace-after") {
            // Publication already linearized. Losing the page here must
            // keep the new revision, with no delivery to either page.
            drop(ledger);
            drop(feeds);
            let replacement = self.reload_staging_owner(app, feed);
            let current = self.review_feed("main");
            let mut ledger = session.ledger.lock().map_err(|_| STAGING_DENIED)?;
            ledger.interrupted = replacement.is_some() && replacement == current;
            return Err(STAGING_DENIED.into());
        }
        target.channel.send(r.event()).map_err(|_| STAGING_DENIED)?;
        ledger.delivered += 1;
        Ok(Value::Null)
    }

    fn reload_staging_owner(&self, app: &AppHandle, feed: usize) -> Option<usize> {
        if !matches!(
            self.review_phase(),
            Some("replace-before" | "replace-after")
        ) || self.review_feed("main") != Some(feed)
        {
            return None;
        }
        app.get_webview_window("main")?
            .eval("window.location.reload()")
            .ok()?;
        let deadline = Instant::now() + Duration::from_secs(10);
        while self.review_authorized("main") && Instant::now() < deadline {
            if let Some(next) = self.review_feed("main").filter(|next| *next > feed) {
                return Some(next);
            }
            thread::sleep(Duration::from_millis(10));
        }
        None
    }

    fn interrupt_staging_git(&self, process: &ProcessHandle) -> bool {
        #[cfg(target_os = "macos")]
        {
            // The authenticated first frame identifies the actual candidate
            // copy. Only its held Git child qualifies as the crash barrier.
            let Some(session) = self.staging.get() else {
                return false;
            };
            let Some(seal) = self.review_grant.get().and_then(|g| g.staging.as_ref()) else {
                return false;
            };
            let deadline = Instant::now() + Duration::from_secs(2);
            while Instant::now() < deadline
                && process.alive.load(Ordering::Acquire)
                && self.control.process_group.load(Ordering::Acquire)
                    == process.process_group as i32
            {
                if session
                    .ledger
                    .lock()
                    .is_ok_and(|ledger| ledger.copied(seal))
                    && self.review_child_active()
                {
                    return self.force_crash_for_smoke();
                }
                thread::sleep(Duration::from_millis(5));
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = process;
        false
    }

    pub(crate) fn staging_evidence(&self) -> Result<(u64, &'static str, u64, bool), String> {
        let session = self.staging.get().ok_or(STAGING_DENIED)?;
        let _drain = session.io.lock().map_err(|_| STAGING_DENIED)?;
        let mut ledger = session.ledger.lock().map_err(|_| STAGING_DENIED)?;
        let seal = self.staging_seal(&mut ledger)?;
        ledger.verify(seal)?;
        let (revision, slot, events) = ledger.evidence();
        Ok((revision, slot, events, ledger.interrupted))
    }

    fn review_generation(&self) -> Option<u64> {
        let state = self.state.lock().ok()?;
        state.generation.checked_add(u64::from(
            state
                .process
                .as_ref()
                .is_some_and(|p| !p.alive.load(Ordering::Acquire)),
        ))
    }

    pub(crate) fn review_ticket(
        &self,
        owner: &str,
        route: &str,
        p: &Value,
    ) -> Option<(diff::Ticket, diff::Permit)> {
        let feed = self.review_feed(owner)?;
        let workbench = self.workbench_enabled();
        if self.staging_enabled()
            || workbench != matches!(route, git_workbench::LIST | git_workbench::FILE)
        {
            return None;
        }
        // Only a fresh menu or workbench list can open a generation. A late file
        // read must never run with a previous generation's membership.
        let generation = if matches!(route, diff::MENU | git_workbench::LIST) {
            self.review_generation()?
        } else {
            self.edit_generation()?
        };
        let scope = (feed, generation);
        if workbench {
            return git_workbench::reserve_with_permit(
                &mut *self.workbench_ledger.lock().ok()?,
                scope,
                route,
                p,
                diff::try_acquire,
            );
        }
        let permit = diff::try_acquire()?;
        let ticket = self.diff_ledger.lock().ok()?.reserve(scope, route, p)?;
        Some((ticket, permit))
    }
    pub(crate) fn review_request(
        &self,
        app: &AppHandle,
        t: diff::Ticket,
        route: &str,
        p: Value,
    ) -> Result<Value, String> {
        let (feed, generation) = t.scope;
        let current =
            || self.review_feed("main") == Some(feed) && self.edit_generation() == Some(generation);
        let workbench = self.workbench_enabled();
        if self.staging_enabled()
            || workbench != matches!(route, git_workbench::LIST | git_workbench::FILE)
        {
            return Err("invalid review route".into());
        }
        let authorized = || {
            if workbench {
                self.workbench_ledger.lock().is_ok_and(|l| l.current(t))
            } else {
                self.diff_ledger.lock().is_ok_and(|l| l.current(t))
            }
        };
        if self.review_feed("main") != Some(feed)
            || !authorized()
            || (!matches!(route, diff::MENU | git_workbench::LIST) && !current())
        {
            return Err("stale diff selection".into());
        }
        let (process, id) = self.process_and_request_id(app)?;
        if process.sender.generation != generation || !current() || !authorized() {
            return Err("stale diff session".into());
        }
        let result = self.request_on_process(
            &process,
            &id,
            "main",
            route,
            json!({"feed":feed,"ticket":t.sequence,"arg":p}),
        );
        if !current() || !authorized() {
            return Err("lost diff selection".into());
        }
        let value = result?;
        let accepted = if workbench {
            self.workbench_ledger
                .lock()
                .is_ok_and(|mut l| current() && l.accept(t, route, &p, &value))
        } else {
            self.diff_ledger
                .lock()
                .is_ok_and(|mut l| current() && l.accept(t, route, &p, &value))
        };
        if !accepted {
            return Err("invalid diff response".into());
        }
        Ok(value)
    }

    // Observe a live supervised Git child, rather than relying on a timing
    // assumption about when the renderer sent a request.
    #[cfg(target_os = "macos")]
    pub(crate) fn review_child_active(&self) -> bool {
        let pid = self.control.process_group.load(Ordering::Acquire);
        if self.review_phase().is_none() || pid <= 0 {
            return false;
        }
        let mut ids = [0i32; 16];
        // SAFETY: both buffers have the reported writable capacity. Only
        // positive PIDs in the current sidecar's process group are observed.
        unsafe {
            libc::proc_listchildpids(
                pid,
                ids.as_mut_ptr().cast(),
                std::mem::size_of_val(&ids) as i32,
            ) > 0
                && ids.iter().any(|&child| {
                    let mut name = [0u8; 64];
                    child > 0
                        && libc::getpgid(child) == pid
                        && libc::proc_name(child, name.as_mut_ptr().cast(), name.len() as u32) > 0
                        && name.starts_with(b"git\0")
                        && (!self.staging_enabled() || staging_barrier_child(child))
                })
        }
    }
    pub(crate) fn pin_chat(&self) -> Result<(), String> {
        let smoke = std::env::var_os(chat::SMOKE);
        let edit = std::env::var_os(chat_edit::ENABLE).is_some();
        let actions = std::env::var_os(chat_actions::ENABLE).is_some();
        let stream = std::env::var_os(chat_stream::ENABLE).is_some();
        if (stream && (edit || std::env::var_os(chat::ENABLE).is_none()))
            || (!stream
                && (std::env::var_os(chat_stream::SMOKE).is_some()
                    || std::env::var_os(chat_resume::ENABLE).is_some()
                    || std::env::var_os(chat_fork_stream::ENABLE).is_some()))
            || (actions && !edit)
            || (!actions && std::env::var_os(chat_actions::SMOKE).is_some())
            || (edit && std::env::var_os(chat::ENABLE).is_none())
            || (!edit && std::env::var_os(chat_edit::SMOKE).is_some())
        {
            return Err("unexpected chat edit".into());
        }
        let Some(flag) = std::env::var_os(chat::ENABLE) else {
            return if smoke.is_some() {
                Err("unexpected chat smoke".into())
            } else {
                Ok(())
            };
        };
        let fixture = fixture_paths()?;
        if !cfg!(all(target_os = "macos", target_arch = "aarch64"))
            || flag != "1"
            || self.agent_sign_in_enabled()
            || self.project_registration_enabled()
            || self.fixture_runs.load(Ordering::Acquire)
            || self.fixture_knowledge.load(Ordering::Acquire)
            || std::env::var_os(PROFILE_MODE_ENV).is_some_and(|v| v != "synthetic")
            || [
                GITHUB_FIXTURE_ENV,
                IMPORTED_PROFILE_ENV,
                IMPORTED_OWNER_ENV,
                INSPECT_REPOSITORY_ENV,
                knowledge::SMOKE,
                fixture_runs::SMOKE,
                "HARNESS_TAURI_DEV_SHELL_SETTINGS_SMOKE",
                "HARNESS_TAURI_DEV_SHELL_SETTINGS_BEHAVIOR_SMOKE",
            ]
            .iter()
            .any(|key| std::env::var_os(key).is_some())
            || smoke.as_ref().is_some_and(|v| v != "1")
            || [
                "HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT",
                "HARNESS_TAURI_DEV_SHELL_PID_LEDGER",
            ]
            .iter()
            .any(|key| std::env::var_os(key).is_some() != smoke.is_some())
            || !pinned_grant(
                &fixture.root,
                &fixture.control,
                ".fixture-chat",
                b"fixture-chat-v1\n",
            )
        {
            return Err("chat fixture unavailable".into());
        }
        if stream {
            let grant = StreamGrant::inspect(&fixture)?;
            if grant.fork.is_some() {
                self.stream_ledger.lock().map_err(|_| "ledger")?.fork =
                    Some(chat_fork_stream::Grants::default());
            }
            if grant.resume.is_some() {
                self.stream_ledger.lock().map_err(|_| "ledger")?.resume =
                    Some(chat_resume::Grants::default());
            }
            self.stream_grant
                .set(grant)
                .map_err(|_| "duplicate stream grant")?;
        }
        if edit {
            self.edit_grant
                .set(EditGrant::inspect(&fixture)?)
                .map_err(|_| "duplicate edit grant")?;
        }
        if actions {
            self.edit_ledger
                .lock()
                .map_err(|_| "chat actions unavailable")?
                .enable_actions();
        }
        self.fixture_chat.store(true, Ordering::Release);
        Ok(())
    }

    pub(crate) fn streaming(&self) -> bool {
        self.chat_enabled() && self.stream_grant.get().is_some()
    }
    pub(crate) fn resuming(&self) -> bool {
        self.streaming() && self.stream_grant.get().is_some_and(|g| g.resume.is_some())
    }
    pub(crate) fn fork_streaming(&self) -> bool {
        self.streaming() && self.stream_grant.get().is_some_and(|g| g.fork.is_some())
    }
    // The only operation that can bootstrap a replacement generation is a
    // fresh list. Never redirect an old write onto a new sidecar.
    pub(crate) fn fork_ticket(
        &self,
        owner: &str,
        route: &str,
        p: &Value,
    ) -> Option<chat_fork_stream::Ticket> {
        let feed = self.chat_feed(owner)?;
        let generation = if route == chat::TABS {
            let state = self.state.lock().ok()?;
            state.generation
                + u64::from(
                    state
                        .process
                        .as_ref()
                        .is_some_and(|p| !p.alive.load(Ordering::Acquire)),
                )
        } else {
            self.edit_generation()?
        };
        let mut ledger = self.stream_ledger.lock().ok()?;
        let streams = self.streams.lock().ok()?;
        ledger
            .fork
            .as_mut()?
            .ticket((feed, generation), route, p, |c| {
                streams.values().any(
                    |t| matches!(&t.kind, StreamKind::Chat(job) if job.matches(chat::PRIMARY,c)),
                )
            })
    }
    pub(crate) fn fork_request(
        &self,
        app: &AppHandle,
        ticket: chat_fork_stream::Ticket,
        route: &str,
        p: Value,
    ) -> Result<Value, String> {
        let (feed, generation) = ticket.scope;
        let check = || {
            self.require_chat_feed("main", feed)?;
            if self.edit_generation() != Some(generation) {
                return Err("lost fork generation".to_owned());
            }
            Ok(())
        };
        self.require_chat_feed("main", feed)?;
        if route != chat::TABS {
            check()?;
        }
        let (process, id) = self.process_and_request_id(app)?;
        if process.sender.generation != generation {
            return Err("stale fork process".into());
        }
        {
            let mut ledger = self.stream_ledger.lock().map_err(|_| "ledger")?;
            let grants = ledger.fork.as_mut().ok_or("missing fork grant")?;
            check()?;
            if !grants.current(ticket)
                || (route == chat_actions::FORK && !grants.begin_fork(ticket, &p))
            {
                return Err("stale fork request".into());
            }
        }
        let result = self.request_on_process(&process, &id, "main", route, p);
        let mut ledger = self.stream_ledger.lock().map_err(|_| "ledger")?;
        let grants = ledger.fork.as_mut().ok_or("missing fork grant")?;
        if result.is_err() || check().is_err() {
            if route == chat_actions::FORK {
                grants.lost_fork();
            }
            return Err("fork response lost".into());
        }
        let v = result?;
        if !grants.accept(ticket, route, &v) {
            return Err("invalid fork response".into());
        }
        Ok(v)
    }
    pub(crate) fn stream_phase(&self) -> Option<&str> {
        self.stream_grant.get()?.phase.as_deref()
    }
    pub(crate) fn capture_interrupt(
        &self,
        feed: usize,
        p: &Value,
    ) -> Result<Option<(String, u64)>, String> {
        let (w, c) = chat_stream::selector(p, false).ok_or("bad selector")?;
        let generation = self.edit_generation().ok_or("no owner")?;
        let streams = self.streams.lock().map_err(|_| "streams")?;
        self.require_chat_feed("main", feed)?;
        let ticket = streams
            .iter()
            .find(|(_, t)| {
                t.generation == generation
                    && matches!(&t.kind,StreamKind::Chat(j) if j.feed==feed && j.matches(w,c))
            })
            .map(|(id, _)| (id.clone(), generation));
        drop(streams);
        if self.workspace_review_enabled() {
            // The list/history permission was spent on admission. Only the
            // currently owned live job may be targeted, even for Force.
            return if w == chat::PRIMARY && ticket.is_some() {
                Ok(ticket)
            } else {
                Err("unknown ordinary job".into())
            };
        }
        let ledger = self.stream_ledger.lock().map_err(|_| "ledger")?;
        if let Some(grants) = &ledger.fork {
            if w != chat::PRIMARY || grants.tab(c).is_none() || ticket.is_none() {
                return Err("unknown fork job".into());
            }
        } else {
            ledger.tab((feed, generation), w, c).ok_or("unknown tab")?;
        }
        Ok(ticket)
    }
    pub(crate) fn stream_request(
        &self,
        app: &AppHandle,
        feed: usize,
        ticket: Option<(String, u64)>,
        route: &str,
        mut payload: Value,
    ) -> Result<Value, String> {
        self.require_chat_feed("main", feed)?;
        let stop = matches!(route, chat_stream::STOP | chat_stream::FORCE);
        if stop && ticket.is_none() {
            return Ok(Value::Null);
        }
        let (process, id) = if self.workspace_review_enabled() {
            if !stop {
                return Err("ordinary read requires a ticket".into());
            }
            self.with_request_id(self.current_process().ok_or("lost owner")?)?
        } else {
            self.process_and_request_id(app)?
        };
        let scope = (feed, process.sender.generation);
        let check = || {
            self.require_chat_feed("main", feed)?;
            if self.edit_generation() != Some(scope.1) {
                return Err("lost stream".to_string());
            }
            Ok(())
        };
        if stop {
            let (target, generation) = ticket.ok_or("no owner")?;
            if generation != scope.1 {
                return Err("lost owner".into());
            }
            payload["streamId"] = json!(target);
            check()?;
            let result = self.request_on_process(&process, &id, "main", route, payload)?;
            check()?;
            return result
                .is_null()
                .then_some(result)
                .ok_or("invalid stop".into());
        }
        let w = chat::selector(&payload).ok_or("bad selector")?.to_owned();
        check()?;
        let read = if route == chat::HISTORY {
            // Use the same lock order as start_chat. A read issued while a job is
            // reserved could still see its predecessor before the first commit.
            let ledger = self.stream_ledger.lock().map_err(|_| "ledger")?;
            let streams = self.streams.lock().map_err(|_| "streams")?;
            ledger
                .begin_history(scope, &w, |c| {
                    streams
                        .values()
                        .any(|t| matches!(&t.kind, StreamKind::Chat(job) if job.matches(&w,c)))
                })
                .ok_or("tabs not loaded")?
        } else {
            vec![]
        };
        let value = self.request_on_process(&process, &id, "main", route, payload)?;
        check()?;
        let mut ledger = self.stream_ledger.lock().map_err(|_| "ledger")?;
        check()?;
        if !ledger.accept(scope, route, &w, &value, read) {
            return Err("invalid transcript".into());
        }
        Ok(value)
    }
    pub(crate) fn start_chat(
        &self,
        owner: &str,
        id: &str,
        arg: Value,
        (source, token, child): (Option<&str>, Option<&str>, Option<&str>),
        fork: Option<&Value>,
        channel: Channel<Value>,
    ) -> Result<(), String> {
        let feed = self.chat_feed(owner).ok_or("no feed")?;
        let process = self.current_process().ok_or("no owner")?;
        let generation = process.sender.generation;
        if fork.is_some() != self.fork_streaming() || (fork.is_some() && source.is_some()) {
            return Err("bad fork grant".into());
        }
        let (w, c) = if let Some(precondition) = fork {
            chat_fork_stream::selector(&arg, precondition)
        } else if source.is_some() {
            chat_resume::selector(&arg)
        } else {
            chat_stream::selector(&arg, true)
        }
        .ok_or("bad selection")?;
        let mut ledger = self.stream_ledger.lock().map_err(|_| "ledger")?;
        let ordinary = self.workspace_review_enabled();
        if child.is_some() && (!ordinary || token.is_some() || fork.is_some()) {
            return Err("bad child grant".into());
        }
        let tab = if ordinary {
            if w != chat::PRIMARY
                || !arg["sessionId"].is_null()
                || fork.is_some()
                || !self.workspace_review.get().is_some_and(|g| g.valid())
            {
                return Err("ordinary chat unavailable".into());
            }
            Some(0)
        } else if let Some(f) = fork {
            ledger
                .fork
                .as_ref()
                .filter(|g| g.permits((feed, generation), c, f, &arg["sessionId"]))
                .and_then(|g| g.tab(c))
        } else {
            ledger.tab((feed, generation), w, c)
        }
        .ok_or("unknown context")?;
        if let Some(id) = source.filter(|_| !ordinary) {
            if !self.resuming()
                || !ledger
                    .resume
                    .as_ref()
                    .is_some_and(|g| g.permits((feed, generation), c, id, &arg["sessionId"]))
            {
                return Err("stale resume".into());
            }
        }
        let mut streams = self.streams.lock().map_err(|_| "streams")?;
        self.require_chat_feed(owner, feed)?;
        if self.edit_generation() != Some(generation)
            || (!ordinary && streams.len() >= 2)
            || streams.len() >= MAX_STREAMS_GLOBAL
            || streams.values().filter(|s| s.owner == owner).count() >= MAX_STREAMS_PER_OWNER
            || streams.contains_key(id)
            || self.event_id_exists(id)
            || streams
                .values()
                .any(|t| matches!(&t.kind,StreamKind::Chat(j) if j.matches(w,c)))
            || (!ordinary && !ledger.reserve_id(id))
        {
            return Err("stream conflict".into());
        }
        if let Some(grants) = &mut ledger.resume {
            grants.started(c);
        }
        let mut envelope = json!({"route":chat_stream::START,"request":arg,"owner":owner});
        if let Some(source) = source {
            envelope["resumeSourceTurnId"] = json!(source);
        }
        let job = if ordinary {
            // Pin this registration through reservation. Retirement acquires
            // feeds before reviews, so an old document cannot race the spend.
            let feeds = self.event_feeds.lock().map_err(|_| "feeds")?;
            if !feeds.get("main").is_some_and(|f| f.registration == feed)
                || self.edit_generation() != Some(generation)
                || !self.workspace_review.get().is_some_and(|g| g.valid())
            {
                return Err("chat unavailable".into());
            }
            let mut reviews = self.workspace_reviews.lock().map_err(|_| "ledger")?;
            if reviews.chat_draining((feed, generation)) {
                return Err("chat unavailable".into());
            }
            if !reviews.chat.ordinary_running()
                && streams
                    .values()
                    .any(|s| matches!(s.kind, StreamKind::Chat(_)))
            {
                return Err("stream conflict".into());
            }
            if let Some(key) = child {
                envelope["ordinaryChild"] = reviews
                    .chat
                    .consume_child_if(
                        (feed, generation),
                        c,
                        source,
                        key,
                        arg["prompt"].as_str().ok_or("prompt")?,
                        || ledger.reserve_id(id),
                    )
                    .ok_or("refresh chat before sending")?;
            } else if !reviews.chat.consume_if(
                (feed, generation),
                c,
                source,
                token,
                arg["prompt"].as_str().ok_or("prompt")?,
                || ledger.reserve_id(id),
            ) {
                return Err("refresh chat before sending".into());
            }
            if reviews.chat.ordinary_running() {
                let binding = reviews
                    .chat
                    .bind_stream_run(c, id)
                    .ok_or("missing ordinary grant")?;
                if child.is_none() {
                    envelope["ordinaryStart"] = binding;
                }
            }
            reviews.begin_chat_status((feed, generation), id);
            chat_stream::Job::ordinary(feed, c)
        } else if let Some(f) = fork {
            ledger.fork.as_mut().ok_or("missing fork grant")?.started(c);
            envelope["forkStream"] = f.clone();
            chat_stream::Job::fork(feed, c, tab)
        } else {
            chat_stream::Job::new(feed, w, c, tab, !arg["sessionId"].is_null())
        };
        streams.insert(
            id.into(),
            StreamTarget {
                lifecycle: None,
                owner: owner.into(),
                generation,
                kind: StreamKind::Chat(job),
                channel,
            },
        );
        if let Err(e) = process.send(id, "stream_start", envelope) {
            streams.remove(id);
            drop(streams);
            self.mark_failed(&process);
            return Err(e);
        }
        self.stream_count.fetch_add(1, Ordering::AcqRel);
        Ok(())
    }
    fn retire_feed(&self, owner: &str, feed: usize) {
        if owner == "main" && self.workspace_review_enabled() {
            if let Ok(mut registration) = self.project_registration.lock() {
                if let Some(project) = registration.as_mut() {
                    project.retire(feed);
                }
            }
            // Command writes have no stream to cancel. Tell the active
            // writer immediately, even when no replacement page arrives.
            if let Some(process) = self.current_process().filter(|p| {
                p.alive.load(Ordering::Acquire)
                    && !self.control.shutting_down.load(Ordering::Acquire)
            }) {
                if process
                    .send(
                        "workspace-retire",
                        "workspace_retire",
                        json!({"owner":format!("main:{feed}")}),
                    )
                    .is_err()
                {
                    self.mark_failed(&process);
                }
            }
            if let Ok(mut ledger) = self.workspace_reviews.lock() {
                ledger.retire(|s| s.0 == feed);
            }
        }
        if !self.streaming() && !self.workspace_review_enabled() {
            return;
        }
        let ids = self
            .streams
            .lock()
            .map(|s| {
                s.iter()
                    .filter(|(_, t)| {
                        matches!(&t.kind,StreamKind::Chat(j) if j.feed==feed)
                            || t.lifecycle.as_ref().is_some_and(|op| op.feed == feed)
                    })
                    .map(|(id, _)| id.clone())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        for id in ids {
            let _ = self.cancel_stream(owner, &id);
        }
    }
    pub(crate) fn chat_actions_enabled(&self) -> bool {
        self.edit_grant
            .get()
            .is_some_and(|grant| grant.actions.is_some())
    }
    pub(crate) fn permits_edit(&self, route: &str, p: &Value) -> bool {
        self.chat_edit_enabled()
            && (chat_edit::permits(route, p)
                || (self.chat_actions_enabled() && chat_actions::permits(route, p)))
    }
    pub(crate) fn chat_edit_enabled(&self) -> bool {
        self.edit_grant.get().is_some()
    }
    pub(crate) fn edit_phase(&self) -> Option<&str> {
        self.edit_grant.get()?.smoke.as_deref()
    }
    pub(crate) fn chat_enabled(&self) -> bool {
        self.fixture_chat.load(Ordering::Acquire)
    }
    pub(crate) fn chat_authorized(&self, owner: &str) -> bool {
        owner == "main"
            && self.chat_enabled()
            && !self.repository_window_closed.load(Ordering::Acquire)
            && !self.control.shutting_down.load(Ordering::Acquire)
    }
    pub(crate) fn chat_feed(&self, owner: &str) -> Option<usize> {
        if !(self.chat_authorized(owner) || owner == "main" && self.workspace_review_open()) {
            return None;
        }
        self.event_feeds
            .lock()
            .ok()?
            .get(owner)
            .map(|feed| feed.registration)
    }
    pub(crate) fn require_chat_feed(&self, owner: &str, registration: usize) -> Result<(), String> {
        if self.chat_feed(owner) != Some(registration) {
            return Err("chat unavailable".into());
        }
        Ok(())
    }
    // Independent of UI observations and the launcher's raw SQLite probe.
    pub(crate) fn chat_frame_counts(&self) -> [usize; 4] {
        let a = &self.renderer_activity;
        [
            &a.chat_starts,
            &a.chat_deltas,
            &a.chat_terminals,
            &a.chat_ends,
        ]
        .map(|n| n.load(Ordering::Acquire))
    }

    pub(crate) fn chat_views(&self) -> usize {
        self.renderer_activity.chat_views.load(Ordering::Acquire)
    }

    pub(crate) fn pin_fixture_knowledge(&self) -> Result<(), String> {
        let rejection = std::env::var_os(KNOWLEDGE_REJECTION_ENV);
        let approval = std::env::var_os(KNOWLEDGE_APPROVAL_ENV);
        if approval
            .as_ref()
            .is_some_and(|a| a != "1" || rejection.is_none())
        {
            return Err("disposable Knowledge unavailable".to_owned());
        }
        let Some(requested) = std::env::var_os(knowledge::ENABLE) else {
            return if rejection.is_some() {
                Err("disposable Knowledge unavailable".to_owned())
            } else {
                Ok(())
            };
        };
        if requested != "1"
            || self.agent_sign_in_enabled()
            || self.project_registration_enabled()
            || self.fixture_runs.load(Ordering::Acquire)
            || std::env::var_os(PROFILE_MODE_ENV).is_some_and(|mode| mode != "synthetic")
            || [
                GITHUB_FIXTURE_ENV,
                IMPORTED_PROFILE_ENV,
                IMPORTED_OWNER_ENV,
                INSPECT_REPOSITORY_ENV,
            ]
            .iter()
            .any(|key| std::env::var_os(key).is_some())
        {
            return Err("disposable Knowledge unavailable".to_owned());
        }
        let fixture = fixture_paths()?;
        if !pinned_grant(
            &fixture.root,
            &fixture.control,
            ".fixture-knowledge",
            b"fixture-knowledge-v1\n",
        ) {
            return Err("disposable Knowledge grant rejected".to_owned());
        }
        if let Some(grant) = rejection {
            if grant != "1" {
                return Err("disposable Knowledge unavailable".to_owned());
            }
            let pins = knowledge_rejection_pins(&fixture, approval.is_some())?;
            self.knowledge_approval
                .store(approval.is_some(), Ordering::Release);
            self.knowledge_rejection_pins
                .set(pins)
                .map_err(|_| "disposable Knowledge already initialized".to_owned())?;
        }
        self.fixture_knowledge.store(true, Ordering::Release);
        Ok(())
    }

    pub(crate) fn knowledge_authorized(&self, owner: &str) -> bool {
        owner == "main"
            && self.fixture_knowledge.load(Ordering::Acquire)
            && !self.repository_window_closed.load(Ordering::Acquire)
            && !self.control.shutting_down.load(Ordering::Acquire)
    }

    pub(crate) fn knowledge_rejection_authorized(&self, owner: &str) -> bool {
        self.knowledge_authorized(owner) && self.knowledge_rejection_pins.get().is_some()
    }

    pub(crate) fn knowledge_approval_authorized(&self, owner: &str) -> bool {
        self.knowledge_rejection_authorized(owner)
            && self.knowledge_approval.load(Ordering::Acquire)
    }

    fn rejection_feed(&self, owner: &str) -> Option<usize> {
        if !self.knowledge_rejection_authorized(owner) {
            return None;
        }
        self.event_feeds
            .lock()
            .ok()?
            .get(owner)
            .map(|feed| feed.registration)
    }

    pub(crate) fn pin_fixture_runs(&self) -> Result<(), String> {
        let Some(requested) = std::env::var_os(fixture_runs::ENABLE) else {
            return Ok(());
        };
        if requested != "1"
            || self.agent_sign_in_enabled()
            || self.project_registration_enabled()
            || std::env::var_os(PROFILE_MODE_ENV).is_some_and(|mode| mode != "synthetic")
            || std::env::var_os(GITHUB_FIXTURE_ENV).is_some()
        {
            return Err("disposable fixture runs unavailable".to_owned());
        }
        let fixture = fixture_paths()?;
        if !pinned_grant(
            &fixture.root,
            &fixture.control,
            ".fixture-runs",
            b"fixture-runs-v1\n",
        ) {
            return Err("disposable fixture runs unavailable".to_owned());
        }
        self.fixture_runs.store(true, Ordering::Release);
        Ok(())
    }

    pub(crate) fn fixture_runs_authorized(&self, owner: &str) -> bool {
        owner == "main"
            && self.fixture_runs.load(Ordering::Acquire)
            && !self.repository_window_closed.load(Ordering::Acquire)
            && !self.control.shutting_down.load(Ordering::Acquire)
    }

    pub(crate) fn pin_agent_sign_in(&self) -> Result<(), String> {
        if agent_sign_in::mode_requested()? {
            let fixture = fixture_paths()?;
            if !agent_sign_in::valid_launcher(&fixture.root) {
                return Err("disposable agent sign-in launcher rejected".to_owned());
            }
            self.agent_sign_in.store(true, Ordering::Release);
        }
        Ok(())
    }

    pub(crate) fn agent_sign_in_enabled(&self) -> bool {
        self.agent_sign_in.load(Ordering::Acquire)
    }

    pub(crate) fn agent_sign_in_authorized(&self, owner: &str) -> bool {
        self.agent_sign_in_enabled()
            && owner == "main"
            && !self.repository_window_closed.load(Ordering::Acquire)
            && !self.control.shutting_down.load(Ordering::Acquire)
            && agent_sign_in::preflight_ready()
    }

    pub(crate) fn pin_project_registration(&self) -> Result<(), String> {
        let Some(enabled) = std::env::var_os(project_registration::ENABLE_ENV) else {
            return Ok(());
        };
        if enabled != "1"
            || std::env::var_os(PROFILE_MODE_ENV).is_some_and(|mode| mode != "synthetic")
            || std::env::var_os(GITHUB_FIXTURE_ENV).is_some()
        {
            return Err(project_registration::UNAVAILABLE.to_owned());
        }
        let fixture = fixture_paths()?;
        if fixture.control != fixture.root.join("control") {
            return Err(project_registration::UNAVAILABLE.to_owned());
        }
        let registration =
            ProjectRegistration::pin(&fixture.control.join(project_registration::FIXTURE_NAME))?;
        *self
            .project_registration
            .lock()
            .map_err(|_| project_registration::UNAVAILABLE)? = Some(registration);
        Ok(())
    }

    pub(crate) fn project_registration_enabled(&self) -> bool {
        self.project_registration
            .lock()
            .is_ok_and(|project| project.is_some())
    }

    fn project_registration_generation(&self, process: &Arc<ProcessHandle>) -> Option<u64> {
        (!self.control.shutting_down.load(Ordering::Acquire)
            && !self.repository_window_closed.load(Ordering::Acquire)
            && self.workspace_review.get().is_none_or(|g| g.marker_valid())
            && process.alive.load(Ordering::Acquire)
            && self
                .current_process()
                .is_some_and(|current| Arc::ptr_eq(&current, process)))
        .then_some(process.sender.generation)
    }

    pub(crate) async fn pick_project_directory(
        &self,
        window: &WebviewWindow,
    ) -> Result<Option<String>, String> {
        use project_registration::UNAVAILABLE;

        if window.label() != "main" {
            return Err(UNAVAILABLE.to_owned());
        }
        let feed = if self.workspace_review_enabled() {
            Some(self.chat_feed("main").ok_or(UNAVAILABLE)?)
        } else {
            None
        };
        // The sidebar must have received its first project list before showing its picker.
        // Never launch a sidecar merely to authorize a dialog.
        let process = self.current_process().ok_or(UNAVAILABLE)?;
        self.project_registration_generation(&process)
            .ok_or(UNAVAILABLE)?;
        let (path, cancel_fixture) = {
            let mut registration = self.project_registration.lock().map_err(|_| UNAVAILABLE)?;
            let registration = registration.as_mut().ok_or(UNAVAILABLE)?;
            (registration.begin_pick()?, !registration.smoke_cancelled)
        };
        let selection = if feed.is_some() {
            #[cfg(feature = "workflow-comparison")]
            {
                crate::workflow_comparison::pick_registration(&path)
            }
            #[cfg(not(feature = "workflow-comparison"))]
            {
                project_registration::pick_directory(window, &path).await
            }
        } else if project_registration::smoke_enabled() {
            Ok((!cancel_fixture).then_some(path))
        } else {
            project_registration::pick_directory(window, &path).await
        };
        // Finish even on retirement to release the one outstanding sheet.
        let generation = self
            .project_registration_generation(&process)
            .filter(|_| feed.is_none() || self.chat_feed("main") == feed);
        let result = self
            .project_registration
            .lock()
            .map_err(|_| UNAVAILABLE)?
            .as_mut()
            .ok_or(UNAVAILABLE)?
            .finish_pick(selection, feed, generation)?;
        if let Some(feed) = feed {
            if self.chat_feed("main") != Some(feed)
                || self.project_registration_generation(&process).is_none()
            {
                return Err(UNAVAILABLE.into());
            }
            #[cfg(feature = "workflow-comparison")]
            self.record_registration(
                feed,
                "project:pickDirectory",
                result.as_ref().map(|_| "picked"),
            )?;
        }
        Ok(result)
    }

    #[cfg(feature = "workflow-comparison")]
    fn record_registration(
        &self,
        feed: usize,
        route: &str,
        id: Option<&str>,
    ) -> Result<(), String> {
        let mut records = self
            .renderer_activity
            .registrations
            .lock()
            .map_err(|_| project_registration::UNAVAILABLE)?;
        if records.len() >= 256 {
            return Err(project_registration::UNAVAILABLE.into());
        }
        records.push((feed, route.to_owned(), id.map(str::to_owned)));
        Ok(())
    }

    #[cfg(feature = "workflow-comparison")]
    pub(crate) fn registration_records(&self) -> Vec<project_registration::Record> {
        self.renderer_activity
            .registrations
            .lock()
            .map(|r| r.clone())
            .unwrap_or_default()
    }

    pub(crate) fn project_registration_request(
        &self,
        app: &AppHandle,
        owner: &str,
        route: &str,
        payload: Value,
        scope: Option<(usize, Option<u64>)>,
    ) -> Result<Value, String> {
        use project_registration::UNAVAILABLE;

        let feed = scope.map(|s| s.0);
        let listing = route == "project:list";
        if owner != "main"
            || !self.project_registration_enabled()
            || self.workspace_review_enabled() != feed.is_some()
            || feed.is_some_and(|f| self.chat_feed(owner) != Some(f))
        {
            return Err(UNAVAILABLE.to_owned());
        }
        // Only a fresh list can bootstrap a new ordinary generation.
        let (process, request_id) = if listing || feed.is_none() {
            self.process_and_request_id(app)?
        } else {
            self.with_request_id(self.current_process().ok_or(UNAVAILABLE)?)?
        };
        let generation = process.sender.generation;
        let current = || {
            self.project_registration_generation(&process) == Some(generation)
                && scope.is_none_or(|(f, g)| {
                    self.chat_feed(owner) == Some(f) && (listing || g == Some(generation))
                })
        };
        if !current() {
            return Err(UNAVAILABLE.into());
        }
        let project_id = payload["projectId"].as_str().map(str::to_owned);
        let forwarded = {
            let mut registration = self.project_registration.lock().map_err(|_| UNAVAILABLE)?;
            let registration = registration.as_mut().ok_or(UNAVAILABLE)?;
            match route {
                "project:add" => {
                    registration.consume(
                        payload["localPath"].as_str().ok_or(UNAVAILABLE)?,
                        generation,
                        feed,
                    )?;
                    json!({ "localPath": project_registration::AUTHORIZED_SELECTOR })
                }
                "project:list" if feed.is_some() && payload.is_null() => {
                    registration.verify_fixture()?;
                    payload
                }
                "project:remove"
                | "settings:getProject"
                | "settings:setProject"
                | "settings:setProjectLayer" => {
                    if !project_id.as_deref().is_some_and(chat::uuid) {
                        return Err(UNAVAILABLE.into());
                    }
                    registration.verify_fixture()?;
                    payload
                }
                _ => return Err(UNAVAILABLE.to_owned()),
            }
        };
        if !current() {
            return Err(UNAVAILABLE.into());
        }
        let scoped = feed.map(|f| format!("main:{f}"));
        let result = self.request_on_process(
            &process,
            &request_id,
            scoped.as_deref().unwrap_or(owner),
            route,
            forwarded,
        );
        if !current() {
            return Err(UNAVAILABLE.into());
        }
        let response = result?;
        if let Some(feed) = feed {
            let id = project_registration::response_id(route, &response, project_id.as_deref())
                .ok_or(UNAVAILABLE)?;
            if listing {
                self.renderer_activity
                    .project_list
                    .store(true, Ordering::Release);
            }
            #[cfg(feature = "workflow-comparison")]
            self.record_registration(feed, route, id)?;
            #[cfg(not(feature = "workflow-comparison"))]
            let _ = (feed, id);
            return Ok(response);
        }
        if project_registration::smoke_enabled() {
            let mut registration = self.project_registration.lock().map_err(|_| UNAVAILABLE)?;
            let registration = registration.as_mut().ok_or(UNAVAILABLE)?;
            if route == "project:add" {
                registration.smoke_project = response["id"].as_str().map(str::to_owned);
            } else if route == "project:remove"
                && project_id.is_some()
                && project_id == registration.smoke_project
            {
                registration.smoke_removed = true;
            }
        }
        Ok(response)
    }

    fn observe_project_registration_list(&self, value: &Value) {
        if !project_registration::smoke_enabled() {
            return;
        }
        let Ok(mut registration) = self.project_registration.lock() else {
            return;
        };
        let Some(registration) = registration.as_mut() else {
            return;
        };
        let (Some(project_id), Some(rows)) =
            (registration.smoke_project.as_ref(), value.as_array())
        else {
            return;
        };
        let present = rows
            .iter()
            .any(|row| row["id"].as_str() == Some(project_id));
        if registration.smoke_removed {
            registration.smoke_absent |= !present;
        } else {
            registration.smoke_listed |= present;
        }
    }

    pub(crate) fn project_registration_smoke_observed(&self) -> bool {
        self.project_registration.lock().is_ok_and(|registration| {
            registration.as_ref().is_some_and(|registration| {
                registration.smoke_cancelled
                    && registration.smoke_listed
                    && registration.smoke_removed
                    && registration.smoke_absent
            })
        })
    }

    pub(crate) fn project_registration_smoke_progress(&self) -> (bool, bool) {
        self.project_registration
            .lock()
            .ok()
            .and_then(|registration| {
                registration
                    .as_ref()
                    .map(|registration| (registration.smoke_cancelled, registration.smoke_listed))
            })
            .unwrap_or_default()
    }

    pub(crate) fn project_registration_smoke_pending_stage(&self) -> &'static str {
        let Ok(registration) = self.project_registration.lock() else {
            return "unavailable";
        };
        let Some(registration) = registration.as_ref() else {
            return "unavailable";
        };
        if !registration.smoke_cancelled {
            "cancel"
        } else if registration.smoke_project.is_none() {
            "register"
        } else if !registration.smoke_listed {
            "list-added"
        } else if !registration.smoke_removed {
            "remove"
        } else if !registration.smoke_absent {
            "list-removed"
        } else {
            "renderer-row-absence"
        }
    }

    fn revoke_project_registration(&self) {
        if let Ok(mut registration) = self.project_registration.lock() {
            registration.take();
        }
    }

    pub(crate) fn pin_repository_grant(&self) -> Result<(), String> {
        if std::env::var(PROFILE_MODE_ENV).as_deref() != Ok(IMPORTED_REPOSITORY_MODE) {
            return Ok(());
        }
        if std::env::var_os(GITHUB_FIXTURE_ENV).is_some() {
            return Err(REPOSITORY_UNAVAILABLE.to_owned());
        }
        let approved_path =
            std::env::var(INSPECT_REPOSITORY_ENV).map_err(|_| REPOSITORY_UNAVAILABLE.to_owned())?;
        let grant = VerifiedRepository::pin(approved_path)
            .map_err(|_| REPOSITORY_UNAVAILABLE.to_owned())?;
        *self
            .repository
            .lock()
            .map_err(|_| REPOSITORY_UNAVAILABLE.to_owned())? = Some(grant);
        Ok(())
    }

    pub(crate) fn repository_branch(
        &self,
        app: &AppHandle,
        owner: &str,
        project_id: &str,
    ) -> Result<String, String> {
        let unavailable = || REPOSITORY_UNAVAILABLE.to_owned();
        if owner != "main" || self.repository_window_closed.load(Ordering::Acquire) {
            return Err(unavailable());
        }
        let _request = self
            .repository_request
            .try_lock()
            .map_err(|_| unavailable())?;
        if self.repository.lock().map_err(|_| unavailable())?.is_none() {
            return Err(unavailable());
        }

        // The normal process request can restart a sidecar on demand. This separate request binds
        // the result to the exact initial ProcessHandle and never retries on a new generation.
        let (process, request_id) = self
            .process_and_request_id(app)
            .map_err(|_| unavailable())?;
        if !self.is_current_repository_process(&process) {
            return Err(unavailable());
        }
        if self
            .request_on_process(
                &process,
                &request_id,
                owner,
                AUTHORIZE_REPOSITORY_ROUTE,
                json!({ "projectId": project_id }),
            )
            .ok()
            != Some(Value::Bool(true))
        {
            return Err(unavailable());
        }

        let branch = {
            let mut repository = self.repository.lock().map_err(|_| unavailable())?;
            if !self.is_current_repository_process(&process) {
                return Err(unavailable());
            }
            let branch = repository.as_mut().ok_or_else(unavailable)?.read_branch();
            if branch == Err(RepositoryReadError::DirectoryChanged) {
                repository.take();
            }
            branch.map_err(|_| unavailable())?
        };
        if !self.is_current_repository_process(&process) {
            return Err(unavailable());
        }
        if repository_smoke_enabled() && branch == REPOSITORY_SMOKE_EXPECTED_BRANCH {
            self.renderer_activity
                .repository_branch_observed
                .store(true, Ordering::Release);
        }
        Ok(branch)
    }

    fn is_current_repository_process(&self, process: &Arc<ProcessHandle>) -> bool {
        process.sender.generation == INITIAL_GENERATION
            && !self.control.shutting_down.load(Ordering::Acquire)
            && !self.repository_window_closed.load(Ordering::Acquire)
            && self
                .current_process()
                .is_some_and(|current| Arc::ptr_eq(&current, process))
            && process.alive.load(Ordering::Acquire)
    }

    fn revoke_repository_grant(&self) {
        if let Ok(mut repository) = self.repository.lock() {
            repository.take();
        }
    }

    pub(crate) fn edit_ticket(&self, feed: usize, route: &str, p: &Value) -> Option<(u64, u64)> {
        let generation = self.edit_generation()?;
        let revision = if self.chat_actions_enabled() {
            self.edit_ledger
                .try_lock()
                .ok()?
                .ticket((feed, generation), route, p)?
        } else {
            0
        };
        Some((generation, revision))
    }

    pub(crate) fn edit_generation(&self) -> Option<u64> {
        self.current_process()
            .filter(|p| p.alive.load(Ordering::Acquire))
            .map(|p| p.sender.generation)
    }

    // Serialize edit requests and the authoritative readback. Neither event
    // delivery nor process failure takes this lock.
    pub(crate) fn edit_request(
        &self,
        app: &AppHandle,
        feed: usize,
        ticket: Option<(u64, u64)>,
        route: &str,
        payload: Value,
    ) -> Result<Value, String> {
        let denied = || "chat edit unavailable".to_owned();
        if !self.permits_edit(route, &payload) {
            return Err(denied());
        }
        let mut ledger = self.edit_ledger.lock().map_err(|_| denied())?;
        self.require_chat_feed("main", feed)?;
        let (process, id) = self.process_and_request_id(app)?;
        let scope = (feed, process.sender.generation);
        if route != chat::TABS
            && (ticket.is_none()
                || ticket
                    != ledger
                        .ticket(scope, route, &payload)
                        .map(|revision| (scope.1, revision)))
        {
            return Err(denied());
        }
        let check = || {
            self.require_chat_feed("main", feed)?;
            if !process.alive.load(Ordering::Acquire)
                || !self
                    .current_process()
                    .is_some_and(|p| Arc::ptr_eq(&process, &p))
            {
                return Err(denied());
            }
            Ok(())
        };
        check()?;
        // History acknowledges a viewed workspace, so require a matching
        // list before sending it. A refused stale caller cannot clear a new grant.
        if route == chat::HISTORY
            && !ledger.owns(scope, chat::selector(&payload).ok_or_else(denied)?)
        {
            return Err(denied());
        }
        let write = chat_edit::write(route) || chat_actions::permits(route, &payload);
        let workspace = if write {
            let w = ledger.begin(scope, route, &payload).ok_or_else(denied)?;
            self.edit_writes.fetch_add(1, Ordering::AcqRel);
            w
        } else {
            chat::selector(&payload).ok_or_else(denied)?.to_owned()
        };
        let result = (|| {
            let value = self.request_on_process(&process, &id, "main", route, payload)?;
            check()?;
            let bounded = |v: &Value| serde_json::to_vec(v).is_ok_and(|b| b.len() <= 65536);
            if !bounded(&value) {
                return Err(denied());
            }
            let valid = match route {
                chat::TABS => ledger.accepts_list(scope, &workspace, &value),
                chat::HISTORY => ledger.history(scope, &workspace, &value),
                _ => {
                    if !ledger.acknowledge(&workspace, &value) {
                        return Err(denied());
                    }
                    let (_, readback) = self.process_and_request_id(app)?;
                    check()?;
                    let rows = self.request_on_process(
                        &process,
                        &readback,
                        "main",
                        chat::TABS,
                        json!({"workspaceId":workspace}),
                    )?;
                    check()?;
                    bounded(&rows) && ledger.accepts_list(scope, &workspace, &rows)
                }
            };
            if !valid {
                return Err(denied());
            }
            check()?;
            Ok(value)
        })();
        if result.is_err() {
            ledger.invalidate();
        }
        result
    }

    pub fn request(
        &self,
        app: &AppHandle,
        owner: &str,
        route: &str,
        payload: Value,
    ) -> Result<Value, String> {
        // The generic dispatcher cannot mint the private read authority.
        if route == analytics::DASHBOARD
            || route == offline_agents::ROUTE
            || route == offline_environment::ROUTE
            || route == offline_integrations::ROUTE
            || (self.workspace_review_enabled()
                && (GITHUB_READ_ROUTES.contains(&route)
                    || ordinary_chat::write(route)
                    || matches!(
                        route,
                        chat::TABS | chat::HISTORY | chat_stream::STOP | chat_stream::FORCE
                    )))
        {
            return Err("development shell request unavailable".into());
        }
        if self.review_enabled() && (!self.review_authorized(owner) || !diff::base(route, &payload))
        {
            return Err("diff read unavailable".into());
        }
        let _bootstrap_read = if let Some(session) = self.staging.get() {
            if !self.bootstrap_read_allowed() {
                return Err(STAGING_DENIED.into());
            }
            let guard = session.io.lock().map_err(|_| STAGING_DENIED)?;
            if !self.bootstrap_read_allowed() {
                return Err(STAGING_DENIED.into());
            }
            Some(guard)
        } else {
            None
        };
        // The fixed renderer smoke is the only caller that combines a non-empty name with
        // branch renaming. Record the intent before moving the payload onto the authenticated
        // wire, then publish evidence only after the sidecar accepts the request.
        let renderer_lifecycle_rename = owner == "main"
            && route == "workspace:update"
            && payload
                .get("name")
                .and_then(Value::as_str)
                .is_some_and(|name| !name.trim().is_empty())
            && payload.get("renameBranch").and_then(Value::as_bool) == Some(true);
        let renderer_lifecycle_dom_probe = owner == "main"
            && route == "workspace:update"
            && payload.get("isPinned").and_then(Value::as_bool) == Some(true)
            && payload.get("name").is_none();
        let renderer_repository_dom_probe = owner == "main"
            && route == "workspace:list"
            && payload["includeArchived"].as_bool() == Some(true)
            && repository_smoke_enabled();
        // A write and its readback belong to one live window and generation.
        // Do not hold the feed lock while waiting for the sidecar event and reply.
        let chat_read = matches!(route, chat::TABS | chat::HISTORY);
        if self.chat_enabled() && (!self.chat_authorized(owner) || !chat::permits(route, &payload))
        {
            return Err("chat unavailable".into());
        }
        let decision = chat_read
            || matches!(route, knowledge::REJECT | knowledge::ACCEPT)
            || (knowledge::ROUTES.contains(&route) && self.knowledge_approval_authorized(owner))
            || (route == knowledge::PROPOSALS && self.knowledge_rejection_authorized(owner));
        let denied = || "disposable Knowledge unavailable".to_owned();
        let current_feed = || {
            if chat_read {
                self.chat_feed(owner)
            } else {
                self.rejection_feed(owner)
            }
        };
        let feed = if decision {
            Some(current_feed().ok_or_else(denied)?)
        } else {
            None
        };
        let (process, request_id) = self.process_and_request_id(app)?;
        let still_current = || {
            current_feed() == feed
                && process.alive.load(Ordering::Acquire)
                && self
                    .current_process()
                    .is_some_and(|live| Arc::ptr_eq(&process, &live))
        };
        if decision && !still_current() {
            return Err(denied());
        }
        let result = self.request_on_process(&process, &request_id, owner, route, payload);
        if decision && !still_current() {
            return Err(denied());
        }
        if result.is_ok() && owner == "main" {
            if route == "project:list" {
                if let Ok(value) = &result {
                    self.observe_project_registration_list(value);
                }
                self.renderer_activity
                    .project_list
                    .store(true, Ordering::Release);
            } else if route == "workspace:list" {
                self.renderer_activity
                    .workspace_list
                    .store(true, Ordering::Release);
                if renderer_repository_dom_probe {
                    self.renderer_activity
                        .repository_dom_observed
                        .store(true, Ordering::Release);
                }
            } else if route == "workspace:get" && result.as_ref().is_ok_and(Value::is_object) {
                self.renderer_activity
                    .workspace_detail
                    .store(true, Ordering::Release);
            } else if route == "github:getWorkspacePr" {
                self.renderer_activity
                    .github_workspace_pr
                    .store(true, Ordering::Release);
            } else if route == "github:getPrWorkspace" {
                self.renderer_activity
                    .github_workspace
                    .store(true, Ordering::Release);
            } else if route == "project:listBranches" {
                self.renderer_activity
                    .lifecycle_branch_list
                    .store(true, Ordering::Release);
            } else if route == "project:getCurrentBranch" {
                self.renderer_activity
                    .lifecycle_current_branch
                    .store(true, Ordering::Release);
            } else if renderer_lifecycle_rename {
                self.renderer_activity
                    .lifecycle_renamed
                    .store(true, Ordering::Release);
            } else if renderer_lifecycle_dom_probe {
                self.renderer_activity
                    .lifecycle_dom_observed
                    .store(true, Ordering::Release);
            } else if matches!(route, knowledge::REJECT | knowledge::ACCEPT) {
                self.renderer_activity
                    .rejection_write_count
                    .fetch_add(1, Ordering::AcqRel);
            } else if matches!(
                route,
                "settings:set" | "settings:setProject" | "settings:setProjectLayer"
            ) {
                self.renderer_activity
                    .settings_write_count
                    .fetch_add(1, Ordering::AcqRel);
            }
        }
        result
    }

    fn request_on_process(
        &self,
        process: &Arc<ProcessHandle>,
        request_id: &str,
        owner: &str,
        route: &str,
        payload: Value,
    ) -> Result<Value, String> {
        self.request_with_receipt(process, request_id, owner, route, payload, || {})
    }

    fn request_with_receipt(
        &self,
        process: &Arc<ProcessHandle>,
        request_id: &str,
        owner: &str,
        route: &str,
        payload: Value,
        sent: impl FnOnce(),
    ) -> Result<Value, String> {
        if matches!(route, chat::TABS | chat::HISTORY) {
            self.chat_reads.fetch_add(1, Ordering::AcqRel);
        }
        let (tx, rx) = mpsc::channel();
        let mut reply = PendingReply::new(tx, Some(route));
        if let Some(feed) = owner.strip_prefix("main:").and_then(|n| n.parse().ok()) {
            reply.lifecycle = project_folder::Operation::new(feed, route, &payload);
        }
        let timeout = if self.workspace_review_enabled()
            && combined_diff::Read::parse(route).is_some()
        {
            // Every permitted preview fits in the sealed 16 KiB marker.
            // Canonical framing also catches duplicate keys in the reply.
            reply.max_bytes = Some(MAX_REQUEST_FRAME_BYTES);
            reply.compact_reply = true;
            Duration::from_secs(10)
        } else if self.workspace_review_enabled() && offline_github::Read::parse(route).is_some() {
            // Synthetic lists need neither the remote API timeout nor the
            // larger wire budget of the opt-in authenticated fixture.
            reply.max_bytes = Some(offline_github::MAX_FRAME_BYTES);
            IO_TIMEOUT
        } else {
            request_timeout(route)
        };
        self.pending
            .lock()
            .map_err(|_| "development shell unavailable".to_owned())?
            .insert(request_id.to_owned(), reply);
        if let Err(error) = process.send(
            request_id,
            "request",
            json!({"route": route, "request": payload, "owner": owner}),
        ) {
            self.pending
                .lock()
                .ok()
                .and_then(|mut pending| pending.remove(request_id));
            self.mark_failed(process);
            return Err(error);
        }
        sent();
        match rx.recv_timeout(timeout) {
            Ok(frame) if frame.kind == "response" => Ok(frame.payload),
            Ok(frame) if frame.kind == "error" => serde_json::to_string(&frame.payload)
                .map(|encoded| Err(format!("remote:{encoded}")))
                .unwrap_or_else(|_| Err("development shell protocol failed".to_owned())),
            _ => {
                self.pending
                    .lock()
                    .ok()
                    .and_then(|mut pending| pending.remove(request_id));
                self.mark_failed(process);
                Err("development shell transport failed".to_owned())
            }
        }
    }

    pub fn start_stream(
        &self,
        app: &AppHandle,
        owner: &str,
        id: &str,
        route: &str,
        argument: Value,
        channel: Channel<Value>,
    ) -> Result<(), String> {
        if self.review_enabled() {
            return Err("diff streams unavailable".into());
        }
        let kind = StreamKind::from_route(route, &argument)
            .ok_or_else(|| "development shell stream rejected".to_owned())?;
        if self.agent_sign_in_enabled() != matches!(kind, StreamKind::AgentLogin { .. }) {
            return Err("development shell stream rejected".to_owned());
        }
        if matches!(kind, StreamKind::FixtureRun { .. }) && !self.fixture_runs_authorized(owner) {
            return Err("development shell stream rejected".to_owned());
        }
        let lifecycle = if self.workspace_review_enabled()
            && matches!(
                kind,
                StreamKind::WorkspaceCreate | StreamKind::WorkspaceArchive
            ) {
            let feed = self.chat_feed(owner).ok_or("workspace unavailable")?;
            if !agent_sign_in::valid_stream_id(id) {
                return Err("workspace stream rejected".into());
            }
            Some(
                project_folder::Operation::new(feed, route, &argument)
                    .ok_or("workspace rejected")?,
            )
        } else {
            if matches!(kind, StreamKind::WorkspaceCreate) && argument["location"] == "project" {
                return Err("workspace unavailable".into());
            }
            None
        };
        let process = if lifecycle.is_some() {
            self.current_process()
                .filter(|p| p.alive.load(Ordering::Acquire))
                .ok_or("workspace unavailable")?
        } else {
            self.ensure_process(app, false)?
        };
        if self.workspace_review_enabled()
            && !self
                .stream_ledger
                .lock()
                .map_err(|_| "ledger")?
                .reserve_transport_id(id)
        {
            return Err("stream identity conflict".into());
        }
        {
            let mut streams = self
                .streams
                .lock()
                .map_err(|_| "development shell unavailable".to_owned())?;
            if streams.contains_key(id) || self.event_id_exists(id) {
                return Err("development shell stream conflict".to_owned());
            }
            if streams.len() >= MAX_STREAMS_GLOBAL
                || streams
                    .values()
                    .filter(|stream| stream.owner == owner)
                    .count()
                    >= MAX_STREAMS_PER_OWNER
            {
                return Err("development shell stream capacity reached".to_owned());
            }
            // Serialize registration and send against cancellation, so the
            // sidecar never receives a cancel before the corresponding start.
            let wire_owner = if let Some(op) = &lifecycle {
                self.require_chat_feed(owner, op.feed)?;
                op.owner()
            } else {
                owner.to_owned()
            };
            let scoped = lifecycle.is_some();
            streams.insert(
                id.to_owned(),
                StreamTarget {
                    owner: owner.to_owned(),
                    generation: process.sender.generation,
                    channel,
                    kind,
                    lifecycle,
                },
            );
            let registration = scoped.then_some(streams);
            let sent = process.send(
                id,
                "stream_start",
                json!({"route": route, "request": argument, "owner": wire_owner}),
            );
            drop(registration);
            if let Err(error) = sent {
                self.streams
                    .lock()
                    .ok()
                    .and_then(|mut streams| streams.remove(id));
                self.mark_failed(&process);
                return Err(error);
            }
        }
        Ok(())
    }

    pub fn register_event_feed(
        &self,
        owner: &str,
        id: &str,
        channel: Channel<Value>,
    ) -> Result<(), String> {
        if self.review_enabled() && !self.review_authorized(owner) {
            return Err("diff feed unavailable".into());
        }
        // Feed IDs and job IDs share a cancellation channel. Never recycle either.
        if self.workspace_review_enabled()
            && (owner != "main"
                || !self.workspace_review_open()
                || !self
                    .stream_ledger
                    .lock()
                    .map_err(|_| "ledger")?
                    .reserve_transport_id(id))
        {
            return Err("stream identity conflict".into());
        }
        if self.streaming()
            && (!self.chat_authorized(owner)
                || !self
                    .stream_ledger
                    .lock()
                    .map_err(|_| "ledger")?
                    .reserve_id(id))
        {
            return Err("stream identity conflict".into());
        }
        if self
            .streams
            .lock()
            .map_err(|_| "development shell unavailable".to_owned())?
            .contains_key(id)
        {
            return Err("development shell stream conflict".to_owned());
        }
        let mut feeds = self
            .event_feeds
            .lock()
            .map_err(|_| "development shell unavailable".to_owned())?;
        if let Some(session) = self.staging.get() {
            if !self.review_authorized(owner)
                || !session.ledger.lock().is_ok_and(|mut l| l.register(id))
            {
                return Err(STAGING_DENIED.into());
            }
        }
        let old_feed = feeds.get(owner).map(|f| f.registration);
        let replaces_owner = feeds.contains_key(owner);
        if (!replaces_owner && feeds.len() >= MAX_EVENT_FEEDS_GLOBAL)
            || feeds
                .iter()
                .any(|(existing_owner, target)| existing_owner != owner && target.id == id)
        {
            return Err("development shell stream conflict".to_owned());
        }
        // A WebView reload preserves the window label while destroying the JavaScript Channel.
        // Replace that owner's stale feed atomically so the reloaded renderer cannot conflict or
        // receive duplicate events; other owners and stream IDs remain isolated.
        let mut serial = self
            .registration_serial
            .lock()
            .map_err(|_| "event feed unavailable".to_owned())?;
        *serial = serial.checked_add(1).ok_or("event feed unavailable")?;
        feeds.insert(
            owner.to_owned(),
            EventTarget {
                registration: *serial,
                id: id.to_owned(),
                channel,
            },
        );
        drop(serial);
        drop(feeds);
        if let Some(old) = old_feed {
            self.retire_feed(owner, old)
        }
        if owner == "main" {
            self.renderer_activity
                .event_feed_registered
                .store(true, Ordering::Release);
        }
        Ok(())
    }

    pub fn cancel_stream(&self, owner: &str, id: &str) -> Result<bool, String> {
        self.cancel_stream_inner(owner, id, false)
    }

    pub fn cancel_stream_after_cleanup(&self, owner: &str, id: &str) -> Result<bool, String> {
        self.cancel_stream_inner(owner, id, true)
    }

    fn cancel_stream_inner(
        &self,
        owner: &str,
        id: &str,
        wait_for_cleanup: bool,
    ) -> Result<bool, String> {
        {
            let mut feeds = self
                .event_feeds
                .lock()
                .map_err(|_| "development shell unavailable".to_owned())?;
            if feeds.get(owner).is_some_and(|target| target.id == id) {
                let old = feeds.remove(owner);
                drop(feeds);
                if let Some(old) = old {
                    self.retire_feed(owner, old.registration)
                }
                if owner == "main" {
                    self.renderer_activity
                        .event_feed_registered
                        .store(false, Ordering::Release);
                }
                return Ok(true);
            }
        }
        let stream = {
            let mut streams = self
                .streams
                .lock()
                .map_err(|_| "development shell unavailable".to_owned())?;
            if !streams.get(id).is_some_and(|stream| stream.owner == owner) {
                return Ok(false);
            }
            streams.remove(id)
        };
        let Some(stream) = stream else {
            return Ok(false);
        };
        if wait_for_cleanup && matches!(stream.kind, StreamKind::AgentLogin { .. }) {
            let process = self
                .current_process()
                .ok_or("disposable agent sign-in unavailable")?;
            let (sender, receiver) = mpsc::channel();
            self.pending
                .lock()
                .map_err(|_| "disposable agent sign-in unavailable")?
                .insert(id.to_owned(), PendingReply::new(sender, None));
            let result = process.send(id, "stream_cancel", json!({"owner": owner}));
            if result.is_ok()
                && receiver.recv_timeout(AGENT_IO_TIMEOUT).is_ok_and(|frame| {
                    frame.kind == "response"
                        && exact_object(&frame.payload, &["cancelled"])
                            .is_some_and(|fields| fields["cancelled"] == true)
                })
                && agent_sign_in::preflight_ready()
            {
                return Ok(true);
            }
            if let Ok(mut pending) = self.pending.lock() {
                pending.remove(id);
            }
            return Err("disposable agent sign-in cancellation unavailable".to_owned());
        }
        if let Some(process) = self.current_process().filter(|process| {
            (stream.lifecycle.is_none()
                && !matches!(
                    stream.kind,
                    StreamKind::Chat(_) | StreamKind::FixtureRun { .. }
                ))
                || process.sender.generation == stream.generation
        }) {
            let wire_owner = stream
                .lifecycle
                .map(|op| op.owner())
                .unwrap_or_else(|| owner.to_owned());
            process.send(id, "stream_cancel", json!({"owner": wire_owner}))?;
        }
        Ok(true)
    }

    pub fn cancel_owner_streams(&self, owner: &str) {
        let ids = self
            .streams
            .lock()
            .map(|streams| {
                streams
                    .iter()
                    .filter(|(_, stream)| stream.owner == owner)
                    .map(|(id, _)| id.clone())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        for id in ids {
            let _ = self.cancel_stream(owner, &id);
        }
    }

    pub fn cancel_owner(&self, owner: &str) {
        if owner == "main" {
            // Linearize window loss with staging publication and event delivery.
            let feeds = (self.staging_enabled() || self.workspace_review_enabled())
                .then(|| self.event_feeds.lock().ok());
            self.repository_window_closed.store(true, Ordering::Release);
            drop(feeds);
            self.workspace_review_navigation();
            self.revoke_repository_grant();
            self.revoke_project_registration();
        }
        self.cancel_owner_streams(owner);
        if let Ok(mut feeds) = self.event_feeds.lock() {
            feeds.remove(owner);
        }
        if owner == "main" {
            self.renderer_activity
                .event_feed_registered
                .store(false, Ordering::Release);
        }
    }

    pub fn owner_stream_count(&self, owner: &str) -> usize {
        self.streams
            .lock()
            .map(|streams| {
                streams
                    .values()
                    .filter(|stream| stream.owner == owner)
                    .count()
            })
            .unwrap_or(usize::MAX)
    }

    fn event_id_exists(&self, id: &str) -> bool {
        self.event_feeds
            .lock()
            .map(|feeds| feeds.values().any(|target| target.id == id))
            .unwrap_or(true)
    }

    pub fn renderer_smoke_evidence(&self) -> RendererSmokeEvidence {
        RendererSmokeEvidence {
            renderer_booted: self.renderer_activity.project_list.load(Ordering::Acquire)
                && self
                    .renderer_activity
                    .workspace_list
                    .load(Ordering::Acquire),
            renderer_workspace_detail: self
                .renderer_activity
                .workspace_detail
                .load(Ordering::Acquire),
            renderer_repository_branch_observed: self
                .renderer_activity
                .repository_branch_observed
                .load(Ordering::Acquire),
            renderer_repository_dom_observed: self
                .renderer_activity
                .repository_dom_observed
                .load(Ordering::Acquire),
            renderer_terminal_opened: self
                .renderer_activity
                .terminal_started
                .load(Ordering::Acquire),
            renderer_github_workspace_pr_read: self
                .renderer_activity
                .github_workspace_pr
                .load(Ordering::Acquire),
            renderer_github_workspace_read: self
                .renderer_activity
                .github_workspace
                .load(Ordering::Acquire),
            renderer_event_feed_registered: self
                .renderer_activity
                .event_feed_registered
                .load(Ordering::Acquire),
            renderer_lifecycle_observed: self.renderer_activity.lifecycle_observed(),
        }
    }

    pub fn github_fixture_enabled(&self) -> bool {
        github_fixture().is_ok_and(|fixture| fixture.is_some())
    }

    pub(crate) fn smoke_worktree_path(&self, relative_name: &str) -> Result<PathBuf, String> {
        if relative_name.is_empty()
            || relative_name.len() > 63
            || !relative_name
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        {
            return Err("development shell lifecycle proof failed".to_owned());
        }
        let fixture = fixture_paths()?;
        let path = fixture
            .managed_worktrees
            .join(relative_name)
            .canonicalize()
            .map_err(|_| "development shell lifecycle proof failed".to_owned())?;
        if !path.starts_with(&fixture.managed_worktrees) || !path.is_dir() {
            return Err("development shell lifecycle proof failed".to_owned());
        }
        Ok(path)
    }

    pub fn shutdown(&self) {
        let feeds = (self.staging_enabled() || self.workspace_review_enabled())
            .then(|| self.event_feeds.lock().ok());
        if self.control.shutting_down.swap(true, Ordering::AcqRel) {
            return;
        }
        if self.workspace_review_enabled() {
            if let Ok(mut l) = self.workspace_reviews.lock() {
                l.retire(|_| true);
            }
        }
        drop(feeds);
        self.revoke_repository_grant();
        self.revoke_project_registration();
        // An unregistered startup generation has no authenticated channel to acknowledge on yet.
        // Interrupt its bounded readiness read, then wait for StartupGuard to reap it and remove
        // its destination before continuing with registered-process shutdown.
        if self.current_process().is_none() {
            self.control.terminate_current(libc::SIGTERM);
        }
        let _launch = self.launch_lock.lock().ok();
        let process = self.current_process();
        let acknowledged = process
            .as_ref()
            .is_some_and(|process| self.send_shutdown_and_wait(process));
        self.shutdown_ack.store(acknowledged, Ordering::Release);
        let process = self
            .state
            .lock()
            .ok()
            .and_then(|mut state| state.process.take());
        if let Some(process) = process {
            finish_process_shutdown(&process, &self.control, acknowledged);
        }
        if let Ok(fixture) = fixture_paths() {
            let _ = remove_workspace_path_registry(&fixture.lifecycle_journal);
        }
        self.fail_all();
        self.cleanup_destination();
    }

    pub fn snapshot(&self) -> Value {
        self.state
            .lock()
            .map(|state| {
                json!({
                    "generation": state.generation,
                    "restartCount": state.restart_count,
                    "circuitOpen": state.circuit_open,
                    "running": state.process.as_ref().is_some_and(|process| process.alive.load(Ordering::Acquire)),
                })
            })
            .unwrap_or_else(|_| json!({"running":false,"circuitOpen":true}))
    }

    pub fn process_identity(&self) -> Option<(u32, u32)> {
        let group = self.control.process_group.load(Ordering::Acquire);
        (group > 0).then_some((group as u32, group as u32))
    }

    pub fn destination_root(&self) -> Option<PathBuf> {
        self.control
            .destination_root
            .lock()
            .ok()
            .and_then(|root| root.clone())
    }

    // Freeze the owned sidecar before writing, so this read cannot win the
    // race with SIGKILL. An ordinary pending receiver must observe disconnect.
    pub(crate) fn interrupt_chat_read(&self, app: &AppHandle) -> Result<(), String> {
        if !self.chat_authorized("main")
            || std::env::var(chat::SMOKE).as_deref() != Ok("1")
            || self.chat_feed("main").is_none()
        {
            return Err("chat crash unavailable".into());
        }
        let (process, request_id) = self.process_and_request_id(app)?;
        if !self.control.terminate_current(libc::SIGSTOP) {
            return Err("chat stop failed".into());
        }
        // A successful send to the stopped process leaves one real read outstanding.
        let mut killed = false;
        let response = self.request_with_receipt(
            &process,
            &request_id,
            "main",
            chat::HISTORY,
            json!({"workspaceId":chat::PRIMARY}),
            || {
                killed = self
                    .current_process()
                    .is_some_and(|p| Arc::ptr_eq(&p, &process))
                    && self.force_crash_for_smoke();
            },
        );
        let sent =
            killed && response.err().as_deref() == Some("development shell transport failed");
        if !sent
            || !self
                .pending
                .lock()
                .is_ok_and(|map| !map.contains_key(&request_id))
        {
            return Err("chat interruption mismatch".into());
        }
        Ok(())
    }

    pub fn force_crash_for_smoke(&self) -> bool {
        self.control.terminate_current(libc::SIGKILL)
    }

    pub fn rejection_smoke_counts(&self) -> (usize, usize) {
        (
            self.renderer_activity
                .rejection_write_count
                .load(Ordering::Acquire),
            self.renderer_activity
                .rejection_event_count
                .load(Ordering::Acquire),
        )
    }

    pub fn settings_smoke_counts(&self) -> (usize, usize) {
        (
            self.renderer_activity
                .settings_write_count
                .load(Ordering::Acquire),
            self.renderer_activity
                .settings_event_count
                .load(Ordering::Acquire),
        )
    }

    pub fn sound_preview_available(&self) -> bool {
        !self.control.shutting_down.load(Ordering::Acquire)
            && self
                .renderer_activity
                .event_feed_registered
                .load(Ordering::Acquire)
            && self
                .current_process()
                .is_some_and(|process| process.alive.load(Ordering::Acquire))
            && self
                .state
                .lock()
                .is_ok_and(|state| state.synthetic_database.is_some())
    }

    pub fn observe_sound_preview(&self, stopped: bool) {
        let counter = if stopped {
            &self.renderer_activity.sound_stopped
        } else {
            &self.renderer_activity.sound_started
        };
        counter.fetch_add(1, Ordering::AcqRel);
    }

    pub fn sound_preview_counts(&self) -> (usize, usize) {
        (
            self.renderer_activity.sound_started.load(Ordering::Acquire),
            self.renderer_activity.sound_stopped.load(Ordering::Acquire),
        )
    }

    fn send_shutdown_and_wait(&self, process: &Arc<ProcessHandle>) -> bool {
        let request_id = format!("shutdown-{}", process.process_group);
        let (sender, receiver) = mpsc::channel();
        if self
            .pending
            .lock()
            .map(|mut pending| pending.insert(request_id.clone(), PendingReply::new(sender, None)))
            .is_err()
        {
            return false;
        }
        if process.send(&request_id, "shutdown", json!({})).is_err() {
            self.pending
                .lock()
                .ok()
                .and_then(|mut pending| pending.remove(&request_id));
            return false;
        }
        let acknowledged = wait_for_shutdown_ack(receiver, SHUTDOWN_ACK_TIMEOUT);
        self.pending
            .lock()
            .ok()
            .and_then(|mut pending| pending.remove(&request_id));
        acknowledged
    }

    fn process_and_request_id(
        &self,
        app: &AppHandle,
    ) -> Result<(Arc<ProcessHandle>, String), String> {
        let process = self.ensure_process(app, false)?;
        self.with_request_id(process)
    }

    fn with_request_id(
        &self,
        process: Arc<ProcessHandle>,
    ) -> Result<(Arc<ProcessHandle>, String), String> {
        let request_id = {
            let mut state = self
                .state
                .lock()
                .map_err(|_| "development shell unavailable".to_owned())?;
            if state
                .process
                .as_ref()
                .is_none_or(|p| !Arc::ptr_eq(p, &process))
            {
                return Err("development shell generation changed".into());
            }
            let id = format!("request-{}-{}", state.generation, state.next_request);
            state.next_request = state
                .next_request
                .checked_add(1)
                .ok_or_else(|| "development shell request capacity reached".to_owned())?;
            id
        };
        Ok((process, request_id))
    }

    fn ensure_process(
        &self,
        app: &AppHandle,
        staging_list: bool,
    ) -> Result<Arc<ProcessHandle>, String> {
        let _launch = self
            .launch_lock
            .lock()
            .map_err(|_| "development shell unavailable".to_owned())?;
        if self.control.shutting_down.load(Ordering::Acquire) {
            return Err("development shell shutting down".to_owned());
        }
        if let Some(process) = self
            .current_process()
            .filter(|process| process.alive.load(Ordering::Acquire))
        {
            return Ok(process);
        }
        if self.staging_enabled() && !staging_list {
            // The four bootstrap reads may start generation one only. Never
            // let an incidental background read restart a failed sidecar.
            let state = self.state.lock().map_err(|_| STAGING_DENIED)?;
            if state.process.is_some() || state.generation != INITIAL_GENERATION {
                return Err(STAGING_DENIED.into());
            }
        }
        if let Some(process) = self.current_process() {
            // The reader marks a failed generation dead immediately. Reap that exact process group
            // before releasing its snapshot or starting the sole allowed replacement generation.
            terminate_and_reap(&process, &self.control);
            if self.staging_enabled() && process_group_alive(process.process_group) {
                return Err(STAGING_DENIED.into());
            }
        }
        let (generation, restart_count) = {
            let mut state = self
                .state
                .lock()
                .map_err(|_| "development shell unavailable".to_owned())?;
            if state.circuit_open {
                return Err("development shell circuit open".to_owned());
            }
            if state.process.is_some() {
                if state.restart_count >= 1 {
                    state.circuit_open = true;
                    return Err("development shell circuit open".to_owned());
                }
                state.restart_count += 1;
                state.generation += 1;
                state.next_request = 1;
                state.process = None;
                self.cleanup_destination_locked(&mut state);
            }
            (state.generation, state.restart_count)
        };
        let process = self.start_process(app, generation).inspect_err(|_| {
            if generation == INITIAL_GENERATION {
                self.revoke_repository_grant();
            }
            if let Ok(mut state) = self.state.lock() {
                if restart_count >= 1 {
                    state.circuit_open = true;
                }
            }
        })?;
        Ok(process)
    }

    fn current_process(&self) -> Option<Arc<ProcessHandle>> {
        self.state
            .lock()
            .ok()
            .and_then(|state| state.process.clone())
    }

    fn start_process(
        &self,
        app: &AppHandle,
        generation: u64,
    ) -> Result<Arc<ProcessHandle>, String> {
        let fixture = fixture_paths()?;
        if let Some(pin) = self.workspace_review.get() {
            if !self.workspace_review_open() || fixture.root != pin.root || !pin.marker_valid() {
                return Err(WORKSPACE_REVIEW_DENIED.into());
            }
        }
        if let Some(pin) = self.review_grant.get() {
            if !self.review_authorized("main") || &ReviewGrant::inspect(&fixture)? != pin {
                return Err("diff grant changed".into());
            }
            if let Some(seal) = &pin.staging {
                self.staging
                    .get()
                    .ok_or(STAGING_DENIED)?
                    .ledger
                    .lock()
                    .map_err(|_| STAGING_DENIED)?
                    .verify(seal)?;
            }
        }
        if let Some(p) = self.stream_grant.get() {
            if &StreamGrant::inspect(&fixture)? != p || !self.chat_authorized("main") {
                return Err("stream grant changed".into());
            }
        }
        if let Some(pinned) = self.edit_grant.get() {
            if &EditGrant::inspect(&fixture)? != pinned || !self.chat_authorized("main") {
                return Err("chat edit grant changed".into());
            }
        }
        let imported_profile = imported_profile_paths(&fixture.root)?;
        let synthetic = imported_profile.is_none();
        if imported_profile.is_none()
            && generation == INITIAL_GENERATION
            && fixture.initial_worktree.is_none()
        {
            return Err("development shell fixture rejected".to_owned());
        }
        if let Some((_, ownership_root)) = imported_profile.as_ref() {
            recover_owner_marker(
                ownership_root,
                generation,
                ".tauri-profile-owner",
                Some(&self.imported_owner_token),
            )?;
        } else {
            // Recheck the original launch identity before spawning any replacement.
            if let Some(expected) = self.knowledge_rejection_pins.get() {
                if !self.knowledge_rejection_authorized("main")
                    || knowledge_rejection_pins(
                        &fixture,
                        self.knowledge_approval_authorized("main"),
                    )? != *expected
                {
                    return Err("disposable Knowledge identity changed".to_owned());
                }
            }
            let identity = SyntheticDatabaseIdentity::inspect(&fixture.runtime_profile)?;
            {
                let mut state = self
                    .state
                    .lock()
                    .map_err(|_| "development shell unavailable".to_owned())?;
                if *state.synthetic_database.get_or_insert(identity) != identity {
                    return Err("development shell runtime database identity changed".to_owned());
                }
            }
            if !self.review_enabled() {
                recover_profile_owner_marker(&fixture.runtime_profile, generation)?;
            }
        }
        let github_fixture = github_fixture()?;
        let destination = create_destination(&fixture.root, generation)?;
        let mut startup = StartupGuard::new(destination.clone(), Arc::clone(&self.control));
        let script = app
            .path()
            .resource_dir()
            .map_err(|_| "development shell resource unavailable".to_owned())?
            .join("dev-shell/main.js");
        if !script.is_file() {
            return Err("development shell resource unavailable".to_owned());
        }
        let node = packaged_node()?;
        let mut command = if self.review_enabled() {
            diff_command(&node, &script, &fixture, self.staging_enabled())?
        } else if self.workspace_review_enabled() && cfg!(feature = "workflow-comparison") {
            knowledge::require_offline(Command::new(node))
        } else if self.chat_enabled()
            || self.workspace_review_enabled()
            || (self.knowledge_authorized("main") && std::env::var_os(knowledge::SMOKE).is_some())
        {
            knowledge::offline_command(&node)
        } else {
            Command::new(node)
        };
        command
            .arg(script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(
                if std::env::var_os("HARNESS_TAURI_DEV_SHELL_DEBUG").is_some() {
                    Stdio::inherit()
                } else {
                    Stdio::null()
                },
            )
            .env_clear();
        #[cfg(unix)]
        unsafe {
            use std::os::unix::process::CommandExt;
            let staging = self.staging_enabled();
            command.pre_exec(move || {
                if staging {
                    libc::umask(0o077);
                }
                if libc::setsid() == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let child = command
            .spawn()
            .map_err(|_| "development shell launch failed".to_owned())?;
        startup.install_child(child);
        let process_group = startup.process_group;
        let mut stdin = startup
            .child_mut()?
            .stdin
            .take()
            .ok_or_else(|| "development shell pipe failed".to_owned())?;
        let mut stdout = startup
            .child_mut()?
            .stdout
            .take()
            .ok_or_else(|| "development shell pipe failed".to_owned())?;
        let mut key = [0_u8; 32];
        rand::rngs::OsRng.fill_bytes(&mut key);
        let workspace_roots = fixture
            .initial_worktree
            .as_ref()
            .map(|path| vec![json!({"id":"dev-workspace","path":path})])
            .unwrap_or_default();
        let bootstrap_value = if let Some((runtime_profile, ownership_root)) = imported_profile {
            let mut bootstrap = json!({
                "version": PROTOCOL_VERSION,
                "profileMode": IMPORTED_PROFILE_MODE,
                "generation": generation,
                "keyBase64": BASE64.encode(key),
                "runtimeProfileRoot": runtime_profile,
                "ownershipRoot": ownership_root,
                "ownerToken": self.imported_owner_token,
            });
            if generation == INITIAL_GENERATION {
                let repository = self
                    .repository
                    .lock()
                    .map_err(|_| REPOSITORY_UNAVAILABLE.to_owned())?;
                if let Some(grant) = repository.as_ref() {
                    bootstrap["profileMode"] = json!(IMPORTED_REPOSITORY_MODE);
                    bootstrap["approvedRepositoryPath"] = json!(grant.approved_path());
                }
            }
            bootstrap
        } else {
            let mut bootstrap = json!({
                "version": PROTOCOL_VERSION,
                "profileMode": "synthetic",
                "generation": generation,
                "keyBase64": BASE64.encode(key),
                "sourceProfileRoot": fixture.source_profile,
                "runtimeProfileRoot": fixture.runtime_profile,
                "repositoryRoot": fixture.repository,
                "managedWorktreeRoot": fixture.managed_worktrees,
                "lifecycleJournalRoot": fixture.lifecycle_journal,
                "destinationParent": fixture.control,
                "projectId": "dev-project",
                "initialWorkspaceId": "dev-workspace",
                "workspaceRoots": workspace_roots,
                "gitExecutable": "/usr/bin/git",
                "githubFixture": github_fixture,
            });
            if !self.workspace_review_enabled() && self.project_registration_enabled() {
                bootstrap["projectRegistration"] = json!(true);
            }
            if self.agent_sign_in_enabled() {
                bootstrap["agentSignIn"] = json!(true);
            }
            // A branch creation or an archived seed can invalidate Development
            // reads. Pass the original pins on restart so Node can independently
            // revoke those reads without losing the separate project registry.
            if let Some(grant) = self.workspace_review.get() {
                if !grant.marker_valid()
                    || ((generation == INITIAL_GENERATION || grant.combined_only())
                        && !grant.checkout_intact())
                {
                    return Err(WORKSPACE_REVIEW_DENIED.into());
                }
                let mut registration = self
                    .project_registration
                    .lock()
                    .map_err(|_| WORKSPACE_REVIEW_DENIED)?;
                let registration = registration.as_mut().ok_or(WORKSPACE_REVIEW_DENIED)?;
                registration.verify_fixture()?;
                bootstrap["ordinaryRegistration"] = json!(registration
                    .digest
                    .as_ref()
                    .ok_or(WORKSPACE_REVIEW_DENIED)?);
                bootstrap["workspaceReview"] = json!(grant.digest);
            }
            if let Some(grant) = self.review_grant.get() {
                if let Some(seal) = &grant.staging {
                    bootstrap["fixtureGitStaging"] = json!(grant.digest);
                    self.staging
                        .get()
                        .ok_or(STAGING_DENIED)?
                        .ledger
                        .lock()
                        .map_err(|_| STAGING_DENIED)?
                        .bootstrap(seal, &mut bootstrap)?;
                    if let (
                        INITIAL_GENERATION,
                        Some(phase @ ("workflow" | "before" | "prepared" | "after")),
                    ) = (generation, grant.phase.as_deref())
                    {
                        bootstrap["stagingSmoke"] = json!(phase);
                    }
                } else {
                    let (key, proof) = if grant.workbench {
                        ("fixtureGitWorkbench", "gitWorkbenchSmoke")
                    } else {
                        ("fixtureDiff", "diffSmoke")
                    };
                    bootstrap[key] = json!(grant.digest);
                    if generation == INITIAL_GENERATION && grant.phase.is_some() {
                        bootstrap[proof] = json!(true);
                    }
                }
            }
            if self.chat_enabled() {
                bootstrap["fixtureChat"] = json!(true);
                if self.streaming() {
                    bootstrap["chatStream"] = json!(true);
                    if self.fork_streaming() {
                        bootstrap["chatForkStream"] = json!(true);
                        if self.stream_phase().is_some() {
                            bootstrap["chatForkProof"] = json!(true);
                        }
                    }
                    if self.resuming() {
                        bootstrap["chatResume"] = json!(true);
                    }
                    if let (INITIAL_GENERATION, Some(phase)) = (generation, self.stream_phase()) {
                        bootstrap["chatStreamSmoke"] =
                            json!(phase.strip_prefix("delivery-").unwrap_or(phase))
                    }
                }
                if self.chat_edit_enabled() {
                    bootstrap["fixtureChatEdit"] = json!(true);
                    if self.chat_actions_enabled() {
                        bootstrap["fixtureChatActions"] = json!(true);
                    }
                    if let (INITIAL_GENERATION, Some(phase)) = (generation, self.edit_phase()) {
                        let key = if self.chat_actions_enabled() {
                            "chatActionsSmoke"
                        } else {
                            "chatEditSmoke"
                        };
                        bootstrap[key] = json!(phase);
                    }
                }
            }
            if self.knowledge_authorized("main") {
                bootstrap["fixtureKnowledge"] = json!(true);
                if let Some(pins) = self.knowledge_rejection_pins.get() {
                    bootstrap["fixtureKnowledgeRejection"] = json!(true);
                    bootstrap["knowledgeRejectionPins"] = pins.clone();
                    if self.knowledge_approval_authorized("main") {
                        bootstrap["fixtureKnowledgeApproval"] = json!(true);
                    }
                }
            }
            if self.fixture_runs_authorized("main") {
                bootstrap["fixtureRuns"] = json!(true);
            }
            bootstrap
        };
        let bootstrap = serde_json::to_vec(&bootstrap_value)
            .map_err(|_| "development shell bootstrap failed".to_owned())?;
        let length = u32::try_from(bootstrap.len())
            .map_err(|_| "development shell bootstrap failed".to_owned())?;
        stdin
            .write_all(&length.to_be_bytes())
            .and_then(|_| stdin.write_all(&bootstrap))
            .map_err(|_| "development shell bootstrap failed".to_owned())?;
        let mut decoder = Decoder::new(key, generation);
        let ready = read_startup_frame(&mut stdout, &mut decoder, STARTUP_TIMEOUT)?;
        if ready.kind != "ready" || ready.payload["exclusiveOwnership"].as_bool() != Some(true) {
            return Err("development shell readiness failed".to_owned());
        }
        if self.control.shutting_down.load(Ordering::Acquire) {
            return Err("development shell shutting down".to_owned());
        }
        let mut state = self
            .state
            .lock()
            .map_err(|_| "development shell unavailable".to_owned())?;
        if self.control.shutting_down.load(Ordering::Acquire) {
            return Err("development shell shutting down".to_owned());
        }
        let mut owned_destination = self
            .control
            .destination_root
            .lock()
            .map_err(|_| "development shell unavailable".to_owned())?;
        let (child, destination) = startup.commit()?;
        let process = Arc::new(ProcessHandle {
            child: Mutex::new(child),
            sender: AuthenticatedWriter::new(stdin, key, generation),
            process_group,
            alive: AtomicBool::new(true),
        });
        state.destination_root = Some(destination.clone());
        state.process = Some(Arc::clone(&process));
        *owned_destination = Some(destination);
        drop(owned_destination);
        drop(state);
        self.spawn_reader(Arc::clone(&process), stdout, decoder, synthetic);
        Ok(process)
    }

    fn spawn_reader(
        &self,
        process: Arc<ProcessHandle>,
        mut stdout: ChildStdout,
        mut decoder: Decoder,
        synthetic: bool,
    ) {
        let pending = Arc::clone(&self.pending);
        let streams = Arc::clone(&self.streams);
        let event_feeds = Arc::clone(&self.event_feeds);
        let renderer_activity = Arc::clone(&self.renderer_activity);
        let repository = Arc::clone(&self.repository);
        let review_mode = self.review_enabled();
        let workspace_reviews = self
            .workspace_review_enabled()
            .then(|| Arc::clone(&self.workspace_reviews));
        let staging = self
            .staging
            .get()
            .map(|session| Arc::clone(&session.ledger));
        let ordinary = self.workspace_review.get().cloned();
        let chat_mode = self.chat_enabled();
        let streaming = self.streaming();
        let agent_sign_in = self.agent_sign_in_enabled();
        let rejection_enabled = self.knowledge_rejection_authorized("main");
        let control = Arc::clone(&self.control);
        thread::spawn(move || {
            let publishing = || {
                process.alive.load(Ordering::Acquire)
                    && !control.shutting_down.load(Ordering::Acquire)
                    && control.process_group.load(Ordering::Acquire) == process.process_group as i32
            };
            while process.alive.load(Ordering::Acquire) {
                let (frame, wire_bytes) = match read_frame(&mut stdout, &mut decoder) {
                    Ok(frame) => frame,
                    Err(_) => break,
                };
                if !process.alive.load(Ordering::Acquire) {
                    break;
                }
                if frame.kind == "staging_scratch" {
                    // Progress is not a response. Leave the pending receiver
                    // installed until its one terminal frame or disconnect.
                    let Some(ledger) = staging.as_ref() else {
                        break;
                    };
                    let Ok(mut ledger) = ledger.lock() else {
                        break;
                    };
                    let Ok(requests) = pending.lock() else {
                        break;
                    };
                    if !requests.contains_key(&frame.request_id)
                        || ledger
                            .record_scratch(frame.generation, &frame.request_id, &frame.payload)
                            .is_err()
                    {
                        break;
                    }
                    continue;
                }
                if matches!(frame.kind.as_str(), "response" | "error" | "shutdown_ack") {
                    let sender = pending
                        .lock()
                        .ok()
                        .and_then(|mut pending| pending.remove(&frame.request_id));
                    if let Some(sender) = sender {
                        if let Some(op) = sender
                            .lifecycle
                            .as_ref()
                            .filter(|_| frame.kind == "response")
                        {
                            let Ok(feeds) = event_feeds.lock() else {
                                break;
                            };
                            let main = feeds.get("main").filter(|_| publishing());
                            if !op.response(&frame.payload, main, &renderer_activity) {
                                break;
                            }
                        }
                        sender.deliver(frame, wire_bytes);
                        continue;
                    }
                }
                if frame.kind == "stream_chunk" {
                    let mut credit: Option<(String, String)> = None;
                    let mut valid = true;
                    if let Ok(mut targets) = streams.lock() {
                        if let Some(target) = targets.get_mut(&frame.request_id) {
                            if target.generation != process.sender.generation {
                                continue;
                            }
                            // Serialize delivery with feed replacement. A retired
                            // document never receives a queued fragment.
                            let _feed;
                            valid = if let StreamKind::Chat(j) = &mut target.kind {
                                let checkout = ordinary.as_ref().is_none_or(|g| g.valid());
                                _feed = match event_feeds.lock() {
                                    Ok(guard) => guard,
                                    Err(_) => break,
                                };
                                if !publishing()
                                    || !_feed.get("main").is_some_and(|t| t.registration == j.feed)
                                {
                                    continue;
                                }
                                let Ok(mut reviews) =
                                    workspace_reviews.as_ref().map(|r| r.lock()).transpose()
                                else {
                                    break;
                                };
                                if reviews.as_mut().is_some_and(|ledger| {
                                    !ledger.chat_delivery_allowed(
                                        (j.feed, process.sender.generation),
                                        &frame.request_id,
                                        checkout,
                                    )
                                }) {
                                    drop(reviews);
                                    let _ = target.channel.send(chat_failure());
                                    targets.remove(&frame.request_id);
                                    let _ = process.send(
                                        &frame.request_id,
                                        "stream_cancel",
                                        json!({"owner":"main"}),
                                    );
                                    continue;
                                }
                                let ordered = j.step(&frame.payload)
                                    && reviews.as_mut().is_none_or(|r| {
                                        (!r.chat.ordinary_running()
                                            || r.chat_status
                                                .as_ref()
                                                .is_some_and(|owner| owner.expected.is_none()))
                                            && r.chat.observe_bound(
                                                &frame.request_id,
                                                &j.context,
                                                &frame.payload,
                                            )
                                    });
                                drop(reviews);
                                if ordered {
                                    let counter = if j.terminal {
                                        &renderer_activity.chat_terminals
                                    } else if frame.payload["kind"] == "started" {
                                        &renderer_activity.chat_starts
                                    } else {
                                        &renderer_activity.chat_deltas
                                    };
                                    counter.fetch_add(1, Ordering::AcqRel);
                                }
                                ordered
                            } else if let Some(op) = &mut target.lifecycle {
                                _feed = match event_feeds.lock() {
                                    Ok(guard) => guard,
                                    Err(_) => break,
                                };
                                if !publishing()
                                    || !_feed.get("main").is_some_and(|t| t.registration == op.feed)
                                {
                                    continue;
                                }
                                op.chunk(&target.kind, &frame.payload, &renderer_activity)
                            } else {
                                valid_stream_chunk(&target.kind, &frame.payload)
                            };
                            if valid {
                                if let StreamKind::FixtureRun { label, stage } = &mut target.kind {
                                    *stage =
                                        fixture_runs::valid_chunk(label, *stage, &frame.payload)
                                            .unwrap_or(*stage);
                                }
                                if let StreamKind::AgentLogin { finished, .. } = &mut target.kind {
                                    *finished = true;
                                }
                                if target.owner == "main"
                                    && matches!(target.kind, StreamKind::WorkspaceCreate)
                                    && frame.payload["kind"].as_str() == Some("created")
                                {
                                    renderer_activity
                                        .lifecycle_created
                                        .store(true, Ordering::Release);
                                }
                                if let StreamKind::Pty { pty_id } = &mut target.kind {
                                    if frame.payload["kind"].as_str() == Some("started") {
                                        *pty_id =
                                            frame.payload["ptyId"].as_str().map(str::to_owned);
                                        if target.owner == "main" {
                                            renderer_activity
                                                .terminal_started
                                                .store(true, Ordering::Release);
                                        }
                                    }
                                    if let Some(pty_id) = pty_id.clone() {
                                        credit = Some((target.owner.clone(), pty_id));
                                    }
                                }
                                if target
                                    .channel
                                    .send(json!({"t":"chunk","chunk":frame.payload}))
                                    .is_err()
                                    && matches!(target.kind, StreamKind::Chat(_))
                                {
                                    targets.remove(&frame.request_id);
                                    let _ = process.send(
                                        &frame.request_id,
                                        "stream_cancel",
                                        json!({"owner":"main"}),
                                    );
                                }
                            }
                        }
                    }
                    if !valid {
                        break;
                    }
                    if let Some((owner, pty_id)) = credit {
                        let _ = process.send(
                            &frame.request_id,
                            "stream_credit",
                            json!({"owner":owner,"ptyId":pty_id,"count":1}),
                        );
                    }
                } else if frame.kind == "event" {
                    if review_mode {
                        break;
                    }
                    if frame.payload.get("ordinaryCommit").is_some() {
                        let Some(reviews) = workspace_reviews.as_ref().filter(|_| synthetic) else {
                            break;
                        };
                        let Some(grant) = ordinary.as_ref() else {
                            break;
                        };
                        let checkout = grant.valid();
                        if !checkout && !grant.marker_valid() {
                            break;
                        }
                        let Ok(feeds) = event_feeds.lock() else { break };
                        let Some(main) = feeds.get("main").filter(|_| publishing()) else {
                            continue;
                        };
                        let scope = (main.registration, process.sender.generation);
                        let Ok(mut ledger) = reviews.lock() else {
                            break;
                        };
                        // A cancellation may have removed the reply channel.
                        // Only a retired document or request can lose ownership.
                        if ledger.chat_status.as_ref().is_some_and(|o| {
                            o.scope == scope && o.requests.contains(&frame.request_id)
                        }) && !ledger.receive_chat_commit(
                            scope,
                            &frame.request_id,
                            &frame.payload,
                            checkout,
                        ) {
                            break;
                        }
                        continue;
                    }
                    // An authenticated project event is correlated with one
                    // live operation. Never forward private owners to the UI.
                    if frame.payload.get("operation").is_some() {
                        if ordinary.is_none()
                            || !synthetic
                            || frame.request_id != "events"
                            || exact_object(
                                &frame.payload,
                                &["event", "payload", "operation", "owner"],
                            )
                            .is_none()
                        {
                            break;
                        }
                        let Some(operation) = frame.payload["operation"].as_str() else {
                            break;
                        };
                        let deliver = |op: &mut project_folder::Operation| {
                            let Ok(feeds) = event_feeds.lock() else {
                                return false;
                            };
                            let main = feeds.get("main").filter(|_| publishing());
                            op.deliver(&frame.payload, main, &renderer_activity)
                        };
                        // Cancellation or timeout may retire the operation
                        // between the database commit and this delivery.
                        if operation.starts_with("request-") {
                            let Ok(mut pending) = pending.lock() else {
                                break;
                            };
                            let Some(request) = pending.get_mut(operation) else {
                                continue;
                            };
                            if !request.lifecycle.as_mut().is_some_and(deliver) {
                                break;
                            }
                        } else {
                            let Ok(mut targets) = streams.lock() else {
                                break;
                            };
                            let Some(target) = targets.get_mut(operation) else {
                                continue;
                            };
                            if target.generation != frame.generation
                                || !target.lifecycle.as_mut().is_some_and(deliver)
                            {
                                break;
                            }
                        }
                        continue;
                    }
                    let Some((event, payload)) =
                        validated_dev_shell_event(&frame.payload).filter(|(event, _)| {
                            synthetic && (!agent_sign_in || *event == "settings:changed")
                        })
                    else {
                        break;
                    };
                    // Ordinary lifecycle events continue to use "events". Chat
                    // status is correlated with the stream or history read
                    // that committed the change, including after cancellation.
                    if let Some(reviews) = workspace_reviews
                        .as_ref()
                        .filter(|_| frame.request_id != "events")
                    {
                        if event != "workspace:status"
                            || payload["workspaceId"] != chat::PRIMARY
                            || !chat_stream::status(payload)
                        {
                            break;
                        }
                        let Some(grant) = ordinary.as_ref() else {
                            break;
                        };
                        let checkout = grant.valid();
                        if !checkout && !grant.marker_valid() {
                            break;
                        }
                        let Ok(feeds) = event_feeds.lock() else { break };
                        let Some(main) = feeds.get("main").filter(|_| publishing()) else {
                            continue;
                        };
                        let scope = (main.registration, process.sender.generation);
                        let current = reviews.lock().is_ok_and(|mut ledger| {
                            ledger.receive_chat_status(
                                scope,
                                &frame.request_id,
                                &payload["status"],
                                checkout,
                            )
                        });
                        if current {
                            let _ = main
                                .channel
                                .send(json!({"t":"event","event":event,"payload":payload}));
                        }
                        continue;
                    }
                    if chat_mode {
                        if frame.request_id != "events"
                            || event != "workspace:status"
                            || (if streaming {
                                !chat_stream::status(payload)
                            } else {
                                *payload != json!({"workspaceId":chat::PRIMARY,"status":"idle"})
                            })
                            || control.process_group.load(Ordering::Acquire)
                                != process.process_group as i32
                        {
                            break;
                        }
                        // Drain the final status before shutdown_ack without publishing to a closing page.
                        if control.shutting_down.load(Ordering::Acquire) {
                            if streaming {
                                continue;
                            }
                            break;
                        }
                        renderer_activity.chat_views.fetch_add(1, Ordering::AcqRel);
                    }
                    if (event == "workspace:archived" && payload["workspaceId"] == diff::WORKSPACE)
                        || (matches!(event, "workspace:updated" | "workspace:created")
                            && payload["workspace"]["id"] == diff::WORKSPACE)
                    {
                        if let Some(ledger) = &workspace_reviews {
                            let Ok(mut l) = ledger.lock() else { break };
                            l.retire_checkout(|s| s.1 == process.sender.generation);
                        }
                    }
                    if event == "knowledge:changed" {
                        if !rejection_enabled || frame.request_id != "events" {
                            break;
                        }
                        if let Ok(feeds) = event_feeds.lock() {
                            if !process.alive.load(Ordering::Acquire)
                                || control.shutting_down.load(Ordering::Acquire)
                                || control.process_group.load(Ordering::Acquire)
                                    != process.process_group as i32
                            {
                                break;
                            }
                            renderer_activity
                                .rejection_event_count
                                .fetch_add(1, Ordering::AcqRel);
                            if let Some(target) = feeds.get("main") {
                                let _ = target
                                    .channel
                                    .send(json!({"t":"event","event":event,"payload":payload}));
                            }
                        }
                        continue;
                    }
                    if event == "settings:changed" {
                        renderer_activity
                            .settings_event_count
                            .fetch_add(1, Ordering::AcqRel);
                    }
                    if let Ok(targets) = event_feeds.lock() {
                        for (owner, target) in targets.iter() {
                            if event == "settings:changed" && owner != "main" {
                                continue;
                            }
                            let _ = target.channel.send(json!({
                                "t":"event",
                                "event":event,
                                "payload":payload,
                            }));
                        }
                    }
                } else if matches!(frame.kind.as_str(), "stream_end" | "error") {
                    // Admission may have failed before the first write. Do not
                    // leave an unused status owner behind after stream closure.
                    if let Some(reviews) = &workspace_reviews {
                        let Ok(mut ledger) = reviews.lock() else {
                            break;
                        };
                        if ledger.chat_status.as_ref().is_some_and(|owner| {
                            owner.scope.1 == process.sender.generation
                                && owner.requests.contains(&frame.request_id)
                                && (owner
                                    .expected
                                    .as_ref()
                                    .is_some_and(|(id, _)| id == &frame.request_id)
                                    || !ledger.chat.can_release(owner.scope, &frame.request_id))
                        }) {
                            break;
                        }
                        ledger
                            .chat
                            .release(process.sender.generation, &frame.request_id);
                        if let Some(owner) = ledger
                            .chat_status
                            .as_mut()
                            .filter(|o| o.scope.1 == process.sender.generation)
                        {
                            owner.requests.retain(|r| r != &frame.request_id);
                            if owner.requests.is_empty() {
                                ledger.chat_status = None;
                            }
                        }
                    }
                    let target = streams.lock().ok().and_then(|mut streams| {
                        if streams.get(&frame.request_id)?.generation != process.sender.generation {
                            return None;
                        }
                        streams.remove(&frame.request_id)
                    });
                    if let Some(target) = target {
                        if frame.kind == "stream_end"
                            && target.owner == "main"
                            && matches!(&target.kind, StreamKind::WorkspaceArchive)
                        {
                            renderer_activity
                                .lifecycle_archived
                                .store(true, Ordering::Release);
                        }
                        let _feed;
                        let message = if let Some(op) = &target.lifecycle {
                            _feed = match event_feeds.lock() {
                                Ok(guard) => guard,
                                Err(_) => break,
                            };
                            if !publishing()
                                || !_feed.get("main").is_some_and(|t| t.registration == op.feed)
                            {
                                continue;
                            }
                            if frame.kind == "stream_end"
                                && op.complete()
                                && frame.payload == json!({})
                            {
                                json!({"t":"end"})
                            } else if frame.kind == "error" {
                                json!({"t":"error","error":frame.payload})
                            } else {
                                json!({"t":"error","error":{"__appError":true,"code":"conflict","message":"workspace stream incomplete"}})
                            }
                        } else if let StreamKind::Chat(j) = &target.kind {
                            let checkout = ordinary.as_ref().is_none_or(|g| g.valid());
                            _feed = match event_feeds.lock() {
                                Ok(guard) => guard,
                                Err(_) => break,
                            };
                            if !publishing()
                                || !_feed.get("main").is_some_and(|t| t.registration == j.feed)
                            {
                                continue;
                            }
                            if checkout
                                && frame.kind == "stream_end"
                                && j.terminal
                                && frame.payload == json!({})
                            {
                                renderer_activity.chat_ends.fetch_add(1, Ordering::AcqRel);
                                json!({"t":"end"})
                            } else {
                                chat_failure()
                            }
                        } else if let StreamKind::AgentLogin { finished, .. } = target.kind {
                            if frame.kind == "stream_end"
                                && finished
                                && exact_object(&frame.payload, &[]).is_some()
                            {
                                json!({"t":"end"})
                            } else {
                                json!({"t":"error","error":{"__appError":true,"code":"conflict","message":"disposable agent sign-in did not complete"}})
                            }
                        } else if frame.kind == "stream_end"
                            && matches!(target.kind, StreamKind::FixtureRun { stage, .. } if stage != 3 || !frame.payload.as_object().is_some_and(|object| object.is_empty()))
                        {
                            json!({"t":"error","error":{"__appError":true,"code":"conflict","message":"disposable action did not complete"}})
                        } else if frame.kind == "stream_end" {
                            json!({"t":"end"})
                        } else {
                            json!({"t":"error","error":frame.payload})
                        };
                        let _ = target.channel.send(message);
                    }
                }
            }
            // Serialize loss of this authenticated transport with publication.
            let feeds =
                (staging.is_some() || workspace_reviews.is_some()).then(|| event_feeds.lock().ok());
            process.alive.store(false, Ordering::Release);
            if let Some(ledger) = &workspace_reviews {
                if let Ok(mut l) = ledger.lock() {
                    // Only revoke the matching private lease on its original
                    // feed. No settings event, snapshot or new subscription.
                    let feed = feeds
                        .as_ref()
                        .and_then(|g| g.as_ref())
                        .and_then(|g| g.get("main"));
                    let revoke = feed.and_then(|f| {
                        l.environment
                            .lease_for((f.registration, process.sender.generation))
                            .map(str::to_owned)
                    });
                    let integrations = feed.and_then(|f| {
                        l.integrations
                            .lease_for((f.registration, process.sender.generation))
                            .map(str::to_owned)
                    });
                    let combined = feed.and_then(|f| {
                        l.combined
                            .publication((f.registration, process.sender.generation))
                    });
                    l.retire(|s| s.1 == process.sender.generation);
                    drop(l);
                    if let (Some(f), Some(list)) = (feed, combined) {
                        let _ = f.channel.send(json!({"retiredCombinedList":list}));
                    }
                    if let (Some(f), Some(token)) = (feed, revoke) {
                        let _ = f.channel.send(json!({"retiredEnvironmentLease":token}));
                    }
                    if let (Some(f), Some(token)) = (feed, integrations) {
                        let _ = f.channel.send(json!({"retiredIntegrationsLease":token}));
                    }
                }
            }
            drop(feeds);
            if let Ok(mut pending) = pending.lock() {
                if streaming || review_mode || workspace_reviews.is_some() {
                    let prefix = format!("request-{}-", process.sender.generation);
                    pending.retain(|k, _| !k.starts_with(&prefix));
                } else {
                    pending.clear();
                }
            }
            if process.sender.generation == INITIAL_GENERATION {
                if let Ok(mut repository) = repository.lock() {
                    repository.take();
                }
            }
            if let Ok(mut targets) = streams.lock() {
                targets.retain(|_, target| {
                    if target.generation != process.sender.generation {
                        return true;
                    }
                    let _feed;
                    let registration = if let StreamKind::Chat(job) = &target.kind {
                        Some(job.feed)
                    } else {
                        target.lifecycle.as_ref().map(|op| op.feed)
                    };
                    if let Some(feed) = registration {
                        _feed = match event_feeds.lock() {
                            Ok(guard) => guard,
                            Err(_) => return false,
                        };
                        if control.shutting_down.load(Ordering::Acquire)
                            || !_feed.get("main").is_some_and(|f| f.registration == feed)
                        {
                            return false;
                        }
                    }
                    let message = target.kind.failure_message();
                    let _ = target.channel.send(json!({
                        "t":"error",
                        "error":{"__appError":true,"code":"internal","message":message}
                    }));
                    false
                });
            }
        });
    }

    fn mark_failed(&self, process: &Arc<ProcessHandle>) {
        let ledger = self
            .workspace_review_enabled()
            .then(|| self.workspace_reviews.lock().ok())
            .flatten();
        process.alive.store(false, Ordering::Release);
        if let Some(mut ledger) = ledger {
            // The dead generation can no longer publish. Leave its private
            // Settings leases and Combined publication for the reader to
            // revoke exactly once on EOF.
            // Request failure can run while this thread owns the feed lock.
            ledger.retire_checkout(|s| s.1 == process.sender.generation);
        }
        if process.sender.generation == INITIAL_GENERATION {
            self.revoke_repository_grant();
        }
        unsafe {
            libc::kill(-(process.process_group as i32), libc::SIGKILL);
        }
    }

    fn fail_all(&self) {
        if let Ok(mut pending) = self.pending.lock() {
            pending.clear();
        }
        if let Ok(mut streams) = self.streams.lock() {
            for (_, stream) in streams.drain() {
                let message = stream.kind.failure_message();
                let _ = stream.channel.send(json!({
                    "t":"error",
                    "error":{"__appError":true,"code":"internal","message":message}
                }));
            }
        }
        if let Ok(mut feeds) = self.event_feeds.lock() {
            feeds.clear();
        }
    }

    fn cleanup_destination(&self) {
        if let Ok(mut state) = self.state.lock() {
            self.cleanup_destination_locked(&mut state);
        }
    }

    fn cleanup_destination_locked(&self, state: &mut RuntimeState) {
        if let Some(root) = state.destination_root.take() {
            if confined_destination(&root) {
                let _ = fs::remove_dir_all(root);
            }
        }
        if let Ok(mut root) = self.control.destination_root.lock() {
            *root = None;
        }
    }
}

impl Control {
    fn terminate_current(&self, signal: i32) -> bool {
        let group = self.process_group.load(Ordering::Acquire);
        if group <= 0 {
            return false;
        }
        unsafe { libc::kill(-group, signal) == 0 }
    }

    fn clear_process_group(&self, process_group: u32) {
        if process_group == 0 {
            return;
        }
        let _ = self.process_group.compare_exchange(
            process_group as i32,
            0,
            Ordering::AcqRel,
            Ordering::Acquire,
        );
    }
}

struct FixturePaths {
    root: PathBuf,
    source_profile: PathBuf,
    runtime_profile: PathBuf,
    repository: PathBuf,
    managed_worktrees: PathBuf,
    initial_worktree: Option<PathBuf>,
    lifecycle_journal: PathBuf,
    control: PathBuf,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct ProfileOwnerMarker {
    version: u32,
    generation: u32,
    owner_token: Option<String>,
}

fn exact_object<'a>(value: &'a Value, keys: &[&str]) -> Option<&'a serde_json::Map<String, Value>> {
    let object = value.as_object()?;
    (object.len() == keys.len() && object.keys().all(|key| keys.contains(&key.as_str())))
        .then_some(object)
}

fn bounded_event_text(value: Option<&Value>, maximum: usize) -> bool {
    value.and_then(Value::as_str).is_some_and(|value| {
        !value.is_empty() && value.len() <= maximum && !value.chars().any(char::is_control)
    })
}

fn valid_workspace_status(value: Option<&Value>) -> bool {
    value.and_then(Value::as_str).is_some_and(|status| {
        matches!(
            status,
            "idle" | "working" | "needs_attention" | "running" | "archived"
        )
    })
}

fn valid_workspace_sentinel(value: Option<&Value>) -> bool {
    value.and_then(Value::as_str).is_some_and(|value| {
        value
            .strip_prefix(WORKSPACE_SENTINEL_PREFIX)
            .is_some_and(|id| {
                !id.is_empty() && id.len() <= 128 && !id.chars().any(char::is_control)
            })
    })
}

fn valid_projected_worktree_path(object: &serde_json::Map<String, Value>) -> bool {
    let Some(id) = object.get("id").and_then(Value::as_str) else {
        return false;
    };
    let Some(path) = object.get("worktreePath") else {
        return false;
    };
    (path.is_null() && object.get("status").and_then(Value::as_str) == Some("archived"))
        || valid_bound_workspace_sentinel(path, id)
}

fn valid_bound_workspace_sentinel(value: &Value, id: &str) -> bool {
    valid_workspace_sentinel(Some(value))
        && value
            .as_str()
            .and_then(|path| path.strip_prefix(WORKSPACE_SENTINEL_PREFIX))
            == Some(id)
}

pub(crate) fn valid_workspace_response(route: &str, selector: Option<&str>, value: &Value) -> bool {
    let valid_path = |row: &Value| {
        row["location"] != "project" && row.as_object().is_some_and(valid_projected_worktree_path)
    };
    match route {
        "workspace:get" => {
            value.is_null() || (valid_path(value) && value["id"].as_str() == selector)
        }
        "workspace:list" => value.as_array().is_some_and(|rows| {
            rows.iter()
                .all(|row| valid_path(row) && row["projectId"].as_str() == selector)
        }),
        "workspace:restore" | "workspace:update" => {
            valid_workspace(value) && value["id"].as_str() == selector
        }
        _ => true,
    }
}

fn valid_workspace(value: &Value) -> bool {
    valid_workspace_fields(value) && value.get("location").is_none_or(|v| v == "worktree")
}

fn valid_workspace_fields(value: &Value) -> bool {
    const REQUIRED: [&str; 14] = [
        "id",
        "projectId",
        "name",
        "branch",
        "baseBranch",
        "worktreePath",
        "status",
        "sourceKind",
        "sourceRef",
        "harness",
        "port",
        "createdAt",
        "archivedAt",
        "prNumber",
    ];
    const ALLOWED: [&str; 18] = [
        "id",
        "projectId",
        "name",
        "branch",
        "baseBranch",
        "worktreePath",
        "status",
        "sourceKind",
        "sourceRef",
        "harness",
        "port",
        "createdAt",
        "archivedAt",
        "prNumber",
        "location",
        "isUnread",
        "isPinned",
        "jiraIssue",
    ];
    let Some(object) = value.as_object() else {
        return false;
    };
    if !REQUIRED.iter().all(|key| object.contains_key(*key))
        || object.keys().any(|key| !ALLOWED.contains(&key.as_str()))
    {
        return false;
    }
    bounded_event_text(object.get("id"), 128)
        && object.get("projectId").and_then(Value::as_str) == Some("dev-project")
        && bounded_event_text(object.get("name"), 128)
        && bounded_event_text(object.get("branch"), MAX_BRANCH_BYTES)
        && bounded_event_text(object.get("baseBranch"), MAX_BRANCH_BYTES)
        && valid_projected_worktree_path(object)
        && valid_workspace_status(object.get("status"))
        && object
            .get("sourceKind")
            .is_some_and(|value| value.is_null() || value.as_str() == Some("branch"))
        && object.get("sourceRef").is_some_and(|value| {
            value.is_null() || bounded_event_text(Some(value), MAX_BRANCH_BYTES)
        })
        && object
            .get("harness")
            .and_then(Value::as_str)
            .is_some_and(|harness| matches!(harness, "claude_code" | "codex" | "cursor"))
        && object.get("port").is_some_and(|value| {
            value.is_null()
                || value
                    .as_u64()
                    .is_some_and(|port| (1..=65_535).contains(&port))
        })
        && object.get("createdAt").and_then(Value::as_u64).is_some()
        && object
            .get("archivedAt")
            .is_some_and(|value| value.is_null() || value.as_u64().is_some())
        && object
            .get("prNumber")
            .is_some_and(|value| value.is_null() || value.as_u64().is_some_and(|number| number > 0))
        && object.get("isUnread").is_none_or(Value::is_boolean)
        && object.get("isPinned").is_none_or(Value::is_boolean)
        && object.get("jiraIssue").is_none_or(Value::is_null)
}

fn valid_stream_chunk(kind: &StreamKind, payload: &Value) -> bool {
    match kind {
        // PTY frames retain the already-proven Phase 06 protocol; lifecycle additions do not
        // broaden or reinterpret that stream.
        StreamKind::Chat(_) => false,
        StreamKind::Pty { .. } => true,
        StreamKind::FixtureRun { label, stage } => {
            fixture_runs::valid_chunk(label, *stage, payload).is_some()
        }
        StreamKind::AgentLogin { provider, finished } => {
            !*finished && agent_sign_in::valid_finished(*provider, payload)
        }
        StreamKind::WorkspaceCreate => {
            if let Some(object) = exact_object(payload, &["kind", "phase"])
                .or_else(|| exact_object(payload, &["kind", "phase", "message"]))
            {
                object.get("kind").and_then(Value::as_str) == Some("phase")
                    && object
                        .get("phase")
                        .and_then(Value::as_str)
                        .is_some_and(|phase| matches!(phase, "fetching" | "worktree" | "port"))
                    && object
                        .get("message")
                        .is_none_or(|value| bounded_event_text(Some(value), 512))
            } else {
                exact_object(payload, &["kind", "workspace"]).is_some_and(|object| {
                    object.get("kind").and_then(Value::as_str) == Some("created")
                        && object.get("workspace").is_some_and(valid_workspace)
                })
            }
        }
        StreamKind::WorkspaceArchive => exact_object(payload, &["kind", "phase", "message"])
            .is_some_and(|object| {
                object.get("kind").and_then(Value::as_str) == Some("phase")
                    && object
                        .get("phase")
                        .and_then(Value::as_str)
                        .is_some_and(|phase| matches!(phase, "stopping" | "worktree" | "complete"))
                    && bounded_event_text(object.get("message"), 512)
            }),
    }
}

fn chat_failure() -> Value {
    json!({"t":"error","error":{"__appError":true,"code":"conflict","message":"Offline reply unavailable"}})
}

fn validated_dev_shell_event(value: &Value) -> Option<(&str, &Value)> {
    let outer = exact_object(value, &["event", "payload"])?;
    let event = outer.get("event")?.as_str()?;
    let payload = outer.get("payload")?;
    let valid = match event {
        "workspace:status" => {
            exact_object(payload, &["workspaceId", "status"]).is_some_and(|object| {
                bounded_event_text(object.get("workspaceId"), 128)
                    && valid_workspace_status(object.get("status"))
            })
        }
        "workspace:created" | "workspace:updated" => exact_object(payload, &["workspace"])
            .and_then(|object| object.get("workspace"))
            .is_some_and(valid_workspace),
        "workspace:archived" => exact_object(payload, &["workspaceId"])
            .or_else(|| exact_object(payload, &["workspaceId", "worktreePath"]))
            .is_some_and(|object| {
                bounded_event_text(object.get("workspaceId"), 128)
                    && object.get("worktreePath").is_none_or(|value| {
                        value.is_null()
                            || object["workspaceId"]
                                .as_str()
                                .is_some_and(|id| valid_bound_workspace_sentinel(value, id))
                    })
            }),
        "settings:changed" => exact_object(payload, &[]).is_some(),
        "knowledge:changed" => payload == &json!({"projectId":"dev-project"}),
        _ => false,
    };
    valid.then_some((event, payload))
}

fn bounded_fixture_text(value: &str, maximum: usize) -> bool {
    !value.is_empty() && value.len() <= maximum && !value.chars().any(char::is_control)
}

fn valid_owner(value: &str) -> bool {
    bounded_fixture_text(value, 39)
        && !value.starts_with('-')
        && !value.ends_with('-')
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

fn valid_repo_name(value: &str) -> bool {
    bounded_fixture_text(value, 100)
        && value != "."
        && value != ".."
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

fn valid_branch(value: &str) -> bool {
    bounded_fixture_text(value, MAX_BRANCH_BYTES)
        && !value.starts_with('/')
        && !value.ends_with('/')
        && !value.ends_with('.')
        && !value.contains("..")
        && !value.contains("@{")
        && !value.contains("//")
        && !value
            .bytes()
            .any(|byte| matches!(byte, b' ' | b'~' | b'^' | b':' | b'?' | b'*' | b'[' | b'\\'))
}

fn validated_absolute_path(value: &str, executable: bool) -> Option<String> {
    if !bounded_fixture_text(value, MAX_PATH_BYTES) {
        return None;
    }
    let path = PathBuf::from(value);
    if !path.is_absolute() {
        return None;
    }
    if !executable {
        return Some(value.to_owned());
    }
    let canonical = path.canonicalize().ok()?;
    if !canonical.is_file() {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if canonical.metadata().ok()?.permissions().mode() & 0o111 == 0 {
            return None;
        }
    }
    canonical.to_str().map(str::to_owned)
}

fn github_fixture() -> Result<Option<GithubFixture>, String> {
    let Some(encoded) = std::env::var_os(GITHUB_FIXTURE_ENV) else {
        return Ok(None);
    };
    let encoded = encoded
        .to_str()
        .filter(|value| !value.is_empty() && value.len() <= MAX_FIXTURE_BYTES * 2)
        .ok_or_else(|| "development shell GitHub fixture rejected".to_owned())?;
    parse_github_fixture(encoded).map(Some)
}

fn parse_github_fixture(encoded: &str) -> Result<GithubFixture, String> {
    let bytes = URL_SAFE_NO_PAD
        .decode(encoded)
        .map_err(|_| "development shell GitHub fixture rejected".to_owned())?;
    if bytes.is_empty() || bytes.len() > MAX_FIXTURE_BYTES {
        return Err("development shell GitHub fixture rejected".to_owned());
    }
    let mut fixture: GithubFixture = serde_json::from_slice(&bytes)
        .map_err(|_| "development shell GitHub fixture rejected".to_owned())?;
    if !valid_owner(&fixture.owner)
        || !valid_repo_name(&fixture.name)
        || fixture.pr_number == 0
        || fixture.pr_number > i64::MAX as u64
        || !valid_branch(&fixture.branch)
    {
        return Err("development shell GitHub fixture rejected".to_owned());
    }
    fixture.gh_executable = validated_absolute_path(&fixture.gh_executable, true)
        .ok_or_else(|| "development shell GitHub fixture rejected".to_owned())?;
    for path in [
        &fixture.auth_config.home,
        &fixture.auth_config.gh_config_dir,
        &fixture.auth_config.xdg_config_home,
    ] {
        if path
            .as_deref()
            .is_some_and(|value| validated_absolute_path(value, false).is_none())
        {
            return Err("development shell GitHub fixture rejected".to_owned());
        }
    }
    Ok(fixture)
}

pub(crate) fn is_imported_mode(mode: &str) -> bool {
    matches!(mode, IMPORTED_PROFILE_MODE | IMPORTED_REPOSITORY_MODE)
}

pub(crate) fn repository_smoke_enabled() -> bool {
    std::env::var(REPOSITORY_SMOKE_ENV).as_deref() == Ok("1")
}

pub(crate) fn validate_repository_smoke_fixture() -> Result<(), String> {
    use std::os::unix::fs::MetadataExt;

    if !repository_smoke_enabled() {
        return Ok(());
    }
    let rejected = || "repository smoke fixture rejected".to_owned();
    if std::env::var_os("HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT").is_none()
        || std::env::var_os("HARNESS_TAURI_DEV_SHELL_PID_LEDGER").is_none()
    {
        return Err(rejected());
    }
    let fixture = fixture_paths().map_err(|_| rejected())?;
    let (_, owner) = imported_profile_paths(&fixture.root)
        .map_err(|_| rejected())?
        .ok_or_else(rejected)?;
    let home = owner.ancestors().nth(3).ok_or_else(rejected)?;
    let temporary = std::env::temp_dir()
        .canonicalize()
        .map_err(|_| rejected())?;
    let has_fixture_name = home
        .file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix("harness-tauri-profile-smoke-"))
        .is_some_and(|suffix| {
            suffix.len() == 6 && suffix.bytes().all(|byte| byte.is_ascii_alphanumeric())
        });
    if owner != home.join("Library/Application Support/Harness Tauri Migration Rehearsal")
        || home.parent() != Some(temporary.as_path())
        || !has_fixture_name
        || !fs::symlink_metadata(home).is_ok_and(|metadata| {
            metadata.is_dir()
                && metadata.mode() & 0o077 == 0
                && metadata.uid() == unsafe { libc::geteuid() }
        })
    {
        return Err(rejected());
    }
    let mode = std::env::var(PROFILE_MODE_ENV).map_err(|_| rejected())?;
    match (mode.as_str(), std::env::var_os(INSPECT_REPOSITORY_ENV)) {
        (IMPORTED_PROFILE_MODE, None) => Ok(()),
        (IMPORTED_REPOSITORY_MODE, Some(checkout))
            if checkout == home.join("checkout").as_os_str() =>
        {
            Ok(())
        }
        _ => Err(rejected()),
    }
}

fn imported_profile_paths(root: &Path) -> Result<Option<(PathBuf, PathBuf)>, String> {
    let mode = std::env::var(PROFILE_MODE_ENV).unwrap_or_else(|_| "synthetic".to_owned());
    if mode == "synthetic" {
        return Ok(None);
    }
    if !is_imported_mode(&mode) {
        return Err("development shell profile mode rejected".to_owned());
    }
    let runtime = PathBuf::from(
        std::env::var_os(IMPORTED_PROFILE_ENV)
            .ok_or_else(|| "imported profile unavailable".to_owned())?,
    );
    let owner = PathBuf::from(
        std::env::var_os(IMPORTED_OWNER_ENV)
            .ok_or_else(|| "imported profile unavailable".to_owned())?,
    );
    let generations = owner.join("generations");
    if runtime.parent() != Some(generations.as_path())
        || runtime.starts_with(root)
        || owner.starts_with(root)
        || root.starts_with(&owner)
        || ![&owner, &generations, &runtime].into_iter().all(|path| {
            use std::os::unix::fs::MetadataExt;
            path.canonicalize()
                .is_ok_and(|canonical| &canonical == path)
                && fs::symlink_metadata(path).is_ok_and(|entry| {
                    entry.is_dir()
                        && entry.mode() & 0o077 == 0
                        && entry.uid() == unsafe { libc::geteuid() }
                })
        })
    {
        return Err("imported profile rejected".to_owned());
    }
    Ok(Some((runtime, owner)))
}

fn pinned_grant(root: &Path, control: &Path, marker: &str, expected: &[u8]) -> bool {
    use std::os::unix::fs::OpenOptionsExt;
    let path = control.join(marker);
    let uid = unsafe { libc::geteuid() };
    let private_dir = |path: &Path| {
        fs::symlink_metadata(path)
            .is_ok_and(|entry| entry.is_dir() && entry.mode() & 0o077 == 0 && entry.uid() == uid)
    };
    if control != root.join("control") || !private_dir(root) || !private_dir(control) {
        return false;
    }
    let Ok(file) = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    else {
        return false;
    };
    let mut bytes = Vec::new();
    file.metadata().is_ok_and(|entry| {
        entry.is_file()
            && entry.uid() == uid
            && entry.nlink() == 1
            && entry.mode() & 0o077 == 0
            && entry.len() == expected.len() as u64
    }) && file
        .take(expected.len() as u64 + 1)
        .read_to_end(&mut bytes)
        .is_ok()
        && bytes == expected
}

fn knowledge_rejection_pins(fixture: &FixturePaths, approval: bool) -> Result<Value, String> {
    let rejected = || "disposable Knowledge rejection grant rejected".to_owned();
    if !pinned_grant(
        &fixture.root,
        &fixture.control,
        ".fixture-knowledge",
        b"fixture-knowledge-v1\n",
    ) || !pinned_grant(
        &fixture.root,
        &fixture.control,
        ".fixture-knowledge-rejection",
        b"fixture-knowledge-rejection-v1\n",
    ) || (approval
        && !pinned_grant(
            &fixture.root,
            &fixture.control,
            ".fixture-knowledge-approval",
            b"fixture-knowledge-approval-v1\n",
        ))
    {
        return Err(rejected());
    }
    decision_slot_pins(&fixture.runtime_profile)
}

fn decision_slot_pins(root: &Path) -> Result<Value, String> {
    let rejected = || "disposable Knowledge storage unavailable".to_owned();
    let directory = fs::symlink_metadata(root).map_err(|_| rejected())?;
    if !directory.is_dir()
        || directory.mode() & 0o077 != 0
        || directory.uid() != unsafe { libc::geteuid() }
    {
        return Err(rejected());
    }
    // Decimal strings keep inode and device IDs exact across JSON/JavaScript.
    let pin = |m: &fs::Metadata| json!({"dev": m.dev().to_string(), "ino": m.ino().to_string()});
    let mut slots = Vec::new();
    for index in 0..2 {
        let entry = fs::symlink_metadata(root.join(format!(".knowledge-rejection-{index}")))
            .map_err(|_| rejected())?;
        if !entry.is_file()
            || entry.uid() != directory.uid()
            || entry.mode() & 0o7777 != 0o600
            || entry.nlink() != 1
            || entry.len() != 2048
        {
            return Err(rejected());
        }
        slots.push(pin(&entry));
    }
    Ok(json!({"root":pin(&directory),"slots":slots}))
}

fn fixture_paths() -> Result<FixturePaths, String> {
    let root = PathBuf::from(
        std::env::var_os(ROOT_ENV)
            .ok_or_else(|| "development shell fixture unavailable".to_owned())?,
    )
    .canonicalize()
    .map_err(|_| "development shell fixture unavailable".to_owned())?;
    let name = root
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or_default();
    if !name.starts_with(ROOT_PREFIX) {
        return Err("development shell fixture rejected".to_owned());
    }
    let canonical_child = |relative: &str| {
        root.join(relative)
            .canonicalize()
            .ok()
            .filter(|path| path.starts_with(&root))
            .ok_or_else(|| "development shell fixture rejected".to_owned())
    };
    if imported_profile_paths(&root)?.is_some() {
        let control = canonical_child("control")?;
        let lifecycle_journal = canonical_child("control/lifecycle-journal")?;
        return Ok(FixturePaths {
            root,
            source_profile: control.clone(),
            runtime_profile: control.clone(),
            repository: control.clone(),
            managed_worktrees: lifecycle_journal.clone(),
            initial_worktree: None,
            lifecycle_journal,
            control,
        });
    }
    let source_profile = canonical_child("profile-source")?;
    let runtime_profile = canonical_child("runtime-profile")?;
    let repository = canonical_child("repository")?;
    let managed_worktrees = canonical_child("managed-worktrees")?;
    let initial_worktree_path = root.join("managed-worktrees/development");
    let initial_worktree = match initial_worktree_path.canonicalize() {
        Ok(path) if path.starts_with(&root) && path.is_dir() => Some(path),
        Err(error) if error.kind() == ErrorKind::NotFound => None,
        _ => return Err("development shell fixture rejected".to_owned()),
    };
    let lifecycle_journal = canonical_child("control/lifecycle-journal")?;
    let control = canonical_child("control")?;
    if source_profile != root.join("profile-source")
        || runtime_profile != root.join("runtime-profile")
        || !fs::symlink_metadata(source_profile.join("app.db"))
            .is_ok_and(|entry| entry.is_file() && entry.nlink() == 1)
        || !repository.is_dir()
        || !managed_worktrees.is_dir()
        || !lifecycle_journal.is_dir()
        || !control.is_dir()
    {
        return Err("development shell fixture rejected".to_owned());
    }
    Ok(FixturePaths {
        root,
        source_profile,
        runtime_profile,
        repository,
        managed_worktrees,
        initial_worktree,
        lifecycle_journal,
        control,
    })
}

fn remove_workspace_path_registry(lifecycle_journal: &Path) -> Result<(), String> {
    let canonical_root = lifecycle_journal
        .canonicalize()
        .map_err(|_| "development shell lifecycle cleanup failed".to_owned())?;
    if canonical_root != lifecycle_journal || !canonical_root.is_dir() {
        return Err("development shell lifecycle cleanup failed".to_owned());
    }
    let registry = canonical_root.join(WORKSPACE_PATH_REGISTRY);
    let metadata = match fs::symlink_metadata(&registry) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err("development shell lifecycle cleanup failed".to_owned()),
    };
    if !metadata.file_type().is_file() || metadata.file_type().is_symlink() {
        return Err("development shell lifecycle cleanup failed".to_owned());
    }
    fs::remove_file(registry).map_err(|_| "development shell lifecycle cleanup failed".to_owned())
}

fn recover_profile_owner_marker(runtime_profile: &Path, generation: u64) -> Result<(), String> {
    recover_owner_marker(runtime_profile, generation, ".tauri-dev-shell-owner", None)
}

fn recover_owner_marker(
    runtime_profile: &Path,
    generation: u64,
    marker_name: &str,
    owner_token: Option<&str>,
) -> Result<(), String> {
    const MAX_MARKER_BYTES: u64 = 128;
    let marker_path = runtime_profile.join(marker_name);
    let metadata = match fs::symlink_metadata(&marker_path) {
        Ok(metadata) => metadata,
        Err(error)
            if error.kind() == ErrorKind::NotFound
                && (generation == 1 || owner_token.is_some()) =>
        {
            return Ok(())
        }
        Err(_) => return Err("development shell profile ownership rejected".to_owned()),
    };
    if generation == 1 || !metadata.file_type().is_file() || metadata.len() > MAX_MARKER_BYTES {
        return Err("development shell profile ownership rejected".to_owned());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
        if metadata.permissions().mode() & 0o777 != 0o600
            || metadata.nlink() != 1
            || metadata.uid() != unsafe { libc::geteuid() }
        {
            return Err("development shell profile ownership rejected".to_owned());
        }
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&marker_path)
            .map_err(|_| "development shell profile ownership rejected".to_owned())?;
        let opened = file
            .metadata()
            .map_err(|_| "development shell profile ownership rejected".to_owned())?;
        if opened.dev() != metadata.dev() || opened.ino() != metadata.ino() {
            return Err("development shell profile ownership rejected".to_owned());
        }
        let mut bytes = Vec::new();
        file.take(MAX_MARKER_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "development shell profile ownership rejected".to_owned())?;
        if bytes.len() as u64 > MAX_MARKER_BYTES {
            return Err("development shell profile ownership rejected".to_owned());
        }
        let marker: ProfileOwnerMarker = serde_json::from_slice(&bytes)
            .map_err(|_| "development shell profile ownership rejected".to_owned())?;
        let previous = u32::try_from(generation - 1)
            .map_err(|_| "development shell profile ownership rejected".to_owned())?;
        if marker.version != 1
            || marker.generation != previous
            || marker.owner_token.as_deref() != owner_token
        {
            return Err("development shell profile ownership rejected".to_owned());
        }
        let current = fs::symlink_metadata(&marker_path)
            .map_err(|_| "development shell profile ownership rejected".to_owned())?;
        if !current.file_type().is_file()
            || current.dev() != metadata.dev()
            || current.ino() != metadata.ino()
        {
            return Err("development shell profile ownership rejected".to_owned());
        }
        fs::remove_file(marker_path)
            .map_err(|_| "development shell profile ownership rejected".to_owned())?;
        Ok(())
    }
    #[cfg(not(unix))]
    {
        let _ = metadata;
        Err("development shell profile ownership rejected".to_owned())
    }
}

fn create_destination(root: &Path, generation: u64) -> Result<PathBuf, String> {
    let control = root
        .join("control")
        .canonicalize()
        .map_err(|_| "development shell destination unavailable".to_owned())?;
    if !control.starts_with(root) {
        return Err("development shell destination rejected".to_owned());
    }
    let mut random = [0_u8; 8];
    rand::rngs::OsRng.fill_bytes(&mut random);
    let suffix = random
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let destination = control.join(format!("runtime-{generation}-{suffix}"));
    fs::create_dir(&destination)
        .map_err(|_| "development shell destination unavailable".to_owned())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&destination, fs::Permissions::from_mode(0o700))
            .map_err(|_| "development shell destination unavailable".to_owned())?;
    }
    Ok(destination)
}

fn confined_destination(path: &Path) -> bool {
    fixture_paths()
        .ok()
        .is_some_and(|fixture| path.starts_with(fixture.root.join("control")))
}

// The policy is inherited by Git. Parameters go directly to sandbox-exec,
// never through a shell or interpolated into the policy source.
fn diff_command(
    node: &Path,
    script: &Path,
    fixture: &FixturePaths,
    staging: bool,
) -> Result<Command, String> {
    let mut command = Command::new("/usr/bin/sandbox-exec");
    command.args([
        "-p",
        if staging {
            include_str!("git_staging.sb")
        } else {
            include_str!("diff.sb")
        },
    ]);
    if staging {
        let dir = fixture.control.join(git_staging::DIRECTORY);
        for (key, slot) in [
            ("A", "a"),
            ("B", "b"),
            ("ALOCK", "a.lock"),
            ("BLOCK", "b.lock"),
        ] {
            command.arg("-D").arg(format!(
                "{key}={}",
                dir.join(slot).to_str().ok_or(STAGING_DENIED)?
            ));
        }
    }
    for (key, path) in [
        ("NODE", node),
        ("APP", script.parent().ok_or("missing sidecar directory")?),
        ("REPO", &fixture.repository),
        (
            "TREE",
            fixture
                .initial_worktree
                .as_deref()
                .ok_or("missing checkout")?,
        ),
        ("PROFILE", &fixture.runtime_profile),
        ("CONTROL", &fixture.control),
    ] {
        command.arg("-D").arg(format!(
            "{key}={}",
            path.to_str().ok_or("invalid fixture path")?
        ));
    }
    // A benign fixed source-profile sentinel is outside the permitted copy.
    // Prove the OS denies its read, a write-open and network access at every boot.
    let outside = serde_json::to_string(&fixture.source_profile.join("root-directory.json"))
        .map_err(|_| "sentinel")?;
    let inside =
        serde_json::to_string(&fixture.runtime_profile.join("app.db")).map_err(|_| "copy")?;
    let mut probe=format!(
        "import fs from 'node:fs';import net from 'node:net';for(const [path,flags] of [[{outside},'r'],[{inside},'r+']]){{try{{fs.openSync(path,flags);process.exit(1)}}catch(e){{if(e.code!=='EPERM')process.exit(1)}}}}await new Promise(resolve=>net.connect(9,'127.0.0.1').once('connect',()=>process.exit(1)).once('error',err=>err.code==='EPERM'?resolve():process.exit(1)));"
    );
    if staging {
        // Run before loading sidecar code on both generations. No checkout
        // configuration is needed to prove Git inherited the restrictions.
        let roots = serde_json::to_string(&[
            &fixture.control,
            &fixture.repository,
            fixture.initial_worktree.as_ref().ok_or(STAGING_DENIED)?,
        ])
        .map_err(|_| STAGING_DENIED)?;
        probe.push_str(&format!(
            "const [control,repo,tree]={roots};const outside={outside};"
        ));
        probe.push_str(r#"
            import {spawnSync} from 'node:child_process';
            for (const [name,flags] of [
                [control+'/.fixture-git-staging','r+'],
                [control+'/git-staging/adjacent','wx'],
                [repo+'/.git/config','r+'],
                [repo+'/.git/worktrees/development/index','r+'],
                [tree+'/partial.txt','r+']
            ]) {
                try {fs.openSync(name,flags);process.exit(1)}
                catch (e) {if(e.code!=='EPERM')process.exit(1)}
            }
            for (const args of [
                ['hash-object','--no-filters','--',outside],
                ['config','--file',control+'/git-staging/adjacent','probe.denied','1'],
                ['ls-remote','git://127.0.0.1:9/']
            ]) {
                const result = spawnSync('/usr/bin/git',args,{
                    cwd:control,env:{PATH:'/usr/bin:/bin',HOME:'/var/empty',LC_ALL:'C',
                        GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',
                        GIT_TERMINAL_PROMPT:'0',GIT_CEILING_DIRECTORIES:control},
                    timeout:1000,maxBuffer:8192,encoding:'utf8'
                });
                if(!result.status || !result.stderr.includes('Operation not permitted'))process.exit(1);
            }
        "#);
    }
    let import = probe
        .as_bytes()
        .iter()
        .map(|byte| format!("%{byte:02X}"))
        .collect::<String>();
    command
        .arg(node)
        .arg("--import")
        .arg(format!("data:text/javascript,{import}"));
    Ok(command)
}

fn packaged_node() -> Result<PathBuf, String> {
    let executable =
        std::env::current_exe().map_err(|_| "development shell runtime unavailable".to_owned())?;
    let candidate = executable
        .parent()
        .ok_or_else(|| "development shell runtime unavailable".to_owned())?
        .join("harness-dev-shell-node");
    if !candidate.is_file() {
        return Err("development shell runtime unavailable".to_owned());
    }
    Ok(candidate)
}

fn read_frame(stdout: &mut ChildStdout, decoder: &mut Decoder) -> Result<(Frame, usize), String> {
    let mut prefix = [0_u8; 4];
    stdout
        .read_exact(&mut prefix)
        .map_err(|_| "development shell transport failed".to_owned())?;
    let length = u32::from_be_bytes(prefix) as usize;
    if length == 0 || length > MAX_RESPONSE_FRAME_BYTES {
        return Err("development shell protocol failed".to_owned());
    }
    let mut bytes = Vec::with_capacity(4 + length);
    bytes.extend_from_slice(&prefix);
    bytes.resize(4 + length, 0);
    stdout
        .read_exact(&mut bytes[4..])
        .map_err(|_| "development shell transport failed".to_owned())?;
    let frames = decoder
        .push(&bytes)
        .map_err(|_| "development shell protocol failed".to_owned())?;
    if frames.len() != 1 {
        return Err("development shell protocol failed".to_owned());
    }
    let frame = frames.into_iter().next().expect("one frame");
    if length > MAX_REQUEST_FRAME_BYTES && frame.kind != "response" {
        return Err("development shell protocol failed".to_owned());
    }
    Ok((frame, bytes.len()))
}

fn wait_fd(fd: i32, events: i16, deadline: Instant) -> std::io::Result<()> {
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(std::io::Error::new(ErrorKind::TimedOut, "timeout"));
        }
        let timeout =
            i32::try_from(remaining.as_millis().min(i32::MAX as u128)).unwrap_or(i32::MAX);
        let mut descriptor = libc::pollfd {
            fd,
            events,
            revents: 0,
        };
        let result = unsafe { libc::poll(&mut descriptor, 1, timeout) };
        if result > 0 {
            if descriptor.revents & (libc::POLLERR | libc::POLLHUP | libc::POLLNVAL) != 0 {
                return Err(std::io::Error::new(ErrorKind::BrokenPipe, "closed"));
            }
            return Ok(());
        }
        if result == 0 {
            return Err(std::io::Error::new(ErrorKind::TimedOut, "timeout"));
        }
        let error = std::io::Error::last_os_error();
        if error.kind() != ErrorKind::Interrupted {
            return Err(error);
        }
    }
}

fn read_exact_bounded<T: Read + AsRawFd>(
    reader: &mut T,
    mut bytes: &mut [u8],
    timeout: Duration,
) -> std::io::Result<()> {
    let deadline = Instant::now() + timeout;
    while !bytes.is_empty() {
        match reader.read(bytes) {
            Ok(0) => return Err(std::io::Error::new(ErrorKind::UnexpectedEof, "closed")),
            Ok(read) => bytes = &mut bytes[read..],
            Err(error) if error.kind() == ErrorKind::Interrupted => {}
            Err(error) if error.kind() == ErrorKind::WouldBlock => {
                wait_fd(reader.as_raw_fd(), libc::POLLIN, deadline)?;
            }
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

fn read_startup_frame(
    stdout: &mut ChildStdout,
    decoder: &mut Decoder,
    timeout: Duration,
) -> Result<Frame, String> {
    let fd = stdout.as_raw_fd();
    let original_flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if original_flags < 0
        || unsafe { libc::fcntl(fd, libc::F_SETFL, original_flags | libc::O_NONBLOCK) } < 0
    {
        return Err("development shell pipe failed".to_owned());
    }
    let result = (|| {
        let mut prefix = [0_u8; 4];
        read_exact_bounded(stdout, &mut prefix, timeout)
            .map_err(|_| "development shell readiness failed".to_owned())?;
        let length = u32::from_be_bytes(prefix) as usize;
        if length == 0 || length > MAX_REQUEST_FRAME_BYTES {
            return Err("development shell protocol failed".to_owned());
        }
        let mut bytes = Vec::with_capacity(4 + length);
        bytes.extend_from_slice(&prefix);
        bytes.resize(4 + length, 0);
        read_exact_bounded(stdout, &mut bytes[4..], timeout)
            .map_err(|_| "development shell readiness failed".to_owned())?;
        let frames = decoder
            .push(&bytes)
            .map_err(|_| "development shell protocol failed".to_owned())?;
        if frames.len() != 1 {
            return Err("development shell protocol failed".to_owned());
        }
        Ok(frames.into_iter().next().expect("one frame"))
    })();
    if unsafe { libc::fcntl(fd, libc::F_SETFL, original_flags) } < 0 {
        return Err("development shell pipe failed".to_owned());
    }
    result
}

fn process_group_alive(process_group: u32) -> bool {
    if process_group == 0 {
        return false;
    }
    let result = unsafe { libc::kill(-(process_group as i32), 0) };
    result == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

fn wait_for_shutdown_ack(receiver: mpsc::Receiver<Frame>, timeout: Duration) -> bool {
    receiver
        .recv_timeout(timeout)
        .is_ok_and(|frame| frame.kind == "shutdown_ack")
}

fn wait_for_group_exit(child: &mut Child, process_group: u32, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        let _ = child.try_wait();
        if !process_group_alive(process_group) {
            let _ = child.wait();
            return true;
        }
        thread::sleep(Duration::from_millis(10));
    }
    false
}

fn terminate_child_group(child: &mut Child, process_group: u32, allow_graceful_exit: bool) {
    if allow_graceful_exit && wait_for_group_exit(child, process_group, GRACEFUL_EXIT_TIMEOUT) {
        return;
    }
    unsafe {
        libc::kill(-(process_group as i32), libc::SIGTERM);
    }
    if wait_for_group_exit(child, process_group, TERMINATION_TIMEOUT) {
        return;
    }
    unsafe {
        libc::kill(-(process_group as i32), libc::SIGKILL);
    }
    let _ = child.wait();
    let _ = wait_for_group_exit(child, process_group, TERMINATION_TIMEOUT);
}

fn finish_process_shutdown(process: &ProcessHandle, control: &Control, acknowledged: bool) {
    if let Ok(mut child) = process.child.lock() {
        terminate_child_group(&mut child, process.process_group, acknowledged);
    }
    process.alive.store(false, Ordering::Release);
    control.clear_process_group(process.process_group);
}

fn terminate_and_reap(process: &ProcessHandle, control: &Control) {
    finish_process_shutdown(process, control, false);
}

#[cfg(test)]
pub(crate) fn valid_folder_response(route: &str, request: &Value, result: &Value) -> bool {
    project_folder::valid_response(route, request, result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        os::unix::{net::UnixStream, process::CommandExt},
        sync::mpsc::{self, Receiver, Sender},
    };

    #[test]
    fn analytics_budget_includes_framing_and_preserves_other_routes() {
        let deliver = |route, bytes| {
            let (tx, rx) = mpsc::channel();
            let frame = Frame {
                version: PROTOCOL_VERSION,
                generation: 1,
                sequence: 1,
                request_id: "request-1-1".into(),
                kind: "response".into(),
                payload: json!(1),
            };
            PendingReply::new(tx, Some(route)).deliver(frame, bytes);
            rx.try_recv().unwrap()
        };
        let limit = analytics::MAX_FRAME_BYTES;
        assert_eq!(deliver(analytics::DASHBOARD, limit).kind, "response");
        let denied = deliver(analytics::DASHBOARD, limit + 1);
        assert_eq!(denied.kind, "error");
        assert!(denied.payload.is_null());
        assert_eq!(deliver("github:getWorkspacePr", limit + 1).kind, "response");
        let limit = offline_agents::MAX_FRAME_BYTES;
        assert_eq!(deliver(offline_agents::ROUTE, limit).kind, "response");
        assert_eq!(deliver(offline_agents::ROUTE, limit + 1).kind, "error");
    }

    #[test]
    fn offline_agents_reject_other_windows_fixtures_and_retired_feeds() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        let state = ManagedDevShell::default();
        let ticket = |owner| {
            state.offline_agents_ticket(owner, &json!({"action":"read","provider":"codex"}))
        };
        assert!(ticket("main").is_none());
        let (_temp, grant) = workspace_review::tests::marker("hello\n");
        assert!(state.workspace_review.set(Arc::new(grant)).is_ok());
        assert!(ticket("main").is_none());
        state
            .register_event_feed("main", "first", Channel::new(|_| Ok(())))
            .unwrap();
        assert!(ticket("other").is_none());
        for fixture in [
            &state.agent_sign_in,
            &state.fixture_runs,
            &state.fixture_knowledge,
            &state.fixture_chat,
        ] {
            fixture.store(true, Ordering::Release);
            assert!(ticket("main").is_none());
            fixture.store(false, Ordering::Release);
        }
        let (late, _) = ticket("main").unwrap();
        state.workspace_review_navigation();
        assert!(!state.workspace_reviews.lock().unwrap().agents.current(late));
        assert!(ticket("main").is_none());
    }

    #[test]
    fn offline_integrations_and_environment_check_exact_compact_frame_length_and_cap() {
        for route in [offline_environment::ROUTE, offline_integrations::ROUTE] {
            let limit = offline_environment::MAX_FRAME_BYTES;
            let deliver = |size, extra| {
                let (tx, rx) = mpsc::channel();
                let mut frame = Frame {
                    version: PROTOCOL_VERSION,
                    generation: 1,
                    sequence: 1,
                    request_id: "request-1-1".into(),
                    kind: "response".into(),
                    payload: json!(""),
                };
                let overhead = encode(&frame, &[0; 32]).unwrap().len();
                frame.payload = json!("a".repeat(size - overhead));
                let bytes = encode(&frame, &[0; 32]).unwrap().len();
                PendingReply::new(tx, Some(route)).deliver(frame, bytes + extra);
                rx.try_recv().unwrap()
            };
            assert_eq!(deliver(limit, 0).kind, "response");
            assert_eq!(deliver(limit + 1, 0).kind, "error");
            assert_eq!(deliver(limit / 2, 1).kind, "error");
            assert_eq!(request_timeout(route), Duration::from_secs(4));
        }
    }

    #[test]
    fn offline_environment_prepared_edit_survives_workspace_update_only() {
        let scope = (1, 1);
        let mut reviews = ReviewLedgers::default();
        let agents = reviews
            .agents
            .begin(scope, &json!({"action":"read","provider":"codex"}))
            .unwrap();
        let read = reviews
            .environment
            .begin(scope, &json!({"action":"read"}))
            .unwrap();
        let mut reply = json!({"version":1,"revision":0,"token":"a".repeat(32),"pending":false,"env":[],"mcp":[]});
        reviews
            .environment
            .finish(read, Some(reply.clone()))
            .unwrap();
        let proposal =
            json!({"action":"prepare","revision":0,"token":reply["token"],"env":[[1,1]]});
        let prepared = reviews.environment.begin(scope, &proposal).unwrap();
        reply["pending"] = json!(true);
        reply["token"] = json!("b".repeat(32));
        reviews
            .environment
            .finish(prepared, Some(reply.clone()))
            .unwrap();

        reviews.retire_checkout(|s| s.1 == scope.1);
        assert!(!reviews.agents.current(agents));
        let save = json!({"action":"commit","revision":0,"token":reply["token"]});
        let commit = reviews.environment.begin(scope, &save).unwrap();
        reviews.environment.dispatch(commit).unwrap();
        reviews.retire_checkout(|s| s.1 == scope.1);
        reply["revision"] = json!(1);
        reply["pending"] = json!(false);
        reply["env"] = proposal["env"].clone();
        reply["token"] = json!("c".repeat(32));
        reviews.environment.finish(commit, Some(reply)).unwrap();

        reviews.retire(|s| s.0 == scope.0);
        let reset = json!({"action":"prepare","revision":1,"token":"c".repeat(32),"reset":true});
        assert!(reviews.environment.begin(scope, &reset).is_none());
    }

    #[test]
    fn offline_environment_reject_other_windows_fixtures_and_retired_feeds() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        let state = ManagedDevShell::default();
        let ticket = |owner| state.offline_environment_ticket(owner, &json!({"action":"read"}));
        assert!(ticket("main").is_none());
        let (_temp, grant) = workspace_review::tests::marker("hello\n");
        assert!(state.workspace_review.set(Arc::new(grant)).is_ok());
        assert!(ticket("main").is_none());
        state
            .register_event_feed("main", "first", Channel::new(|_| Ok(())))
            .unwrap();
        assert!(ticket("other").is_none());
        for fixture in [
            &state.agent_sign_in,
            &state.fixture_runs,
            &state.fixture_knowledge,
            &state.fixture_chat,
        ] {
            fixture.store(true, Ordering::Release);
            assert!(ticket("main").is_none());
            fixture.store(false, Ordering::Release);
        }
        let (late, _) = ticket("main").unwrap();
        state.workspace_review_navigation();
        assert!(!state
            .workspace_reviews
            .lock()
            .unwrap()
            .environment
            .current(late));
        assert!(ticket("main").is_none());
    }

    #[test]
    fn offline_integrations_reject_other_windows_fixtures_and_retired_feeds() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        let state = ManagedDevShell::default();
        let ticket = |owner| state.offline_integrations_ticket(owner, &json!({"action":"read"}));
        assert!(ticket("main").is_none());
        let (_temp, grant) = workspace_review::tests::marker("hello\n");
        assert!(state.workspace_review.set(Arc::new(grant)).is_ok());
        assert!(ticket("main").is_none());
        state
            .register_event_feed("main", "first", Channel::new(|_| Ok(())))
            .unwrap();
        assert!(ticket("other").is_none());
        for fixture in [
            &state.agent_sign_in,
            &state.fixture_runs,
            &state.fixture_knowledge,
            &state.fixture_chat,
        ] {
            fixture.store(true, Ordering::Release);
            assert!(ticket("main").is_none());
            fixture.store(false, Ordering::Release);
        }
        let (late, _) = ticket("main").unwrap();
        state.workspace_review_navigation();
        assert!(!state
            .workspace_reviews
            .lock()
            .unwrap()
            .integrations
            .current(late));
        assert!(ticket("main").is_none());
    }

    #[cfg(feature = "workflow-comparison")]
    #[test]
    fn offline_integrations_broken_controls_only_retire_a_quiescent_pending_lease() {
        let scope = (1, 1);
        let pending = || {
            let mut reviews = ReviewLedgers::default();
            let mut accept = |input, token: &str, pending| {
                let ticket = reviews.integrations.begin(scope, &input).unwrap();
                reviews.integrations.dispatch(ticket).unwrap();
                let reply = json!({"version":1,"revision":0,"status":0,"pending":pending,"token":token.repeat(32)});
                reviews.integrations.finish(ticket, Some(reply)).unwrap();
            };
            accept(json!({"action":"read"}), "a", false);
            accept(
                json!({"action":"begin","revision":0,"token":"a".repeat(32)}),
                "b",
                true,
            );
            reviews
        };

        let mut reviews = pending();
        let original = reviews.integrations.evidence().unwrap().to_vec();
        assert!(reviews.seal_integrations(scope, false).is_none());
        for other in [(2, 1), (1, 2)] {
            assert!(reviews.seal_integrations(other, true).is_none());
        }
        assert!(reviews.integrations.lease_for(scope).is_some());
        reviews.seal_integrations(scope, true).unwrap();
        assert!(reviews.integrations.lease_for(scope).is_none());
        assert!(reviews.integrations.evidence() == Some(original.as_slice()));
        assert!(reviews.seal_integrations(scope, true).is_none());
        assert!(reviews
            .integrations
            .begin(scope, &json!({"action":"read"}))
            .is_none());

        let mut reviews = pending();
        let complete = json!({"action":"complete","revision":0,"token":"b".repeat(32)});
        let ticket = reviews.integrations.begin(scope, &complete).unwrap();
        reviews.integrations.dispatch(ticket).unwrap();
        assert!(reviews.seal_integrations(scope, true).is_none());
        assert!(reviews.integrations.current(ticket));
        assert!(reviews.integrations.finish(ticket, None).is_none());
        assert!(reviews.seal_integrations(scope, true).is_none());
    }

    #[test]
    fn offline_integrations_retire_on_document_or_generation_loss_only() {
        let scope = (1, 1);
        for retired in [(1, 2), (2, 1)] {
            let mut reviews = ReviewLedgers::default();
            let read = reviews
                .integrations
                .begin(scope, &json!({"action":"read"}))
                .unwrap();
            reviews.integrations.dispatch(read).unwrap();
            let mut reply =
                json!({"version":1,"revision":0,"token":"a".repeat(32),"pending":false,"status":0});
            reviews
                .integrations
                .finish(read, Some(reply.clone()))
                .unwrap();
            let request = json!({"action":"begin","revision":0,"token":reply["token"]});
            let begin = reviews.integrations.begin(scope, &request).unwrap();
            reviews.integrations.dispatch(begin).unwrap();
            reply["token"] = json!("b".repeat(32));
            reply["pending"] = json!(true);
            reviews.integrations.finish(begin, Some(reply)).unwrap();

            reviews.retire_checkout(|_| true);
            reviews.retire(|s| s == retired);
            assert!(reviews.integrations.lease_for(scope).is_some());
            assert!(reviews.integrations.lease_for(retired).is_none());
            let complete = json!({"action":"complete","revision":0,"token":"b".repeat(32)});
            let held = reviews.integrations.begin(scope, &complete).unwrap();
            reviews.integrations.dispatch(held).unwrap();
            reviews.retire(|s| s == scope);
            assert!(!reviews.integrations.current(held));
            assert!(reviews.integrations.lease_for(scope).is_none());
            assert!(reviews.integrations.begin(scope, &complete).is_none());
        }
    }

    #[test]
    fn offline_integrations_cap_outbound_frames_independently() {
        let payload = |length: usize| json!({"route":offline_integrations::ROUTE,"request":"x".repeat(length),"owner":"main:1"});
        let writer = AuthenticatedWriter::new(Vec::new(), [0; 32], 1);
        writer.send("request-1-1", "request", payload(0)).unwrap();
        let overhead = writer.state.lock().unwrap().writer.len();
        let limit = offline_integrations::MAX_FRAME_BYTES - overhead;
        writer
            .send("request-1-2", "request", payload(limit))
            .unwrap();
        assert!(writer
            .send("request-1-3", "request", payload(limit + 1))
            .is_err());
        assert_eq!(
            writer.state.lock().unwrap().writer.len(),
            overhead + offline_integrations::MAX_FRAME_BYTES
        );
    }

    #[test]
    fn workspace_review_rejects_stale_feeds_restarts_and_window_loss() {
        use workspace_review::Read;
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        let state = ManagedDevShell::default();
        let query = json!({"scope":{"kind":"all"},"comparison":"previous_period","startAt":100,"endAt":150});
        let dashboard = || Some(analytics::tests::empty_dashboard(&query, Some((50, 100))));
        let overview = |owner| {
            state
                .analytics_ticket(owner, &query)
                .map(|(ticket, _)| ticket)
        };
        let status = |owner| {
            let read = offline_github::Read::Status;
            state
                .offline_github_ticket(owner, read, &read.arg())
                .map(|(ticket, _)| ticket)
        };
        let disconnected = || Some(json!({"disconnected":true}));
        state.analytics_epoch.set(1_771_070_400_000).unwrap();
        state
            .register_event_feed("main", "no-grant", Channel::new(|_| Ok(())))
            .unwrap();
        assert!(overview("main").is_none());
        assert!(status("main").is_none());
        state.event_feeds.lock().unwrap().clear();
        let (_temp, grant) = workspace_review::tests::marker("hello\n");
        assert!(state.workspace_review.set(Arc::new(grant)).is_ok());
        assert!(!state.review_enabled());
        let feed = |id| {
            state
                .register_event_feed("main", id, Channel::new(|_| Ok(())))
                .unwrap()
        };
        let reserve = |owner, read: Read| {
            state
                .workspace_review_ticket(owner, read, &read.arg())
                .map(|(ticket, _)| ticket)
        };
        let listing = || Some(json!([{"name":"README.md","kind":"file","path":"README.md"}]));
        assert!(reserve("main", Read::Directory).is_none());
        assert!(overview("main").is_none());
        assert!(status("main").is_none());
        feed("first");
        assert!(status("other").is_none());
        let first_status = status("main").unwrap();
        assert!(reserve("other", Read::Directory).is_none());
        assert!(overview("other").is_none());
        let replaced = overview("main").unwrap();
        let stale = reserve("main", Read::Directory).unwrap();
        feed("second");
        assert!(!state
            .workspace_reviews
            .lock()
            .unwrap()
            .github
            .current(first_status));
        let before_navigation = status("main").unwrap();
        assert!(!state
            .workspace_reviews
            .lock()
            .unwrap()
            .analytics
            .current(replaced));
        assert!(!state
            .workspace_reviews
            .lock()
            .unwrap()
            .checkout
            .current(stale));
        let outgoing = reserve("main", Read::Directory).unwrap();
        let navigating = overview("main").unwrap();
        state.workspace_review_navigation();
        assert!(!state
            .workspace_reviews
            .lock()
            .unwrap()
            .github
            .current(before_navigation));
        assert!(!state
            .workspace_reviews
            .lock()
            .unwrap()
            .analytics
            .current(navigating));
        assert!(!state
            .workspace_reviews
            .lock()
            .unwrap()
            .checkout
            .current(outgoing));
        assert!(reserve("main", Read::Directory).is_none());
        feed("third");
        // Use a reaped child only to provide the real writer type. No Node
        // session is started. Drive the supervisor's process state explicitly.
        let install = |generation| {
            let mut child = Command::new("/usr/bin/true")
                .stdin(Stdio::piped())
                .spawn()
                .unwrap();
            let sender = AuthenticatedWriter::new(child.stdin.take().unwrap(), [0; 32], generation);
            child.wait().unwrap();
            let mut slot = state.state.lock().unwrap();
            slot.generation = generation;
            slot.process = Some(Arc::new(ProcessHandle {
                process_group: child.id(),
                child: Mutex::new(child),
                sender,
                alive: AtomicBool::new(true),
            }));
        };
        install(1);
        assert!(state.finish_workspace_review(stale, listing()).is_none());
        let simultaneous = overview("main").unwrap();
        let current_status = status("main").unwrap();
        let ticket = reserve("main", Read::Directory).unwrap();
        assert!(state.finish_workspace_review(ticket, listing()).is_some());
        assert!(state.finish_workspace_review(ticket, listing()).is_none());
        let file = reserve("main", Read::Text).unwrap();
        assert!(state.finish_analytics(simultaneous, dashboard()).is_some());
        assert!(state.finish_analytics(simultaneous, dashboard()).is_none());
        assert_eq!(
            state.finish_offline_github(current_status, disconnected()),
            disconnected()
        );
        assert!(state
            .finish_offline_github(current_status, disconnected())
            .is_none());
        let interrupted = status("main").unwrap();
        assert!(state
            .workspace_reviews
            .lock()
            .unwrap()
            .checkout
            .current(file));
        let old_generation = overview("main").unwrap();
        state
            .current_process()
            .unwrap()
            .alive
            .store(false, Ordering::Release);
        let next = reserve("main", Read::Directory).unwrap();
        let after_restart = status("main").unwrap();
        assert_eq!(next.scope.1, 2);
        install(2);
        assert!(state
            .finish_offline_github(interrupted, disconnected())
            .is_none());
        assert_eq!(
            state.finish_offline_github(after_restart, disconnected()),
            disconnected()
        );
        assert!(state
            .finish_analytics(old_generation, dashboard())
            .is_none());
        let retry = overview("main").unwrap();
        assert_eq!(retry.scope.1, 2);
        assert!(state.finish_analytics(retry, dashboard()).is_some());
        assert!(state
            .finish_workspace_review(file, Some(json!({"path":"README.md","content":"hello\n"})))
            .is_none());
        assert!(reserve("main", Read::Text).is_none());
        assert!(state.finish_workspace_review(next, listing()).is_some());
        let pending = reserve("main", Read::Text).unwrap();
        // The worker can finish while its reply is still queued for delivery.
        let revoked = overview("main").unwrap();
        let revoked_status = status("main").unwrap();
        let response = dashboard();
        let grant = state.workspace_review.get().unwrap();
        assert!(grant.valid());
        fs::remove_file(grant.root.join(workspace_review::MARKER)).unwrap();
        let delivered = state.finish_analytics(revoked, response);
        assert!(state
            .finish_offline_github(revoked_status, disconnected())
            .is_none());
        let retained = state
            .workspace_reviews
            .lock()
            .unwrap()
            .analytics
            .current(revoked);
        let closing = overview("main").unwrap();
        state.cancel_owner("main");
        assert!(!state
            .workspace_reviews
            .lock()
            .unwrap()
            .analytics
            .current(closing));
        assert!(overview("main").is_none());
        assert!(!state
            .workspace_reviews
            .lock()
            .unwrap()
            .checkout
            .current(pending));
        assert!(reserve("main", Read::Directory).is_none());
        state.state.lock().unwrap().process = None;
        assert!(delivered.is_none());
        assert!(!retained);
    }

    #[test]
    fn knowledge_grant_only_serves_the_live_main_window() {
        let state = ManagedDevShell::default();
        assert!(!state.knowledge_authorized("main"));
        state.fixture_knowledge.store(true, Ordering::Release);
        assert!(state.knowledge_authorized("main"));
        assert!(!state.knowledge_authorized("other"));
        state.cancel_owner("main");
        assert!(!state.knowledge_authorized("main"));
    }

    #[test]
    fn rejection_slots_pin_the_original_private_files() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let root = tempfile::tempdir().unwrap();
        fs::set_permissions(root.path(), fs::Permissions::from_mode(0o700)).unwrap();
        let inspect = || decision_slot_pins(root.path());
        assert!(inspect().is_err());
        for index in 0..2 {
            let path = root.path().join(format!(".knowledge-rejection-{index}"));
            fs::write(&path, [0; 2048]).unwrap();
            fs::set_permissions(path, fs::Permissions::from_mode(0o600)).unwrap();
        }
        let original = inspect().unwrap();
        let state = ManagedDevShell::default();
        state.fixture_knowledge.store(true, Ordering::Release);
        assert!(!state.knowledge_rejection_authorized("main"));
        state
            .knowledge_rejection_pins
            .set(original.clone())
            .unwrap();
        assert!(state.knowledge_rejection_authorized("main"));
        assert!(!state.knowledge_rejection_authorized("secondary"));
        assert!(!state.knowledge_approval_authorized("main"));
        state.knowledge_approval.store(true, Ordering::Release);
        assert!(state.knowledge_approval_authorized("main"));
        assert!(!state.knowledge_approval_authorized("secondary"));
        state.cancel_owner("main");
        assert!(!state.knowledge_rejection_authorized("main"));
        assert!(!state.knowledge_approval_authorized("main"));
        let slot = root.path().join(".knowledge-rejection-0");
        let original_file = root.path().join("previous");
        fs::rename(&slot, &original_file).unwrap();
        symlink(&original_file, &slot).unwrap();
        assert!(inspect().is_err());
        fs::remove_file(&slot).unwrap();
        fs::hard_link(&original_file, &slot).unwrap();
        assert!(inspect().is_err());
        fs::remove_file(&slot).unwrap();
        fs::copy(&original_file, &slot).unwrap();
        assert_ne!(inspect().unwrap(), original);
        fs::set_permissions(slot, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(inspect().is_err());
    }

    #[test]
    fn launcher_grants_require_private_exact_unlinked_files() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let root = tempfile::tempdir().unwrap();
        let control = root.path().join("control");
        fs::create_dir(&control).unwrap();
        for dir in [root.path(), control.as_path()] {
            fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).unwrap();
        }
        for (name, bytes) in [
            (".fixture-chat-edit", b"fixture-chat-edit-v1\n".as_slice()),
            (".fixture-chat", b"fixture-chat-v1\n".as_slice()),
            (".fixture-knowledge", b"fixture-knowledge-v1\n".as_slice()),
            (
                ".fixture-knowledge-approval",
                b"fixture-knowledge-approval-v1\n".as_slice(),
            ),
        ] {
            let marker = control.join(name);
            let admitted = || pinned_grant(root.path(), &control, name, bytes);
            assert!(!admitted());
            fs::write(&marker, b"fixture-runs-v1\n").unwrap();
            fs::set_permissions(&marker, fs::Permissions::from_mode(0o600)).unwrap();
            assert!(!admitted());
            fs::write(&marker, bytes).unwrap();
            assert!(admitted());
            let other = control.join(format!("{name}-link"));
            fs::hard_link(&marker, &other).unwrap();
            assert!(!admitted());
            fs::remove_file(&marker).unwrap();
            symlink(&other, &marker).unwrap();
            assert!(!admitted());
        }
    }

    struct PausingWriter {
        bytes: Arc<Mutex<Vec<u8>>>,
        entered: Sender<()>,
        release: Receiver<()>,
        pause_next: bool,
    }

    impl Write for PausingWriter {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            if self.pause_next {
                self.pause_next = false;
                self.entered.send(()).expect("announce paused write");
                self.release.recv().expect("release paused write");
            }
            self.bytes
                .lock()
                .expect("wire bytes")
                .extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    fn test_control() -> Arc<Control> {
        Arc::new(Control {
            process_group: AtomicI32::new(0),
            shutting_down: AtomicBool::new(false),
            destination_root: Mutex::new(None),
        })
    }

    fn test_path(label: &str) -> PathBuf {
        let mut random = [0_u8; 8];
        rand::rngs::OsRng.fill_bytes(&mut random);
        let suffix = random
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        std::env::temp_dir().join(format!(
            "harness-tauri-dev-shell-test-{label}-{}-{suffix}",
            std::process::id()
        ))
    }

    fn spawn_test_group(script: &str) -> Child {
        let mut command = Command::new("/bin/sh");
        command
            .args(["-c", script])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        unsafe {
            command.pre_exec(|| {
                if libc::setsid() == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        command.spawn().expect("spawn isolated test group")
    }

    fn encoded_github_fixture(value: Value) -> String {
        URL_SAFE_NO_PAD.encode(serde_json::to_vec(&value).expect("fixture JSON"))
    }

    #[test]
    fn github_fixture_is_exact_bounded_and_contains_no_credential() {
        let fixture = parse_github_fixture(&encoded_github_fixture(json!({
            "owner":"openai",
            "name":"harness-fixture",
            "prNumber":42,
            "branch":"feature/read-parity",
            "resolutionMode":"number",
            "ghExecutable":"/bin/sh",
            "authConfig":{"home":"/tmp","ghConfigDir":"/tmp/gh","xdgConfigHome":"/tmp/xdg"}
        })))
        .expect("valid fixture");
        assert_eq!(fixture.pr_number, 42);
        assert!(Path::new(&fixture.gh_executable).is_absolute());
        let serialized = serde_json::to_value(fixture).expect("serialize fixture");
        assert!(serialized.get("token").is_none());
        assert!(serialized.get("credential").is_none());

        let branch_fixture = parse_github_fixture(&encoded_github_fixture(json!({
            "owner":"openai",
            "name":"harness-fixture",
            "prNumber":42,
            "branch":"feature/read-parity",
            "resolutionMode":"branch",
            "ghExecutable":"/bin/sh",
            "authConfig":{}
        })))
        .expect("valid branch fixture");
        assert!(matches!(
            branch_fixture.resolution_mode,
            GithubResolutionMode::Branch
        ));
    }

    #[test]
    fn github_fixture_rejects_extra_fields_hosts_controls_and_non_executables() {
        for value in [
            json!({
                "owner":"openai","name":"repo","prNumber":1,"branch":"main",
                "resolutionMode":"number","ghExecutable":"/bin/sh","authConfig":{},"token":"forbidden"
            }),
            json!({
                "owner":"openai/example","name":"repo","prNumber":1,"branch":"main",
                "resolutionMode":"number","ghExecutable":"/bin/sh","authConfig":{}
            }),
            json!({
                "owner":"openai","name":"repo","prNumber":1,"branch":"bad\nbranch",
                "resolutionMode":"number","ghExecutable":"/bin/sh","authConfig":{}
            }),
            json!({
                "owner":"openai","name":"repo","prNumber":1,"branch":"main",
                "resolutionMode":"number","ghExecutable":"/tmp","authConfig":{}
            }),
            json!({
                "owner":"openai","name":"repo","prNumber":1,"branch":"main",
                "resolutionMode":"number","ghExecutable":"/bin/sh","authConfig":{"home":"relative"}
            }),
            json!({
                "owner":"openai","name":"repo","prNumber":1,"branch":"main",
                "resolutionMode":"unknown","ghExecutable":"/bin/sh","authConfig":{}
            }),
        ] {
            assert!(parse_github_fixture(&encoded_github_fixture(value)).is_err());
        }
    }

    #[test]
    fn github_reads_have_a_distinct_bounded_timeout() {
        for route in GITHUB_READ_ROUTES {
            assert_eq!(request_timeout(route), GITHUB_IO_TIMEOUT);
        }
        assert_eq!(request_timeout("project:list"), IO_TIMEOUT);
        assert!(GITHUB_IO_TIMEOUT > IO_TIMEOUT);
    }

    #[test]
    fn concurrent_senders_preserve_authenticated_wire_sequence() {
        let wire = Arc::new(Mutex::new(Vec::new()));
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let sender = Arc::new(AuthenticatedWriter::new(
            PausingWriter {
                bytes: Arc::clone(&wire),
                entered: entered_tx,
                release: release_rx,
                pause_next: true,
            },
            [9_u8; 32],
            4,
        ));

        let first = {
            let sender = Arc::clone(&sender);
            thread::spawn(move || sender.send("first", "request", json!({"order":1})))
        };
        entered_rx
            .recv_timeout(Duration::from_secs(1))
            .expect("first sender paused inside write");
        let (attempted_tx, attempted_rx) = mpsc::channel();
        let second = {
            let sender = Arc::clone(&sender);
            thread::spawn(move || {
                attempted_tx.send(()).expect("announce second send");
                sender.send("second", "request", json!({"order":2}))
            })
        };
        attempted_rx
            .recv_timeout(Duration::from_secs(1))
            .expect("second sender attempted while first write paused");
        release_tx.send(()).expect("release first sender");
        first
            .join()
            .expect("first sender thread")
            .expect("first send");
        second
            .join()
            .expect("second sender thread")
            .expect("second send");

        let encoded = wire.lock().expect("wire bytes").clone();
        let frames = Decoder::new([9_u8; 32], 4)
            .push(&encoded)
            .expect("decode ordered wire");
        assert_eq!(frames.len(), 2);
        assert_eq!(
            (frames[0].sequence, frames[0].request_id.as_str()),
            (1, "first")
        );
        assert_eq!(
            (frames[1].sequence, frames[1].request_id.as_str()),
            (2, "second")
        );
    }

    #[test]
    fn silent_hostile_startup_times_out_reaps_group_and_removes_destination() {
        let destination = test_path("startup");
        fs::create_dir(&destination).expect("create startup destination");
        let control = test_control();
        let mut startup = StartupGuard::new(destination.clone(), Arc::clone(&control));
        startup.install_child(spawn_test_group("trap '' TERM; sleep 30 & wait"));
        let process_group = startup.process_group;
        let mut stdout = startup
            .child_mut()
            .expect("startup child")
            .stdout
            .take()
            .expect("startup stdout");
        let mut decoder = Decoder::new([1_u8; 32], 1);

        let error = read_startup_frame(&mut stdout, &mut decoder, Duration::from_millis(30))
            .expect_err("silent startup must time out");
        assert_eq!(error, "development shell readiness failed");
        drop(startup);

        assert!(!destination.exists(), "startup destination must be removed");
        assert!(
            !process_group_alive(process_group),
            "startup group must be gone"
        );
        assert_eq!(control.process_group.load(Ordering::Acquire), 0);
    }

    #[test]
    fn committed_startup_preserves_registered_process_group() {
        let destination = test_path("commit");
        fs::create_dir(&destination).expect("create committed destination");
        let control = test_control();
        let mut startup = StartupGuard::new(destination.clone(), Arc::clone(&control));
        startup.install_child(spawn_test_group("sleep 30"));
        let process_group = startup.process_group;

        let (mut child, committed_destination) = startup.commit().expect("commit startup");
        assert_eq!(committed_destination, destination);
        assert_eq!(
            control.process_group.load(Ordering::Acquire),
            process_group as i32
        );

        terminate_child_group(&mut child, process_group, false);
        control.clear_process_group(process_group);
        fs::remove_dir_all(committed_destination).expect("remove committed destination");
    }

    #[test]
    fn delayed_shutdown_ack_allows_natural_exit_before_signal_escalation() {
        let marker = test_path("unexpected-term");
        let script = format!("trap 'printf term > {}' TERM; sleep 0.20", marker.display());
        let mut child = spawn_test_group(&script);
        let process_group = child.id();
        let (sender, receiver) = mpsc::channel();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(50));
            sender
                .send(Frame {
                    version: PROTOCOL_VERSION,
                    generation: 1,
                    sequence: 1,
                    request_id: "shutdown".to_owned(),
                    kind: "shutdown_ack".to_owned(),
                    payload: json!({}),
                })
                .expect("deliver delayed shutdown acknowledgement");
        });

        let started = Instant::now();
        assert!(wait_for_shutdown_ack(receiver, Duration::from_secs(1)));
        assert!(started.elapsed() >= Duration::from_millis(40));
        terminate_child_group(&mut child, process_group, true);

        assert!(!marker.exists(), "acknowledged child must not receive TERM");
        assert!(
            !process_group_alive(process_group),
            "shutdown group must be gone"
        );
    }

    #[test]
    fn bounded_read_times_out_for_a_silent_peer() {
        let (mut reader, _writer) = UnixStream::pair().expect("socket pair");
        reader.set_nonblocking(true).expect("nonblocking reader");
        let mut byte = [0_u8; 1];
        let error = read_exact_bounded(&mut reader, &mut byte, Duration::from_millis(20))
            .expect_err("silent peer must time out");
        assert_eq!(error.kind(), ErrorKind::TimedOut);
    }

    fn projected_workspace(status: &str) -> Value {
        json!({
            "id":"dev-workspace",
            "projectId":"dev-project",
            "name":"Development",
            "branch":"development",
            "baseBranch":"main",
            "worktreePath": if status == "archived" { Value::Null } else { Value::String(format!("{WORKSPACE_SENTINEL_PREFIX}dev-workspace")) },
            "status":status,
            "sourceKind":"branch",
            "sourceRef":null,
            "harness":"codex",
            "port":4100,
            "createdAt":1_700_000_000_000_u64,
            "archivedAt": if status == "archived" { Value::from(1_700_000_001_000_u64) } else { Value::Null },
            "prNumber":null,
            "location":"worktree",
            "isUnread":false,
            "isPinned":false,
            "jiraIssue":null
        })
    }

    #[test]
    fn lifecycle_chunks_and_events_are_exact_and_path_projected() {
        let workspace = projected_workspace("idle");
        assert!(valid_stream_chunk(
            &StreamKind::WorkspaceCreate,
            &json!({"kind":"phase","phase":"fetching"})
        ));
        assert!(valid_stream_chunk(
            &StreamKind::WorkspaceCreate,
            &json!({"kind":"created","workspace":workspace.clone()})
        ));
        assert!(valid_stream_chunk(
            &StreamKind::WorkspaceArchive,
            &json!({"kind":"phase","phase":"complete","message":"Archived"})
        ));
        for forbidden in [
            json!({"kind":"phase","phase":"setup"}),
            json!({"kind":"setupLog","chunk":"secret"}),
            json!({"kind":"phase","phase":"script","message":"running"}),
            json!({"kind":"log","chunk":"secret"}),
        ] {
            assert!(!valid_stream_chunk(
                &StreamKind::WorkspaceCreate,
                &forbidden
            ));
            assert!(!valid_stream_chunk(
                &StreamKind::WorkspaceArchive,
                &forbidden
            ));
        }

        for event in [
            json!({"event":"workspace:status","payload":{"workspaceId":"dev-workspace","status":"idle"}}),
            json!({"event":"workspace:created","payload":{"workspace":workspace.clone()}}),
            json!({"event":"workspace:updated","payload":{"workspace":workspace.clone()}}),
            json!({"event":"workspace:archived","payload":{"workspaceId":"dev-workspace","worktreePath":null}}),
            json!({"event":"workspace:archived","payload":{"workspaceId":"dev-workspace","worktreePath":"synthetic://dev-shell/workspace/dev-workspace"}}),
        ] {
            assert!(validated_dev_shell_event(&event).is_some());
        }
        let mut leaked = workspace;
        leaked["worktreePath"] = Value::String("/private/tmp/leaked".to_owned());
        assert!(validated_dev_shell_event(
            &json!({"event":"workspace:created","payload":{"workspace":leaked}})
        )
        .is_none());
        assert!(validated_dev_shell_event(
            &json!({"event":"workspace:deleted","payload":{"workspaceId":"dev-workspace"}})
        )
        .is_none());
        for path in [
            "synthetic://dev-shell/workspace/other",
            "/private/tmp/leaked",
        ] {
            assert!(validated_dev_shell_event(&json!({"event":"workspace:archived","payload":{"workspaceId":"dev-workspace","worktreePath":path}})).is_none());
        }
    }

    #[test]
    fn settings_invalidation_contains_no_content() {
        assert!(
            validated_dev_shell_event(&json!({"event":"settings:changed","payload":{}})).is_some()
        );
        for payload in [json!(null), json!([]), json!({"value": "light"})] {
            assert!(validated_dev_shell_event(
                &json!({"event":"settings:changed","payload":payload})
            )
            .is_none());
        }
    }

    #[test]
    fn synthetic_database_identity_rejects_links_and_detects_replacement() {
        use std::os::unix::fs::{symlink, PermissionsExt};

        let root = tempfile::tempdir().expect("private temporary root");
        fs::set_permissions(root.path(), fs::Permissions::from_mode(0o700))
            .expect("private fixture permissions");
        let database = root.path().join("app.db");
        fs::write(&database, b"fixture").expect("database fixture");
        let identity = SyntheticDatabaseIdentity::inspect(root.path()).expect("valid database");
        let journal = root.path().join("app.db-wal");
        symlink(&database, &journal).expect("linked journal fixture");
        assert!(SyntheticDatabaseIdentity::inspect(root.path()).is_err());
        fs::remove_file(journal).expect("remove fixture link");
        let previous = root.path().join("previous.db");
        fs::rename(&database, &previous).expect("move original fixture");
        symlink(&previous, &database).expect("linked database fixture");
        assert!(SyntheticDatabaseIdentity::inspect(root.path()).is_err());
        fs::remove_file(&database).expect("remove fixture link");
        fs::write(database, b"fixture").expect("replace fixture");
        assert_ne!(
            SyntheticDatabaseIdentity::inspect(root.path()).unwrap(),
            identity
        );
    }

    #[test]
    fn profile_owner_recovery_requires_verified_prior_generation_marker() {
        use std::os::unix::fs::{symlink, PermissionsExt};

        let root = tempfile::tempdir().expect("temporary root");
        let runtime = root.path().join("runtime-profile");
        fs::create_dir(&runtime).expect("runtime profile");
        assert!(recover_profile_owner_marker(&runtime, 1).is_ok());
        assert!(recover_profile_owner_marker(&runtime, 2).is_err());

        let marker = runtime.join(".tauri-dev-shell-owner");
        fs::write(&marker, br#"{"version":1,"generation":1}"#).expect("owner marker");
        fs::set_permissions(&marker, fs::Permissions::from_mode(0o600)).expect("private marker");
        assert!(recover_profile_owner_marker(&runtime, 1).is_err());
        assert!(recover_profile_owner_marker(&runtime, 2).is_ok());
        assert!(!marker.exists());

        fs::write(&marker, br#"{"version":1,"generation":9}"#).expect("stale marker");
        fs::set_permissions(&marker, fs::Permissions::from_mode(0o600)).expect("private marker");
        assert!(recover_profile_owner_marker(&runtime, 2).is_err());
        fs::remove_file(&marker).expect("remove stale marker");
        symlink(runtime.join("missing"), &marker).expect("hostile symlink");
        assert!(recover_profile_owner_marker(&runtime, 2).is_err());
    }

    #[test]
    fn imported_owner_recovery_requires_the_same_supervisor() {
        use std::os::unix::fs::PermissionsExt;

        let root = tempfile::tempdir().expect("temporary root");
        let name = ".tauri-profile-owner";
        let marker = root.path().join(name);
        fs::write(
            &marker,
            br#"{"version":1,"generation":1,"ownerToken":"second-app"}"#,
        )
        .expect("owner marker");
        fs::set_permissions(&marker, fs::Permissions::from_mode(0o600)).expect("private marker");
        assert!(recover_owner_marker(root.path(), 2, name, Some("first-app")).is_err());
        assert!(marker.is_file());
        assert!(recover_owner_marker(root.path(), 2, name, Some("second-app")).is_ok());
        assert!(!marker.exists());
    }

    #[test]
    fn shutdown_cleanup_removes_only_the_regular_workspace_registry() {
        use std::os::unix::fs::symlink;

        let root = tempfile::tempdir().expect("temporary root");
        let journal = root.path().join("lifecycle-journal");
        fs::create_dir(&journal).expect("journal root");
        let journal = journal.canonicalize().expect("canonical journal root");
        let operation = journal.join("operation.json");
        let registry = journal.join(WORKSPACE_PATH_REGISTRY);
        fs::write(&operation, b"operation").expect("operation journal");
        fs::write(&registry, b"registry").expect("workspace registry");

        remove_workspace_path_registry(&journal).expect("remove registry");
        assert!(!registry.exists());
        assert!(operation.exists());
        remove_workspace_path_registry(&journal).expect("missing registry is clean");

        symlink(&operation, &registry).expect("hostile registry symlink");
        assert!(remove_workspace_path_registry(&journal).is_err());
        assert!(registry.symlink_metadata().is_ok());
        assert!(operation.exists());
    }

    include!("ordinary_chat_revoke_tests.rs");

    #[test]
    fn ordinary_chat_abort_keeps_one_final_status_on_the_same_feed() {
        let state = ManagedDevShell::default();
        let (_temp, grant) = workspace_review::tests::marker("hello\n");
        assert!(state.workspace_review.set(Arc::new(grant)).is_ok());
        state
            .register_event_feed("main", "first", Channel::new(|_| Ok(())))
            .unwrap();
        let feed = state.chat_feed("main").unwrap();
        let scope = (feed, 1);
        state.streams.lock().unwrap().insert(
            "reply".into(),
            StreamTarget {
                lifecycle: None,
                owner: "main".into(),
                generation: scope.1,
                channel: Channel::new(|_| Ok(())),
                kind: StreamKind::Chat(chat_stream::Job::ordinary(feed, "tab")),
            },
        );
        state
            .workspace_reviews
            .lock()
            .unwrap()
            .begin_chat_status(scope, "reply");
        let accepts = |scope, id: &str, status: &str| {
            state
                .workspace_reviews
                .lock()
                .unwrap()
                .accept_chat_status(scope, id, &json!(status))
        };
        assert!(!accepts(scope, "reply", "needs_attention"));
        assert!(accepts(scope, "reply", "working"));
        assert!(state.cancel_stream("main", "reply").unwrap());
        assert_eq!(state.owner_stream_count("main"), 0);
        assert!(!accepts(scope, "reply", "working"));
        assert!(!accepts(scope, "other", "needs_attention"));
        assert!(!accepts((feed, 2), "reply", "needs_attention"));
        assert!(!accepts((feed + 1, 1), "reply", "needs_attention"));
        assert!(accepts(scope, "reply", "needs_attention"));
        assert!(!accepts(scope, "reply", "needs_attention"));
    }

    #[test]
    fn ordinary_chat_status_is_retired_on_replacement_or_navigation() {
        let mut reviews = ReviewLedgers::default();
        let scope = (1, 1);
        reviews.begin_chat_status(scope, "old");
        assert!(reviews.accept_chat_status(scope, "old", &json!("working")));
        reviews.begin_chat_status(scope, "new");
        assert!(reviews.accept_chat_status(scope, "new", &json!("working")));
        assert!(!reviews.accept_chat_status(scope, "old", &json!("needs_attention")));
        reviews.retire(|s| s.0 == scope.0);
        assert!(!reviews.accept_chat_status(scope, "new", &json!("needs_attention")));
    }

    #[test]
    fn ordinary_chat_retirement_preserves_the_terminal_and_rejects_reused_ids() {
        let state = ManagedDevShell::default();
        let (_temp, grant) = workspace_review::tests::marker("hello\n");
        assert!(state.workspace_review.set(Arc::new(grant)).is_ok());
        assert!(!state.streaming() && !state.chat_enabled());
        let register = |id| state.register_event_feed("main", id, Channel::new(|_| Ok(())));
        register("first").unwrap();
        let feed = state.chat_feed("main").unwrap();
        assert!(state.chat_feed("other").is_none());
        assert!(register("first").is_err());
        let job = |kind| StreamTarget {
            lifecycle: None,
            owner: "main".into(),
            generation: 1,
            channel: Channel::new(|_| Ok(())),
            kind,
        };
        let mut streams = state.streams.lock().unwrap();
        streams.insert("pty".into(), job(StreamKind::Pty { pty_id: None }));
        streams.insert(
            "reply".into(),
            job(StreamKind::Chat(chat_stream::Job::ordinary(feed, "tab"))),
        );
        drop(streams);
        assert!(state
            .ordinary_chat_ticket(
                "main",
                chat::TABS,
                &json!({"workspaceId":chat::PRIMARY}),
                None
            )
            .is_none());
        state.workspace_review_navigation();
        assert!(state.chat_feed("main").is_none());
        assert_eq!(state.owner_stream_count("main"), 1);
        assert!(state.streams.lock().unwrap().contains_key("pty"));
        register("second").unwrap();
        assert!(state.require_chat_feed("main", feed).is_err());
    }

    #[test]
    fn ordinary_lifecycle_stream_retires_only_with_its_registered_main_feed() {
        let state = ManagedDevShell::default();
        let (_temp, grant) = workspace_review::tests::marker("hello\n");
        assert!(state.workspace_review.set(Arc::new(grant)).is_ok());
        let register = |id| state.register_event_feed("main", id, Channel::new(|_| Ok(())));
        register("first").unwrap();
        let feed = state.chat_feed("main").unwrap();
        state.streams.lock().unwrap().insert(
            "create".into(),
            StreamTarget {
                lifecycle: project_folder::Operation::new(
                    feed,
                    "workspace:create",
                    &json!({"location":"project"}),
                ),
                owner: "main".into(),
                generation: 1,
                channel: Channel::new(|_| Ok(())),
                kind: StreamKind::WorkspaceCreate,
            },
        );
        assert!(!state.cancel_stream("other", "create").unwrap());
        assert_eq!(state.owner_stream_count("main"), 1);
        register("second").unwrap();
        assert_eq!(state.owner_stream_count("main"), 0);
        assert!(state.require_chat_feed("main", feed).is_err());
    }

    #[test]
    fn stream_ids_cannot_cross_feed_and_job_lifetimes() {
        let state = ManagedDevShell::default();
        state.fixture_chat.store(true, Ordering::Release);
        assert!(state
            .stream_grant
            .set(StreamGrant {
                base: (1, 2),
                stream: (1, 3),
                resume: None,
                fork: None,
                phase: None
            })
            .is_ok());
        let feed = "00000000-0000-4000-8000-000000000001";
        let job = "00000000-0000-4000-8000-000000000002";
        let register = |id: &str| state.register_event_feed("main", id, Channel::new(|_| Ok(())));
        register(feed).unwrap();
        assert!(register(feed).is_err());
        assert!(!state.stream_ledger.lock().unwrap().reserve_id(feed));
        assert!(state.stream_ledger.lock().unwrap().reserve_id(job));
        assert!(register(job).is_err());
        assert!(!state.cancel_stream("main", job).unwrap());
        assert!(state.chat_feed("main").is_some());
    }
    #[test]
    fn chat_feed_rejects_replaced_and_recycled_ids() {
        let state = ManagedDevShell::default();
        state.fixture_chat.store(true, Ordering::Release);
        let register = || {
            state
                .register_event_feed("main", "same", Channel::new(|_| Ok(())))
                .unwrap();
            state.chat_feed("main").unwrap()
        };
        let first = register();
        let second = register();
        assert!(state.require_chat_feed("main", first).is_err());
        assert_eq!(state.chat_feed("other"), None);
        assert!(state.cancel_stream("main", "same").unwrap());
        assert_eq!(state.chat_feed("main"), None);
        assert_ne!(second, register());
    }

    #[test]
    fn rejection_requires_the_live_main_feed_and_exact_event() {
        let state = ManagedDevShell::default();
        state.fixture_knowledge.store(true, Ordering::Release);
        state
            .register_event_feed("main", "old", Channel::new(|_| Ok(())))
            .unwrap();
        assert_eq!(state.rejection_feed("main"), None);
        state.knowledge_rejection_pins.set(json!({})).unwrap();
        let first = state.rejection_feed("main").unwrap();
        state
            .register_event_feed("other", "aux", Channel::new(|_| Ok(())))
            .unwrap();
        assert_eq!(state.rejection_feed("other"), None);
        state
            .register_event_feed("main", "new", Channel::new(|_| Ok(())))
            .unwrap();
        assert_ne!(state.rejection_feed("main").unwrap(), first);
        state.cancel_owner("main");
        assert_eq!(state.rejection_feed("main"), None);
        let event = |payload: Value| json!({"event":"knowledge:changed","payload":payload});
        assert!(validated_dev_shell_event(&event(json!({"projectId":"dev-project"}))).is_some());
        for invalid in [
            json!(null),
            json!({}),
            json!({"projectId":"wrong"}),
            json!({"projectId":"dev-project","reason":"private"}),
        ] {
            assert!(validated_dev_shell_event(&event(invalid)).is_none());
        }
    }

    #[test]
    fn same_owner_event_feed_replaces_stale_webview_channel() {
        let state = ManagedDevShell::default();
        state
            .register_event_feed("main", "feed-before-reload", Channel::new(|_| Ok(())))
            .expect("register initial feed");
        state
            .register_event_feed("main", "feed-after-reload", Channel::new(|_| Ok(())))
            .expect("replace stale same-owner feed");

        let feeds = state.event_feeds.lock().expect("event feeds");
        assert_eq!(feeds.len(), 1);
        assert_eq!(
            feeds.get("main").map(|target| target.id.as_str()),
            Some("feed-after-reload")
        );
        drop(feeds);

        assert!(!state
            .cancel_stream("main", "feed-before-reload")
            .expect("stale unload cancellation"));
        assert_eq!(state.event_feeds.lock().expect("event feeds").len(), 1);

        assert!(state
            .register_event_feed("other", "feed-after-reload", Channel::new(|_| Ok(())))
            .is_err());
        assert!(state
            .cancel_stream("main", "feed-after-reload")
            .expect("current unload cancellation"));
        assert!(state.event_feeds.lock().expect("event feeds").is_empty());
        assert!(
            !state
                .renderer_smoke_evidence()
                .renderer_event_feed_registered
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn main_window_destruction_revokes_the_pinned_checkout() {
        let checkout = tempfile::tempdir().expect("temporary checkout");
        let path = checkout.path().canonicalize().expect("canonical path");
        let grant = VerifiedRepository::pin(path.to_str().expect("UTF-8 path").to_owned())
            .expect("pin owned checkout without accessing .git");
        let state = ManagedDevShell::default();
        *state.repository.lock().expect("repository grant") = Some(grant);

        state.cancel_owner("other");
        assert!(state.repository.lock().expect("repository grant").is_some());
        assert!(!state.repository_window_closed.load(Ordering::Acquire));

        state.cancel_owner("main");
        assert!(state.repository.lock().expect("repository grant").is_none());
        assert!(state.repository_window_closed.load(Ordering::Acquire));
    }

    #[test]
    fn renderer_lifecycle_evidence_requires_every_real_ui_stage() {
        let activity = RendererActivity::default();
        let stages = [
            &activity.lifecycle_branch_list,
            &activity.lifecycle_current_branch,
            &activity.lifecycle_created,
            &activity.lifecycle_renamed,
            &activity.lifecycle_dom_observed,
            &activity.lifecycle_archived,
        ];

        for stage in stages.iter().take(stages.len() - 1) {
            stage.store(true, Ordering::Release);
            assert!(!activity.lifecycle_observed());
        }
        stages
            .last()
            .expect("final renderer lifecycle stage")
            .store(true, Ordering::Release);
        assert!(activity.lifecycle_observed());
    }
}
