use std::{
    fs::{self, OpenOptions},
    io::{self, BufRead, BufReader, Write},
    os::{
        fd::AsRawFd,
        unix::{fs::OpenOptionsExt, process::CommandExt},
    },
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::Manager;

use crate::supervisor::ManagedSidecar;

const MAX_CONTROL_BYTES: u64 = 64 * 1024;
const PROBE_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Default)]
pub struct RendererReady {
    ready: AtomicBool,
    terminal_mounted: AtomicBool,
}

impl RendererReady {
    #[cfg(target_os = "macos")]
    pub(crate) fn is_ready(&self) -> bool {
        self.ready.load(Ordering::Acquire)
    }

    pub(crate) fn mark_ready(&self, terminal_mounted: bool) {
        self.ready.store(true, Ordering::Release);
        if terminal_mounted {
            self.terminal_mounted.store(true, Ordering::Release);
        }
    }
}

fn mount_benchmark_terminal(app: &tauri::AppHandle) -> Result<(), ()> {
    app.get_webview_window("main")
        .ok_or(())?
        .eval("window.dispatchEvent(new Event('harness-benchmark-terminal'))")
        .map_err(|_| ())?;
    let renderer = app.state::<RendererReady>();
    let deadline = Instant::now() + PROBE_TIMEOUT;
    while !renderer.terminal_mounted.load(Ordering::Acquire) {
        if Instant::now() >= deadline {
            return Err(());
        }
        thread::sleep(Duration::from_millis(10));
    }
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct WebKitProcesses {
    web_content: i32,
    networking: i32,
    gpu: i32,
}

#[cfg(target_os = "macos")]
fn webkit_processes(app: &tauri::AppHandle) -> Result<WebKitProcesses, ()> {
    use objc2::{
        msg_send,
        runtime::{AnyObject, Bool, MessageReceiver, Sel},
        sel,
    };

    unsafe fn process_id(object: *mut AnyObject, selector: Sel) -> Option<i32> {
        if object.is_null() {
            return None;
        }
        let available: Bool = unsafe { msg_send![object, respondsToSelector: selector] };
        if !available.as_bool() {
            return None;
        }
        // Verified WKWebView/WKWebsiteDataStore probe selectors return a Darwin pid_t.
        let pid: libc::pid_t = unsafe { MessageReceiver::send_message(object, selector, ()) };
        (pid > 1).then_some(pid)
    }

    let window = app.get_webview_window("main").ok_or(())?;
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    window
        .with_webview(move |platform| {
            let result = (|| {
                // Tauri supplies a live WKWebView on its owning main thread for this callback.
                let view = platform.inner().cast::<AnyObject>();
                if view.is_null() {
                    return None;
                }
                let configuration: *mut AnyObject = unsafe { msg_send![view, configuration] };
                if configuration.is_null() {
                    return None;
                }
                let store: *mut AnyObject = unsafe { msg_send![configuration, websiteDataStore] };
                Some(WebKitProcesses {
                    web_content: unsafe { process_id(view, sel!(_webProcessIdentifier)) }?,
                    networking: unsafe { process_id(store, sel!(_networkProcessIdentifier)) }?,
                    gpu: unsafe { process_id(view, sel!(_gpuProcessIdentifier)) }?,
                })
            })();
            let _ = sender.send(result);
        })
        .map_err(|_| ())?;
    receiver
        .recv_timeout(Duration::from_secs(2))
        .map_err(|_| ())?
        .ok_or(())
}

#[cfg(not(target_os = "macos"))]
fn webkit_processes(_app: &tauri::AppHandle) -> Result<WebKitProcesses, ()> {
    Err(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Bootstrap {
    kind: String,
    version: u8,
    token: String,
    control_root: PathBuf,
    profile_root: PathBuf,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    version: u8,
    token: String,
    sequence: u64,
    operation: String,
    input: Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Response {
    version: u8,
    token: String,
    sequence: u64,
    status: &'static str,
    result: Value,
}

struct BenchmarkSidecar {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    token: String,
    process_group: i32,
}

impl BenchmarkSidecar {
    fn start(token: &str) -> Result<Self, ()> {
        let app_executable = std::env::current_exe().map_err(|_| ())?;
        let macos = app_executable.parent().ok_or(())?;
        let contents = macos.parent().ok_or(())?;
        let node = macos.join("harness-promotion-node");
        let script = contents.join("Resources/promotion/main.mjs");
        let mut command = Command::new(node);
        command
            .arg(script)
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        unsafe {
            command.pre_exec(|| {
                if libc::setpgid(0, 0) != 0 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let mut child = command.spawn().map_err(|_| ())?;
        let process_group = child.id() as i32;
        let stdin = child.stdin.take().ok_or(())?;
        let stdout = BufReader::new(child.stdout.take().ok_or(())?);
        let mut process = Self {
            child,
            stdin,
            stdout,
            token: token.to_owned(),
            process_group,
        };
        process.send(json!({ "kind": "bootstrap", "token": token }))?;
        if process.receive()?.get("kind").and_then(Value::as_str) != Some("ready") {
            return Err(());
        }
        process.send(json!({ "kind": "benchmark_resident", "token": token }))?;
        if process.receive()?
            != json!({ "kind": "benchmark_resident", "sqlite": true, "pty": true })
        {
            return Err(());
        }
        Ok(process)
    }

    fn open_terminal(&mut self, workspace: &Path) -> Result<(), ()> {
        self.send(json!({ "kind": "terminal_open", "token": self.token, "cwd": workspace }))?;
        let opened = self.receive()?;
        if opened.get("kind").and_then(Value::as_str) != Some("terminal_opened")
            || opened.get("native").and_then(Value::as_bool) != Some(true)
        {
            return Err(());
        }
        Ok(())
    }

    fn start_throughput(&mut self) -> Result<Value, ()> {
        self.send(json!({ "kind": "terminal_start", "token": self.token }))?;
        self.receive()
    }

    fn complete_throughput(&mut self) -> Result<Value, ()> {
        self.send(json!({ "kind": "terminal_complete", "token": self.token }))?;
        self.receive()
    }

    fn send(&mut self, value: Value) -> Result<(), ()> {
        let bytes = serde_json::to_vec(&value).map_err(|_| ())?;
        if bytes.len() > MAX_CONTROL_BYTES as usize {
            return Err(());
        }
        self.stdin.write_all(&bytes).map_err(|_| ())?;
        self.stdin.write_all(b"\n").map_err(|_| ())?;
        self.stdin.flush().map_err(|_| ())
    }

    fn receive(&mut self) -> Result<Value, ()> {
        let mut descriptor = libc::pollfd {
            fd: self.stdout.get_ref().as_raw_fd(),
            events: libc::POLLIN,
            revents: 0,
        };
        let polled = unsafe { libc::poll(&mut descriptor, 1, 10_000) };
        if polled <= 0 || descriptor.revents & (libc::POLLIN | libc::POLLHUP) == 0 {
            return Err(());
        }
        let mut line = String::new();
        self.stdout.read_line(&mut line).map_err(|_| ())?;
        if line.is_empty() || line.len() > MAX_CONTROL_BYTES as usize {
            return Err(());
        }
        serde_json::from_str(&line).map_err(|_| ())
    }

    fn shutdown(&mut self) {
        let _ = self.send(json!({ "kind": "shutdown", "token": self.token }));
        let _ = self.receive();
        terminate_child_group(&mut self.child, self.process_group);
    }
}

impl Drop for BenchmarkSidecar {
    fn drop(&mut self) {
        if self.child.try_wait().ok().flatten().is_none() {
            terminate_child_group(&mut self.child, self.process_group);
        }
    }
}

pub fn start_control_if_bootstrapped(app: tauri::AppHandle) {
    if !std::env::args().any(|argument| argument == "--harness-promotion-benchmark") {
        return;
    }
    thread::spawn(move || {
        let stdin = io::stdin();
        let mut line = String::new();
        if stdin.lock().read_line(&mut line).is_err() || line.len() > MAX_CONTROL_BYTES as usize {
            return;
        }
        let Ok(bootstrap) = serde_json::from_str::<Bootstrap>(&line) else {
            return;
        };
        if validate_bootstrap(&bootstrap).is_err() {
            return;
        }
        let _ = run_control(bootstrap, app);
    });
}

fn validate_bootstrap(bootstrap: &Bootstrap) -> Result<(), ()> {
    if bootstrap.kind != "harness-promotion-benchmark"
        || bootstrap.version != 1
        || bootstrap.token.len() != 64
        || !bootstrap.token.bytes().all(|byte| byte.is_ascii_hexdigit())
        || bootstrap.control_root != bootstrap.profile_root.join("benchmark-control")
    {
        return Err(());
    }
    validate_private_temp_root(&bootstrap.control_root)?;
    validate_private_temp_root(&bootstrap.profile_root)
}

fn validate_private_temp_root(path: &Path) -> Result<(), ()> {
    use std::os::unix::fs::MetadataExt;
    let canonical = fs::canonicalize(path).map_err(|_| ())?;
    let temporary = fs::canonicalize(std::env::temp_dir()).map_err(|_| ())?;
    let metadata = fs::symlink_metadata(path).map_err(|_| ())?;
    if canonical == temporary
        || !canonical.starts_with(&temporary)
        || canonical != path
        || !metadata.is_dir()
        || metadata.file_type().is_symlink()
        || metadata.uid() != unsafe { libc::geteuid() }
        || metadata.mode() & 0o077 != 0
    {
        return Err(());
    }
    Ok(())
}

fn run_control(bootstrap: Bootstrap, app: tauri::AppHandle) -> Result<(), ()> {
    let mut next_sequence = 1_u64;
    let mut workspace_open = false;
    let mut terminal_open = false;
    let workspace_path = bootstrap.profile_root.join("benchmark-workspace");
    let mut repository_path: Option<PathBuf> = None;
    let mut sidecar = BenchmarkSidecar::start(&bootstrap.token)?;
    loop {
        let request_path = bootstrap
            .control_root
            .join(format!("request-{next_sequence}.json"));
        if !request_path.is_file() {
            thread::sleep(Duration::from_millis(10));
            continue;
        }
        let metadata = fs::metadata(&request_path).map_err(|_| ())?;
        if metadata.len() > MAX_CONTROL_BYTES {
            return Err(());
        }
        let request: Request =
            serde_json::from_slice(&fs::read(&request_path).map_err(|_| ())?).map_err(|_| ())?;
        if request.version != 1
            || request.token != bootstrap.token
            || request.sequence != next_sequence
        {
            return Err(());
        }
        let (result, shutdown) = match request.operation.as_str() {
            "ready" if request.input == json!({}) => {
                let deadline = Instant::now() + PROBE_TIMEOUT;
                let processes = loop {
                    if app.state::<RendererReady>().ready.load(Ordering::Acquire) {
                        if let Ok(processes) = webkit_processes(&app) {
                            break processes;
                        }
                    }
                    if Instant::now() >= deadline
                        || sidecar.child.try_wait().map_err(|_| ())?.is_some()
                    {
                        return Err(());
                    }
                    thread::sleep(Duration::from_millis(10));
                };
                (
                    json!({ "version": env!("CARGO_PKG_VERSION"), "processGroup": sidecar.process_group, "webKit": processes }),
                    false,
                )
            }
            "processes" if request.input == json!({}) => {
                if sidecar.child.try_wait().map_err(|_| ())?.is_some() {
                    return Err(());
                }
                (json!(webkit_processes(&app)?), false)
            }
            "workspace-open" => {
                let repository = request
                    .input
                    .get("repositoryPath")
                    .and_then(Value::as_str)
                    .map(PathBuf::from)
                    .ok_or(())?;
                validate_private_temp_root(&repository)?;
                let status = Command::new("/usr/bin/git")
                    .args(["-C"])
                    .arg(&repository)
                    .args(["worktree", "add", "--detach"])
                    .arg(&workspace_path)
                    .arg("HEAD")
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .map_err(|_| ())?;
                if !status.success() {
                    return Err(());
                }
                repository_path = Some(repository);
                workspace_open = true;
                (
                    json!({ "workspaceId": "promotion-workspace", "worktreeCreated": true }),
                    false,
                )
            }
            "terminal-open"
                if workspace_open
                    && !terminal_open
                    && request.input.get("workspaceId").and_then(Value::as_str)
                        == Some("promotion-workspace") =>
            {
                if let Some(category) = if sidecar.open_terminal(&workspace_path).is_err() {
                    Some("terminal-backend-setup")
                } else if mount_benchmark_terminal(&app).is_err() {
                    Some("terminal-renderer-setup")
                } else {
                    None
                } {
                    write_json_atomic(
                        &bootstrap
                            .control_root
                            .join(format!("response-{next_sequence}.json")),
                        &json!({
                            "version": 1,
                            "token": bootstrap.token,
                            "sequence": next_sequence,
                            "status": "error",
                            "category": category,
                        }),
                    )?;
                    next_sequence += 1;
                    continue;
                }
                terminal_open = true;
                (
                    json!({
                        "terminalNative": true,
                        "processGroup": sidecar.process_group,
                    }),
                    false,
                )
            }
            "terminal-throughput-start"
                if terminal_open
                    && request.input
                        == json!({
                            "workspaceId": "promotion-workspace",
                            "expectedBytes": 10 * 1024 * 1024,
                            "cols": 80,
                            "rows": 24,
                            "activeBarrierBytes": 64 * 1024,
                        }) =>
            {
                let active = sidecar.start_throughput()?;
                if active.get("kind").and_then(Value::as_str) != Some("terminal_active") {
                    return Err(());
                }
                (active, false)
            }
            "terminal-throughput-complete" if terminal_open => {
                let complete = sidecar.complete_throughput()?;
                if complete.get("kind").and_then(Value::as_str) != Some("terminal_complete") {
                    return Err(());
                }
                (complete, false)
            }
            "shutdown" => {
                sidecar.shutdown();
                if let Some(repository) = repository_path.as_ref() {
                    let _ = Command::new("/usr/bin/git")
                        .args(["-C"])
                        .arg(repository)
                        .args(["worktree", "remove", "--force"])
                        .arg(&workspace_path)
                        .stdin(Stdio::null())
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .status();
                }
                (json!({ "stopped": true }), true)
            }
            _ => return Err(()),
        };
        write_json_atomic(
            &bootstrap
                .control_root
                .join(format!("response-{next_sequence}.json")),
            &Response {
                version: 1,
                token: bootstrap.token.clone(),
                sequence: next_sequence,
                status: "ok",
                result,
            },
        )?;
        if shutdown {
            app.state::<ManagedSidecar>().shutdown();
            app.exit(0);
            return Ok(());
        }
        next_sequence += 1;
    }
}

fn terminate_child_group(child: &mut Child, process_group: i32) {
    if child.try_wait().ok().flatten().is_some() {
        return;
    }
    unsafe {
        libc::kill(-process_group, libc::SIGTERM);
    }
    let deadline = Instant::now() + Duration::from_secs(2);
    while Instant::now() < deadline {
        if child.try_wait().ok().flatten().is_some() {
            return;
        }
        thread::sleep(Duration::from_millis(20));
    }
    unsafe {
        libc::kill(-process_group, libc::SIGKILL);
    }
    let _ = child.wait();
}

fn write_json_atomic(path: &Path, value: &impl Serialize) -> Result<(), ()> {
    let temporary = path.with_extension("partial");
    let bytes = serde_json::to_vec(value).map_err(|_| ())?;
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(&temporary)
        .map_err(|_| ())?;
    file.write_all(&bytes).map_err(|_| ())?;
    file.sync_all().map_err(|_| ())?;
    fs::rename(temporary, path).map_err(|_| ())
}
