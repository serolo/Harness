use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
use tauri::{
    ipc::{Channel, InvokeResponseBody},
    AppHandle, Manager, State, WebviewWindow,
};

use crate::agent_sign_in;
use crate::analytics;
use crate::combined_diff;
use crate::diff;
use crate::fixture_runs;
use crate::git_staging;
use crate::git_workbench;
use crate::knowledge;
use crate::offline_agents;
use crate::offline_environment;
use crate::offline_github;
use crate::offline_integrations;
use crate::ordinary_chat;
use crate::runtime::Backend;
use crate::settings_boundary;
use crate::sound_preview;
use crate::supervisor::{
    is_imported_mode, repository_smoke_enabled, ManagedDevShell, RendererSmokeEvidence,
    IMPORTED_PROFILE_MODE, IMPORTED_REPOSITORY_MODE, PROFILE_MODE_ENV,
};
use crate::workspace_review;
use crate::{chat, chat_actions, chat_edit, chat_fork_stream, chat_resume, chat_stream};

pub const COMMAND_ROUTES: [&str; 22] = [
    "app:ping",
    "project:list",
    "project:listBranches",
    "project:getCurrentBranch",
    "workspace:list",
    "workspace:get",
    "workspace:suggestNames",
    "workspace:archivePreview",
    "workspace:archive",
    "workspace:restore",
    "workspace:update",
    "github:getWorkspacePr",
    "github:getPrWorkspace",
    "github:getPrActivityPage",
    "github:listPrs",
    "github:listIssues",
    "github:findOpenPr",
    "github:listWorkspacePrs",
    "pty:write",
    "pty:resize",
    "pty:close",
    "pty:requestClose",
];
pub const STREAM_ROUTES: [&str; 3] = ["pty:open", "workspace:create", "workspace:archiveStream"];
pub const PTY_STREAM_ROUTE: &str = "pty:open";
const PROJECT_REGISTRATION_ROUTES: [&str; 3] =
    ["project:pickDirectory", "project:add", "project:remove"];
const PRIVATE_EVENT_STREAM_ROUTE: &str = "__harness:workspaceEvents";
const PRIVATE_RUNTIME_MODE_ROUTE: &str = "__harness:runtimeMode";
const MAX_ID_BYTES: usize = 128;
const MAX_CURSOR_BYTES: usize = 1_024;
const MAX_PAYLOAD_BYTES: usize = 64 * 1024;
const PROCESS_OBSERVATION_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevShellError {
    #[serde(rename = "__appError")]
    app_error: bool,
    code: String,
    message: String,
}

impl DevShellError {
    fn invalid() -> Self {
        Self {
            app_error: true,
            code: "invalid_input".to_owned(),
            message: "invalid development shell request".to_owned(),
        }
    }

    fn conflict() -> Self {
        Self {
            app_error: true,
            code: "conflict".to_owned(),
            message: "development shell request unavailable".to_owned(),
        }
    }

    fn internal() -> Self {
        Self {
            app_error: true,
            code: "internal".to_owned(),
            message: "development shell request failed".to_owned(),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DevShellInvokeRequest {
    #[serde(
        default,
        rename = "ordinaryEditToken",
        deserialize_with = "ordinary_resume_token"
    )]
    ordinary_edit_token: Option<String>,
    #[serde(
        default,
        rename = "ordinaryClearToken",
        deserialize_with = "ordinary_resume_token"
    )]
    ordinary_clear_token: Option<String>,
    #[serde(
        default,
        rename = "ordinaryExampleToken",
        deserialize_with = "ordinary_resume_token"
    )]
    ordinary_example_token: Option<String>,
    #[serde(
        default,
        rename = "ordinaryForkToken",
        deserialize_with = "ordinary_resume_token"
    )]
    ordinary_fork_token: Option<String>,
    channel: String,
    payload: Value,
}

impl DevShellInvokeRequest {
    fn permits_binding(&self, ordinary: bool) -> bool {
        match (
            &self.ordinary_edit_token,
            &self.ordinary_clear_token,
            &self.ordinary_example_token,
            &self.ordinary_fork_token,
        ) {
            (Some(_), None, None, None) => ordinary && chat_edit::write(&self.channel),
            (None, Some(_), None, None) => ordinary && ordinary_chat::clear_route(&self.channel),
            (None, None, Some(_), None) => ordinary && self.channel == chat_edit::CREATE,
            (None, None, None, Some(_)) => ordinary && self.channel == chat_actions::FORK,
            // The original fixtures require no private binding.
            (None, None, None, None) => !ordinary || !ordinary_chat::write(&self.channel),
            _ => false,
        }
    }

    fn binding(&self) -> ordinary_chat::Binding<'_> {
        if let Some(key) = self.ordinary_example_token.as_deref() {
            return ordinary_chat::Binding::Example(key);
        }
        ordinary_chat::Binding::Regular(
            self.ordinary_edit_token
                .as_deref()
                .or(self.ordinary_clear_token.as_deref())
                .or(self.ordinary_fork_token.as_deref()),
        )
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DevShellStreamRequest {
    id: String,
    channel: String,
    arg: Value,
    #[serde(
        default,
        rename = "resumeSourceTurnId",
        deserialize_with = "chat_resume::source"
    )]
    resume_source: Option<String>,
    #[serde(
        default,
        rename = "ordinaryResumeToken",
        deserialize_with = "ordinary_resume_token"
    )]
    ordinary_resume_token: Option<String>,
    #[serde(
        default,
        rename = "ordinarySendToken",
        deserialize_with = "ordinary_resume_token"
    )]
    ordinary_send_token: Option<String>,
    #[serde(
        default,
        rename = "ordinaryChildToken",
        deserialize_with = "ordinary_resume_token"
    )]
    ordinary_child_token: Option<String>,
    #[serde(
        default,
        rename = "forkStream",
        deserialize_with = "chat_fork_stream::envelope"
    )]
    fork_stream: Option<Value>,
}

fn ordinary_resume_token<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<String>, D::Error> {
    // Missing is allowed for Send. An explicit null must never downgrade a start.
    let token = String::deserialize(d)?;
    if token.len() != 32
        || !token
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
    {
        return Err(serde::de::Error::custom("invalid read binding"));
    }
    Ok(Some(token))
}

impl DevShellStreamRequest {
    fn permits_resume(&self, ordinary: bool, fixture: bool) -> bool {
        if self.ordinary_send_token.is_some() {
            return ordinary
                && !fixture
                && self.channel == chat_stream::START
                && self.fork_stream.is_none()
                && self.ordinary_resume_token.is_none()
                && self.ordinary_child_token.is_none()
                && self.resume_source.is_none();
        }
        if self.ordinary_child_token.is_some() {
            // Only the locked ledger can distinguish first, Send and Resume.
            return ordinary
                && !fixture
                && self.channel == chat_stream::START
                && self.fork_stream.is_none()
                && self.ordinary_resume_token.is_none();
        }
        match (&self.resume_source, &self.ordinary_resume_token) {
            (None, None) => true,
            (Some(_), token) => {
                self.channel == chat_stream::START
                    && self.fork_stream.is_none()
                    && if ordinary {
                        token.is_some() && !fixture
                    } else {
                        token.is_none() && fixture
                    }
            }
            _ => false,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DevShellCancelRequest {
    id: String,
}

// Constructed only after the route, argument and owner checks below.
// ManagedDevShell remains responsible for generation/feed and checkout grants.
struct DailyBackend<'a> {
    state: &'a ManagedDevShell,
    app: &'a AppHandle,
    owner: &'a str,
}

struct ValidatedStream {
    request: DevShellStreamRequest,
    sink: Channel<Value>,
}

impl Backend for DailyBackend<'_> {
    type Start = ValidatedStream;
    type Handle = String;
    type Error = String;

    fn ping(&self) -> Result<Value, String> {
        self.state
            .request(self.app, self.owner, "app:ping", Value::Null)
    }

    fn open(&self, start: ValidatedStream) -> Result<String, String> {
        let request = start.request;
        self.state.start_stream(
            self.app,
            self.owner,
            &request.id,
            &request.channel,
            request.arg,
            start.sink,
        )?;
        Ok(request.id)
    }

    fn cancel(&self, id: &String) -> Result<(), String> {
        self.state.cancel_stream(self.owner, id).map(|_| ())
    }
}

fn invalid_staging_paths(route: &str, payload: &Value) -> bool {
    let arg = &payload["arg"];
    matches!(route, git_staging::STAGE | git_staging::UNSTAGE)
        && arg["workspaceId"] == diff::WORKSPACE
        && diff::exact(arg, &["workspaceId", "paths"])
        && !arg["paths"]
            .as_array()
            .is_some_and(|paths| (1..=64).contains(&paths.len()) && paths.iter().all(diff::path))
}

#[tauri::command]
pub async fn dev_shell_invoke(
    window: WebviewWindow,
    state: State<'_, ManagedDevShell>,
    request: DevShellInvokeRequest,
) -> Result<Value, Value> {
    if state.workspace_review_enabled() {
        if let Some(read) = combined_diff::Read::parse(&request.channel) {
            let denied = || {
                let mut error = DevShellError::conflict();
                error.message = workspace_review::DENIED.into();
                error_value(error)
            };
            // Route rejected refreshes through the ledger before dispatch so
            // malformed bindings and capacity failures revoke the previous list.
            let arg = if request.permits_binding(true) {
                &request.payload
            } else {
                &Value::Null
            };
            let (ticket, permit) = state
                .combined_ticket(window.label(), read, arg)
                .ok_or_else(denied)?;
            let app = window.app_handle().clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                let _permit = permit;
                app.state::<ManagedDevShell>()
                    .combined_request(&app, ticket)
            })
            .await
            .ok()
            .flatten();
            return state.finish_combined(ticket, result).ok_or_else(denied);
        }
    }
    if !request.permits_binding(state.workspace_review_enabled()) {
        return Err(error_value(DevShellError::invalid()));
    }
    if request.channel == workspace_review::DISCOVER {
        if window.label() != "main" || !request.payload.is_null() {
            return Err(error_value(DevShellError::invalid()));
        }
        return Ok(json!(state.workspace_review_enabled()));
    }
    // A private checkout with additional files must never acquire the legacy
    // ordinary grants just because it uses the same renderer and event feed.
    if state.combined_only()
        && (window.label() != "main"
            || !(diff::base(&request.channel, &request.payload)
                || (request.payload.is_null()
                    && matches!(
                        request.channel.as_str(),
                        PRIVATE_RUNTIME_MODE_ROUTE
                            | agent_sign_in::DISCOVER
                            | diff::DISCOVER
                            | git_workbench::DISCOVER
                            | git_staging::DISCOVER
                            | fixture_runs::DISCOVER
                            | knowledge::DISCOVER
                            | chat::DISCOVER
                            | "__harness:fixtureGithubReadsEnabled"
                    ))))
    {
        return Err(error_value(DevShellError::conflict()));
    }
    if request.channel == offline_agents::ROUTE {
        let denied = || error_value(DevShellError::conflict());
        let (ticket, permit) = state
            .offline_agents_ticket(window.label(), &request.payload)
            .ok_or_else(denied)?;
        let app = window.app_handle().clone();
        let result = tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            app.state::<ManagedDevShell>()
                .offline_agents_request(&app, ticket, request.payload)
        })
        .await
        .ok()
        .flatten();
        return state
            .finish_offline_agents(ticket, result)
            .ok_or_else(denied);
    }
    if request.channel == offline_environment::ROUTE {
        let denied = || error_value(DevShellError::conflict());
        let (ticket, permit) = state
            .offline_environment_ticket(window.label(), &request.payload)
            .ok_or_else(denied)?;
        let app = window.app_handle().clone();
        let result = tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            app.state::<ManagedDevShell>().offline_environment_request(
                &app,
                ticket,
                request.payload,
            )
        })
        .await
        .ok()
        .flatten();
        return state
            .finish_offline_environment(ticket, result)
            .ok_or_else(denied);
    }
    if request.channel == offline_integrations::ROUTE {
        let denied = || error_value(DevShellError::conflict());
        let (ticket, permit) = state
            .offline_integrations_ticket(window.label(), &request.payload)
            .ok_or_else(denied)?;
        let app = window.app_handle().clone();
        let result = tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            app.state::<ManagedDevShell>().offline_integrations_request(
                &app,
                ticket,
                request.payload,
            )
        })
        .await
        .ok()
        .flatten();
        return state
            .finish_offline_integrations(ticket, result)
            .ok_or_else(denied);
    }
    if request.channel == analytics::DASHBOARD {
        let denied = || error_value(DevShellError::conflict());
        let (ticket, permit) = state
            .analytics_ticket(window.label(), &request.payload)
            .ok_or_else(denied)?;
        let app = window.app_handle().clone();
        let result = tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            app.state::<ManagedDevShell>()
                .analytics_request(&app, ticket)
        })
        .await
        .ok()
        .flatten();
        return state.finish_analytics(ticket, result).ok_or_else(denied);
    }
    if state.workspace_review_enabled() {
        if matches!(request.channel.as_str(), chat::TABS | chat::HISTORY)
            || ordinary_chat::write(&request.channel)
        {
            let denied = || error_value(DevShellError::conflict());
            let (ticket, permit) = state
                .ordinary_chat_ticket(
                    window.label(),
                    &request.channel,
                    &request.payload,
                    request.binding(),
                )
                .ok_or_else(denied)?;
            let app = window.app_handle().clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                let _permit = permit;
                app.state::<ManagedDevShell>()
                    .ordinary_chat_request(&app, ticket, request.payload)
            })
            .await
            .ok()
            .flatten();
            return state
                .finish_ordinary_chat(ticket, result)
                .ok_or_else(denied);
        }
        if let Some(read) = offline_github::Read::parse(&request.channel) {
            let denied = || error_value(DevShellError::conflict());
            let (ticket, permit) = state
                .offline_github_ticket(window.label(), read, &request.payload)
                .ok_or_else(denied)?;
            let app = window.app_handle().clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                let _permit = permit;
                app.state::<ManagedDevShell>()
                    .offline_github_request(&app, ticket)
            })
            .await
            .ok()
            .flatten();
            let reply = state
                .finish_offline_github(ticket, result)
                .ok_or_else(denied)?;
            // Only a verified one-shot marker denotes disconnected. Never
            // promote a remote exception or a lost feed to an account result.
            if read == offline_github::Read::Status {
                return Err(error_value(DevShellError {
                    app_error: true,
                    code: "integration".into(),
                    message: "no GitHub account connected".into(),
                }));
            }
            return Ok(reply);
        }
        if let Some(read) = workspace_review::Read::parse(&request.channel) {
            let denied = || {
                let mut error = DevShellError::conflict();
                error.message = workspace_review::DENIED.into();
                error_value(error)
            };
            // Only the exact public DTO admits a ticket. Do not preflight
            // refresh payloads here: even a rejected refresh retires its list.
            let (ticket, permit) = state
                .workspace_review_ticket(window.label(), read, &request.payload)
                .ok_or_else(denied)?;
            let app = window.app_handle().clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                let _permit = permit;
                app.state::<ManagedDevShell>()
                    .workspace_review_request(&app, ticket)
            })
            .await
            .ok()
            .flatten();
            return state
                .finish_workspace_review(ticket, result)
                .ok_or_else(denied);
        }
    }
    if matches!(
        request.channel.as_str(),
        diff::DISCOVER | git_workbench::DISCOVER | git_staging::DISCOVER
    ) {
        if window.label() != "main" || !request.payload.is_null() {
            return Err(error_value(DevShellError::invalid()));
        }
        if state.review_enabled() && !state.review_authorized(window.label()) {
            return Err(error_value(DevShellError::conflict()));
        }
        return Ok(json!(
            state.review_enabled()
                && state.workbench_enabled() == (request.channel == git_workbench::DISCOVER)
                && state.staging_enabled() == (request.channel == git_staging::DISCOVER)
        ));
    }
    if state.review_enabled() {
        let denied = || error_value(DevShellError::conflict());
        if !state.review_authorized(window.label()) || !bounded_payload(&request.payload) {
            return Err(denied());
        }
        // Move the permit into the worker. Cancelling an awaiting WebView
        // does not stop a running blocking task and must not free its slot.
        let app = window.app_handle().clone();
        if matches!(
            request.channel.as_str(),
            diff::MENU
                | diff::QUERY
                | diff::FILE
                | git_workbench::LIST
                | git_workbench::FILE
                | git_staging::STAGE
                | git_staging::UNSTAGE
        ) {
            let task = if state.staging_enabled() {
                if invalid_staging_paths(&request.channel, &request.payload) {
                    return Err(error_value(DevShellError::invalid()));
                }
                let reservation = state
                    .staging_ticket(window.label(), &request.channel, &request.payload)
                    .ok_or_else(denied)?;
                tauri::async_runtime::spawn_blocking(move || {
                    app.state::<ManagedDevShell>()
                        .staging_request(&app, reservation)
                })
            } else {
                let (ticket, permit) = state
                    .review_ticket(window.label(), &request.channel, &request.payload)
                    .ok_or_else(denied)?;
                tauri::async_runtime::spawn_blocking(move || {
                    let _permit = permit;
                    app.state::<ManagedDevShell>().review_request(
                        &app,
                        ticket,
                        &request.channel,
                        request.payload,
                    )
                })
            };
            return task.await.map_err(|_| denied())?.map_err(|e| {
                // Only these fixed preview reasons may leave the process boundary.
                let remote = remote_or_internal(e);
                if remote["code"] == "conflict"
                    && matches!(
                        remote["message"].as_str(),
                        Some("Binary file preview unavailable." | "File too large for preview.")
                    )
                {
                    let mut safe = denied();
                    safe["message"] = remote["message"].clone();
                    safe
                } else {
                    denied()
                }
            });
        }
        // Local discovery must survive an in-flight write on the old feed.
        if matches!(
            request.channel.as_str(),
            PRIVATE_RUNTIME_MODE_ROUTE | agent_sign_in::DISCOVER
        ) {
            return invoke_command(&app, state.inner(), "main", request);
        }
        if !diff::base(&request.channel, &request.payload) || !state.bootstrap_read_allowed() {
            return Err(denied());
        }
        let permit = diff::try_acquire().ok_or_else(denied)?;
        return tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            let state = app.state::<ManagedDevShell>();
            invoke_command(&app, state.inner(), "main", request)
        })
        .await
        .map_err(|_| denied())?;
    }
    if state.agent_sign_in_enabled()
        && (window.label() != "main"
            || !(agent_sign_in::permitted_regular_command(&request.channel)
                || matches!(
                    request.channel.as_str(),
                    PRIVATE_RUNTIME_MODE_ROUTE
                        | agent_sign_in::DISCOVER
                        | agent_sign_in::STATUS
                        | agent_sign_in::DISCONNECT
                )))
    {
        return Err(error_value(DevShellError::conflict()));
    }
    if state.chat_enabled()
        && (!state.chat_authorized(window.label())
            || !(matches!(
                request.channel.as_str(),
                PRIVATE_RUNTIME_MODE_ROUTE
                    | agent_sign_in::DISCOVER
                    | fixture_runs::DISCOVER
                    | knowledge::DISCOVER
                    | chat::DISCOVER
                    | chat_edit::DISCOVER
                    | chat_actions::DISCOVER
                    | chat_stream::DISCOVER
                    | chat_resume::DISCOVER
                    | chat_fork_stream::DISCOVER
            ) || chat::permits(&request.channel, &request.payload)
                || state.permits_edit(&request.channel, &request.payload)
                || (state.fork_streaming()
                    && request.channel == chat_actions::FORK
                    && chat_actions::permits(&request.channel, &request.payload))
                || (state.streaming()
                    && matches!(
                        request.channel.as_str(),
                        chat_stream::STOP | chat_stream::FORCE
                    ))))
    {
        return Err(error_value(DevShellError::conflict()));
    }
    if request.channel == sound_preview::ROUTE {
        return sound_preview::preview(&window, runtime_mode(), &request.payload)
            .await
            .map(|()| Value::Null)
            .map_err(|error| {
                error_value(match error {
                    sound_preview::PreviewError::Invalid => DevShellError::invalid(),
                    sound_preview::PreviewError::Unavailable => DevShellError::conflict(),
                })
            });
    }
    let registration = PROJECT_REGISTRATION_ROUTES.contains(&request.channel.as_str());
    if registration {
        if !valid_project_registration_command(
            runtime_mode(),
            window.label(),
            state.project_registration_enabled(),
            &request.channel,
            &request.payload,
        ) {
            return Err(error_value(DevShellError::invalid()));
        }
        if request.channel == "project:pickDirectory" {
            return state
                .pick_project_directory(&window)
                .await
                .map(|selection| json!(selection))
                .map_err(|_| error_value(DevShellError::conflict()));
        }
    }
    let app = window.app_handle().clone();
    let owner = window.label().to_owned();
    // Pin the calling registration before crossing onto the blocking pool.
    if state.workspace_review_enabled()
        && matches!(
            request.channel.as_str(),
            "workspace:list"
                | "workspace:get"
                | "workspace:archivePreview"
                | "workspace:archive"
                | "workspace:restore"
        )
    {
        let denied = || error_value(DevShellError::conflict());
        if !valid_runtime_command("synthetic", &request.channel, &request.payload) {
            return Err(error_value(DevShellError::invalid()));
        }
        let feed = state.chat_feed(&owner).ok_or_else(denied)?;
        let generation = if request.channel == "workspace:list" {
            None
        } else {
            Some(state.edit_generation().ok_or_else(denied)?)
        };
        return tauri::async_runtime::spawn_blocking(move || {
            app.state::<ManagedDevShell>()
                .ordinary_workspace_request(
                    &app,
                    feed,
                    generation,
                    &request.channel,
                    request.payload,
                )
                .map_err(remote_or_internal)
        })
        .await
        .map_err(|_| denied())?;
    }

    if state.fork_streaming()
        && (request.channel == chat_actions::FORK
            || (matches!(request.channel.as_str(), chat::TABS | chat::HISTORY)
                && chat::selector(&request.payload) == Some(chat::PRIMARY)))
    {
        let denied = || error_value(DevShellError::conflict());
        let ticket = state
            .fork_ticket(&owner, &request.channel, &request.payload)
            .ok_or_else(denied)?;
        return tauri::async_runtime::spawn_blocking(move || {
            app.state::<ManagedDevShell>().fork_request(
                &app,
                ticket,
                &request.channel,
                request.payload,
            )
        })
        .await
        .map_err(|_| denied())?
        .map_err(|_| denied());
    }
    if (state.streaming() || state.workspace_review_enabled())
        && matches!(
            request.channel.as_str(),
            chat::TABS | chat::HISTORY | chat_stream::STOP | chat_stream::FORCE
        )
    {
        let denied = || error_value(DevShellError::conflict());
        let feed = state.chat_feed(&owner).ok_or_else(denied)?;
        let ticket = if matches!(
            request.channel.as_str(),
            chat_stream::STOP | chat_stream::FORCE
        ) {
            state
                .capture_interrupt(feed, &request.payload)
                .map_err(|_| denied())?
        } else {
            None
        };
        return tauri::async_runtime::spawn_blocking(move || {
            app.state::<ManagedDevShell>().stream_request(
                &app,
                feed,
                ticket,
                &request.channel,
                request.payload,
            )
        })
        .await
        .map_err(|_| denied())?
        .map_err(|_| denied());
    }
    // Bind the request before leaving the invoking document. An old
    // callback cannot spend authority inherited from a replacement feed.
    let registration_scope = if state.workspace_review_enabled()
        && (registration
            || request.channel == "project:list"
            || (settings_boundary::ROUTES.contains(&request.channel.as_str())
                && request.payload["projectId"]
                    .as_str()
                    .is_some_and(|id| id != "dev-project")))
    {
        let denied = || error_value(DevShellError::conflict());
        let feed = state.chat_feed(&owner).ok_or_else(denied)?;
        let generation = if request.channel == "project:list" {
            None
        } else {
            Some(state.edit_generation().ok_or_else(denied)?)
        };
        Some((feed, generation))
    } else {
        None
    };
    let edit_feed = if state.permits_edit(&request.channel, &request.payload) {
        Some(
            state
                .chat_feed(&owner)
                .ok_or_else(|| error_value(DevShellError::conflict()))?,
        )
    } else {
        None
    };
    let ticket = match edit_feed {
        Some(feed) if request.channel != chat::TABS => Some(
            state
                .edit_ticket(feed, &request.channel, &request.payload)
                .ok_or_else(|| error_value(DevShellError::conflict()))?,
        ),
        _ => None,
    };
    // Sidecar requests wait on a bounded synchronous receiver. Keep those waits off both the
    // AppKit event loop and the executor that completes the directory sheet.
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<ManagedDevShell>();
        if let Some(feed) = edit_feed {
            state
                .edit_request(&app, feed, ticket, &request.channel, request.payload)
                .map_err(|_| error_value(DevShellError::conflict()))
        } else if registration {
            state
                .project_registration_request(
                    &app,
                    &owner,
                    &request.channel,
                    request.payload,
                    registration_scope,
                )
                .map_err(|error| {
                    if error == crate::project_registration::UNAVAILABLE {
                        error_value(DevShellError::conflict())
                    } else {
                        remote_or_internal(error)
                    }
                })
        } else {
            invoke_scoped_command(&app, state.inner(), &owner, request, registration_scope)
        }
    })
    .await
    .map_err(|_| error_value(DevShellError::internal()))?
}

fn valid_project_registration_command(
    mode: &str,
    owner: &str,
    enabled: bool,
    route: &str,
    payload: &Value,
) -> bool {
    if mode != "synthetic" || owner != "main" || !enabled || !bounded_payload(payload) {
        return false;
    }
    match route {
        "project:pickDirectory" => payload.is_null(),
        "project:add" => exact_object(payload, &["localPath"])
            .and_then(|object| object.get("localPath"))
            .and_then(Value::as_str)
            .is_some_and(|token| {
                token.len() == 32
                    && token
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
            }),
        "project:remove" => exact_object(payload, &["projectId"])
            .is_some_and(|object| valid_json_id(object.get("projectId"))),
        _ => false,
    }
}

fn invoke_command(
    app: &AppHandle,
    state: &ManagedDevShell,
    owner: &str,
    request: DevShellInvokeRequest,
) -> Result<Value, Value> {
    invoke_scoped_command(app, state, owner, request, None)
}

fn invoke_scoped_command(
    app: &AppHandle,
    state: &ManagedDevShell,
    owner: &str,
    request: DevShellInvokeRequest,
    registration_scope: Option<(usize, Option<u64>)>,
) -> Result<Value, Value> {
    validate_id(&request.channel, 64).map_err(error_value)?;
    if request.channel == chat_fork_stream::DISCOVER {
        if owner != "main" || !request.payload.is_null() {
            return Err(error_value(DevShellError::invalid()));
        }
        return Ok(json!(
            state.chat_authorized(owner) && state.fork_streaming()
        ));
    }
    if request.channel == chat_resume::DISCOVER {
        if owner != "main" || !request.payload.is_null() {
            return Err(error_value(DevShellError::invalid()));
        }
        return Ok(json!(state.chat_authorized(owner) && state.resuming()));
    }
    if request.channel == chat_stream::DISCOVER {
        if !request.payload.is_null() {
            return Err(error_value(DevShellError::invalid()));
        }
        return Ok(json!(state.chat_authorized(owner) && state.streaming()));
    }
    if request.channel == chat_actions::DISCOVER {
        if owner != "main" || !request.payload.is_null() {
            return Err(error_value(DevShellError::invalid()));
        }
        return Ok(json!(
            state.chat_authorized(owner) && state.chat_actions_enabled()
        ));
    }
    if request.channel == chat_edit::DISCOVER {
        if owner != "main" || !request.payload.is_null() {
            return Err(error_value(DevShellError::invalid()));
        }
        return Ok(json!(
            state.chat_authorized(owner) && state.chat_edit_enabled()
        ));
    }
    if request.channel == chat::DISCOVER {
        if owner != "main" || !request.payload.is_null() {
            return Err(error_value(DevShellError::invalid()));
        }
        return Ok(json!(state.chat_authorized(owner)));
    }
    if matches!(request.channel.as_str(), chat::TABS | chat::HISTORY) {
        if !state.chat_authorized(owner) || !bounded_payload(&request.payload) {
            return Err(error_value(DevShellError::conflict()));
        }
        let feed = state
            .chat_feed(owner)
            .ok_or_else(|| error_value(DevShellError::conflict()))?;
        let workspace = chat::selector(&request.payload)
            .ok_or_else(|| error_value(DevShellError::invalid()))?
            .to_owned();
        let response = state
            .request(app, owner, &request.channel, request.payload)
            .map_err(|_| error_value(DevShellError::conflict()))?;
        state
            .require_chat_feed(owner, feed)
            .map_err(|_| error_value(DevShellError::conflict()))?;
        if !bounded_payload(&response)
            || !state
                .chat_membership
                .accepts(&request.channel, &workspace, &response)
        {
            return Err(error_value(DevShellError::internal()));
        }
        return Ok(response);
    }
    if request.channel == PRIVATE_RUNTIME_MODE_ROUTE {
        if !request.payload.is_null() {
            return Err(error_value(DevShellError::invalid()));
        }
        return Ok(json!(runtime_mode()));
    }
    if matches!(
        request.channel.as_str(),
        knowledge::DISCOVER_REJECTION | knowledge::DISCOVER_APPROVAL
    ) {
        if owner != "main" || !request.payload.is_null() {
            return Err(error_value(DevShellError::invalid()));
        }
        return Ok(json!(if request.channel == knowledge::DISCOVER_APPROVAL {
            state.knowledge_approval_authorized(owner)
        } else {
            state.knowledge_rejection_authorized(owner)
        }));
    }
    if request.channel == knowledge::DISCOVER {
        if owner != "main" || !request.payload.is_null() {
            return Err(error_value(DevShellError::invalid()));
        }
        return Ok(json!(state.knowledge_authorized(owner)));
    }
    if knowledge::ROUTES.contains(&request.channel.as_str())
        || matches!(
            request.channel.as_str(),
            knowledge::REJECT | knowledge::ACCEPT
        )
    {
        use std::sync::atomic::Ordering;
        let approval = state.knowledge_approval_authorized(owner);
        let decisions = state.knowledge_rejection_authorized(owner)
            && matches!(
                request.channel.as_str(),
                knowledge::PROPOSALS | knowledge::REJECT
            );
        if !state.knowledge_authorized(owner)
            || !bounded_payload(&request.payload)
            || !(if request.channel == knowledge::ACCEPT {
                approval && knowledge::valid_acceptance(&request.payload)
            } else if request.channel == knowledge::REJECT {
                decisions && knowledge::valid_rejection(&request.payload)
            } else {
                knowledge::valid_request(&request.channel, &request.payload)
            })
        {
            return Err(error_value(DevShellError::invalid()));
        }
        let response = state
            .request(app, owner, &request.channel, request.payload.clone())
            .map_err(|error| {
                // A transport error or unrelated rejection cannot establish the missing-addon case.
                let rejected = remote_or_internal(error);
                if request.channel == knowledge::SEARCH && rejected == json!({
                    "__appError":true,"code":"conflict","message":"Offline Knowledge search is unavailable."
                }) {
                    state.knowledge_errors.fetch_add(1, Ordering::Release);
                    return rejected;
                }
                error_value(DevShellError::conflict())
            })?;
        if !state.knowledge_authorized(owner) || !bounded_payload(&response) {
            return Err(error_value(DevShellError::internal()));
        }
        let projected = if approval {
            if !state.knowledge_approval_authorized(owner) {
                return Err(error_value(DevShellError::conflict()));
            }
            knowledge::project_approval(
                &request.channel,
                &request.payload,
                response,
                &state.knowledge_revision,
            )
        } else if decisions {
            if !state.knowledge_rejection_authorized(owner) {
                return Err(error_value(DevShellError::conflict()));
            }
            knowledge::project_decisions(&request.channel, &request.payload, response)
        } else {
            knowledge::project_response(&request.channel, &request.payload, response)
        }
        .ok_or_else(|| error_value(DevShellError::internal()))?;
        return Ok(match projected {
            knowledge::Projection::Public(value) => value,
            knowledge::Projection::NativeSearch(results) => {
                state.knowledge_searches.fetch_add(1, Ordering::Release);
                results
            }
        });
    }
    if request.channel == fixture_runs::DISCOVER {
        if owner != "main" || !request.payload.is_null() {
            return Err(error_value(DevShellError::invalid()));
        }
        return Ok(json!(state.fixture_runs_authorized(owner)));
    }
    if request.channel == agent_sign_in::DISCOVER {
        if owner != "main" || !request.payload.is_null() {
            return Err(error_value(DevShellError::invalid()));
        }
        // Report the selected mode even if the console session changes. The transport must
        // continue restricting the auth-only window while the native broker denies auth.
        return Ok(json!(state.agent_sign_in_enabled()));
    }
    if matches!(
        request.channel.as_str(),
        agent_sign_in::STATUS | agent_sign_in::DISCONNECT
    ) {
        if !state.agent_sign_in_authorized(owner) {
            return Err(error_value(DevShellError::conflict()));
        }
        if !agent_sign_in::permits_command(&request.channel, &request.payload) {
            return Err(error_value(DevShellError::invalid()));
        }
        let response = state
            .request(app, owner, &request.channel, request.payload)
            .map_err(|_| error_value(DevShellError::conflict()))?;
        let valid = if request.channel == agent_sign_in::STATUS {
            agent_sign_in::valid_status(&response)
        } else {
            response.is_null()
        };
        if !valid || !state.agent_sign_in_authorized(owner) {
            return Err(error_value(DevShellError::internal()));
        }
        return Ok(response);
    }
    let mode = runtime_mode();
    let github_picker = matches!(
        request.channel.as_str(),
        "github:listWorkspacePrs" | "github:findOpenPr"
    );
    if request.channel == "__harness:fixtureGithubReadsEnabled" || github_picker {
        if owner != "main" {
            return Err(error_value(DevShellError::invalid()));
        }
        let enabled =
            mode == "synthetic" && !state.agent_sign_in_enabled() && state.github_fixture_enabled();
        if !github_picker {
            if !request.payload.is_null() {
                return Err(error_value(DevShellError::invalid()));
            }
            return Ok(json!(enabled));
        }
        if !enabled {
            return Err(error_value(DevShellError::conflict()));
        }
    }
    if request.channel == "pty:requestClose" && (owner != "main" || state.agent_sign_in_enabled()) {
        return Err(error_value(DevShellError::invalid()));
    }
    if matches!(request.channel.as_str(), "run:list" | "run:stop") {
        if !state.fixture_runs_authorized(owner)
            || !bounded_payload(&request.payload)
            || !fixture_runs::valid_request(&request.channel, &request.payload)
        {
            return Err(error_value(DevShellError::invalid()));
        }
        let result = state
            .request(app, owner, &request.channel, request.payload)
            .map_err(|_| error_value(DevShellError::conflict()))?;
        if !state.fixture_runs_authorized(owner)
            || !(if request.channel == "run:list" {
                fixture_runs::valid_list(&result)
            } else {
                result.is_null()
            })
        {
            return Err(error_value(DevShellError::internal()));
        }
        return Ok(result);
    }
    let settings = settings_boundary::ROUTES.contains(&request.channel.as_str());
    let scope = if settings {
        settings_boundary::Scope::for_request(
            state.project_registration_enabled(),
            state.knowledge_authorized(owner),
            &request.payload,
        )
    } else {
        settings_boundary::Scope::Ordinary
    };
    let allowed = if settings {
        bounded_payload(&request.payload)
            && settings_boundary::allows_request(
                mode,
                owner,
                scope,
                &request.channel,
                &request.payload,
            )
    } else {
        valid_runtime_command(mode, &request.channel, &request.payload)
    };
    if !allowed {
        return Err(error_value(DevShellError::invalid()));
    }
    let route = request.channel;
    let payload = request.payload;
    let requested_pr = payload["number"].as_u64();
    if mode == IMPORTED_REPOSITORY_MODE && route == "project:getCurrentBranch" {
        let project_id = payload["projectId"]
            .as_str()
            .ok_or_else(|| error_value(DevShellError::invalid()))?;
        let branch = state
            .repository_branch(app, owner, project_id)
            .map_err(|_| error_value(DevShellError::conflict()))?;
        return Ok(json!({ "branch": branch }));
    }
    let imported = is_imported_mode(mode);
    let selector = match route.as_str() {
        "workspace:list" => payload["projectId"].as_str(),
        "workspace:get" | "workspace:restore" | "workspace:update" => payload["id"].as_str(),
        _ => None,
    }
    .map(str::to_owned);
    let registered_settings = settings
        && payload["projectId"]
            .as_str()
            .is_some_and(|id| id != "dev-project");
    let response =
        (if registered_settings || (route == "project:list" && state.workspace_review_enabled()) {
            state.project_registration_request(app, owner, &route, payload, registration_scope)
        } else if route == "app:ping" {
            DailyBackend { state, app, owner }.ping()
        } else {
            state.request(app, owner, &route, payload)
        })
        .map_err(|error| {
            if imported {
                error_value(DevShellError::internal())
            } else if settings {
                if error == crate::project_registration::UNAVAILABLE {
                    return error_value(DevShellError::conflict());
                }
                let error = remote_or_internal(error);
                if settings_boundary::valid_error(&error) {
                    error
                } else {
                    error_value(DevShellError::internal())
                }
            } else {
                remote_or_internal(error)
            }
        })?;
    if imported && !valid_imported_response(&route, selector.as_deref(), &response) {
        return Err(error_value(DevShellError::internal()));
    }
    if (route == "pty:requestClose" && !response.is_boolean())
        || (github_picker && !valid_picker_response(requested_pr, &response))
    {
        return Err(error_value(DevShellError::internal()));
    }
    if settings
        && ((scope == settings_boundary::Scope::Knowledge && !state.knowledge_authorized(owner))
            || !bounded_payload(&response)
            || !settings_boundary::valid_response(scope, &route, &response))
    {
        return Err(error_value(DevShellError::internal()));
    }
    if !imported
        && !crate::supervisor::valid_workspace_response(&route, selector.as_deref(), &response)
    {
        return Err(error_value(DevShellError::internal()));
    }
    Ok(response)
}

fn valid_imported_response(route: &str, selector: Option<&str>, response: &Value) -> bool {
    let text = |value: &Value, maximum| {
        value
            .as_str()
            .is_some_and(|s| validate_id(s, maximum).is_ok())
    };
    let workspace = |value: &Value| {
        let fields = [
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
        value.as_object().is_some_and(|object| {
            object.len() == fields.len() && fields.iter().all(|key| object.contains_key(*key))
        }) && text(&value["id"], MAX_ID_BYTES)
            && text(&value["projectId"], MAX_ID_BYTES)
            && text(&value["name"], 512)
            && text(&value["branch"], 512)
            && text(&value["baseBranch"], 512)
            && (value["worktreePath"].is_null()
                || value["worktreePath"] == "imported://profile/workspace")
            && matches!(
                value["status"].as_str(),
                Some("idle" | "working" | "needs_attention" | "running" | "archived")
            )
            && (value["sourceKind"].is_null()
                || matches!(
                    value["sourceKind"].as_str(),
                    Some("none" | "branch" | "pr" | "github_issue" | "linear_issue" | "jira_issue")
                ))
            && (value["sourceRef"].is_null()
                || (value["sourceKind"] == "branch" && value["sourceRef"] == value["branch"]))
            && matches!(
                value["harness"].as_str(),
                Some("claude_code" | "codex" | "cursor")
            )
            && (value["port"].is_null()
                || value["port"]
                    .as_u64()
                    .is_some_and(|n| (1..=65535).contains(&n)))
            && value["createdAt"].is_i64()
            && (value["archivedAt"].is_null() || value["archivedAt"].is_i64())
            && (value["prNumber"].is_null() || value["prNumber"].as_u64().is_some_and(|n| n > 0))
            && matches!(value["location"].as_str(), Some("worktree" | "project"))
            && value["isUnread"].is_boolean()
            && value["isPinned"].is_boolean()
            && value["jiraIssue"].is_null()
    };
    match route {
        "app:ping" => response == "ok",
        "project:list" => response.as_array().is_some_and(|rows| {
            rows.len() <= 512
                && rows.iter().all(|p| {
                    p.as_object().is_some_and(|object| object.len() == 6)
                        && text(&p["id"], MAX_ID_BYTES)
                        && text(&p["name"], 512)
                        && text(&p["defaultBranch"], 512)
                        && p["repoPath"] == "imported://profile/project"
                        && p["originUrl"] == ""
                        && p["createdAt"].is_i64()
                })
        }),
        "workspace:list" => {
            selector.is_some()
                && response.as_array().is_some_and(|rows| {
                    rows.len() <= 2048
                        && rows
                            .iter()
                            .all(|w| workspace(w) && w["projectId"].as_str() == selector)
                })
        }
        "workspace:get" => {
            selector.is_some()
                && (response.is_null()
                    || (workspace(response) && response["id"].as_str() == selector))
        }
        _ => false,
    }
}

#[tauri::command]
pub fn dev_shell_stream_start(
    window: WebviewWindow,
    state: State<'_, ManagedDevShell>,
    request: DevShellStreamRequest,
    on_event: Channel<Value>,
) -> Result<(), Value> {
    if state.combined_only()
        && (window.label() != "main" || request.channel != PRIVATE_EVENT_STREAM_ROUTE)
    {
        return Err(error_value(DevShellError::conflict()));
    }
    validate_id(&request.id, MAX_ID_BYTES).map_err(error_value)?;
    if !bounded_payload(&request.arg) {
        return Err(error_value(DevShellError::invalid()));
    }
    if is_imported_mode(runtime_mode()) {
        return Err(error_value(DevShellError::conflict()));
    }
    if state.agent_sign_in_enabled() && window.label() != "main" {
        return Err(error_value(DevShellError::conflict()));
    }
    if request.fork_stream.is_some()
        && (!state.fork_streaming() || request.channel != chat_stream::START)
    {
        return Err(error_value(DevShellError::conflict()));
    }
    if !request.permits_resume(state.workspace_review_enabled(), state.resuming()) {
        return Err(error_value(DevShellError::conflict()));
    }
    if (state.streaming() || state.workspace_review_enabled())
        && request.channel == chat_stream::START
    {
        return state
            .start_chat(
                window.label(),
                &request.id,
                request.arg,
                (
                    request.resume_source.as_deref(),
                    request
                        .ordinary_resume_token
                        .as_deref()
                        .or(request.ordinary_send_token.as_deref()),
                    request.ordinary_child_token.as_deref(),
                ),
                request.fork_stream.as_ref(),
                on_event,
            )
            .map_err(|_| error_value(DevShellError::conflict()));
    }
    if state.review_enabled()
        && (!state.review_authorized(window.label())
            || request.channel != PRIVATE_EVENT_STREAM_ROUTE)
    {
        return Err(error_value(DevShellError::conflict()));
    }
    if state.chat_enabled()
        && (!state.chat_authorized(window.label()) || request.channel != PRIVATE_EVENT_STREAM_ROUTE)
    {
        return Err(error_value(DevShellError::conflict()));
    }
    if request.channel == PRIVATE_EVENT_STREAM_ROUTE {
        if !request.arg.is_null() {
            return Err(error_value(DevShellError::invalid()));
        }
        return state
            .register_event_feed(window.label(), &request.id, on_event)
            .map_err(|_| error_value(DevShellError::conflict()));
    }
    let allowed = if state.agent_sign_in_enabled() {
        request.channel == agent_sign_in::LOGIN
            && state.agent_sign_in_authorized(window.label())
            && agent_sign_in::valid_stream_id(&request.id)
            && agent_sign_in::login_provider(&request.arg).is_some()
    } else if request.channel == "run:start" {
        state.fixture_runs_authorized(window.label())
            && fixture_runs::valid_request(&request.channel, &request.arg)
    } else {
        STREAM_ROUTES.contains(&request.channel.as_str())
            && (valid_stream_shape(&request.channel, &request.arg)
                || (request.channel == "workspace:create"
                    && state.workspace_review_enabled()
                    && state.chat_feed(window.label()).is_some()
                    && valid_project_create(&request.arg)))
    };
    if !allowed {
        return Err(error_value(DevShellError::invalid()));
    }
    DailyBackend {
        state: &state,
        app: window.app_handle(),
        owner: window.label(),
    }
    .open(ValidatedStream {
        request,
        sink: on_event,
    })
    .map(|_| ())
    .map_err(|_| error_value(DevShellError::conflict()))
}

pub(crate) fn runtime_mode() -> &'static str {
    match std::env::var(PROFILE_MODE_ENV).as_deref() {
        Ok(IMPORTED_PROFILE_MODE) => IMPORTED_PROFILE_MODE,
        Ok(IMPORTED_REPOSITORY_MODE) => IMPORTED_REPOSITORY_MODE,
        _ => "synthetic",
    }
}

#[tauri::command]
pub async fn dev_shell_stream_cancel(
    window: WebviewWindow,
    state: State<'_, ManagedDevShell>,
    request: DevShellCancelRequest,
) -> Result<Option<bool>, Value> {
    validate_id(&request.id, MAX_ID_BYTES).map_err(error_value)?;
    if state.agent_sign_in_enabled() {
        let app = window.app_handle().clone();
        let owner = window.label().to_owned();
        return tauri::async_runtime::spawn_blocking(move || {
            app.state::<ManagedDevShell>()
                .cancel_stream_after_cleanup(&owner, &request.id)
                .map(Some)
                .map_err(|_| error_value(DevShellError::conflict()))
        })
        .await
        .map_err(|_| error_value(DevShellError::internal()))?;
    }
    DailyBackend {
        state: &state,
        app: window.app_handle(),
        owner: window.label(),
    }
    .cancel(&request.id)
    .map(|_| None)
    .map_err(|_| error_value(DevShellError::internal()))
}

fn validate_id(value: &str, maximum: usize) -> Result<(), DevShellError> {
    if value.is_empty() || value.len() > maximum || value.chars().any(char::is_control) {
        Err(DevShellError::invalid())
    } else {
        Ok(())
    }
}

fn bounded_payload(value: &Value) -> bool {
    serde_json::to_vec(value).is_ok_and(|bytes| bytes.len() <= MAX_PAYLOAD_BYTES)
}

fn exact_object<'a>(value: &'a Value, keys: &[&str]) -> Option<&'a serde_json::Map<String, Value>> {
    let object = value.as_object()?;
    (object.len() == keys.len() && object.keys().all(|key| keys.contains(&key.as_str())))
        .then_some(object)
}

fn valid_runtime_command(mode: &str, channel: &str, payload: &Value) -> bool {
    if !bounded_payload(payload) {
        return false;
    }
    if settings_boundary::ROUTES.contains(&channel) {
        return settings_boundary::allows_request(
            mode,
            "main",
            settings_boundary::Scope::Ordinary,
            channel,
            payload,
        );
    }
    if !COMMAND_ROUTES.contains(&channel) {
        return false;
    }
    if mode == IMPORTED_REPOSITORY_MODE && channel == "project:getCurrentBranch" {
        return exact_object(payload, &["projectId"]).is_some_and(|object| {
            object
                .get("projectId")
                .and_then(Value::as_str)
                .is_some_and(|id| {
                    validate_id(id, MAX_ID_BYTES).is_ok()
                        && id.trim_matches(|character: char| {
                            character.is_whitespace() || character == '\u{feff}'
                        }) == id
                })
        });
    }
    if is_imported_mode(mode)
        && !matches!(
            channel,
            "app:ping" | "project:list" | "workspace:list" | "workspace:get"
        )
    {
        return false;
    }
    valid_command_shape(channel, payload)
}

fn valid_picker_response(requested: Option<u64>, response: &Value) -> bool {
    let valid_row = |row: &Value| {
        let text = |key: &str, max| row[key].as_str().is_some_and(|s| s.len() <= max);
        matches!(row["number"].as_u64(), Some(1..=2_147_483_647))
            && text("title", 2048)
            && text("url", 2048)
            && row["url"]
                .as_str()
                .is_some_and(|s| s.starts_with("https://github.com/"))
            && (row.get("author").is_none() || text("author", 128))
            && (row.get("updatedAt").is_none() || text("updatedAt", 64))
            && row.as_object().is_some_and(|r| {
                r.keys().all(|k| {
                    matches!(
                        k.as_str(),
                        "number" | "title" | "url" | "author" | "updatedAt"
                    )
                })
            })
    };
    // The authenticated decoder already enforces MAX_RESPONSE_FRAME_BYTES.
    // A full page of UTF-8 titles can exceed the smaller request budget.
    match requested {
        Some(number) => response.is_null() || (response["number"] == number && valid_row(response)),
        None => response
            .as_array()
            .is_some_and(|rows| rows.len() <= 100 && rows.iter().all(valid_row)),
    }
}

fn valid_command_shape(channel: &str, payload: &Value) -> bool {
    match channel {
        "app:ping" | "project:list" => payload.is_null(),
        "workspace:list" => exact_object(payload, &["projectId"])
            .or_else(|| exact_object(payload, &["projectId", "includeArchived"]))
            .is_some_and(|object| {
                valid_json_id(object.get("projectId"))
                    && object.get("includeArchived").is_none_or(Value::is_boolean)
            }),
        "workspace:get" | "pty:close" => exact_object(
            payload,
            &[if channel == "workspace:get" {
                "id"
            } else {
                "ptyId"
            }],
        )
        .is_some_and(|object| {
            valid_json_id(object.get(if channel == "workspace:get" {
                "id"
            } else {
                "ptyId"
            }))
        }),
        "project:listBranches" | "project:getCurrentBranch" | "workspace:suggestNames" => {
            exact_object(payload, &["projectId"]).is_some_and(|object| {
                object.get("projectId").and_then(Value::as_str) == Some("dev-project")
            })
        }
        "workspace:archivePreview" | "workspace:archive" | "workspace:restore" => {
            exact_object(payload, &["id"]).is_some_and(|object| valid_json_id(object.get("id")))
        }
        "workspace:update" => valid_workspace_update(payload),
        "github:getWorkspacePr" | "github:getPrWorkspace" => {
            exact_object(payload, &["workspaceId"])
                .is_some_and(|object| valid_json_id(object.get("workspaceId")))
        }
        "github:getPrActivityPage" => exact_object(payload, &["workspaceId", "cursor"])
            .is_some_and(|object| {
                valid_json_id(object.get("workspaceId"))
                    && object
                        .get("cursor")
                        .and_then(Value::as_str)
                        .is_some_and(|cursor| validate_id(cursor, MAX_CURSOR_BYTES).is_ok())
            }),
        "github:listPrs" | "github:listIssues" => exact_object(payload, &["projectId"])
            .is_some_and(|object| valid_json_id(object.get("projectId"))),
        "github:listWorkspacePrs" => *payload == json!({"projectId":"dev-project"}),
        "github:findOpenPr" => {
            exact_object(payload, &["projectId", "number"]).is_some()
                && payload["projectId"] == "dev-project"
                && matches!(payload["number"].as_u64(), Some(1..=2_147_483_647))
        }
        "pty:requestClose" => {
            exact_object(payload, &["ptyId"]).is_some()
                && payload["ptyId"].as_str().is_some_and(|id| {
                    id.len() == 36
                        && id.bytes().enumerate().all(|(i, c)| match i {
                            8 | 13 | 18 | 23 => c == b'-',
                            14 => c == b'4',
                            19 => matches!(c, b'8' | b'9' | b'a' | b'b'),
                            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(&c),
                        })
                })
        }
        "pty:write" => exact_object(payload, &["ptyId", "data"]).is_some_and(|object| {
            valid_json_id(object.get("ptyId"))
                && object
                    .get("data")
                    .and_then(Value::as_str)
                    .is_some_and(|data| data.len() <= MAX_PAYLOAD_BYTES)
        }),
        "pty:resize" => exact_object(payload, &["ptyId", "cols", "rows"]).is_some_and(|object| {
            valid_json_id(object.get("ptyId"))
                && bounded_dimension(object.get("cols"), 20, 500)
                && bounded_dimension(object.get("rows"), 5, 200)
        }),
        _ => false,
    }
}

fn valid_workspace_update(value: &Value) -> bool {
    let Some(object) = value.as_object() else {
        return false;
    };
    const KEYS: [&str; 6] = [
        "id",
        "name",
        "renameBranch",
        "status",
        "isUnread",
        "isPinned",
    ];
    if object.len() < 2 || object.keys().any(|key| !KEYS.contains(&key.as_str())) {
        return false;
    }
    valid_json_id(object.get("id"))
        && object.get("name").is_none_or(|value| {
            value
                .as_str()
                .is_some_and(|name| validate_id(name, 128).is_ok())
        })
        && object.get("renameBranch").is_none_or(Value::is_boolean)
        && object.get("status").is_none_or(|value| {
            value.as_str().is_some_and(|status| {
                matches!(
                    status,
                    "idle" | "working" | "needs_attention" | "running" | "archived"
                )
            })
        })
        && object.get("isUnread").is_none_or(Value::is_boolean)
        && object.get("isPinned").is_none_or(Value::is_boolean)
}

fn valid_stream_shape(channel: &str, value: &Value) -> bool {
    match channel {
        PTY_STREAM_ROUTE => valid_pty_open(value),
        "workspace:create" => valid_workspace_create(value),
        "workspace:archiveStream" => {
            exact_object(value, &["id"]).is_some_and(|object| valid_json_id(object.get("id")))
        }
        _ => false,
    }
}

fn valid_project_create(value: &Value) -> bool {
    exact_object(value, &["projectId", "location", "sourceKind"])
        .or_else(|| exact_object(value, &["projectId", "location", "sourceKind", "name"]))
        .is_some_and(|object| {
            object["projectId"] == "dev-project"
                && object["location"] == "project"
                && object["sourceKind"] == "branch"
                && object
                    .get("name")
                    .is_none_or(|name| bounded_string(Some(name), 128))
        })
}

fn valid_workspace_create(value: &Value) -> bool {
    let Some(object) = value.as_object() else {
        return false;
    };
    const REQUIRED: [&str; 7] = [
        "projectId",
        "name",
        "worktreeName",
        "branch",
        "baseBranch",
        "sourceKind",
        "location",
    ];
    const ALLOWED: [&str; 8] = [
        "projectId",
        "name",
        "worktreeName",
        "branch",
        "baseBranch",
        "harness",
        "sourceKind",
        "location",
    ];
    if !REQUIRED.iter().all(|key| object.contains_key(*key))
        || object.keys().any(|key| !ALLOWED.contains(&key.as_str()))
    {
        return false;
    }
    object.get("projectId").and_then(Value::as_str) == Some("dev-project")
        && bounded_string(object.get("name"), 128)
        && bounded_worktree_name(object.get("worktreeName"))
        && bounded_git_name(object.get("branch"))
        && bounded_git_name(object.get("baseBranch"))
        && object.get("sourceKind").and_then(Value::as_str) == Some("branch")
        && object.get("location").and_then(Value::as_str) == Some("worktree")
        && object.get("harness").is_none_or(|value| {
            value
                .as_str()
                .is_some_and(|harness| matches!(harness, "claude_code" | "codex" | "cursor"))
        })
}

fn bounded_string(value: Option<&Value>, maximum: usize) -> bool {
    value
        .and_then(Value::as_str)
        .is_some_and(|value| !value.trim().is_empty() && validate_id(value, maximum).is_ok())
}

fn bounded_git_name(value: Option<&Value>) -> bool {
    bounded_string(value, 255)
        && value.and_then(Value::as_str).is_some_and(|value| {
            !value.starts_with('-')
                && !value.starts_with('/')
                && !value.ends_with('/')
                && !value.contains("..")
                && !value.contains("@{")
                && !value.contains("//")
                && !value.bytes().any(|byte| {
                    matches!(byte, b' ' | b'~' | b'^' | b':' | b'?' | b'*' | b'[' | b'\\')
                })
        })
}

fn bounded_worktree_name(value: Option<&Value>) -> bool {
    value.and_then(Value::as_str).is_some_and(|value| {
        !value.is_empty()
            && value.len() <= 63
            && !value.starts_with('-')
            && !value.ends_with('-')
            && value
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
    })
}

fn valid_pty_open(value: &Value) -> bool {
    exact_object(value, &["workspaceId"])
        .or_else(|| exact_object(value, &["workspaceId", "cols"]))
        .or_else(|| exact_object(value, &["workspaceId", "rows"]))
        .or_else(|| exact_object(value, &["workspaceId", "cols", "rows"]))
        .is_some_and(|object| {
            valid_json_id(object.get("workspaceId"))
                && object
                    .get("cols")
                    .is_none_or(|value| bounded_dimension(Some(value), 20, 500))
                && object
                    .get("rows")
                    .is_none_or(|value| bounded_dimension(Some(value), 5, 200))
        })
}

fn valid_json_id(value: Option<&Value>) -> bool {
    value
        .and_then(Value::as_str)
        .is_some_and(|value| validate_id(value, MAX_ID_BYTES).is_ok())
}

fn bounded_dimension(value: Option<&Value>, minimum: i64, maximum: i64) -> bool {
    value
        .and_then(Value::as_i64)
        .is_some_and(|value| (minimum..=maximum).contains(&value))
}

fn error_value(error: DevShellError) -> Value {
    serde_json::to_value(error).unwrap_or_else(|_| {
        json!({"__appError":true,"code":"internal","message":"development shell request failed"})
    })
}

fn remote_or_internal(error: String) -> Value {
    error
        .strip_prefix("remote:")
        .and_then(|encoded| serde_json::from_str(encoded).ok())
        .unwrap_or_else(|| error_value(DevShellError::internal()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SmokeResult {
    schema_version: u32,
    status: &'static str,
    route_count: usize,
    event_count: usize,
    renderer_booted: bool,
    renderer_terminal_opened: bool,
    renderer_event_feed_registered: bool,
    renderer_lifecycle_observed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    renderer_project_registration_observed: Option<bool>,
    terminal_started_first: bool,
    unicode: bool,
    resize: bool,
    backpressure: bool,
    explicit_pty_closed: bool,
    abort_closed: bool,
    crash_failed_once: bool,
    post_restart_terminal_opened: bool,
    second_crash_failed_once: bool,
    circuit_open_rejected: bool,
    restart_count: u64,
    deterministic_shutdown: bool,
    lifecycle_reads: bool,
    create_progress_ordered: bool,
    created_event_before_chunk: bool,
    update_events_ordered: bool,
    archive_preview_protected: bool,
    archive_progress_ordered: bool,
    archived_event_before_complete: bool,
    restore_observed: bool,
    event_feed_survived_restart: bool,
    runtime_profile_reused: bool,
    mutation_not_replayed: bool,
    cancellation_compensated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    github_fixture_enabled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    github_workspace_pr_read: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    github_workspace_read: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    github_pr_list_read: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    github_issue_list_read: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    github_activity_page_read: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    github_activity_page_status: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    credential_reacquired_after_restart: Option<bool>,
}

struct LifecycleSmokeEvidence {
    workspace_id: String,
    event_messages: Arc<Mutex<Vec<Value>>>,
    lifecycle_reads: bool,
    create_progress_ordered: bool,
    created_event_before_chunk: bool,
    update_events_ordered: bool,
    archive_preview_protected: bool,
    archive_progress_ordered: bool,
    archived_event_before_complete: bool,
    cancellation_compensated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PidLedger {
    schema_version: u32,
    process_count: usize,
    process_group_count: usize,
    destination_root_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportedProfileSmokeResult {
    schema_version: u32,
    status: &'static str,
    route_count: usize,
    project_count: usize,
    workspace_count: usize,
    mutation_denied: bool,
    streams_denied: bool,
    events_disabled: bool,
    paths_redacted: bool,
    restart_count: u64,
    deterministic_shutdown: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    repository: Option<RepositorySmokeResult>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RepositorySmokeResult {
    renderer_branch_observed: bool,
    mismatched_project_denied: bool,
    grant_revoked_after_restart: bool,
    read_boundary_preserved: bool,
}

pub(crate) fn run_settings_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
    mut verify_renderer: impl FnMut(&str, bool) -> Result<(), String>,
) -> Result<(), String> {
    if runtime_mode() != "synthetic"
        || state.github_fixture_enabled()
        || state.project_registration_enabled()
    {
        return Err("settings smoke requires the default synthetic fixture".to_owned());
    }
    verify_renderer("edit", false)?;
    let counts = state.settings_smoke_counts();
    if counts != (3, 3) {
        return Err("settings smoke commit or event count mismatch".to_owned());
    }
    verify_renderer("reload", true)?;
    let first = state
        .destination_root()
        .ok_or("settings smoke startup unavailable")?;
    process_observation_barrier("first-crash")?;
    if !state.force_crash_for_smoke() {
        return Err("settings smoke crash proof failed".to_owned());
    }
    let deadline = Instant::now() + PROCESS_OBSERVATION_TIMEOUT;
    while state.snapshot()["running"] == true {
        if Instant::now() >= deadline {
            return Err("settings smoke crash proof timed out".to_owned());
        }
        thread::sleep(Duration::from_millis(10));
    }
    state.request(app, "settings-smoke", "app:ping", Value::Null)?;
    let second = state
        .destination_root()
        .ok_or("settings smoke restart unavailable")?;
    if first == second || first.exists() || state.snapshot()["restartCount"] != 1 {
        return Err("settings smoke restart proof failed".to_owned());
    }
    process_observation_barrier("post-restart")?;
    verify_renderer("restart", true)?;
    if state.settings_smoke_counts() != counts || state.integrations_requested() {
        return Err("settings smoke replay detected".to_owned());
    }
    state.shutdown();
    if state.snapshot()["running"] != false || second.exists() {
        return Err("settings smoke shutdown proof failed".to_owned());
    }
    write_marker(
        "HARNESS_TAURI_DEV_SHELL_PID_LEDGER",
        &PidLedger {
            schema_version: 3,
            process_count: 2,
            process_group_count: 2,
            destination_root_count: 2,
        },
    )?;
    write_marker(
        "HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT",
        &json!({
            "schemaVersion": 1, "status": "passed", "routeCount": settings_boundary::ROUTES.len(),
            "restartCount": 1, "themeApplied": true, "branchSuggestionApplied": true,
            "projectLayerSaved": true, "unavailableSectionReached": true, "reloadVerified": true,
            "restartVerified": true, "noReplay": true, "deterministicShutdown": true
        }),
    )
}

pub(crate) fn run_review_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
    mut renderer: impl FnMut(&str, bool) -> Result<(), String>,
) -> Result<(), String> {
    let phase = state.review_phase().ok_or("diff phase missing")?;
    if state.staging_enabled() {
        return run_staging_smoke(state, renderer, phase);
    }
    let active_read = || -> Result<(), String> {
        #[cfg(target_os = "macos")]
        {
            let deadline = Instant::now() + Duration::from_secs(2);
            while Instant::now() < deadline {
                if state.review_child_active() {
                    thread::sleep(Duration::from_millis(70));
                    if state.review_child_active() {
                        return Ok(());
                    }
                }
                thread::sleep(Duration::from_millis(10));
            }
        }
        Err("diff child missing".into())
    };
    renderer("initial", false)?;
    let first = state.destination_root().ok_or("diff destination missing")?;
    let feed = state.review_feed("main").ok_or("diff feed missing")?;
    process_observation_barrier("first-crash")?;
    let (destination, restarts) = if phase == "workflow" {
        renderer("workflow", false)?;
        active_read()?;
        renderer("reload", true)?;
        if state.review_feed("main").is_none_or(|f| f == feed) {
            return Err("diff feed unchanged".into());
        }
        renderer("close", false)?;
        active_read()?;
        (first, 0)
    } else {
        renderer("crash", false)?;
        active_read()?;
        if !state.force_crash_for_smoke() {
            return Err("diff crash unavailable".into());
        }
        let next = restart_knowledge_for_smoke(app, state, &first)?;
        let (route, stale) = if state.workbench_enabled() {
            (
                git_workbench::FILE,
                json!({"workspaceId":diff::WORKSPACE,"area":"unstaged","path":"pause.txt"}),
            )
        } else {
            (
                diff::FILE,
                json!({"workspaceId":diff::WORKSPACE,"targetRef":"main","scope":{"kind":"all"},"path":"pause.txt"}),
            )
        };
        if state.review_ticket("main", route, &stale).is_some()
            || state.review_feed("main") != Some(feed)
        {
            return Err("diff grant survived restart".into());
        }
        renderer("restart", false)?;
        (next, 1)
    };
    let mut proof = json!({
        "schemaVersion":1,"phase":phase,"status":"passed","restartCount":restarts,
        "monacoVerified":true,"staleDenied":true,"deterministicShutdown":true
    });
    if state.workbench_enabled() {
        proof["workbenchVerified"] = json!(true);
    }
    finish_knowledge_smoke(state, destination, restarts + 1, proof)
}

fn run_staging_smoke(
    state: &ManagedDevShell,
    mut renderer: impl FnMut(&str, bool) -> Result<(), String>,
    phase: &str,
) -> Result<(), String> {
    renderer("initial", false)?;
    let first = state
        .destination_root()
        .ok_or("staging destination missing")?;
    let feed = state.review_feed("main").ok_or("staging feed missing")?;
    if state.staging_evidence()? != (0, "a", 0, false) {
        return Err("staging seed mismatch".into());
    }
    process_observation_barrier("first-crash")?;
    renderer(phase, false)?;
    let expected = match phase {
        "workflow" => (6, "a", 6, false),
        "before" | "prepared" | "replace-before" => (0, "a", 0, true),
        "after" | "replace-after" => (1, "b", 0, true),
        _ => return Err("invalid staging phase".into()),
    };
    let restarts = usize::from(matches!(phase, "before" | "prepared" | "after"));
    if phase == "workflow" {
        renderer("reload", true)?;
        if state.review_feed("main").is_none_or(|f| f == feed) {
            return Err("staging reload failed".into());
        }
    } else if restarts == 0 {
        // The driver returned as soon as it clicked Stage. The worker
        // performs the reload at the selected publication boundary.
        let deadline = Instant::now() + PROCESS_OBSERVATION_TIMEOUT;
        let replacement = loop {
            if let Some(next) = state.review_feed("main").filter(|next| *next > feed) {
                break next;
            }
            if Instant::now() >= deadline {
                return Err("staging replacement timed out".into());
            }
            thread::sleep(Duration::from_millis(10));
        };
        // This acquires the I/O guard only after the writer has drained.
        if state.staging_evidence()? != expected {
            return Err("staging replacement mismatch".into());
        }
        renderer(
            if phase == "replace-before" {
                "replaced-old"
            } else {
                "replaced-new"
            },
            false,
        )?;
        if state.review_feed("main") != Some(replacement) {
            return Err("staging replacement lost".into());
        }
    } else {
        // The renderer must explicitly Refresh. No supervisor ping may
        // restart the sidecar or silently reissue an interrupted operation.
        if first.exists() || state.review_feed("main") != Some(feed) {
            return Err("staging recovery failed".into());
        }
        process_observation_barrier("post-restart")?;
    }
    let destination = state
        .destination_root()
        .ok_or("staging destination missing")?;
    let evidence = state.staging_evidence()?;
    if evidence != expected
        || state.snapshot()["restartCount"] != restarts
        || state.snapshot()["running"] != true
        || (destination == first) != (restarts == 0)
    {
        return Err("staging evidence mismatch".into());
    }
    let (revision, slot, events, _) = evidence;
    finish_knowledge_smoke(
        state,
        destination,
        restarts + 1,
        json!({
            "schemaVersion":1, "phase":phase, "status":"passed", "restartCount":restarts,
            "monacoVerified":true, "stagingVerified":true, "deterministicShutdown":true,
            "revision":revision, "events":events, "slot":slot
        }),
    )
}

pub(crate) fn run_chat_stream_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
    mut renderer: impl FnMut(&str, bool) -> Result<(), String>,
) -> Result<(), String> {
    let phase = state.stream_phase().ok_or("stream phase")?;
    let count = || {
        state
            .stream_count
            .load(std::sync::atomic::Ordering::Acquire)
    };
    if state.request(app, "main", "workspace:get", json!({"id":chat::PRIMARY}))?["status"]
        != "needs_attention"
    {
        return Err("stream recovery".into());
    }
    renderer("initial", false)?;
    let feed = state.chat_feed("main").ok_or("stream feed")?;
    let first = state.destination_root().ok_or("stream destination")?;
    process_observation_barrier("first-crash")?;
    if state.fork_streaming() {
        let (destination, restarts, sends, terminals) = match phase {
            "workflow" => {
                renderer("workflow:workflow", false)?;
                renderer("reload:workflow", true)?;
                renderer("shutdown:workflow", false)?;
                (first, 0, 7, 4)
            }
            "missing" | "echo" | "failure" => {
                renderer(&format!("fault:{phase}"), false)?;
                renderer(&format!("reload:{phase}"), true)?;
                (first, 0, 2, 2)
            }
            _ => {
                renderer(&format!("crash:{phase}"), false)?;
                let second = restart_knowledge_for_smoke(app, state, &first)?;
                let failed = match phase {
                    "fork-before" | "fork-after" => 0,
                    "both" => 2,
                    _ => 1,
                };
                if count() != failed {
                    return Err("fork replay".into());
                }
                renderer(&format!("retry:{phase}"), false)?;
                renderer(&format!("reload:{phase}"), true)?;
                (second, 1, failed + 1, 1)
            }
        };
        let [starts, deltas, ended, closed] = state.chat_frame_counts();
        // Count delivered frames independently of the UI and SQLite probes.
        // Only concurrent interruptions have timing-dependent prefix lengths.
        let ordered = match phase {
            "workflow" => starts == 7 && deltas >= 13,
            "both" => starts == 2 && deltas >= 5,
            "missing" | "echo" | "terminal" => starts == 2 && deltas == 8,
            "failure" | "delta" => starts == 2 && deltas == 4,
            _ => starts == 1 && deltas == 4,
        };
        if count() != sends
            || ended != terminals
            || closed != ended
            || !ordered
            || state.require_chat_feed("main", feed).is_ok()
            || state.chat_feed("main").is_none()
        {
            return Err("fork stream ownership".into());
        }
        return finish_knowledge_smoke(
            state,
            destination,
            restarts + 1,
            json!({"schemaVersion":1,"phase":phase,"status":"passed","restartCount":restarts,"sendCount":count(),"noReplay":true,"historyVerified":true,"staleFeedDenied":true,"deterministicShutdown":true}),
        );
    }
    let workflow = phase == "workflow";
    let destination = if workflow {
        renderer("workflow", false)?;
        renderer("reload-workflow", true)?;
        renderer("shutdown", false)?;
        first
    } else {
        renderer(
            if phase.starts_with("delivery-") {
                "crash-delivery"
            } else {
                "crash"
            },
            false,
        )?;
        let second = restart_knowledge_for_smoke(app, state, &first)?;
        renderer(&format!("retry-{phase}"), false)?;
        renderer(&format!("reload-{phase}"), true)?;
        second
    };
    // The two detached jobs (reload and shutdown) intentionally have no terminal delivery.
    let frames = match phase.strip_prefix("delivery-").unwrap_or(phase) {
        "before" | "started" => [0, 0, 0, 0],
        "delta" => [1, 0, 0, 0],
        "terminal" => [1, 4, 0, 0],
        "workflow" => [6, 12, 4, 4],
        _ => return Err("unknown stream proof".into()),
    };
    if state.chat_frame_counts() != frames
        || count() != if workflow { 6 } else { 1 }
        || state.require_chat_feed("main", feed).is_ok()
        || state.chat_feed("main").is_none()
    {
        return Err("stream ownership".into());
    }
    let restarts = usize::from(!workflow);
    finish_knowledge_smoke(
        state,
        destination,
        restarts + 1,
        json!({"schemaVersion":1,"phase":phase,"status":"passed","restartCount":restarts,"sendCount":count(),"noReplay":true,"historyVerified":true,"staleFeedDenied":true,"deterministicShutdown":true}),
    )
}

pub(crate) fn run_chat_actions_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
    mut renderer: impl FnMut(&str, bool) -> Result<(), String>,
) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    let phase = state.edit_phase().ok_or("missing actions phase")?;
    let count = || state.edit_writes.load(Ordering::Acquire);
    let expected = match phase.split_once('-') {
        Some(("fork", _)) => 1,
        Some(("context", _)) => 2,
        Some(("workspace", _)) => 3,
        _ => return Err("unexpected action".into()),
    };
    if count() != 0
        || state.request(app, "main", "workspace:get", json!({"id":chat::PRIMARY}))?["status"]
            != "needs_attention"
    {
        return Err("actions startup".into());
    }
    renderer("initial", false)?;
    let feed = state.chat_feed("main").ok_or("actions registration")?;
    let call =
        |route, p| state.edit_request(app, feed, state.edit_ticket(feed, route, &p), route, p);
    let selector = json!({"workspaceId":chat::PRIMARY});
    call(chat::TABS, selector.clone())?;
    let source = call(chat::HISTORY, selector)?["turns"][1]["id"]
        .as_str()
        .ok_or("missing delivery")?
        .to_owned();
    if count() != 0 || state.chat_views() != 1 {
        return Err("actions cancellation".into());
    }
    renderer(&format!("prepare-{phase}"), false)?;
    if expected == 3
        && call(
            chat_actions::FORK,
            json!({"workspaceId":chat::PRIMARY,"turnId":source}),
        )
        .is_ok()
    {
        return Err("closed source admitted".into());
    }
    if count() != expected - 1 {
        return Err("actions setup".into());
    }
    let first = state.destination_root().ok_or("actions startup")?;
    process_observation_barrier("first-crash")?;
    renderer(&format!("interrupt-{phase}"), false)?;
    if count() != expected {
        return Err("actions dispatch".into());
    }
    let second = restart_knowledge_for_smoke(app, state, &first)?;
    renderer(&format!("retry-{phase}"), false)?;
    renderer(&format!("reload-{phase}"), true)?;
    if state.require_chat_feed("main", feed).is_ok()
        || state.chat_feed("main").is_none()
        || count() != expected
        || state.chat_views() != 1
    {
        return Err("actions stale feed or replay".into());
    }
    finish_knowledge_smoke(
        state,
        second,
        2,
        json!({
            "schemaVersion":1,"status":"passed","phase":phase,"restartCount":1,"viewEvents":1,"writeCount":expected,
            "historyVerified":true,"retainedHistory":true,"staleFeedDenied":true,"noReplay":true,"deterministicShutdown":true
        }),
    )
}

pub(crate) fn run_chat_edit_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
    mut renderer: impl FnMut(&str, bool) -> Result<(), String>,
) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    let phase = state.edit_phase().ok_or("missing edit phase")?;
    let count = || state.edit_writes.load(Ordering::Acquire);
    if count() != 0
        || state.request(app, "main", "workspace:get", json!({"id":chat::PRIMARY}))?["status"]
            != "needs_attention"
    {
        return Err("edit startup".into());
    }
    renderer("initial", false)?;
    let feed = state.chat_feed("main").ok_or("edit registration")?;
    let list = || {
        state.edit_request(
            app,
            feed,
            None,
            chat::TABS,
            json!({"workspaceId":chat::PRIMARY}),
        )
    };
    let tabs = list()?;
    if count() != 5
        || tabs.as_array().map(Vec::len) != Some(1)
        || tabs[0]["label"] != "Research"
        || state.chat_views() != 1
    {
        return Err("edit state".into());
    }
    let first = state.destination_root().ok_or("edit startup")?;
    process_observation_barrier("first-crash")?;
    if state
        .edit_request(
            app,
            feed,
            state.edit_generation().map(|g| (g, 0)),
            chat_edit::RENAME,
            json!({"contextId":tabs[0]["id"],"label":"Crash proof"}),
        )
        .is_ok()
        || count() != 6
    {
        return Err("edit interruption".into());
    }
    let second = restart_knowledge_for_smoke(app, state, &first)?;
    let restored = list()?;
    if restored[0]["id"] != tabs[0]["id"]
        || restored[0]["label"]
            != if phase == "before" {
                "Research"
            } else {
                "Crash proof"
            }
    {
        return Err("edit durability".into());
    }
    renderer(phase, true)?;
    if state.require_chat_feed("main", feed).is_ok()
        || state.chat_feed("main").is_none()
        || count() != 6
        || state.chat_views() != 1
    {
        return Err("edit stale feed or replay".into());
    }
    finish_knowledge_smoke(
        state,
        second,
        2,
        json!({
           "schemaVersion":1,"status":"passed","phase":phase,"restartCount":1,"viewEvents":1,
           "writeCount":6,"retainedHistory":true,"staleFeedDenied":true,"noReplay":true,"deterministicShutdown":true
        }),
    )
}

pub(crate) fn run_chat_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
    mut renderer: impl FnMut(&str, bool) -> Result<(), String>,
) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    let count = || state.chat_reads.load(Ordering::Acquire);
    let status = || {
        state
            .request(app, "main", "workspace:get", json!({"id":chat::PRIMARY}))
            .map(|row| row["status"].clone())
    };
    if !state.chat_authorized("main")
        || std::env::var(chat::SMOKE).as_deref() != Ok("1")
        || status()? != "needs_attention"
        || state.chat_views() != 0
    {
        return Err("chat startup reconciliation failed".into());
    }
    let denied = invoke_command(
        app,
        state,
        "foreign",
        DevShellInvokeRequest {
            ordinary_edit_token: None,
            ordinary_clear_token: None,
            ordinary_example_token: None,
            ordinary_fork_token: None,
            channel: chat::TABS.into(),
            payload: json!({"workspaceId":chat::PRIMARY}),
        },
    );
    if denied.is_ok() || count() != 0 {
        return Err("chat foreign owner admitted".into());
    }
    renderer("initial", false)?;
    let previous_feed = state.chat_feed("main").ok_or("chat feed unavailable")?;
    let initial = count();
    if initial < 8 || status()? != "idle" || state.chat_views() != 1 {
        return Err("chat first view mismatch".into());
    }
    let first = state.destination_root().ok_or("chat startup unavailable")?;
    process_observation_barrier("first-crash")?;
    state.interrupt_chat_read(app)?;
    let second = restart_knowledge_for_smoke(app, state, &first)?;
    if count() != initial + 1 || status()? != "idle" {
        return Err("chat read replayed".into());
    }
    renderer("recovered", true)?;
    if state.chat_feed("main").is_none() || state.require_chat_feed("main", previous_feed).is_ok() {
        return Err("chat stale registration retained".into());
    }
    if count() < initial + 9 || state.chat_views() != 1 {
        return Err("chat reload mismatch".into());
    }
    finish_knowledge_smoke(
        state,
        second,
        2,
        json!({
            "schemaVersion":1,"status":"passed","restartCount":1,"viewEvents":1,
            "pendingFailedOnce":true,"noReplay":true,"recoveryVerified":true,
            "tabIsolation":true,"reloadVerified":true,"foreignOwnerDenied":true,"staleFeedDenied":true,
            "deterministicShutdown":true
        }),
    )
}

pub(crate) fn run_knowledge_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
    mut renderer: impl FnMut(&str, bool) -> Result<(), String>,
) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    if !state.knowledge_authorized("main") || state.knowledge_rejection_authorized("main") {
        return Err("Knowledge smoke requires launcher admission".to_owned());
    }
    let missing = match std::env::var(knowledge::SMOKE).as_deref() {
        Ok("missing") => true,
        Ok("1") => false,
        _ => return Err("Knowledge smoke mode rejected".to_owned()),
    };
    renderer(if missing { "missing" } else { "initial" }, false)?;
    let first = state
        .destination_root()
        .ok_or("Knowledge smoke startup unavailable")?;
    process_observation_barrier("first-crash")?;
    let searches = || state.knowledge_searches.load(Ordering::Acquire);
    let errors = || state.knowledge_errors.load(Ordering::Acquire);
    // Run real broker probes under the same main-window grant, including an
    // explicit limit. Neither a native no-match nor a loader failure qualifies.
    let check_disabled =
        |wiki: bool, enabled: bool, provider: &str, limit: u64| -> Result<(), String> {
            let call = |channel: &str, payload| {
                invoke_command(
                    app,
                    state,
                    "main",
                    DevShellInvokeRequest {
                        ordinary_edit_token: None,
                        ordinary_clear_token: None,
                        ordinary_example_token: None,
                        ordinary_fork_token: None,
                        channel: channel.to_owned(),
                        payload,
                    },
                )
            };
            let project = json!({"projectId":"dev-project"});
            let config = call("knowledge:config", project.clone())
                .map_err(|_| "Knowledge config unavailable")?;
            if config["enabled"] != wiki
                || config["search"]["enabled"] != enabled
                || config["search"]["provider"] != provider
                || config["search"]["maxResults"] != limit
            {
                return Err("Knowledge committed settings mismatch".to_owned());
            }
            let before = searches();
            let history = call("knowledge:history", project.clone());
            let proposals = call("knowledge:listProposals", project.clone());
            let list = call("knowledge:listPages", project);
            let page = call(
                "knowledge:getPage",
                json!({"projectId":"dev-project","path":"guides/queue.md"}),
            );
            for result in [&list, &page, &history, &proposals] {
                if (wiki && result.is_err())
                    || (!wiki && result != &Err(error_value(DevShellError::conflict())))
                {
                    return Err("Knowledge browser policy mismatch".to_owned());
                }
            }
            if wiki {
                // Probe the public broker with valid selectors from a validated preview.
                let rows = proposals.map_err(|_| "Knowledge preview unavailable")?;
                let first = rows.get(0).ok_or("Knowledge preview missing")?;
                let decision = json!({"projectId":"dev-project","proposalId":first["id"]});
                let create = json!({
                    "projectId":"dev-project","title":first["title"],
                    "summary":first["summary"],"operations":first["operations"]
                });
                for (route, payload) in [
                    ("knowledge:createProposal", create),
                    ("knowledge:acceptProposal", decision.clone()),
                    ("knowledge:rejectProposal", decision),
                ] {
                    if call(route, payload) != Err(error_value(DevShellError::invalid())) {
                        return Err("Knowledge mutation was not blocked at admission".to_owned());
                    }
                }
            }
            for request in [
                json!({"projectId":"dev-project","query":"queue"}),
                json!({"projectId":"dev-project","query":"queue","limit":100}),
            ] {
                if call(knowledge::SEARCH, request) != Ok(json!([]))
                    || searches() != before
                    || errors() != 0
                {
                    return Err("Disabled Knowledge search crossed the native boundary".to_owned());
                }
            }
            Ok(())
        };
    check_disabled(true, false, "basic", if missing { 12 } else { 2 })?;
    let count = searches();
    let (destination, generations, result) = if missing {
        renderer("reject", false)?;
        if searches() != 0
            || errors() != 1
            || state.snapshot()["restartCount"] != 0
            || state.settings_smoke_counts() != (2, 2)
        {
            return Err("Knowledge missing-addon rejection not observed".to_owned());
        }
        (
            first,
            1,
            json!({"schemaVersion":1,"status":"missing-rejected","deterministicShutdown":true,
                "disabledVerified":true,"freshSeedVerified":true,
                "historyVerified":true,"proposalPreviewVerified":true,"proposalMutationsDenied":true}),
        )
    } else {
        renderer("none", false)?;
        check_disabled(true, true, "none", 2)?;
        renderer("disable", false)?;
        check_disabled(false, true, "none", 2)?;
        renderer("reload", true)?;
        check_disabled(false, true, "none", 2)?;
        let counts = state.settings_smoke_counts();
        if count < 6
            || count != searches()
            || counts != (6, 6)
            || state.snapshot()["restartCount"] != 0
            || !state.force_crash_for_smoke()
        {
            return Err("Knowledge smoke initial search or crash unavailable".to_owned());
        }
        let second = restart_knowledge_for_smoke(app, state, &first)?;
        check_disabled(false, true, "none", 2)?;
        if state.settings_smoke_counts() != counts || searches() != count {
            return Err("Knowledge smoke replay detected".to_owned());
        }
        renderer("restart", true)?;
        if searches() < count + 2 || errors() != 0 || state.settings_smoke_counts() != (10, 10) {
            return Err("Knowledge smoke restarted search unavailable".to_owned());
        }
        (
            second,
            2,
            json!({
                "schemaVersion":1,"status":"passed","restartCount":1,"rustSearchCount":searches(),
                "limitVerified":true,"emptyVerified":true,"rapidVerified":true,"pageVerified":true,
                "historyVerified":true,"proposalPreviewVerified":true,"proposalMutationsDenied":true,
                "disabledVerified":true,"localOverrideVerified":true,"providerNoneVerified":true,
                "wikiRevoked":true,"reloadVerified":true,"rollbackVerified":true,"noReplay":true,
                "corpusUnchanged":true,"deterministicShutdown":true
            }),
        )
    };
    finish_knowledge_smoke(state, destination, generations, result)
}

fn restart_knowledge_for_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
    first: &Path,
) -> Result<PathBuf, String> {
    let deadline = Instant::now() + PROCESS_OBSERVATION_TIMEOUT;
    while state.snapshot()["running"] == true {
        if Instant::now() >= deadline {
            return Err("Knowledge smoke restart timed out".to_owned());
        }
        thread::sleep(Duration::from_millis(10));
    }
    state.request(app, "main", "app:ping", Value::Null)?;
    let second = state
        .destination_root()
        .ok_or("Knowledge smoke restart unavailable")?;
    if first == second || first.exists() || state.snapshot()["restartCount"] != 1 {
        return Err("Knowledge smoke restart mismatch".to_owned());
    }
    process_observation_barrier("post-restart")?;
    Ok(second)
}

pub(crate) fn run_knowledge_rejection_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
    mut renderer: impl FnMut(&str, bool) -> Result<(), String>,
) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    let call = |channel: &str, payload| {
        invoke_command(
            app,
            state,
            "main",
            DevShellInvokeRequest {
                ordinary_edit_token: None,
                ordinary_clear_token: None,
                ordinary_example_token: None,
                ordinary_fork_token: None,
                channel: channel.to_owned(),
                payload,
            },
        )
    };
    let project = json!({"projectId":"dev-project"});
    let proposals = || {
        call("knowledge:listProposals", project.clone())
            .map_err(|_| "Knowledge decisions unavailable")
    };
    let edit = |key: &str, value: bool| {
        call(
            "settings:setProject",
            json!({"projectId":"dev-project","keyPath":key,"value":value}),
        )
        .map(|_| ())
        .map_err(|_| "Knowledge settings change failed")
    };
    let snapshot = || -> Result<Vec<Value>, String> {
        let read = |route, payload| {
            call(route, payload).map_err(|_| "Knowledge snapshot unavailable".to_owned())
        };
        let pages = read("knowledge:listPages", project.clone())?;
        let mut values = vec![read("knowledge:history", project.clone())?];
        for page in pages.as_array().ok_or("Knowledge pages unavailable")? {
            values.push(read(
                "knowledge:getPage",
                json!({"projectId":"dev-project","path":page["path"]}),
            )?);
        }
        let hits = read(
            "knowledge:search",
            json!({"projectId":"dev-project","query":"queue cache"}),
        )?;
        if values.len() != 4 || !hits.as_array().is_some_and(|rows| rows.len() == 3) {
            return Err("Knowledge reference search failed".to_owned());
        }
        values.extend([pages, hits]);
        Ok(values)
    };

    if !state.knowledge_rejection_authorized("main") {
        return Err("Knowledge rejection requires launcher admission".to_owned());
    }
    renderer("initial", false)?;
    let first = state
        .destination_root()
        .ok_or("Knowledge startup unavailable")?;
    process_observation_barrier("first-crash")?;
    let before = snapshot()?;
    let initial = proposals()?;
    let decision =
        |index: usize| json!({"projectId":"dev-project","proposalId":initial[index]["id"]});
    if initial[0]["status"] != "pending_review"
        || initial[1]["status"] != "pending_review"
        || state.rejection_smoke_counts() != (0, 0)
    {
        return Err("Knowledge decision seed mismatch".to_owned());
    }
    let create = json!({
        "projectId":"dev-project","title":initial[0]["title"],
        "summary":initial[0]["summary"],"operations":initial[0]["operations"]
    });
    for (route, payload) in [
        ("knowledge:createProposal", create),
        ("knowledge:acceptProposal", decision(0)),
    ] {
        if call(route, payload) != Err(error_value(DevShellError::invalid())) {
            return Err("Unexpected Knowledge mutation admission".to_owned());
        }
    }

    renderer("reject", false)?;
    let one_rejected = proposals()?;
    let reject = |index| call("knowledge:rejectProposal", decision(index));
    let conflict = Err(error_value(DevShellError::conflict()));
    if one_rejected[0]["status"] != "rejected"
        || one_rejected[0]["rejectionReason"] != "Synthetic review only"
        || one_rejected[1] != initial[1]
        || reject(0) != conflict
        || proposals()? != one_rejected
        || state.rejection_smoke_counts() != (1, 1)
    {
        return Err("Knowledge decision or duplicate check failed".to_owned());
    }
    renderer("reload", true)?;
    if proposals()? != one_rejected {
        return Err("Knowledge reload lost a decision".to_owned());
    }
    edit("knowledge.enabled", false)?;
    renderer("disabled", false)?;
    if reject(1) != conflict || call("knowledge:listProposals", project.clone()) != conflict {
        return Err("Disabled Knowledge allowed proposal access".to_owned());
    }
    edit("knowledge.search.enabled", false)?;
    edit("knowledge.enabled", true)?;
    renderer("restored", false)?;
    if proposals()? != one_rejected
        || state.rejection_smoke_counts() != (1, 1)
        || state.settings_smoke_counts() != (3, 3)
        || state.snapshot()["restartCount"] != 0
        || !state.force_crash_for_smoke()
    {
        return Err("Knowledge decision restart unavailable".to_owned());
    }
    let second = restart_knowledge_for_smoke(app, state, &first)?;
    renderer("restart", true)?;
    if proposals()? != one_rejected
        || state.rejection_smoke_counts() != (1, 1)
        || state.settings_smoke_counts() != (3, 3)
    {
        return Err("Knowledge decision recovery mismatch".to_owned());
    }

    // The UI is idle on Review. A broker write, with no local callback, must
    // remove the remaining row via the actual authenticated change feed.
    let last = reject(1).map_err(|_| "Knowledge event probe failed")?;
    renderer("event", false)?;
    let after = proposals()?;
    if last["status"] != "rejected"
        || last.get("rejectionReason").is_some()
        || after[1] != last
        || after[0] != one_rejected[0]
        || state.knowledge_searches.load(Ordering::Acquire) != 1
        || state.settings_smoke_counts() != (3, 3)
    {
        return Err("Knowledge event refresh mismatch".to_owned());
    }
    edit("knowledge.search.enabled", true)?;
    let (decisions, events) = state.rejection_smoke_counts();
    if snapshot()? != before
        || (decisions, events) != (2, 2)
        || state.knowledge_searches.load(Ordering::Acquire) != 2
        || state.knowledge_errors.load(Ordering::Acquire) != 0
        || state.settings_smoke_counts() != (4, 4)
    {
        return Err("Knowledge corpus or counters changed".to_owned());
    }
    finish_knowledge_smoke(
        state,
        second,
        2,
        json!({
            "schemaVersion":1,"status":"rejection-passed","restartCount":1,
            "decisionCount":decisions,"changeEventCount":events,
            "deterministicShutdown":true,"freshSeedVerified":true,"reasonVerified":true,
            "duplicateDenied":true,"disabledVerified":true,"reloadVerified":true,
            "noReplay":true,"eventRefreshVerified":true,"approvalAndCreationDenied":true,
            "corpusUnchanged":true
        }),
    )
}

pub(crate) fn run_knowledge_approval_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
    mut renderer: impl FnMut(&str, bool) -> Result<(), String>,
) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    let event_only = match std::env::var(knowledge::SMOKE).as_deref() {
        Ok("approval") => false,
        Ok("approval-event") => true,
        _ => return Err("Knowledge approval proof mode rejected".to_owned()),
    };
    if !state.knowledge_approval_authorized("main") {
        return Err("Knowledge approval requires launcher admission".to_owned());
    }
    let call = |channel: &str, payload| {
        invoke_command(
            app,
            state,
            "main",
            DevShellInvokeRequest {
                ordinary_edit_token: None,
                ordinary_clear_token: None,
                ordinary_example_token: None,
                ordinary_fork_token: None,
                channel: channel.to_owned(),
                payload,
            },
        )
    };
    let read = |channel, payload| {
        call(channel, payload).map_err(|_| "Knowledge approval probe failed".to_owned())
    };
    let project = json!({"projectId":"dev-project"});
    let decision = json!({"projectId":"dev-project","proposalId":"sample-queue"});
    let approve = "knowledge:acceptProposal";
    let list = || read("knowledge:listProposals", project.clone());
    let history = || read("knowledge:history", project.clone());
    let edit = |enabled: bool| {
        read(
            "settings:setProject",
            json!({
                "projectId":"dev-project","keyPath":"knowledge.enabled","value":enabled
            }),
        )
    };
    let conflict = Err(error_value(DevShellError::conflict()));
    renderer(if event_only { "reader" } else { "initial" }, false)?;
    let first = state
        .destination_root()
        .ok_or("Knowledge startup unavailable")?;
    process_observation_barrier("first-crash")?;
    let seed = list()?;
    let old_history = history()?;
    let pages = read("knowledge:listPages", project.clone())?;
    if !seed
        .as_array()
        .is_some_and(|rows| rows.len() == 2 && rows.iter().all(|p| p["status"] == "pending_review"))
        || !old_history.as_array().is_some_and(|rows| rows.len() == 2)
        || !pages.as_array().is_some_and(|rows| rows.len() == 3)
        || state.rejection_smoke_counts() != (0, 0)
    {
        return Err("Knowledge approval seed mismatch".to_owned());
    }
    // Check public projections independently of the private receipt validation.
    let check_wiki = |applied: bool| -> Result<(), String> {
        let page = read(
            "knowledge:getPage",
            json!({"projectId":"dev-project","path":"guides/queue.md"}),
        )?;
        let body = if applied {
            "Queue jobs refresh expired entries on the next request."
        } else {
            "Queue jobs use a local cache."
        };
        let before = state.knowledge_searches.load(Ordering::Acquire);
        let search = |query: &str, limit: u64| {
            read(
                "knowledge:search",
                json!({"projectId":"dev-project","query":query,"limit":limit}),
            )
        };
        let local = search("local", 12)?;
        let refresh = search("refresh", 12)?;
        let ranked = search("queue cache", 12)?;
        let top = search("queue cache", 1)?;
        let (hit, empty) = if applied {
            (refresh, local)
        } else {
            (local, refresh)
        };
        let queue_index: usize = if applied { 1 } else { 0 };
        if read("knowledge:listPages", project.clone())? != pages
            || page["body"] != body
            || page["content"] != body
            || empty != json!([])
            || !hit.as_array().is_some_and(|rows| rows.len() == 1)
            || hit[0]["pageId"] != "queue"
            || hit[0]["snippet"] != body
            || !ranked.as_array().is_some_and(|rows| rows.len() == 3)
            || ranked[queue_index]["pageId"] != "queue"
            || ranked[queue_index]["score"] != (if applied { 1 } else { 2 })
            || ranked[queue_index]["snippet"] != body
            || ranked[1 - queue_index]["pageId"] != "cache"
            || ranked[2]["pageId"] != "retry"
            || top != json!([ranked[0]])
            || state.knowledge_searches.load(Ordering::Acquire) != before + 4
            || state.knowledge_errors.load(Ordering::Acquire) != 0
        {
            return Err("Knowledge approval content or search mismatch".to_owned());
        }
        Ok(())
    };
    check_wiki(false)?;
    let broker_row = if event_only {
        let row = read(approve, decision.clone())?;
        renderer("event", false)?;
        Some(row)
    } else {
        for (route, payload) in [
            (
                approve,
                json!({"projectId":"dev-project","proposalId":"sample-retry"}),
            ),
            (
                approve,
                json!({"projectId":"dev-project","proposalId":"sample-queue","reason":"unexpected"}),
            ),
            (
                "knowledge:createProposal",
                json!({"projectId":"dev-project","title":seed[0]["title"],"summary":seed[0]["summary"],"operations":seed[0]["operations"]}),
            ),
        ] {
            if call(route, payload) != Err(error_value(DevShellError::invalid())) {
                return Err("Knowledge approval selector admitted".to_owned());
            }
        }
        edit(false)?;
        renderer("disabled", false)?;
        if call(approve, decision.clone()) != conflict
            || call("knowledge:listProposals", project.clone()) != conflict
        {
            return Err("Disabled Knowledge allowed approval".to_owned());
        }
        edit(true)?;
        renderer("restored", false)?;
        if list()? != seed || history()? != old_history || state.rejection_smoke_counts() != (0, 0)
        {
            return Err("Denied approval changed seed".to_owned());
        }
        renderer("approve", false)?;
        None
    };
    let accepted = list()?;
    let entries = history()?;
    if accepted[0]["status"] != "accepted"
        || accepted[1] != seed[1]
        || broker_row.is_some_and(|row| row != accepted[0])
        || accepted[0]["acceptedCommit"] != "c23a000000000000000000000000000000000001"
        || entries[0]["commit"] != accepted[0]["acceptedCommit"]
        || entries[0]["timestamp"] != accepted[0]["reviewedAt"]
        || entries[0]["author"] != "Sample Reviewer"
        || entries[0]["subject"] != seed[0]["title"]
        || entries != json!([entries[0], old_history[0], old_history[1]])
    {
        return Err("Knowledge approval revision mismatch".to_owned());
    }
    let verify = || -> Result<(), String> {
        if list()? != accepted || history()? != entries || state.rejection_smoke_counts() != (1, 1)
        {
            return Err("Knowledge approval recovery mismatch".to_owned());
        }
        check_wiki(true)
    };
    verify()?;
    if !event_only {
        if call(approve, decision.clone()) != conflict
            || call("knowledge:rejectProposal", decision) != conflict
        {
            return Err("Knowledge duplicate decision allowed".to_owned());
        }
        renderer("reload", true)?;
        verify()?;
        edit(false)?;
        renderer("revoked", false)?;
        if call("knowledge:history", project.clone()) != conflict {
            return Err("Revoked Knowledge remained visible".to_owned());
        }
        edit(true)?;
        renderer("enabled", false)?;
        verify()?;
    }
    let edits = if event_only { (0, 0) } else { (4, 4) };
    if state.settings_smoke_counts() != edits
        || state.snapshot()["restartCount"] != 0
        || !state.force_crash_for_smoke()
    {
        return Err("Knowledge approval restart unavailable".to_owned());
    }
    let second = restart_knowledge_for_smoke(app, state, &first)?;
    renderer("restart", true)?;
    verify()?;
    if state.settings_smoke_counts() != edits {
        return Err("Knowledge approval settings replay".to_owned());
    }
    let (decisions, events) = state.rejection_smoke_counts();
    let mut result = json!({
        "schemaVersion":1, "restartCount":1, "decisionCount":decisions, "changeEventCount":events,
        "deterministicShutdown":true, "freshSeedVerified":true, "noReplay":true,
        "revisionVerified":true, "searchVerified":true
    });
    if event_only {
        result["status"] = json!("approval-event-passed");
        result["eventRefreshVerified"] = json!(true);
    } else {
        result["status"] = json!("approval-passed");
        result["duplicateDenied"] = json!(true);
        result["disabledVerified"] = json!(true);
        result["reloadVerified"] = json!(true);
        result["moveAndCreationDenied"] = json!(true);
    }
    finish_knowledge_smoke(state, second, 2, result)
}

fn finish_knowledge_smoke(
    state: &ManagedDevShell,
    destination: PathBuf,
    generations: usize,
    result: Value,
) -> Result<(), String> {
    state.shutdown();
    if (state.streaming() || state.review_enabled())
        && !state
            .shutdown_ack
            .load(std::sync::atomic::Ordering::Acquire)
    {
        return Err("stream shutdown not acknowledged".into());
    }
    if state.snapshot()["running"] != false || destination.exists() {
        return Err("Knowledge smoke shutdown failed".to_owned());
    }
    write_marker(
        "HARNESS_TAURI_DEV_SHELL_PID_LEDGER",
        &PidLedger {
            schema_version: 3,
            process_count: generations,
            process_group_count: generations,
            destination_root_count: generations,
        },
    )?;
    write_marker("HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT", &result)
}

pub(crate) fn run_fixture_runs_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
    mut renderer: impl FnMut(&str, bool) -> Result<(), String>,
) -> Result<(), String> {
    if !state.fixture_runs_authorized("main") {
        return Err("fixture runs smoke requires launcher admission".to_owned());
    }
    let runs = || {
        state.request(
            app,
            "main",
            "run:list",
            json!({"workspaceId":"dev-workspace"}),
        )
    };
    let no_runs = |value: &Value| {
        fixture_runs::valid_list(value)
            && value
                .as_array()
                .is_some_and(|rows| rows.iter().all(|row| row["running"] == false))
    };
    renderer("setup", false)?;
    let active = runs()?;
    if !fixture_runs::valid_list(&active)
        || active[0]["running"] != true
        || active[1]["running"] != true
    {
        return Err("fixture concurrent proof failed".to_owned());
    }
    process_observation_barrier("initial-terminal")?;
    renderer("cancel", false)?;
    let deadline = Instant::now() + PROCESS_OBSERVATION_TIMEOUT;
    while !no_runs(&runs()?) {
        if Instant::now() >= deadline {
            return Err("fixture cancel proof failed".to_owned());
        }
        thread::sleep(Duration::from_millis(20));
    }
    renderer("crash", false)?;
    let first = state
        .destination_root()
        .ok_or("fixture runs startup unavailable")?;
    process_observation_barrier("first-crash")?;
    if !state.force_crash_for_smoke() {
        return Err("fixture runs crash unavailable".to_owned());
    }
    let deadline = Instant::now() + PROCESS_OBSERVATION_TIMEOUT;
    while state.snapshot()["running"] == true {
        if Instant::now() >= deadline {
            return Err("fixture runs crash timed out".to_owned());
        }
        thread::sleep(Duration::from_millis(10));
    }
    if !no_runs(&runs()?) {
        return Err("fixture run replay detected".to_owned());
    }
    let second = state
        .destination_root()
        .ok_or("fixture runs restart unavailable")?;
    if first == second || first.exists() || state.snapshot()["restartCount"] != 1 {
        return Err("fixture runs restart mismatch".to_owned());
    }
    process_observation_barrier("post-restart")?;
    renderer("restart", true)?;
    if runs()?[0]["running"] != true {
        return Err("fixture archive run unavailable".to_owned());
    }
    state.request(
        app,
        "main",
        "settings:set",
        json!({"layer":"user","keyPath":"git.deleteWorktreeOnArchive","value":false}),
    )?;
    state.request(
        app,
        "main",
        "workspace:archivePreview",
        json!({"id":"dev-workspace"}),
    )?;
    state.request(
        app,
        "main",
        "workspace:archive",
        json!({"id":"dev-workspace"}),
    )?;
    if runs().is_ok() {
        return Err("archived workspace accepted fixture runs".to_owned());
    }
    state.request(
        app,
        "main",
        "workspace:restore",
        json!({"id":"dev-workspace"}),
    )?;
    if !no_runs(&runs()?) {
        return Err("restored workspace retained live runs".to_owned());
    }
    state.shutdown();
    if state.snapshot()["running"] != false || second.exists() {
        return Err("fixture runs shutdown proof failed".to_owned());
    }
    write_marker(
        "HARNESS_TAURI_DEV_SHELL_PID_LEDGER",
        &PidLedger {
            schema_version: 3,
            process_count: 2,
            process_group_count: 2,
            destination_root_count: 2,
        },
    )?;
    write_marker(
        "HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT",
        &json!({
            "schemaVersion":1, "status":"passed", "restartCount":1, "singleReplacement":true,
            "concurrentOverlap":true, "stopAndCancel":true, "archiveAndRestore":true,
            "modePreserved":true, "noReplay":true, "deterministicShutdown":true,
        }),
    )
}

fn check_retained_workspace(
    app: &AppHandle,
    state: &ManagedDevShell,
    phase: &str,
    archived: bool,
) -> Result<(), String> {
    const OWNER: &str = "settings-behavior-smoke";
    let workspace = state.request(app, OWNER, "workspace:get", json!({"id":"dev-workspace"}))?;
    if (workspace["status"] == "archived") != archived
        || workspace["worktreePath"] != "synthetic://dev-shell/workspace/dev-workspace"
    {
        return Err("settings behavior smoke retained checkout state mismatch".to_owned());
    }
    let (messages, channel) = capture_channel();
    state.start_stream(
        app,
        OWNER,
        phase,
        PTY_STREAM_ROUTE,
        json!({"workspaceId":"dev-workspace"}),
        channel,
    )?;
    if archived {
        if !wait_for_single_error(&messages)
            || messages.lock().map_or(true, |frames| {
                frames
                    .iter()
                    .any(|frame| frame["t"] == "chunk" && frame["chunk"]["kind"] == "started")
            })
        {
            return Err("settings behavior smoke archived terminal remained eligible".to_owned());
        }
    } else {
        wait_for_started(&messages)?;
        state.cancel_stream(OWNER, phase)?;
    }
    Ok(())
}

pub(crate) fn run_settings_behavior_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
    mut verify_renderer: impl FnMut(&str, bool) -> Result<(), String>,
) -> Result<(), String> {
    if runtime_mode() != "synthetic" || state.github_fixture_enabled() {
        return Err("settings behavior smoke requires a synthetic fixture".to_owned());
    }
    let registration = state.project_registration_enabled();
    if registration {
        if !crate::project_registration::smoke_enabled() {
            return Err("settings behavior smoke requires the bounded picker fixture".to_owned());
        }
        verify_renderer("registration", false)?;
    } else {
        verify_renderer("terminal", false)?;
        process_observation_barrier("initial-terminal")?;
        verify_renderer("retain", false)?;
        check_retained_workspace(app, state, "retained-before-crash", true)?;
    }
    let first = state
        .destination_root()
        .ok_or("settings behavior startup unavailable")?;
    let counts = state.settings_smoke_counts();
    process_observation_barrier("first-crash")?;
    if !state.force_crash_for_smoke() {
        return Err("settings behavior smoke crash unavailable".to_owned());
    }
    let deadline = Instant::now() + PROCESS_OBSERVATION_TIMEOUT;
    while state.snapshot()["running"] == true {
        if Instant::now() >= deadline {
            return Err("settings behavior smoke crash timed out".to_owned());
        }
        thread::sleep(Duration::from_millis(10));
    }
    state.request(app, "settings-behavior-smoke", "app:ping", Value::Null)?;
    let second = state
        .destination_root()
        .ok_or("settings behavior restart unavailable")?;
    if first == second
        || first.exists()
        || state.snapshot()["restartCount"] != 1
        || state.settings_smoke_counts() != counts
    {
        return Err("settings behavior smoke restart mismatch".to_owned());
    }
    process_observation_barrier("post-restart")?;
    let mut result = if registration {
        verify_renderer("register-again", true)?;
        if !state.project_registration_smoke_observed() {
            return Err("settings behavior smoke registration lifecycle mismatch".to_owned());
        }
        json!({"variant":"registration", "rendererProjectRegistrationObserved":true,
            "scopesIsolatedAfterRestart":true, "freshRegistrationDefaults":true})
    } else {
        check_retained_workspace(app, state, "retained-after-crash", true)?;
        verify_renderer("restore", true)?;
        check_retained_workspace(app, state, "restored-terminal", false)?;
        json!({"variant":"retention", "previewPlayedAndStopped":true,
            "archiveChoicesObserved":true, "archivedTerminalDenied":true, "restoredTerminalOpened":true})
    };
    state.shutdown();
    if state.snapshot()["running"] != false || second.exists() {
        return Err("settings behavior smoke shutdown mismatch".to_owned());
    }
    write_marker(
        "HARNESS_TAURI_DEV_SHELL_PID_LEDGER",
        &PidLedger {
            schema_version: 3,
            process_count: 2,
            process_group_count: 2,
            destination_root_count: 2,
        },
    )?;
    result["schemaVersion"] = json!(1);
    result["status"] = json!("passed");
    result["restartCount"] = json!(1);
    result["deterministicShutdown"] = json!(true);
    write_marker("HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT", &result)
}

pub fn run_internal_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
    renderer_evidence: RendererSmokeEvidence,
) -> Result<(), String> {
    if is_imported_mode(runtime_mode()) {
        return run_imported_profile_smoke(app, state, renderer_evidence);
    }
    if !renderer_evidence.renderer_booted
        || !renderer_evidence.renderer_terminal_opened
        || !renderer_evidence.renderer_event_feed_registered
        || !renderer_evidence.renderer_lifecycle_observed
    {
        return Err("development shell renderer proof unavailable".to_owned());
    }
    let renderer_project_registration_observed = crate::project_registration::smoke_enabled()
        .then(|| state.project_registration_smoke_observed());
    if renderer_project_registration_observed == Some(false) {
        return Err("development shell project registration proof unavailable".to_owned());
    }
    let github_fixture_enabled = state.github_fixture_enabled();
    if github_fixture_enabled
        && (!renderer_evidence.renderer_github_workspace_pr_read
            || !renderer_evidence.renderer_github_workspace_read)
    {
        return Err("development shell GitHub renderer proof unavailable".to_owned());
    }
    let owner = "internal-smoke";
    state.request(app, owner, "app:ping", Value::Null)?;
    state.request(app, owner, "project:list", Value::Null)?;
    state.request(
        app,
        owner,
        "workspace:list",
        json!({"projectId":"dev-project"}),
    )?;
    state.request(app, owner, "workspace:get", json!({"id":"dev-workspace"}))?;
    let mut github_workspace_pr_read = None;
    let mut github_workspace_read = None;
    let mut github_pr_list_read = None;
    let mut github_issue_list_read = None;
    let mut github_activity_page_read = None;
    let mut github_activity_page_status = None;
    if github_fixture_enabled {
        let summary = state.request(
            app,
            owner,
            "github:getWorkspacePr",
            json!({"workspaceId":"dev-workspace"}),
        )?;
        if summary.is_null() {
            return Err("development shell GitHub summary proof failed".to_owned());
        }
        github_workspace_pr_read = Some(true);
        let workspace = state.request(
            app,
            owner,
            "github:getPrWorkspace",
            json!({"workspaceId":"dev-workspace"}),
        )?;
        if !workspace.is_object() {
            return Err("development shell GitHub workspace proof failed".to_owned());
        }
        github_workspace_read = Some(true);
        let prs = state.request(
            app,
            owner,
            "github:listPrs",
            json!({"projectId":"dev-project"}),
        )?;
        if !prs.is_array() {
            return Err("development shell GitHub PR list proof failed".to_owned());
        }
        github_pr_list_read = Some(true);
        let issues = state.request(
            app,
            owner,
            "github:listIssues",
            json!({"projectId":"dev-project"}),
        )?;
        if !issues.is_array() {
            return Err("development shell GitHub issue list proof failed".to_owned());
        }
        github_issue_list_read = Some(true);
        let next_cursor = workspace["activity"]["nextCursor"].as_str();
        if workspace["activity"]["hasNextPage"].as_bool() == Some(true) {
            let cursor = next_cursor
                .filter(|cursor| !cursor.is_empty())
                .ok_or_else(|| "development shell GitHub activity proof failed".to_owned())?;
            let page = state.request(
                app,
                owner,
                "github:getPrActivityPage",
                json!({"workspaceId":"dev-workspace","cursor":cursor}),
            )?;
            if !page.is_object() {
                return Err("development shell GitHub activity proof failed".to_owned());
            }
            github_activity_page_read = Some(true);
            github_activity_page_status = Some("passed");
        } else {
            github_activity_page_read = Some(false);
            github_activity_page_status = Some("fixture-insufficient");
        }
    }
    let lifecycle = run_lifecycle_smoke(app, state)?;
    state
        .process_identity()
        .ok_or_else(|| "development shell smoke unavailable".to_owned())?;
    let first_destination = state
        .destination_root()
        .ok_or_else(|| "development shell smoke unavailable".to_owned())?;

    let messages = Arc::new(Mutex::new(Vec::<Value>::new()));
    let captured = Arc::clone(&messages);
    let channel = Channel::new(move |body| {
        if let InvokeResponseBody::Json(encoded) = body {
            if let Ok(value) = serde_json::from_str(&encoded) {
                if let Ok(mut messages) = captured.lock() {
                    messages.push(value);
                }
            }
        }
        Ok(())
    });
    state.start_stream(
        app,
        owner,
        "smoke-terminal",
        PTY_STREAM_ROUTE,
        json!({"workspaceId":"dev-workspace","cols":80,"rows":24}),
        channel,
    )?;
    let pty_id = wait_for_started(&messages)?;
    process_observation_barrier("initial-terminal")?;
    state.request(
        app,
        owner,
        "pty:resize",
        json!({"ptyId":pty_id,"cols":101,"rows":43}),
    )?;
    state.request(
        app,
        owner,
        "pty:write",
        json!({"ptyId":pty_id,"data":"stty size; printf 'smoke-🙂-漢字'; /usr/bin/yes x | /usr/bin/head -c 400000; exit 7\n"}),
    )?;
    wait_for_terminal_end(&messages)?;
    let (terminal_started_first, unicode, resize, data_chunks) = inspect_messages(&messages);

    let (explicit_messages, explicit_channel) = capture_channel();
    // Exercise the same owner restriction as the real confirmation dialog.
    let explicit_owner = "main";
    state.start_stream(
        app,
        explicit_owner,
        "smoke-explicit-close",
        PTY_STREAM_ROUTE,
        json!({"workspaceId":"dev-workspace"}),
        explicit_channel,
    )?;
    let explicit_pty_id = wait_for_started(&explicit_messages)?;
    process_observation_barrier("explicit-close")?;
    let explicit_pty_closed = invoke_command(
        app,
        state,
        explicit_owner,
        DevShellInvokeRequest {
            ordinary_edit_token: None,
            ordinary_clear_token: None,
            ordinary_example_token: None,
            ordinary_fork_token: None,
            channel: "pty:requestClose".to_owned(),
            payload: json!({"ptyId":explicit_pty_id}),
        },
    )
    .map_err(|_| "development shell close request failed".to_owned())?
        == json!(true);
    wait_for_terminal_end(&explicit_messages)?;
    if !explicit_pty_closed {
        return Err("development shell explicit close proof failed".to_owned());
    }

    let abort_messages = Arc::new(Mutex::new(Vec::<Value>::new()));
    let abort_capture = Arc::clone(&abort_messages);
    let abort_channel = Channel::new(move |body| {
        if let InvokeResponseBody::Json(encoded) = body {
            if let Ok(value) = serde_json::from_str(&encoded) {
                if let Ok(mut messages) = abort_capture.lock() {
                    messages.push(value);
                }
            }
        }
        Ok(())
    });
    state.start_stream(
        app,
        owner,
        "smoke-abort",
        PTY_STREAM_ROUTE,
        json!({"workspaceId":"dev-workspace"}),
        abort_channel,
    )?;
    wait_for_started(&abort_messages)?;
    process_observation_barrier("abort")?;
    let abort_closed = state.cancel_stream(owner, "smoke-abort")?;

    state.request(
        app,
        "lifecycle-smoke",
        "workspace:restore",
        json!({"id":lifecycle.workspace_id}),
    )?;
    state.request(
        app,
        owner,
        "workspace:archivePreview",
        json!({"id":"dev-workspace"}),
    )?;
    state.request(
        app,
        owner,
        "workspace:archive",
        json!({"id":"dev-workspace"}),
    )?;
    let event_count_before_crash = message_count(&lifecycle.event_messages);

    let crash_messages = Arc::new(Mutex::new(Vec::<Value>::new()));
    let crash_capture = Arc::clone(&crash_messages);
    let crash_channel = Channel::new(move |body| {
        if let InvokeResponseBody::Json(encoded) = body {
            if let Ok(value) = serde_json::from_str(&encoded) {
                if let Ok(mut messages) = crash_capture.lock() {
                    messages.push(value);
                }
            }
        }
        Ok(())
    });
    state.start_stream(
        app,
        owner,
        "smoke-crash",
        PTY_STREAM_ROUTE,
        json!({"workspaceId":lifecycle.workspace_id}),
        crash_channel,
    )?;
    wait_for_started(&crash_messages)?;
    process_observation_barrier("first-crash")?;
    if !state.force_crash_for_smoke() {
        return Err("development shell crash proof failed".to_owned());
    }
    let crash_failed_once = wait_for_single_error(&crash_messages);
    if !crash_failed_once {
        return Err("development shell first crash proof failed".to_owned());
    }

    let (restart_messages, restart_channel) = capture_channel();
    state.start_stream(
        app,
        owner,
        "smoke-post-restart",
        PTY_STREAM_ROUTE,
        json!({"workspaceId":lifecycle.workspace_id}),
        restart_channel,
    )?;
    let restart_pty_id = wait_for_started(&restart_messages)?;
    process_observation_barrier("post-restart")?;
    let post_restart_terminal_opened = true;
    let credential_reacquired_after_restart = if github_fixture_enabled {
        let summary = state.request(
            app,
            owner,
            "github:getWorkspacePr",
            json!({"workspaceId":"dev-workspace"}),
        )?;
        if summary.is_null() {
            return Err("development shell GitHub recovery proof failed".to_owned());
        }
        Some(true)
    } else {
        None
    };
    state
        .process_identity()
        .ok_or_else(|| "development shell recovery unavailable".to_owned())?;
    let second_destination = state
        .destination_root()
        .ok_or_else(|| "development shell recovery unavailable".to_owned())?;
    let restart_count = state.snapshot()["restartCount"]
        .as_u64()
        .unwrap_or_default();
    let recovered_bootstrap_workspace = state.request(
        app,
        "lifecycle-smoke",
        "workspace:get",
        json!({"id":"dev-workspace"}),
    )?;
    let recovered_created_workspace = state.request(
        app,
        "lifecycle-smoke",
        "workspace:get",
        json!({"id":lifecycle.workspace_id}),
    )?;
    let runtime_profile_reused = recovered_bootstrap_workspace["status"].as_str()
        == Some("archived")
        && recovered_created_workspace["status"].as_str() != Some("archived");
    let mutation_not_replayed =
        message_count(&lifecycle.event_messages) == event_count_before_crash;
    if !runtime_profile_reused || !mutation_not_replayed {
        return Err("development shell lifecycle recovery proof failed".to_owned());
    }
    state.request(
        app,
        "lifecycle-smoke",
        "workspace:restore",
        json!({"id":"dev-workspace"}),
    )?;
    let restore_observed =
        wait_for_event_count(&lifecycle.event_messages, event_count_before_crash + 1);
    if state
        .request(app, owner, "pty:close", json!({"ptyId":restart_pty_id}))?
        .as_bool()
        != Some(true)
    {
        return Err("development shell restart close proof failed".to_owned());
    }
    wait_for_terminal_end(&restart_messages)?;
    state.request(
        app,
        "lifecycle-smoke",
        "workspace:archivePreview",
        json!({"id":lifecycle.workspace_id}),
    )?;
    state.request(
        app,
        "lifecycle-smoke",
        "workspace:archive",
        json!({"id":lifecycle.workspace_id}),
    )?;
    let event_feed_survived_restart = restore_observed
        && wait_for_event_count(&lifecycle.event_messages, event_count_before_crash + 2);
    if !event_feed_survived_restart {
        return Err("development shell event recovery proof failed".to_owned());
    }

    let (second_crash_messages, second_crash_channel) = capture_channel();
    state.start_stream(
        app,
        owner,
        "smoke-second-crash",
        PTY_STREAM_ROUTE,
        json!({"workspaceId":"dev-workspace"}),
        second_crash_channel,
    )?;
    wait_for_started(&second_crash_messages)?;
    process_observation_barrier("second-crash")?;
    if !state.force_crash_for_smoke() {
        return Err("development shell second crash proof failed".to_owned());
    }
    let second_crash_failed_once = wait_for_single_error(&second_crash_messages);
    let circuit_open_rejected = state
        .request(app, owner, "app:ping", Value::Null)
        .is_err_and(|error| error == "development shell circuit open")
        && state.snapshot()["circuitOpen"].as_bool() == Some(true)
        && state.snapshot()["restartCount"].as_u64() == Some(1);
    if !second_crash_failed_once || !circuit_open_rejected {
        return Err("development shell circuit proof failed".to_owned());
    }
    state.shutdown();
    let deterministic_shutdown = state.snapshot()["running"].as_bool() == Some(false);
    if first_destination.exists() || second_destination.exists() {
        return Err("development shell destination cleanup failed".to_owned());
    }

    write_marker(
        "HARNESS_TAURI_DEV_SHELL_PID_LEDGER",
        &PidLedger {
            schema_version: 3,
            process_count: 2,
            process_group_count: 2,
            destination_root_count: 2,
        },
    )?;
    write_marker(
        "HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT",
        &SmokeResult {
            schema_version: 2,
            status: "passed",
            route_count: COMMAND_ROUTES.len() + STREAM_ROUTES.len(),
            event_count: 4,
            renderer_booted: renderer_evidence.renderer_booted,
            renderer_terminal_opened: renderer_evidence.renderer_terminal_opened,
            renderer_event_feed_registered: renderer_evidence.renderer_event_feed_registered,
            renderer_lifecycle_observed: renderer_evidence.renderer_lifecycle_observed,
            renderer_project_registration_observed,
            terminal_started_first,
            unicode,
            resize,
            backpressure: data_chunks > 8,
            explicit_pty_closed,
            abort_closed,
            crash_failed_once,
            post_restart_terminal_opened,
            second_crash_failed_once,
            circuit_open_rejected,
            restart_count,
            deterministic_shutdown,
            lifecycle_reads: lifecycle.lifecycle_reads,
            create_progress_ordered: lifecycle.create_progress_ordered,
            created_event_before_chunk: lifecycle.created_event_before_chunk,
            update_events_ordered: lifecycle.update_events_ordered,
            archive_preview_protected: lifecycle.archive_preview_protected,
            archive_progress_ordered: lifecycle.archive_progress_ordered,
            archived_event_before_complete: lifecycle.archived_event_before_complete,
            restore_observed,
            event_feed_survived_restart,
            runtime_profile_reused,
            mutation_not_replayed,
            cancellation_compensated: lifecycle.cancellation_compensated,
            github_fixture_enabled: github_fixture_enabled.then_some(true),
            github_workspace_pr_read,
            github_workspace_read,
            github_pr_list_read,
            github_issue_list_read,
            github_activity_page_read,
            github_activity_page_status,
            credential_reacquired_after_restart,
        },
    )?;
    Ok(())
}

fn run_imported_profile_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
    renderer_evidence: RendererSmokeEvidence,
) -> Result<(), String> {
    if !renderer_evidence.renderer_booted
        || renderer_evidence.renderer_terminal_opened
        || renderer_evidence.renderer_event_feed_registered
        || renderer_evidence.renderer_lifecycle_observed
        || renderer_evidence.renderer_github_workspace_pr_read
        || renderer_evidence.renderer_github_workspace_read
    {
        return Err("imported profile renderer proof unavailable".to_owned());
    }

    let owner = "imported-profile-smoke";
    if state.request(app, owner, "app:ping", Value::Null)? != json!("ok") {
        return Err("imported profile ping proof failed".to_owned());
    }
    let projects = state.request(app, owner, "project:list", Value::Null)?;
    if !valid_imported_response("project:list", None, &projects) {
        return Err("imported profile project validation failed".to_owned());
    }
    let project_rows = projects
        .as_array()
        .filter(|rows| !rows.is_empty())
        .ok_or_else(|| "imported profile project proof failed".to_owned())?;
    let project_count = project_rows.len();
    let project_ids = project_rows
        .iter()
        .map(|row| {
            row["id"]
                .as_str()
                .filter(|id| !id.is_empty())
                .map(str::to_owned)
                .ok_or_else(|| "imported profile project proof failed".to_owned())
        })
        .collect::<Result<Vec<_>, _>>()?;
    let repository_smoke_project = if repository_smoke_enabled() {
        validate_repository_smoke(app, state, project_rows, renderer_evidence)?
    } else {
        None
    };
    let mut workspace_count = 0;
    let mut workspace_id = None;
    for project_id in &project_ids {
        let workspaces = state.request(
            app,
            owner,
            "workspace:list",
            json!({"projectId":project_id}),
        )?;
        if !valid_imported_response("workspace:list", Some(project_id), &workspaces) {
            return Err("imported profile workspace validation failed".to_owned());
        }
        let rows = workspaces
            .as_array()
            .ok_or_else(|| "imported profile workspace proof failed".to_owned())?;
        workspace_count += rows.len();
        if workspace_id.is_none() {
            workspace_id = rows
                .first()
                .and_then(|row| row["id"].as_str())
                .map(str::to_owned);
        }
    }
    let project_id = &project_ids[0];
    let workspace_id = workspace_id
        .filter(|id| !id.is_empty())
        .ok_or_else(|| "imported profile workspace proof failed".to_owned())?;
    let workspace = state.request(app, owner, "workspace:get", json!({"id":&workspace_id}))?;
    if !workspace.is_object()
        || !valid_imported_response("workspace:get", Some(&workspace_id), &workspace)
    {
        return Err("imported profile workspace proof failed".to_owned());
    }

    let mutation_denied = state
        .request(
            app,
            owner,
            "workspace:update",
            json!({"id":&workspace_id,"name":"denied"}),
        )
        .is_err_and(|error| error.contains("conflict"));
    if !mutation_denied {
        return Err("imported profile mutation boundary failed".to_owned());
    }
    let sound = json!({"sound":"glass"});
    if sound_preview::valid_request(runtime_mode(), "main", &sound)
        || state
            .request(app, "main", sound_preview::ROUTE, sound)
            .is_ok()
    {
        return Err("imported profile sound preview boundary failed".to_owned());
    }
    for (route, payload) in [
        ("settings:getEffective", Value::Null),
        ("settings:getProvenance", Value::Null),
        ("settings:getIssues", Value::Null),
        (
            "settings:set",
            json!({"layer":"user","keyPath":"appearance.theme","value":"light"}),
        ),
        ("settings:getProject", json!({"projectId":"dev-project"})),
        (
            "settings:setProject",
            json!({"projectId":"dev-project","keyPath":"scripts.run_mode","value":"single"}),
        ),
        (
            "settings:setProjectLayer",
            json!({"projectId":"dev-project","layer":"project-local","keyPath":"delegation.bulkReader.minLines","value":500}),
        ),
    ] {
        if invoke_command(
            app,
            state,
            "main",
            DevShellInvokeRequest {
                ordinary_edit_token: None,
                ordinary_clear_token: None,
                ordinary_example_token: None,
                ordinary_fork_token: None,
                channel: route.to_owned(),
                payload: payload.clone(),
            },
        )
        .is_ok()
            || !state
                .request(app, "main", route, payload)
                .is_err_and(|error| error.contains("conflict"))
        {
            return Err("imported profile settings boundary failed".to_owned());
        }
    }

    let (stream_messages, stream_channel) = capture_channel();
    state.start_stream(
        app,
        owner,
        "imported-denied-stream",
        "workspace:create",
        json!({"projectId":project_id}),
        stream_channel,
    )?;
    let streams_denied = wait_for_single_error(&stream_messages);
    if !streams_denied {
        return Err("imported profile stream boundary failed".to_owned());
    }

    let first_destination = state
        .destination_root()
        .ok_or_else(|| "imported profile destination proof unavailable".to_owned())?;
    let restart_requested = std::env::var("HARNESS_TAURI_IMPORTED_SMOKE_RESTART")
        .ok()
        .as_deref()
        != Some("0");
    let second_destination = if restart_requested {
        if !state.force_crash_for_smoke() {
            return Err("imported profile restart proof failed".to_owned());
        }
        let restart_deadline = Instant::now() + PROCESS_OBSERVATION_TIMEOUT;
        while state.snapshot()["running"].as_bool() == Some(true) {
            if Instant::now() >= restart_deadline {
                return Err("imported profile restart proof timed out".to_owned());
            }
            thread::sleep(Duration::from_millis(10));
        }
        let recovered_projects = state.request(app, owner, "project:list", Value::Null)?;
        if recovered_projects.as_array().map(Vec::len) != Some(project_count) {
            return Err("imported profile restart proof failed".to_owned());
        }
        let recovered_destination = state
            .destination_root()
            .ok_or_else(|| "imported profile destination proof unavailable".to_owned())?;
        if first_destination == recovered_destination || first_destination.exists() {
            return Err("imported profile restart cleanup failed".to_owned());
        }
        recovered_destination
    } else {
        first_destination
    };
    let restart_count = state.snapshot()["restartCount"]
        .as_u64()
        .unwrap_or_default();
    let expected_restart_count = u64::from(restart_requested);
    if restart_count != expected_restart_count {
        return Err("imported profile restart cleanup failed".to_owned());
    }
    let repository = repository_smoke_project
        .map(|project_id| {
            if restart_count != 1
                || invoke_command(
                    app,
                    state,
                    "main",
                    DevShellInvokeRequest {
                        ordinary_edit_token: None,
                        ordinary_clear_token: None,
                        ordinary_example_token: None,
                        ordinary_fork_token: None,
                        channel: "project:getCurrentBranch".to_owned(),
                        payload: json!({ "projectId": project_id }),
                    },
                )
                .is_ok()
            {
                return Err("repository smoke grant survived restart".to_owned());
            }
            Ok(RepositorySmokeResult {
                renderer_branch_observed: true,
                mismatched_project_denied: true,
                grant_revoked_after_restart: true,
                read_boundary_preserved: true,
            })
        })
        .transpose()?;

    state.shutdown();
    let deterministic_shutdown = state.snapshot()["running"].as_bool() == Some(false);
    if !deterministic_shutdown || second_destination.exists() {
        return Err("imported profile shutdown proof failed".to_owned());
    }

    write_marker(
        "HARNESS_TAURI_DEV_SHELL_PID_LEDGER",
        &PidLedger {
            schema_version: 3,
            process_count: usize::from(restart_requested) + 1,
            process_group_count: usize::from(restart_requested) + 1,
            destination_root_count: usize::from(restart_requested) + 1,
        },
    )?;
    write_marker(
        "HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT",
        &ImportedProfileSmokeResult {
            schema_version: 1,
            status: "passed",
            route_count: 4 + usize::from(repository.is_some()),
            project_count,
            workspace_count,
            mutation_denied,
            streams_denied,
            events_disabled: true,
            paths_redacted: true,
            restart_count,
            deterministic_shutdown,
            repository,
        },
    )?;
    Ok(())
}

fn validate_repository_smoke<'a>(
    app: &AppHandle,
    state: &ManagedDevShell,
    projects: &'a [Value],
    evidence: RendererSmokeEvidence,
) -> Result<Option<&'a str>, String> {
    let rejected = || "repository smoke boundary proof failed".to_owned();
    let project_id = |name| {
        projects
            .iter()
            .find(|project| project["name"].as_str() == Some(name))
            .and_then(|project| project["id"].as_str())
            .ok_or_else(rejected)
    };
    let candidate = project_id("Private Fixture Beta")?;
    let denied = |owner, channel: &str, payload| {
        invoke_command(
            app,
            state,
            owner,
            DevShellInvokeRequest {
                ordinary_edit_token: None,
                ordinary_clear_token: None,
                ordinary_example_token: None,
                ordinary_fork_token: None,
                channel: channel.to_owned(),
                payload,
            },
        )
        .is_err()
    };
    if !evidence.renderer_repository_dom_observed {
        return Err(rejected());
    }
    if runtime_mode() == IMPORTED_PROFILE_MODE {
        if evidence.renderer_repository_branch_observed
            || !denied(
                "main",
                "project:getCurrentBranch",
                json!({ "projectId": candidate }),
            )
        {
            return Err(rejected());
        }
        return Ok(None);
    }
    if !evidence.renderer_repository_branch_observed {
        return Err(rejected());
    }
    let mismatch = project_id("Private Fixture Alpha")?;
    if !denied(
        "main",
        "project:getCurrentBranch",
        json!({ "projectId": mismatch }),
    ) || !denied(
        "other",
        "project:getCurrentBranch",
        json!({ "projectId": candidate }),
    ) || !denied(
        "main",
        "__harness:authorizedRepositoryProject",
        json!({ "projectId": candidate }),
    ) || !denied(
        "main",
        "project:getCurrentBranch",
        json!({ "projectId": candidate, "repoPath": "ignored" }),
    ) || !denied("main", "github:listPrs", json!({ "projectId": candidate }))
        || !denied("main", "pty:close", json!({ "ptyId": "fixture" }))
        || !denied("main", "settings:getEffective", Value::Null)
    {
        return Err(rejected());
    }
    Ok(Some(candidate))
}

fn run_lifecycle_smoke(
    app: &AppHandle,
    state: &ManagedDevShell,
) -> Result<LifecycleSmokeEvidence, String> {
    const OWNER: &str = "lifecycle-smoke";
    let event_messages = Arc::new(Mutex::new(Vec::<Value>::new()));
    let timeline = Arc::new(Mutex::new(Vec::<Value>::new()));
    let event_capture = Arc::clone(&event_messages);
    let event_timeline = Arc::clone(&timeline);
    let event_channel = Channel::new(move |body| {
        if let InvokeResponseBody::Json(encoded) = body {
            if let Ok(value) = serde_json::from_str::<Value>(&encoded) {
                if let Ok(mut messages) = event_capture.lock() {
                    messages.push(value.clone());
                }
                if let Ok(mut messages) = event_timeline.lock() {
                    messages.push(json!({"source":"event","frame":value}));
                }
            }
        }
        Ok(())
    });
    state.register_event_feed(OWNER, "smoke-workspace-events", event_channel)?;

    let branches = state.request(
        app,
        OWNER,
        "project:listBranches",
        json!({"projectId":"dev-project"}),
    )?;
    let current = state.request(
        app,
        OWNER,
        "project:getCurrentBranch",
        json!({"projectId":"dev-project"}),
    )?;
    let names = state.request(
        app,
        OWNER,
        "workspace:suggestNames",
        json!({"projectId":"dev-project"}),
    )?;
    let default_branch = branches["defaultBranch"]
        .as_str()
        .ok_or_else(|| "development shell lifecycle read proof failed".to_owned())?;
    let workspace_name = names["workspaceName"]
        .as_str()
        .ok_or_else(|| "development shell lifecycle read proof failed".to_owned())?;
    let worktree_name = names["worktreeName"]
        .as_str()
        .ok_or_else(|| "development shell lifecycle read proof failed".to_owned())?;
    let branch_name = names["branchName"]
        .as_str()
        .ok_or_else(|| "development shell lifecycle read proof failed".to_owned())?;
    let namespace_taken = branches["branches"]
        .as_array()
        .is_some_and(|values| values.iter().any(|value| value.as_str() == Some("agent")));
    let expected_branch = if namespace_taken {
        worktree_name.to_owned()
    } else {
        format!("agent/{worktree_name}")
    };
    let lifecycle_reads = branches["branches"].as_array().is_some_and(|values| {
        values
            .iter()
            .any(|value| value.as_str() == Some(default_branch))
    }) && current["branch"].as_str().is_some()
        && workspace_name == worktree_name
        && expected_branch == branch_name;
    if !lifecycle_reads {
        return Err("development shell lifecycle read proof failed".to_owned());
    }

    let create_channel = tagged_channel(Arc::clone(&timeline), "create");
    state.start_stream(
        app,
        OWNER,
        "smoke-workspace-create",
        "workspace:create",
        json!({
            "projectId":"dev-project",
            "name":workspace_name,
            "worktreeName":worktree_name,
            "branch":branch_name,
            "baseBranch":default_branch,
            "sourceKind":"branch",
            "location":"worktree"
        }),
        create_channel,
    )?;
    wait_for_tagged_end(&timeline, "create")?;
    let (workspace_id, create_progress_ordered, created_event_before_chunk) =
        inspect_create_timeline(&timeline)?;
    if !create_progress_ordered || !created_event_before_chunk {
        return Err("development shell create ordering proof failed".to_owned());
    }

    let event_count_before_update = message_count(&event_messages);
    let renamed_workspace_name = format!("{workspace_name} Smoke");
    let renamed = state.request(
        app,
        OWNER,
        "workspace:update",
        json!({
            "id":workspace_id,
            "name":renamed_workspace_name,
            "renameBranch":true,
            "status":"working",
            "isUnread":true
        }),
    )?;
    if !wait_for_event_count(&event_messages, event_count_before_update + 2) {
        return Err("development shell update event proof failed".to_owned());
    }
    let update_events_ordered = renamed["name"].as_str() == Some(renamed_workspace_name.as_str())
        && renamed["branch"]
            .as_str()
            .is_some_and(|branch| branch != branch_name)
        && event_messages.lock().ok().is_some_and(|messages| {
            messages
                .get(event_count_before_update..event_count_before_update + 2)
                .is_some_and(|events| {
                    events[0]["event"] == "workspace:status"
                        && events[1]["event"] == "workspace:updated"
                })
        });
    if !update_events_ordered {
        return Err("development shell update ordering proof failed".to_owned());
    }

    let worktree_path = state.smoke_worktree_path(worktree_name)?;
    let dirty_marker = worktree_path.join(".tauri-lifecycle-smoke-dirty");
    fs::write(&dirty_marker, b"synthetic smoke fixture\n")
        .map_err(|_| "development shell dirty preview proof failed".to_owned())?;
    let dirty_preview = state.request(
        app,
        OWNER,
        "workspace:archivePreview",
        json!({"id":workspace_id}),
    )?;
    let wrong_owner_rejected = state
        .request(
            app,
            "lifecycle-smoke-wrong-owner",
            "workspace:archive",
            json!({"id":workspace_id}),
        )
        .is_err();
    fs::remove_file(&dirty_marker)
        .map_err(|_| "development shell dirty preview proof failed".to_owned())?;
    let clean_preview = state.request(
        app,
        OWNER,
        "workspace:archivePreview",
        json!({"id":workspace_id}),
    )?;
    let archive_preview_protected = dirty_preview["hasUncommittedChanges"].as_bool() == Some(true)
        && dirty_preview["changedFileCount"]
            .as_u64()
            .is_some_and(|count| count >= 1)
        && dirty_preview["willDeleteWorktree"].as_bool() == Some(true)
        && wrong_owner_rejected
        && clean_preview["hasUncommittedChanges"].as_bool() == Some(false)
        && clean_preview["changedFileCount"].as_u64() == Some(0)
        && clean_preview["willDeleteWorktree"].as_bool() == Some(true);
    if !archive_preview_protected {
        return Err("development shell archive preview proof failed".to_owned());
    }
    let archive_start = timeline.lock().map(|messages| messages.len()).unwrap_or(0);
    let archive_channel = tagged_channel(Arc::clone(&timeline), "archive");
    state.start_stream(
        app,
        OWNER,
        "smoke-workspace-archive",
        "workspace:archiveStream",
        json!({"id":workspace_id}),
        archive_channel,
    )?;
    wait_for_tagged_end(&timeline, "archive")?;
    let (archive_progress_ordered, archived_event_before_complete) =
        inspect_archive_timeline(&timeline, archive_start);
    if !archive_progress_ordered || !archived_event_before_complete {
        return Err("development shell archive ordering proof failed".to_owned());
    }

    let active_before_cancel = state
        .request(
            app,
            OWNER,
            "workspace:list",
            json!({"projectId":"dev-project"}),
        )?
        .as_array()
        .map(Vec::len)
        .ok_or_else(|| "development shell cancellation proof failed".to_owned())?;
    let cancel_events_before = message_count(&event_messages);
    let cancel_messages = Arc::new(Mutex::new(Vec::<Value>::new()));
    let cancel_channel = tagged_channel(Arc::clone(&cancel_messages), "cancel");
    state.start_stream(
        app,
        OWNER,
        "smoke-workspace-cancel",
        "workspace:create",
        json!({
            "projectId":"dev-project",
            "name":format!("{workspace_name} Cancel"),
            "worktreeName":format!("{worktree_name}-cancel"),
            "branch":format!("{branch_name}-cancel"),
            "baseBranch":default_branch,
            "sourceKind":"branch",
            "location":"worktree"
        }),
        cancel_channel,
    )?;
    wait_for_tagged_phase(&cancel_messages, "cancel", "fetching")?;
    let cancellation_accepted = state.cancel_stream(OWNER, "smoke-workspace-cancel")?;
    state.request(app, OWNER, "app:ping", Value::Null)?;
    thread::sleep(Duration::from_millis(200));
    let active_after_cancel = state
        .request(
            app,
            OWNER,
            "workspace:list",
            json!({"projectId":"dev-project"}),
        )?
        .as_array()
        .map(Vec::len)
        .ok_or_else(|| "development shell cancellation proof failed".to_owned())?;
    let cancellation_compensated = cancellation_accepted
        && active_before_cancel == active_after_cancel
        && cancel_events_before == message_count(&event_messages);
    if !cancellation_compensated {
        return Err("development shell cancellation proof failed".to_owned());
    }

    Ok(LifecycleSmokeEvidence {
        workspace_id,
        event_messages,
        lifecycle_reads,
        create_progress_ordered,
        created_event_before_chunk,
        update_events_ordered,
        archive_preview_protected,
        archive_progress_ordered,
        archived_event_before_complete,
        cancellation_compensated,
    })
}

fn tagged_channel(messages: Arc<Mutex<Vec<Value>>>, source: &'static str) -> Channel<Value> {
    Channel::new(move |body| {
        if let InvokeResponseBody::Json(encoded) = body {
            if let Ok(value) = serde_json::from_str::<Value>(&encoded) {
                if let Ok(mut messages) = messages.lock() {
                    messages.push(json!({"source":source,"frame":value}));
                }
            }
        }
        Ok(())
    })
}

fn wait_for_tagged_end(messages: &Arc<Mutex<Vec<Value>>>, source: &str) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline {
        if messages.lock().ok().is_some_and(|messages| {
            messages
                .iter()
                .any(|message| message["source"] == source && message["frame"]["t"] == "end")
        }) {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(10));
    }
    Err("development shell lifecycle stream did not end".to_owned())
}

fn wait_for_tagged_phase(
    messages: &Arc<Mutex<Vec<Value>>>,
    source: &str,
    phase: &str,
) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if messages.lock().ok().is_some_and(|messages| {
            messages.iter().any(|message| {
                message["source"] == source
                    && message["frame"]["t"] == "chunk"
                    && message["frame"]["chunk"]["phase"] == phase
            })
        }) {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(10));
    }
    Err("development shell lifecycle phase unavailable".to_owned())
}

fn inspect_create_timeline(
    messages: &Arc<Mutex<Vec<Value>>>,
) -> Result<(String, bool, bool), String> {
    let messages = messages
        .lock()
        .map_err(|_| "development shell create proof failed".to_owned())?;
    let phases = messages
        .iter()
        .filter(|message| message["source"] == "create")
        .filter_map(|message| message["frame"]["chunk"]["phase"].as_str())
        .collect::<Vec<_>>();
    let created_chunk = messages.iter().position(|message| {
        message["source"] == "create"
            && message["frame"]["chunk"]["kind"].as_str() == Some("created")
    });
    let created_event = messages.iter().position(|message| {
        message["source"] == "event"
            && message["frame"]["event"].as_str() == Some("workspace:created")
    });
    let workspace_id = created_chunk
        .and_then(|index| messages[index]["frame"]["chunk"]["workspace"]["id"].as_str())
        .map(str::to_owned)
        .ok_or_else(|| "development shell create proof failed".to_owned())?;
    Ok((
        workspace_id,
        phases == ["fetching", "worktree", "port"],
        created_event
            .zip(created_chunk)
            .is_some_and(|(event, chunk)| event < chunk),
    ))
}

fn inspect_archive_timeline(messages: &Arc<Mutex<Vec<Value>>>, start: usize) -> (bool, bool) {
    let Ok(messages) = messages.lock() else {
        return (false, false);
    };
    let messages = messages.get(start..).unwrap_or_default();
    let phases = messages
        .iter()
        .filter(|message| message["source"] == "archive")
        .filter_map(|message| message["frame"]["chunk"]["phase"].as_str())
        .collect::<Vec<_>>();
    let archived_event = messages.iter().position(|message| {
        message["source"] == "event"
            && message["frame"]["event"].as_str() == Some("workspace:archived")
    });
    let complete = messages.iter().position(|message| {
        message["source"] == "archive"
            && message["frame"]["chunk"]["phase"].as_str() == Some("complete")
    });
    (
        phases == ["stopping", "worktree", "complete"],
        archived_event
            .zip(complete)
            .is_some_and(|(event, chunk)| event < chunk),
    )
}

fn message_count(messages: &Arc<Mutex<Vec<Value>>>) -> usize {
    messages
        .lock()
        .map(|messages| messages.len())
        .unwrap_or(usize::MAX)
}

fn wait_for_event_count(messages: &Arc<Mutex<Vec<Value>>>, expected: usize) -> bool {
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if message_count(messages) >= expected {
            return true;
        }
        thread::sleep(Duration::from_millis(10));
    }
    false
}

fn capture_channel() -> (Arc<Mutex<Vec<Value>>>, Channel<Value>) {
    let messages = Arc::new(Mutex::new(Vec::<Value>::new()));
    let captured = Arc::clone(&messages);
    let channel = Channel::new(move |body| {
        if let InvokeResponseBody::Json(encoded) = body {
            if let Ok(value) = serde_json::from_str(&encoded) {
                if let Ok(mut messages) = captured.lock() {
                    messages.push(value);
                }
            }
        }
        Ok(())
    });
    (messages, channel)
}

fn wait_for_started(messages: &Arc<Mutex<Vec<Value>>>) -> Result<String, String> {
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if let Some(id) = messages.lock().ok().and_then(|messages| {
            messages.iter().find_map(|frame| {
                (frame["t"] == "chunk" && frame["chunk"]["kind"] == "started")
                    .then(|| frame["chunk"]["ptyId"].as_str().map(str::to_owned))
                    .flatten()
            })
        }) {
            return Ok(id);
        }
        thread::sleep(Duration::from_millis(10));
    }
    Err("development shell terminal did not start".to_owned())
}

fn wait_for_terminal_end(messages: &Arc<Mutex<Vec<Value>>>) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline {
        if messages
            .lock()
            .ok()
            .is_some_and(|messages| messages.iter().any(|frame| frame["t"] == "end"))
        {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(10));
    }
    Err("development shell terminal did not end".to_owned())
}

fn wait_for_single_error(messages: &Arc<Mutex<Vec<Value>>>) -> bool {
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        let error_count = messages
            .lock()
            .ok()
            .map(|messages| {
                messages
                    .iter()
                    .filter(|frame| frame["t"] == "error")
                    .count()
            })
            .unwrap_or_default();
        if error_count > 0 {
            thread::sleep(Duration::from_millis(50));
            return messages.lock().ok().is_some_and(|messages| {
                messages
                    .iter()
                    .filter(|frame| frame["t"] == "error")
                    .count()
                    == 1
            });
        }
        thread::sleep(Duration::from_millis(10));
    }
    false
}

fn inspect_messages(messages: &Arc<Mutex<Vec<Value>>>) -> (bool, bool, bool, usize) {
    let Ok(messages) = messages.lock() else {
        return (false, false, false, 0);
    };
    let chunks = messages
        .iter()
        .filter(|frame| frame["t"] == "chunk")
        .collect::<Vec<_>>();
    let started_first = chunks
        .first()
        .is_some_and(|frame| frame["chunk"]["kind"] == "started");
    let data = chunks
        .iter()
        .filter_map(|frame| frame["chunk"]["data"].as_str())
        .collect::<String>();
    (
        started_first,
        data.contains("smoke-🙂-漢字"),
        data.contains("43 101"),
        chunks.len().saturating_sub(1),
    )
}

fn process_observation_barrier(label: &str) -> Result<(), String> {
    let root = PathBuf::from(
        std::env::var_os("HARNESS_TAURI_DEV_SHELL_ROOT")
            .ok_or_else(|| "development shell process observation unavailable".to_owned())?,
    )
    .canonicalize()
    .map_err(|_| "development shell process observation unavailable".to_owned())?;
    let control = root
        .join("control")
        .canonicalize()
        .map_err(|_| "development shell process observation unavailable".to_owned())?;
    if !control.starts_with(&root) {
        return Err("development shell process observation rejected".to_owned());
    }
    process_observation_barrier_at(&control, label, PROCESS_OBSERVATION_TIMEOUT)
}

fn process_observation_barrier_at(
    control: &Path,
    label: &str,
    timeout: Duration,
) -> Result<(), String> {
    if !matches!(
        label,
        "initial-terminal"
            | "explicit-close"
            | "abort"
            | "first-crash"
            | "post-restart"
            | "second-crash"
    ) {
        return Err("development shell process observation rejected".to_owned());
    }
    let ready = control.join(format!("process-observation-{label}.ready"));
    let temporary_ready = control.join(format!("process-observation-{label}.ready.tmp"));
    let acknowledged = control.join(format!("process-observation-{label}.ack"));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    options.mode(0o600);
    let mut ready_file = options
        .open(&temporary_ready)
        .map_err(|_| "development shell process observation failed".to_owned())?;
    ready_file
        .write_all(b"{\"ready\":true}\n")
        .and_then(|_| ready_file.sync_all())
        .map_err(|_| "development shell process observation failed".to_owned())?;
    fs::hard_link(&temporary_ready, &ready)
        .and_then(|_| fs::remove_file(&temporary_ready))
        .map_err(|_| "development shell process observation failed".to_owned())?;

    let deadline = Instant::now() + timeout;
    let result = loop {
        match fs::symlink_metadata(&acknowledged) {
            Ok(metadata) if metadata.is_file() && !metadata.file_type().is_symlink() => {
                match fs::read(&acknowledged) {
                    Ok(bytes) if bytes == b"{\"observed\":true}\n" => break Ok(()),
                    _ => break Err("development shell process observation rejected".to_owned()),
                }
            }
            Ok(_) => break Err("development shell process observation rejected".to_owned()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                if Instant::now() >= deadline {
                    break Err("development shell process observation timed out".to_owned());
                }
                thread::sleep(Duration::from_millis(5));
            }
            Err(_) => break Err("development shell process observation failed".to_owned()),
        }
    };

    let cleanup = [&temporary_ready, &ready, &acknowledged]
        .into_iter()
        .try_for_each(|path| {
            fs::remove_file(path).or_else(|error| {
                if error.kind() == std::io::ErrorKind::NotFound {
                    Ok(())
                } else {
                    Err(error)
                }
            })
        });
    if cleanup.is_err() {
        return Err("development shell process observation cleanup failed".to_owned());
    }
    result
}

fn write_marker(path_env: &str, value: &impl Serialize) -> Result<(), String> {
    let path = PathBuf::from(
        std::env::var_os(path_env)
            .ok_or_else(|| "development shell marker unavailable".to_owned())?,
    );
    let root = PathBuf::from(
        std::env::var_os("HARNESS_TAURI_DEV_SHELL_ROOT")
            .ok_or_else(|| "development shell marker unavailable".to_owned())?,
    )
    .canonicalize()
    .map_err(|_| "development shell marker rejected".to_owned())?;
    let control = root
        .join("control")
        .canonicalize()
        .map_err(|_| "development shell marker rejected".to_owned())?;
    let parent = path
        .parent()
        .and_then(|parent| parent.canonicalize().ok())
        .ok_or_else(|| "development shell marker rejected".to_owned())?;
    if !path.is_absolute() || parent != control || !path.starts_with(&control) {
        return Err("development shell marker rejected".to_owned());
    }
    let bytes =
        serde_json::to_vec(value).map_err(|_| "development shell marker failed".to_owned())?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|_| "development shell marker failed".to_owned())?;
    file.write_all(&bytes)
        .and_then(|_| file.sync_all())
        .map_err(|_| "development shell marker failed".to_owned())
}

#[allow(dead_code)]
fn _confined(path: &Path, root: &Path) -> bool {
    path.starts_with(root)
}

#[cfg(test)]
impl From<crate::runtime::session::Fault> for DevShellError {
    fn from(fault: crate::runtime::session::Fault) -> Self {
        use crate::runtime::session::Fault;
        match fault {
            Fault::Invalid => Self::invalid(),
            Fault::Failed => Self::internal(),
            Fault::Stale | Fault::Unavailable | Fault::Overloaded | Fault::Cancelled => {
                Self::conflict()
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn ordinary_chat_example_and_fork_require_exclusive_ordinary_bindings() {
        for (route, field) in [
            (chat_edit::CREATE, "ordinaryExampleToken"),
            (chat_actions::FORK, "ordinaryForkToken"),
        ] {
            let mut raw = json!({"channel":route,"payload":{"workspaceId":chat::PRIMARY}});
            let parse = |v: &Value| serde_json::from_value::<DevShellInvokeRequest>(v.clone());
            assert!(!parse(&raw).unwrap().permits_binding(true));
            assert!(parse(&raw).unwrap().permits_binding(false));
            for malformed in [
                Value::Null,
                json!(true),
                json!("ABC"),
                json!("A".repeat(32)),
                json!("a".repeat(33)),
            ] {
                raw[field] = malformed;
                assert!(parse(&raw).is_err());
            }
            raw[field] = json!("a".repeat(32));
            assert!(parse(&raw).unwrap().permits_binding(true));
            assert!(!parse(&raw).unwrap().permits_binding(false));
            for other in [
                "ordinaryEditToken",
                "ordinaryClearToken",
                "ordinaryExampleToken",
                "ordinaryForkToken",
            ] {
                if other != field {
                    let mut mixed = raw.clone();
                    mixed[other] = json!("b".repeat(32));
                    assert!(!parse(&mixed).unwrap().permits_binding(true));
                }
            }
            for wrong in [
                chat_edit::CREATE,
                chat_actions::FORK,
                chat_edit::CLOSE,
                chat_actions::WORKSPACE,
                chat::TABS,
            ] {
                if wrong != route {
                    raw["channel"] = json!(wrong);
                    assert!(!parse(&raw).unwrap().permits_binding(true));
                }
            }
        }
    }

    #[test]
    fn ordinary_chat_clear_binding_rejects_unbound_mixed_or_nonordinary_writes() {
        let parse = |r: &Value| serde_json::from_value::<DevShellInvokeRequest>(r.clone());
        let mut raw =
            json!({"channel":chat_actions::WORKSPACE, "payload":{"workspaceId":chat::PRIMARY}});
        assert!(!parse(&raw).unwrap().permits_binding(true));
        assert!(parse(&raw).unwrap().permits_binding(false));
        for invalid in [
            Value::Null,
            json!({}),
            json!("A".repeat(32)),
            json!("g".repeat(32)),
            json!("1".repeat(31)),
            json!("f".repeat(33)),
        ] {
            raw["ordinaryClearToken"] = invalid;
            assert!(parse(&raw).is_err());
        }
        raw["ordinaryClearToken"] = json!("a".repeat(32));
        for channel in [chat_actions::WORKSPACE, chat_actions::CONTEXT] {
            raw["channel"] = json!(channel);
            assert!(parse(&raw).unwrap().permits_binding(true));
            assert!(!parse(&raw).unwrap().permits_binding(false));
        }
        for channel in [
            chat::HISTORY,
            chat::TABS,
            chat_actions::FORK,
            chat_edit::CLOSE,
        ] {
            raw["channel"] = json!(channel);
            assert!(!parse(&raw).unwrap().permits_binding(true));
        }
        raw["ordinaryEditToken"] = json!("b".repeat(32));
        assert!(!parse(&raw).unwrap().permits_binding(true));
        raw["channel"] = json!(chat_actions::CONTEXT);
        assert!(!parse(&raw).unwrap().permits_binding(true));
        raw["ordinaryResumeToken"] = json!("c".repeat(32));
        assert!(parse(&raw).is_err());
    }

    #[test]
    fn ordinary_chat_edit_binding_rejects_null_and_malformed_values() {
        let mut raw = json!({"channel":chat_edit::CLOSE,"payload":{"contextId":"id"}});
        let parse = |r: &Value| serde_json::from_value::<DevShellInvokeRequest>(r.clone());
        assert!(parse(&raw).unwrap().ordinary_edit_token.is_none());
        for invalid in [
            Value::Null,
            json!(["x"]),
            json!("F".repeat(32)),
            json!("a".repeat(31)),
            json!("b".repeat(33)),
        ] {
            raw["ordinaryEditToken"] = invalid;
            assert!(parse(&raw).is_err());
        }
        raw["ordinaryEditToken"] = json!("a".repeat(32));
        assert!(parse(&raw).unwrap().ordinary_edit_token.is_some());
        raw["ordinaryResumeToken"] = json!("b".repeat(32));
        assert!(parse(&raw).is_err());
    }

    #[test]
    fn ordinary_chat_child_binding_is_exact_and_exclusive() {
        let mut request = json!({"id":"id","channel":"turn:start","arg":null});
        let parse = |r: &Value| serde_json::from_value::<DevShellStreamRequest>(r.clone());
        for invalid in [
            Value::Null,
            json!(2),
            json!("a".repeat(31)),
            json!("B".repeat(32)),
            json!("a".repeat(33)),
        ] {
            request["ordinaryChildToken"] = invalid;
            assert!(parse(&request).is_err());
        }
        request["ordinaryChildToken"] = json!("a".repeat(32));
        for resume in [false, true] {
            if resume {
                request["resumeSourceTurnId"] = json!("00000000-0000-7000-8000-000000000002");
            }
            let mut parsed = parse(&request).unwrap();
            assert!(parsed.permits_resume(true, false));
            assert!(!parsed.permits_resume(false, false));
            assert!(!parsed.permits_resume(true, true));
            parsed.fork_stream = Some(json!({}));
            assert!(!parsed.permits_resume(true, false));
            parsed.fork_stream = None;
            parsed.ordinary_resume_token = Some("b".repeat(32));
            assert!(!parsed.permits_resume(true, false));
            parsed.ordinary_resume_token = None;
            parsed.channel = chat_stream::STOP.to_string();
            assert!(!parsed.permits_resume(true, false));
        }
    }

    #[test]
    fn ordinary_chat_requires_the_private_binding_only_on_ordinary_resume() {
        let mut raw = json!({"channel":"turn:start","id":"id","arg":null});
        let parse = |r: &Value| serde_json::from_value::<DevShellStreamRequest>(r.clone());
        assert!(parse(&raw).unwrap().permits_resume(true, false));
        let token = "a".repeat(32);
        for invalid in [
            Value::Null,
            json!([token]),
            json!("A".repeat(32)),
            json!("b".repeat(31)),
            json!("c".repeat(33)),
        ] {
            raw["ordinaryResumeToken"] = invalid;
            assert!(parse(&raw).is_err());
        }
        raw["ordinaryResumeToken"] = json!(token);
        assert!(!parse(&raw).unwrap().permits_resume(true, false));
        raw["resumeSourceTurnId"] = json!("00000000-0000-7000-8000-000000000002");
        let bound = parse(&raw).unwrap();
        assert!(bound.permits_resume(true, false));
        assert!(!bound.permits_resume(false, true));
        assert!(!bound.permits_resume(false, false));
        raw["channel"] = json!("other");
        assert!(!parse(&raw).unwrap().permits_resume(true, false));
        raw["channel"] = json!("turn:start");
        raw.as_object_mut().unwrap().remove("ordinaryResumeToken");
        let fixture = parse(&raw).unwrap();
        assert!(!fixture.permits_resume(true, false));
        assert!(fixture.permits_resume(false, true));
    }

    #[test]
    fn explicit_stage_and_unstage_paths_reject_invalid_batches_before_deduplication() {
        let mut payload = json!({"list":19,"arg":{"workspaceId":"dev-workspace"}});
        for route in ["git:stage", "git:unstage"] {
            payload["arg"] = json!({"workspaceId":"dev-workspace"});
            assert!(!invalid_staging_paths(route, &payload));
            for paths in [
                Value::Null,
                json!([]),
                json!("one.txt"),
                json!([false]),
                json!(["safe.txt", "../escape"]),
                json!(["/absolute"]),
                json!([".git/index"]),
                json!(vec!["one.txt"; 65]),
            ] {
                payload["arg"]["paths"] = paths;
                assert!(invalid_staging_paths(route, &payload), "{route} {payload}");
                assert!(!invalid_staging_paths("git:fileChange", &payload));
            }
            for paths in [json!(["新 file.txt"]), json!(vec!["one.txt"; 64])] {
                payload["arg"]["paths"] = paths;
                assert!(!invalid_staging_paths(route, &payload));
            }
        }
    }

    #[test]
    fn project_registration_is_scoped_to_the_opt_in_main_window() {
        let token = "a".repeat(32);
        let routes = [
            ("project:pickDirectory", Value::Null),
            ("project:add", json!({ "localPath": token })),
            ("project:remove", json!({ "projectId": "known-project" })),
        ];
        for (route, payload) in routes {
            assert!(valid_project_registration_command(
                "synthetic",
                "main",
                true,
                route,
                &payload
            ));
            assert!(!valid_project_registration_command(
                "synthetic",
                "main",
                false,
                route,
                &payload
            ));
            assert!(!valid_project_registration_command(
                "synthetic",
                "auxiliary",
                true,
                route,
                &payload
            ));
            for mode in [IMPORTED_PROFILE_MODE, IMPORTED_REPOSITORY_MODE] {
                assert!(!valid_project_registration_command(
                    mode, "main", true, route, &payload
                ));
            }
        }
        for (route, payload) in [
            ("project:pickDirectory", json!({ "initialPath": "/var" })),
            (
                "project:add",
                json!({ "localPath": "/arbitrary/repository" }),
            ),
            (
                "project:add",
                json!({ "localPath": "synthetic://dev-shell/project-registration" }),
            ),
            (
                "project:add",
                json!({ "localPath": "a".repeat(32), "path": "/var" }),
            ),
            ("project:remove", json!({ "projectId": "" })),
            (
                "project:remove",
                json!({ "projectId": "project", "recursive": true }),
            ),
        ] {
            assert!(!valid_project_registration_command(
                "synthetic",
                "main",
                true,
                route,
                &payload
            ));
        }
    }

    #[test]
    fn optional_imported_repository_read_is_exact_and_mode_scoped() {
        let route = "project:getCurrentBranch";
        let dynamic_id = json!({ "projectId": "imported-project" });
        assert!(valid_runtime_command(
            IMPORTED_REPOSITORY_MODE,
            route,
            &dynamic_id
        ));
        assert!(!valid_runtime_command(
            IMPORTED_PROFILE_MODE,
            route,
            &dynamic_id
        ));
        assert!(!valid_runtime_command("synthetic", route, &dynamic_id));
        assert!(valid_runtime_command(
            "synthetic",
            route,
            &json!({ "projectId": "dev-project" })
        ));

        for request in [
            json!({ "projectId": "" }),
            json!({ "projectId": " leading-space" }),
            json!({ "projectId": "control\ncharacter" }),
            json!({ "projectId": "id", "checkout": "ignored" }),
            json!({ "checkout": "ignored" }),
            json!({ "projectId": "a".repeat(MAX_ID_BYTES + 1) }),
        ] {
            assert!(!valid_runtime_command(
                IMPORTED_REPOSITORY_MODE,
                route,
                &request
            ));
        }
        for mode in [IMPORTED_PROFILE_MODE, IMPORTED_REPOSITORY_MODE, "synthetic"] {
            assert!(!valid_runtime_command(
                mode,
                "__harness:authorizedRepositoryProject",
                &dynamic_id
            ));
        }
    }

    #[test]
    fn picker_and_close_routes_reject_foreign_fields_and_imports() {
        let id = "aabbccdd-1122-4411-8aab-abcdef012345";
        for (route, payload) in [
            (
                "github:listWorkspacePrs",
                json!({"projectId":"dev-project"}),
            ),
            (
                "github:findOpenPr",
                json!({"projectId":"dev-project","number":42}),
            ),
            ("pty:requestClose", json!({"ptyId":id})),
        ] {
            assert!(valid_runtime_command("synthetic", route, &payload));
            for mode in ["imported-read-only", IMPORTED_REPOSITORY_MODE] {
                assert!(!valid_runtime_command(mode, route, &payload));
            }
            let mut extra = payload;
            extra["force"] = json!(true);
            assert!(!valid_command_shape(route, &extra));
        }
        for number in [0, -1, 2_147_483_648i64] {
            assert!(!valid_command_shape(
                "github:findOpenPr",
                &json!({"projectId":"dev-project","number":number})
            ));
        }
        assert!(!valid_command_shape(
            "github:listWorkspacePrs",
            &json!({"projectId":"foreign"})
        ));
        assert!(!valid_command_shape(
            "pty:requestClose",
            &json!({"ptyId":id.to_uppercase()})
        ));
        assert!(!valid_command_shape(
            "pty:requestClose",
            &json!({"ptyId":id.replace("-4411","-1411")})
        ));
        let mut row = json!({"number":42,"title":"synthetic","url":"https://github.com/example/project/pull/42"});
        assert!(valid_picker_response(Some(42), &row));
        assert!(valid_picker_response(Some(42), &Value::Null));
        assert!(!valid_picker_response(Some(43), &row));
        assert!(valid_picker_response(None, &json!([row])));
        assert!(!valid_picker_response(None, &json!(vec![&row; 101])));
        row["title"] = json!("文".repeat(200));
        let page = json!(vec![&row; 100]);
        assert!(!bounded_payload(&page));
        assert!(valid_picker_response(None, &page));
        row["body"] = json!("extra");
        assert!(!valid_picker_response(Some(42), &row));
    }

    #[test]
    fn github_read_routes_accept_only_exact_bounded_shapes() {
        assert!(valid_command_shape(
            "github:getWorkspacePr",
            &json!({"workspaceId":"dev-workspace"})
        ));
        assert!(valid_command_shape(
            "github:getPrWorkspace",
            &json!({"workspaceId":"dev-workspace"})
        ));
        assert!(valid_command_shape(
            "github:getPrActivityPage",
            &json!({"workspaceId":"dev-workspace","cursor":"cursor-1"})
        ));
        assert!(valid_command_shape(
            "github:listPrs",
            &json!({"projectId":"dev-project"})
        ));
        assert!(valid_command_shape(
            "github:listIssues",
            &json!({"projectId":"dev-project"})
        ));

        for invalid in [
            json!({"workspaceId":"dev-workspace","extra":true}),
            json!({"workspaceId":"dev-workspace\n"}),
            json!({"workspaceId":""}),
        ] {
            assert!(!valid_command_shape("github:getWorkspacePr", &invalid));
        }
        assert!(!valid_command_shape(
            "github:getPrActivityPage",
            &json!({"workspaceId":"dev-workspace","cursor":"bad\ncursor"})
        ));
        assert!(!valid_command_shape(
            "github:getPrActivityPage",
            &json!({"workspaceId":"dev-workspace","cursor":"x".repeat(MAX_CURSOR_BYTES + 1)})
        ));
    }

    #[test]
    fn github_mutations_and_auth_routes_are_not_allowlisted() {
        for route in [
            "github:connect",
            "github:accounts",
            "github:disconnect",
            "github:cliStatus",
            "github:connectGhCli",
            "github:logoutGhCli",
            "github:addPrComment",
            "github:replyPrThread",
            "github:setPrThreadResolved",
            "github:submitPrReview",
            "github:searchPrReviewers",
            "github:requestPrReviewers",
            "github:removePrReviewer",
            "github:rerequestPrReview",
            "github:setPrState",
            "github:setPrMergeQueue",
            "github:openPrUrl",
            "pr:open",
            "pr:push",
            "pr:merge",
        ] {
            assert!(!COMMAND_ROUTES.contains(&route), "unexpected route {route}");
        }
    }

    #[test]
    fn workspace_lifecycle_routes_accept_only_the_bounded_synthetic_surface() {
        for route in [
            "project:listBranches",
            "project:getCurrentBranch",
            "workspace:suggestNames",
        ] {
            assert!(valid_command_shape(
                route,
                &json!({"projectId":"dev-project"})
            ));
            assert!(!valid_command_shape(
                route,
                &json!({"projectId":"another-project"})
            ));
        }
        for route in [
            "workspace:archivePreview",
            "workspace:archive",
            "workspace:restore",
        ] {
            assert!(valid_command_shape(route, &json!({"id":"dev-workspace"})));
            assert!(!valid_command_shape(
                route,
                &json!({"id":"dev-workspace","path":"/tmp/forbidden"})
            ));
        }
        assert!(valid_command_shape(
            "workspace:update",
            &json!({"id":"dev-workspace","name":"Victoria","renameBranch":true,"status":"idle","isUnread":false,"isPinned":true})
        ));
        assert!(!valid_command_shape(
            "workspace:update",
            &json!({"id":"dev-workspace"})
        ));
        assert!(!valid_command_shape(
            "workspace:update",
            &json!({"id":"dev-workspace","status":"deleted"})
        ));
    }

    #[test]
    fn lifecycle_streams_reject_defaults_paths_and_broad_creation_modes() {
        let valid = json!({
            "projectId":"dev-project",
            "name":"Victoria",
            "worktreeName":"victoria",
            "branch":"feature/victoria",
            "baseBranch":"main",
            "harness":"codex",
            "sourceKind":"branch",
            "location":"worktree"
        });
        assert!(valid_stream_shape("workspace:create", &valid));
        assert!(valid_stream_shape(
            "workspace:archiveStream",
            &json!({"id":"dev-workspace"})
        ));

        for invalid in [
            json!({"projectId":"dev-project"}),
            json!({
                "projectId":"dev-project","name":"Victoria","worktreeName":"victoria",
                "branch":"feature/victoria","baseBranch":"main","sourceKind":"none",
                "location":"worktree"
            }),
            json!({
                "projectId":"dev-project","name":"Victoria","worktreeName":"victoria",
                "branch":"feature/victoria","baseBranch":"main","sourceKind":"branch",
                "sourceRef":"main","location":"worktree"
            }),
            json!({
                "projectId":"dev-project","name":"Victoria","worktreeName":"../../escape",
                "branch":"feature/victoria","baseBranch":"main","sourceKind":"branch",
                "location":"worktree"
            }),
        ] {
            assert!(!valid_stream_shape("workspace:create", &invalid));
        }
        for route in [
            "project:clone",
            "project:add",
            "workspace:runSetup",
            "github:addPrComment",
        ] {
            assert!(!COMMAND_ROUTES.contains(&route));
            assert!(!STREAM_ROUTES.contains(&route));
        }
    }

    #[test]
    fn project_request_never_qualifies_as_a_generic_fixture_stream() {
        let mut value =
            json!({"projectId":"dev-project","sourceKind":"branch","location":"project"});
        assert!(valid_project_create(&value));
        value["name"] = json!("Project sample");
        assert!(valid_project_create(&value));
        assert!(!valid_stream_shape("workspace:create", &value));
        for (key, extra) in [
            ("name", json!(" ")),
            ("name", Value::Null),
            ("name", json!("x".repeat(129))),
            ("projectId", json!("other")),
            ("location", json!("worktree")),
            ("sourceKind", json!("pr")),
            ("branch", json!("main")),
            ("baseBranch", json!("main")),
            ("worktreeName", json!("alias")),
            ("sourceRef", Value::Null),
            ("path", json!(".")),
            ("harness", json!("codex")),
            ("setupSteps", json!([])),
        ] {
            let mut mixed = value.clone();
            mixed[key] = extra;
            assert!(!valid_project_create(&mixed));
        }
    }

    #[test]
    fn cleanup_ledger_contains_counts_but_no_filesystem_paths() {
        let value = serde_json::to_value(PidLedger {
            schema_version: 3,
            process_count: 2,
            process_group_count: 2,
            destination_root_count: 2,
        })
        .expect("serialize ledger");
        let object = value.as_object().expect("ledger object");
        assert_eq!(object.len(), 4);
        for key in [
            "destinationRootCount",
            "processCount",
            "processGroupCount",
            "schemaVersion",
        ] {
            assert!(object.contains_key(key));
        }
        let encoded = value.to_string();
        assert!(!encoded.contains('/'));
        assert!(!encoded.contains("pid"));
    }

    #[test]
    fn process_observation_barrier_times_out_closed_and_removes_markers() {
        let root = tempdir().expect("temporary control root");
        let error = process_observation_barrier_at(
            root.path(),
            "initial-terminal",
            Duration::from_millis(5),
        )
        .expect_err("missing launcher acknowledgement must fail");
        assert_eq!(error, "development shell process observation timed out");
        assert_eq!(
            fs::read_dir(root.path())
                .expect("read temporary control root")
                .count(),
            0
        );
        assert!(process_observation_barrier_at(
            root.path(),
            "unreviewed-label",
            Duration::from_millis(5)
        )
        .is_err());
    }
}
