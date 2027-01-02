//! Shared by the command-line and future MCP adapters. One request per connection.
use harness_protocol::{
    Doctor, Failure, MAX_FRAME, Method, Project, Projects, Request, Response, VERSION,
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::ErrorKind,
    os::unix::fs::{FileTypeExt, MetadataExt},
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::UnixStream,
    time::{sleep, timeout},
};

fn failure(code: &str, message: &str) -> Failure {
    Failure {
        active_turn_id: None,
        code: code.into(),
        message: message.into(),
        retryable: false,
    }
}
fn unavailable() -> Failure {
    failure(
        "unavailable",
        "Open Harness and enable CLI access in Settings.",
    )
}
fn invalid() -> Failure {
    failure("incompatible", "Unexpected response from Harness.")
}
fn denied() -> Failure {
    failure("denied", "Unsafe Harness endpoint or Keychain unavailable.")
}
fn fixture() -> bool {
    cfg!(debug_assertions) && env::var_os("HARNESS_TEST_FIXTURE").as_deref() == Some("2".as_ref())
}

#[cfg(target_os = "macos")]
mod credentials {
    use super::*;
    use security_framework::passwords::{get_generic_password, set_generic_password};
    const SERVICE: &str = "com.harness.desktop.control.v1";
    pub fn read(profile: &str) -> Result<Option<String>, Failure> {
        if fixture() {
            return Ok(None);
        }
        match get_generic_password(SERVICE, profile) {
            Ok(bytes) => String::from_utf8(bytes).map(Some).map_err(|_| denied()),
            Err(e) if e.code() == -25300 => Ok(None), // errSecItemNotFound
            Err(_) => Err(denied()),
        }
    }
    pub fn save(profile: &str, token: &str) -> Result<(), Failure> {
        if fixture() || token.is_empty() {
            return Err(denied());
        }
        set_generic_password(SERVICE, profile, token.as_bytes()).map_err(|_| denied())
    }
}
#[cfg(not(target_os = "macos"))]
mod credentials {
    use super::*;
    pub fn read(_: &str) -> Result<Option<String>, Failure> {
        Ok(None)
    }
    pub fn save(_: &str, _: &str) -> Result<(), Failure> {
        Err(denied())
    }
}

fn endpoint(profile: &str) -> Result<PathBuf, Failure> {
    if !(1..=48).contains(&profile.len())
        || !profile
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
    {
        return Err(failure(
            "invalid_request",
            "Use a profile name containing letters, digits, '-' or '_'.",
        ));
    }
    // Ambient HOME must never redirect a real Keychain grant to an arbitrary socket.
    let home = if fixture() {
        env::home_dir().ok_or_else(denied)?
    } else {
        nix::unistd::User::from_uid(nix::unistd::geteuid())
            .map_err(|_| denied())?
            .ok_or_else(denied)?
            .dir
    };
    if !home.is_absolute() {
        return Err(denied());
    }
    Ok(home
        .join(".harness/control")
        .join(format!("{profile}.sock")))
}

async fn connect(path: &Path) -> Result<UnixStream, Failure> {
    let uid = nix::unistd::geteuid().as_raw();
    let control = path.parent().ok_or_else(denied)?;
    for (p, mask) in [
        (control.parent().ok_or_else(denied)?, 0o022),
        (control, 0o077),
        (path, 0o077),
    ] {
        let meta = fs::symlink_metadata(p).map_err(|e| {
            if e.kind() == ErrorKind::NotFound {
                unavailable()
            } else {
                denied()
            }
        })?;
        if meta.uid() != uid
            || meta.mode() & mask != 0
            || (if p == path {
                !meta.file_type().is_socket()
            } else {
                !meta.is_dir()
            })
        {
            return Err(denied());
        }
    }
    let socket = UnixStream::connect(path).await.map_err(|_| unavailable())?;
    if socket.peer_cred().map_err(|_| denied())?.uid() != uid {
        return Err(denied());
    }
    Ok(socket)
}

// Only the enclosing application can be auto-started. Never select a host by name.
fn enclosing_app() -> Result<PathBuf, Failure> {
    let binary = env::current_exe()
        .and_then(fs::canonicalize)
        .map_err(|_| unavailable())?;
    let app = binary
        .ancestors()
        .find(|p| p.extension().is_some_and(|s| s == "app"))
        .ok_or_else(unavailable)?;
    if !binary.starts_with(app.join("Contents/Resources")) {
        return Err(unavailable());
    }
    Ok(app.to_owned())
}

#[cfg(target_os = "macos")]
fn verify_peer(pid: i32) -> Result<(), Failure> {
    use nix::libc;
    use security_framework::os::macos::code_signing::{Flags, GuestAttributes, SecCode};
    use std::{ffi::OsStr, os::unix::ffi::OsStrExt};
    // Trust the release signing team baked into this binary, never a team ID
    // supplied by the caller, the enclosing directory or the socket peer.
    let team = option_env!("APPLE_TEAM_ID")
        .filter(|t| {
            t.len() == 10
                && t.bytes()
                    .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
        })
        .ok_or_else(denied)?;
    let requirement = format!(r#"anchor apple generic and identifier "com.serolo.harness" and certificate leaf[subject.OU] = "{team}""#).parse().map_err(|_|denied())?;
    let mut attrs = GuestAttributes::new();
    attrs.set_pid(pid);
    SecCode::copy_guest_with_attribues(None, &attrs, Flags::NONE)
        .and_then(|code| code.check_validity(Flags::NONE, &requirement))
        .map_err(|_| denied())?;
    let expected = enclosing_app()?.join("Contents/MacOS");
    let mut buf = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: proc_pidpath writes at most the given length to this live byte buffer.
    let count = unsafe { libc::proc_pidpath(pid, buf.as_mut_ptr().cast(), buf.len() as u32) };
    if count <= 0 || count as usize >= buf.len() {
        return Err(denied());
    }
    let peer = Path::new(OsStr::from_bytes(&buf[..count as usize]));
    if fs::canonicalize(peer).map_err(|_| denied())?.parent() != Some(expected.as_path()) {
        return Err(denied());
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn verify_peer(_: i32) -> Result<(), Failure> {
    Err(denied())
}

fn launch() -> Result<(), Failure> {
    let app = enclosing_app()?;
    let status = std::process::Command::new("/usr/bin/open")
        .arg("-g")
        .arg(app)
        .status()
        .map_err(|_| unavailable())?;
    if status.success() {
        Ok(())
    } else {
        Err(unavailable())
    }
}
async fn open(path: &Path, start: bool) -> Result<UnixStream, Failure> {
    match connect(path).await {
        Err(e) if start && e.code == "unavailable" => launch()?,
        result => return result,
    }
    for _ in 0..25 {
        sleep(Duration::from_millis(200)).await;
        match connect(path).await {
            Err(e) if e.code == "unavailable" => continue,
            result => return result,
        }
    }
    Err(unavailable())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Pairing {
    client_id: String,
    token: String,
}

fn checked<T: DeserializeOwned + Serialize>(value: Value) -> Result<Value, Failure> {
    let dto = serde_json::from_value::<T>(value).map_err(|_| invalid())?;
    serde_json::to_value(dto).map_err(|_| invalid())
}

async fn exchange(
    profile: &str,
    start: bool,
    mut request: Request,
    progress: impl Fn(&str),
) -> Result<Value, Failure> {
    if !request.validate() {
        return Err(failure("invalid_request", "Invalid command parameters."));
    }
    let path = endpoint(profile)?;
    let first = open(&path, start && profile == "default").await?;
    // A disposable peer receives no credentials. For a live profile, negotiate
    // without credentials and reject cutover between the two connections.
    let (stream, account, report_setup) = {
        let pid = peer_pid(&first)?;
        if !fixture() {
            verify_peer(pid)?
        }
        let hello = Request {
            version: VERSION,
            request_id: "hello".into(),
            method: Method::Doctor,
            params: json!({}),
            token: None,
        };
        let info: Doctor = serde_json::from_value(send(first, &hello, false, |_| {}).await?)
            .map_err(|_| invalid())?;
        if !matches!(info.host.as_str(), "electron" | "tauri")
            || info.version != "1"
            || info.instance_id.is_empty()
        {
            return Err(invalid());
        }
        let method = serde_json::to_value(request.method).map_err(|_| invalid())?;
        if !info.features.iter().any(|f| method == *f) {
            return Err(failure(
                "unsupported_capability",
                "This host does not support this command.",
            ));
        }
        let stream = connect(&path).await?;
        if peer_pid(&stream)? != pid {
            return Err(unavailable());
        }
        if !fixture() {
            verify_peer(pid)?
        }
        let report_setup = matches!(
            request.method,
            Method::WorkspaceCreate | Method::OperationWatch
        ) && info
            .features
            .iter()
            .any(|feature| feature == "setupOutcome");
        (stream, format!("{}:{profile}", info.host), report_setup)
    };
    if request.method != Method::Pair {
        request.token = credentials::read(&account)?;
    }
    let data = send(stream, &request, report_setup, progress).await?;
    match request.method {
        Method::Doctor => checked::<Doctor>(data),
        Method::Pair => {
            let pairing: Pairing = serde_json::from_value(data).map_err(|_| invalid())?;
            if !harness_protocol::valid_request_id(&pairing.client_id)
                || pairing.token.len() < 32
                || pairing.token.len() > 256
                || pairing.client_id.contains(&pairing.token)
            {
                return Err(invalid());
            }
            credentials::save(&account, &pairing.token)?;
            Ok(json!({"clientId":pairing.client_id}))
        }
        Method::ProjectList => checked::<Projects>(data),
        Method::WorkspaceList => {
            let rows = checked::<harness_protocol::Workspaces>(data)?;
            for w in rows["workspaces"].as_array().ok_or_else(invalid)? {
                validate_workspace(&request, w)?;
            }
            Ok(rows)
        }
        Method::WorkspaceGet
        | Method::WorkspaceCreate
        | Method::WorkspaceOpen
        | Method::WorkspaceArchive => {
            let w = checked::<harness_protocol::Workspace>(data)?;
            validate_workspace(&request, &w)?;
            Ok(w)
        }
        Method::ChatList
        | Method::ChatGet
        | Method::ChatCreate
        | Method::ChatRename
        | Method::ChatClose
        | Method::ChatFork
        | Method::ChatHistory
        | Method::ChatSend
        | Method::SessionStatus => chat_response(&request, data),
        Method::SessionWatch
        | Method::SessionWait
        | Method::WorkspaceWatch
        | Method::OperationWatch => watch_page(&request, data),
        Method::QuestionList
        | Method::QuestionAnswer
        | Method::SessionFinish
        | Method::SessionStop
        | Method::TaskList
        | Method::TaskStatus
        | Method::TaskRun => action_response(&request, data),
        Method::RunPlan
        | Method::RunStart
        | Method::RunStatus
        | Method::RunWait
        | Method::RunCancel
        | Method::RunResume
        | Method::RunRetry => {
            if harness_protocol::batch::valid_response(&request, &data) {
                Ok(data)
            } else {
                Err(invalid())
            }
        }
        _ => checked::<Project>(data),
    }
}

fn peer_pid(stream: &UnixStream) -> Result<i32, Failure> {
    stream
        .peer_cred()
        .map_err(|_| denied())?
        .pid()
        .ok_or_else(denied)
}

// Reject unexpected fields and mismatched targets before displaying agent data.
fn chat_response(request: &Request, data: Value) -> Result<Value, Failure> {
    use harness_protocol::{Accepted, Chat, Chats, History, SessionStatus, valid_text};
    let id = |s: &Value| {
        s.as_str()
            .is_some_and(|v| valid_text(v) && v.encode_utf16().count() <= 128)
    };
    let chat = |v: &Value| id(&v["chatId"]) && id(&v["workspaceId"]);
    let p = &request.params;
    let result = match request.method {
        Method::ChatList => checked::<Chats>(data)?,
        Method::ChatHistory => checked::<History>(data)?,
        Method::ChatSend => checked::<Accepted>(data)?,
        Method::SessionStatus => checked::<SessionStatus>(data)?,
        _ => checked::<Chat>(data)?,
    };
    let ok = match request.method {
        Method::ChatList => result["chats"].as_array().is_some_and(|rows| {
            rows.iter()
                .all(|row| chat(row) && row["workspaceId"] == p["workspaceId"])
        }),
        Method::ChatHistory => {
            result["turns"].as_array().is_some_and(|rows| {
                rows.len() as u64 <= p["last"].as_u64().unwrap_or(0)
                    && rows
                        .iter()
                        .all(|row| id(&row["turnId"]) && id(&row["status"]))
            }) && result.get("nextCursor").is_none_or(|cursor| {
                cursor
                    .as_str()
                    .is_some_and(|s| valid_text(s) && s.encode_utf16().count() <= 512)
            })
        }
        Method::ChatSend => id(&result["turnId"]),
        Method::SessionStatus => {
            let pending = result["status"] == "needs_input";
            let valid_question = match result.get("questionId") {
                Some(value) => {
                    pending
                        && chat(&result)
                        && value.as_str().is_some_and(|q| {
                            harness_protocol::valid_question_id(q)
                                && q.split('.').nth(1) == p["turnId"].as_str()
                        })
                }
                None => !pending,
            };
            valid_question
                && result["turnId"] == p["turnId"]
                && id(&result["workspaceId"])
                && result.get("chatId").is_none_or(id)
                && id(&result["status"])
        }
        Method::ChatCreate => chat(&result) && result["workspaceId"] == p["workspaceId"],
        Method::ChatFork => chat(&result) && result["chatId"] != p["chatId"],
        _ => chat(&result) && result["chatId"] == p["chatId"],
    };
    ok.then_some(result).ok_or_else(invalid)
}

fn validate_workspace(request: &Request, w: &Value) -> Result<(), Failure> {
    let text = |v: &Value| v.as_str().is_some_and(harness_protocol::valid_text);
    if w["projectId"] != request.params["projectId"]
        || !text(&w["status"])
        || !text(&w["workspaceId"])
        || w["workspaceId"]
            .as_str()
            .is_some_and(|s| s.encode_utf16().count() > 128)
        || w.get("remediation").is_some_and(|s| !text(s))
        || request
            .params
            .get("workspaceId")
            .is_some_and(|id| *id != w["workspaceId"])
        || w["progress"]
            .as_array()
            .is_some_and(|lines| lines.len() > 32 || !lines.iter().all(text))
    {
        return Err(invalid());
    }
    Ok(())
}

async fn send(
    mut stream: UnixStream,
    request: &Request,
    report_setup: bool,
    progress: impl Fn(&str),
) -> Result<Value, Failure> {
    // Opt in outside mutation params so old hosts and replay fingerprints stay compatible.
    #[derive(Serialize)]
    struct SetupRequest<'a> {
        #[serde(flatten)]
        request: &'a Request,
        #[serde(rename = "reportSetup")]
        report_setup: bool,
    }
    let mut frame = if report_setup {
        serde_json::to_vec(&SetupRequest {
            request,
            report_setup,
        })
    } else {
        serde_json::to_vec(request)
    }
    .map_err(|_| invalid())?;
    if frame.len() > MAX_FRAME {
        return Err(failure("frame_too_large", "Request too large."));
    }
    frame.push(b'\n');
    stream.write_all(&frame).await.map_err(|_| unavailable())?;
    // Keep one buffered reader across frames, including coalesced progress and result.
    let mut reader = BufReader::new(stream);
    let mut count = 0;
    let reply = loop {
        let mut bytes = Vec::new();
        (&mut reader)
            .take(MAX_FRAME as u64 + 1)
            .read_until(b'\n', &mut bytes)
            .await
            .map_err(|_| unavailable())?;
        if bytes.last() != Some(&b'\n') {
            return Err(invalid());
        }
        if let Ok(reply) = serde_json::from_slice::<Response>(&bytes) {
            break reply;
        }
        count += 1;
        let update: harness_protocol::Progress =
            serde_json::from_slice(&bytes).map_err(|_| invalid())?;
        if request.method != Method::WorkspaceCreate
            || count > 32
            || update.request_id != request.request_id
            || update.version != VERSION
            || !harness_protocol::valid_text(&update.progress)
            || request
                .token
                .as_ref()
                .is_some_and(|t| update.progress.contains(t))
        {
            return Err(invalid());
        }
        progress(&update.progress);
    };
    if reply.version != VERSION || reply.request_id != request.request_id {
        return Err(invalid());
    }
    let data = match (reply.ok, reply.data, reply.error) {
        (true, Some(data), None) => data,
        (false, None, Some(error)) => {
            if !harness_protocol::valid_request_id(&error.code)
                || error.active_turn_id.as_ref().is_some_and(|turn| {
                    error.code != "conflict"
                        || !matches!(
                            request.method,
                            Method::ChatSend
                                | Method::ChatFork
                                | Method::ChatClose
                                | Method::QuestionAnswer
                        )
                        || !harness_protocol::valid_request_id(turn)
                        || request.token.as_ref().is_some_and(|t| turn.contains(t))
                })
                || request.method == Method::Pair
                || request
                    .token
                    .as_ref()
                    .is_some_and(|t| error.message.contains(t) || error.code.contains(t))
            {
                return Err(failure("denied", "Harness rejected the request."));
            }
            return Err(error);
        }
        _ => return Err(invalid()),
    };
    if request
        .token
        .as_ref()
        .is_some_and(|token| data.to_string().contains(token))
    {
        return Err(invalid());
    }
    Ok(data)
}

pub async fn call(
    profile: &str,
    start: bool,
    deadline: Duration,
    request: Request,
    progress: impl Fn(&str),
) -> Result<Value, Failure> {
    timeout(deadline, exchange(profile, start, request, progress))
        .await
        .map_err(|_| {
            failure(
                "timeout",
                "Request timed out. Check its status before retrying.",
            )
        })?
}

fn valid_id(value: &str) -> bool {
    harness_protocol::valid_text(value) && value.encode_utf16().count() <= 128
}

fn action_response(request: &Request, data: Value) -> Result<Value, Failure> {
    use harness_protocol::{Accepted, Questions, Task, Tasks};
    let target = &request.params;
    let valid_task = |task: &Task| {
        valid_id(&task.task_id)
            && valid_id(&task.workspace_id)
            && valid_id(&task.status)
            && task.run_id.as_deref().is_none_or(valid_id)
            && task.turn_id.as_deref().is_none_or(valid_id)
    };
    let valid = match request.method {
        Method::TaskList => {
            let list: Tasks = serde_json::from_value(data.clone()).map_err(|_| invalid())?;
            list.tasks
                .iter()
                .all(|task| valid_task(task) && task.workspace_id == target["workspaceId"])
        }
        Method::TaskRun | Method::TaskStatus => {
            let task: Task = serde_json::from_value(data.clone()).map_err(|_| invalid())?;
            valid_task(&task) && task.task_id == target["taskId"]
        }
        Method::QuestionList => {
            let list: Questions = serde_json::from_value(data.clone()).map_err(|_| invalid())?;
            list.questions.len() <= 1
                && list.questions.iter().all(|q| {
                    q.chat_id == target["chatId"]
                        && valid_id(&q.turn_id)
                        && harness_protocol::valid_question_id(&q.question_id)
                        && q.question_id.starts_with(&format!("q1.{}.", q.turn_id))
                        && (!q.inferred || target["includeInferred"] == true)
                        && (1..=32).contains(&q.items.len())
                        && q.items.iter().all(|i| i.options.len() <= 32)
                })
        }
        _ => {
            let accepted: Accepted = serde_json::from_value(data.clone()).map_err(|_| invalid())?;
            valid_id(&accepted.turn_id)
                && (request.method == Method::QuestionAnswer
                    || accepted.turn_id == target["turnId"])
        }
    };
    valid.then_some(data).ok_or_else(invalid)
}

// A page is validated as a unit before the first event is sent to stdout.
// In particular a resumed cursor must not change the requested target.
fn watch_page(request: &Request, data: Value) -> Result<Value, Failure> {
    use harness_protocol::WatchPage;
    let page: WatchPage = serde_json::from_value(data.clone()).map_err(|_| invalid())?;
    let cursor = |s: &str| s.len() <= 80 && harness_protocol::valid_text(s);
    if !cursor(&page.cursor) || page.events.len() > 130 {
        return Err(invalid());
    }
    for event in page.events {
        let scope = match request.method {
            Method::WorkspaceWatch => (&event.workspace_id, "workspaceId"),
            Method::OperationWatch => (&event.operation_id, "operationId"),
            _ => (&event.turn_id, "turnId"),
        };
        if event.version != VERSION
            || !valid_id(&event.instance_id)
            || !valid_id(&event.r#type)
            || !cursor(&event.cursor)
            || scope
                .0
                .as_ref()
                .is_none_or(|id| *id != request.params[scope.1])
            || [
                &event.workspace_id,
                &event.chat_id,
                &event.turn_id,
                &event.operation_id,
                &event.status,
            ]
            .into_iter()
            .flatten()
            .any(|s| !valid_id(s))
            || event
                .stage
                .as_ref()
                .is_some_and(|s| s.encode_utf16().count() > 160)
            || event
                .question_id
                .as_deref()
                .is_some_and(|q| !harness_protocol::valid_question_id(q))
        {
            return Err(invalid());
        }
    }
    Ok(data)
}

/// Poll read-only snapshots. Detaching a waiter never cancels a Desktop run.
pub async fn wait_run(
    profile: &str,
    start: bool,
    limit: Duration,
    request: Request,
) -> Result<Value, Failure> {
    if request.method != Method::RunWait {
        return Err(failure("invalid_request", "Expected a run wait request."));
    }
    let deadline = tokio::time::Instant::now() + limit;
    let mut last = None;
    loop {
        let poll = Request {
            version: request.version,
            request_id: request.request_id.clone(),
            method: Method::RunWait,
            params: request.params.clone(),
            token: None,
        };
        let snapshot = match tokio::time::timeout_at(
            deadline,
            exchange(profile, start && last.is_none(), poll, |_| {}),
        )
        .await
        {
            Ok(outcome) => outcome?,
            Err(_) => {
                return last
                    .ok_or_else(|| failure("timeout", "Timed out waiting for a run snapshot."));
            }
        };
        if snapshot["status"] != "running" {
            return Ok(snapshot);
        }
        if tokio::time::timeout_at(deadline, sleep(Duration::from_millis(500)))
            .await
            .is_err()
        {
            return Ok(snapshot);
        }
        last = Some(snapshot);
    }
}
