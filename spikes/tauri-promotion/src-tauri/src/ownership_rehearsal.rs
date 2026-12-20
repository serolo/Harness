use std::{
    env,
    ffi::{CStr, OsStr, OsString},
    fs::{self, File},
    io::{self, BufRead, BufReader, Read, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::{ffi::OsStrExt, fs::MetadataExt},
    },
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use rand::{distributions::Alphanumeric, Rng};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::json;
use tauri::{ActivationPolicy, AppHandle, Context, Manager, RunEvent, Wry};

use crate::ownership_lease::{Lease, LeaseError, ProcessIdentity, Profile, Runtime};

const INITIALIZE_FLAG: &str = "--harness-ownership-initialize";
const HELPER_FLAG: &str = "--harness-ownership-helper";
const TAURI_FLAG: &str = "--harness-ownership-tauri";
const APP_ID: &str = "com.serolo.harness.tauri-promotion-proof";
const MACOS_DIRECTORY: &str = "Harness Tauri Promotion Proof.app/Contents/MacOS";
const TAURI_EXECUTABLE: &str = "harness-tauri-promotion-spike";
const ELECTRON_EXECUTABLE: &str = "Electron.app/Contents/MacOS/Electron";
const WORKER_EXECUTABLE: &str = "harness-promotion-node";
const WORKER_RESOURCE: &str = "promotion/main.mjs";
const INHERITED_LOCK: libc::c_int = 3;
const MAX_FRAME_BYTES: usize = 2048;
const FRAME_TIMEOUT: Duration = Duration::from_secs(25);
const WORKER_EXIT_TIMEOUT: Duration = Duration::from_secs(5);
const NODE_ABI: u32 = 127;
const NODE_VERSION: &str = "22.12.0";

#[derive(Debug)]
enum ProofError {
    Lease(LeaseError),
    Fixture,
    Protocol,
    Worker,
    Application,
}

impl From<LeaseError> for ProofError {
    fn from(error: LeaseError) -> Self {
        Self::Lease(error)
    }
}

impl ProofError {
    fn category(&self) -> &'static str {
        match self {
            Self::Lease(error) => error.category(),
            Self::Fixture => "invalid_fixture",
            Self::Protocol => "invalid_protocol",
            Self::Worker => "worker_failed",
            Self::Application => "application_failed",
        }
    }

    fn reported_exit_code(&self) -> i32 {
        match self.category() {
            "busy" | "recovery_required" | "recovery_blocked" | "invalid_generation"
            | "invalid_state" | "invalid_fixture" => 0,
            _ => 1,
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InitializeRequest {
    root: PathBuf,
    fixture: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum HelperOperation {
    Acquire,
    Clean,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HelperRequest {
    root: PathBuf,
    fixture: String,
    generation: String,
    recover: Option<String>,
    op: HelperOperation,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct HostRequest {
    root: PathBuf,
    fixture: String,
    generation: String,
    recover: Option<String>,
    #[serde(default)]
    hold_orphan: bool,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum OpenMode {
    Seed,
    Current,
    Recover,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(tag = "op", rename_all = "kebab-case", deny_unknown_fields)]
enum Operation {
    Start,
    Open { mode: OpenMode },
    Commit,
    Dirty,
    VerifyCrash,
    VerifyClean,
    VerifyHandback,
    Close,
    CrashWorker,
    Abandon,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum WorkerStatus {
    Ready,
    Open,
    Committed,
    Dirty,
    Recovered,
    Verified,
    Closed,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct WorkerResponse {
    token: String,
    status: WorkerStatus,
    abi: Option<u32>,
    runtime_version: Option<String>,
    sqlite: Option<String>,
    architecture: Option<String>,
}

enum WorkerAck {
    Status,
    Open {
        sqlite: String,
        architecture: String,
    },
}

pub(crate) fn run_if_requested(context: impl FnOnce() -> Context<Wry>) -> Option<i32> {
    let mut args = env::args_os().skip(1);
    let first = args.next()?;
    let flags = [INITIALIZE_FLAG, HELPER_FLAG, TAURI_FLAG];
    if !flags.iter().any(|flag| first == *flag) {
        return args
            .any(|arg| flags.iter().any(|flag| arg == *flag))
            .then(|| report(Err(ProofError::Protocol)));
    }
    if args.next().is_some() {
        return Some(report(Err(ProofError::Protocol)));
    }
    let result = input_pipe().and_then(|input| {
        if first == INITIALIZE_FLAG {
            initialize(input).map(|()| 0)
        } else if first == HELPER_FLAG {
            helper(input).map(|()| 0)
        } else {
            host(input, context)
        }
    });
    Some(match result {
        Ok(code) => code,
        Err(error) => report(Err(error)),
    })
}

fn report(result: Result<(), ProofError>) -> i32 {
    match result {
        Ok(()) => 0,
        Err(error) => {
            if emit(error.category()).is_ok() {
                error.reported_exit_code()
            } else {
                1
            }
        }
    }
}

fn trusted_file(path: &Path) -> bool {
    fs::canonicalize(path).is_ok_and(|canonical| canonical == path)
        && fs::symlink_metadata(path).is_ok_and(|metadata| {
            metadata.is_file()
                && metadata.uid() == unsafe { libc::geteuid() }
                && metadata.nlink() == 1
                && metadata.mode() & 0o022 == 0
        })
}

fn profile(root: &Path, fixture: &str) -> Result<Profile, ProofError> {
    let expected = root.join(MACOS_DIRECTORY).join(TAURI_EXECUTABLE);
    let executable = env::current_exe().map_err(|_| ProofError::Fixture)?;
    if executable != expected || !trusted_file(&expected) {
        return Err(ProofError::Fixture);
    }
    Ok(Profile::open(root, fixture)?)
}

fn initialize(mut input: FrameReader<File>) -> Result<(), ProofError> {
    let request: InitializeRequest = input.receive()?;
    profile(&request.root, &request.fixture)?.initialize()?;
    emit("initialized")
}

fn helper(mut input: FrameReader<File>) -> Result<(), ProofError> {
    let request: HelperRequest = input.receive()?;
    let profile = profile(&request.root, &request.fixture)?;
    let electron = electron_parent(&request.root)?;
    if unsafe { libc::fcntl(INHERITED_LOCK, libc::F_GETFD) } == -1 {
        return Err(ProofError::Fixture);
    }
    // fd 3 was explicitly duplicated into this native helper by the Electron proof launch.
    // Closing a duplicate on return must never explicitly unlock Electron's retained descriptor.
    let file = unsafe { File::from_raw_fd(INHERITED_LOCK) };
    match request.op {
        HelperOperation::Acquire => {
            let lease = Lease::acquire(
                &profile,
                Some(file),
                Runtime::Electron,
                &request.generation,
                electron,
                request.recover.as_deref(),
            )?;
            drop(lease);
            emit("acquired")
        }
        HelperOperation::Clean if request.recover.is_none() => {
            Lease::finish_electron(&profile, file, &request.generation, electron)?;
            emit("closed")
        }
        HelperOperation::Clean => Err(ProofError::Protocol),
    }
}

fn electron_parent(root: &Path) -> Result<ProcessIdentity, ProofError> {
    let pid = unsafe { libc::getppid() };
    if pid <= 1 {
        return Err(ProofError::Fixture);
    }
    let identity = process_at(pid as u32, &root.join(ELECTRON_EXECUTABLE))?;
    if unsafe { libc::getppid() } != pid {
        return Err(ProofError::Fixture);
    }
    Ok(identity)
}

fn process_at(pid: u32, expected: &Path) -> Result<ProcessIdentity, ProofError> {
    let identity = ProcessIdentity::capture(pid)?;
    let mut path = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    let size =
        unsafe { libc::proc_pidpath(pid as i32, path.as_mut_ptr().cast(), path.len() as u32) };
    if size <= 0 || size as usize >= path.len() {
        return Err(ProofError::Fixture);
    }
    let reported = CStr::from_bytes_until_nul(&path).map_err(|_| ProofError::Fixture)?;
    if OsStr::from_bytes(reported.to_bytes()) != expected.as_os_str()
        || !trusted_file(expected)
        || ProcessIdentity::capture(pid)?.start != identity.start
    {
        return Err(ProofError::Fixture);
    }
    Ok(identity)
}

fn host(
    mut input: FrameReader<File>,
    context: impl FnOnce() -> Context<Wry>,
) -> Result<i32, ProofError> {
    let request: HostRequest = input.receive()?;
    let profile = profile(&request.root, &request.fixture)?;
    let environment = worker_environment(&request.root)?;
    let context = context();
    // Only the runner's headless build may enter this path. No renderer command handlers or
    // updater plugin are registered by the dedicated proof builder.
    if context.config().identifier != APP_ID || !context.config().app.windows.is_empty() {
        return Err(ProofError::Fixture);
    }
    let app = tauri::Builder::default()
        .enable_macos_default_menu(false)
        .setup(move |app| {
            app.set_activation_policy(ActivationPolicy::Prohibited);
            let app_handle = app.handle().clone();
            if thread::Builder::new()
                .name("ownership-rehearsal".to_owned())
                .spawn(move || {
                    let result = run_host(&app_handle, &profile, &request, input, environment);
                    app_handle.exit(report(result));
                })
                .is_err()
            {
                app.handle().exit(report(Err(ProofError::Application)));
            }
            Ok(())
        })
        .build(context)
        .map_err(|_| ProofError::Application)?;
    Ok(app.run_return(|_, event| {
        if let RunEvent::ExitRequested {
            code: None, api, ..
        } = event
        {
            api.prevent_exit();
        }
    }))
}

fn worker_environment(root: &Path) -> Result<[(OsString, OsString); 3], ProofError> {
    let home = PathBuf::from(env::var_os("HOME").ok_or(ProofError::Fixture)?);
    let temporary = PathBuf::from(env::var_os("TMPDIR").ok_or(ProofError::Fixture)?);
    let actor = home.parent().ok_or(ProofError::Fixture)?;
    let number = actor
        .file_name()
        .and_then(OsStr::to_str)
        .and_then(|name| name.strip_prefix("actor-"))
        .filter(|number| !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit()))
        .ok_or(ProofError::Fixture)?;
    let actors = root.join("actors");
    if number.len() > 4
        || actor.parent() != Some(actors.as_path())
        || home.file_name() != Some(OsStr::new("home"))
        || temporary != actor.join("tmp")
        || ![actors.as_path(), actor, &home, &temporary]
            .into_iter()
            .all(trusted_private_directory)
    {
        return Err(ProofError::Fixture);
    }
    Ok([
        ("HOME".into(), home.into_os_string()),
        ("TMPDIR".into(), temporary.into_os_string()),
        ("PATH".into(), "/usr/bin:/bin".into()),
    ])
}

fn trusted_private_directory(path: &Path) -> bool {
    fs::canonicalize(path).is_ok_and(|canonical| canonical == path)
        && fs::symlink_metadata(path).is_ok_and(|metadata| {
            metadata.is_dir()
                && metadata.uid() == unsafe { libc::geteuid() }
                && metadata.mode() & 0o777 == 0o700
        })
}

#[derive(Clone, Copy)]
enum Phase {
    Acquired,
    RecoveryCheck,
    Open,
    Dirty,
    Crashed,
}

fn run_host(
    app: &AppHandle,
    profile: &Profile,
    request: &HostRequest,
    mut input: FrameReader<File>,
    environment: [(OsString, OsString); 3],
) -> Result<(), ProofError> {
    emit("waiting")?;
    if !matches!(input.receive()?, Operation::Start) {
        return Err(ProofError::Protocol);
    }
    let owner = ProcessIdentity::capture(std::process::id())?;
    let mut lease = Lease::acquire(
        profile,
        None,
        Runtime::Tauri,
        &request.generation,
        owner,
        request.recover.as_deref(),
    )?;
    let (mut worker, identity) = Worker::start(app, request, environment)?;
    lease.register_worker(identity)?;
    emit("acquired")?;

    let mut phase = Phase::Acquired;
    loop {
        let operation = input.receive()?;
        match (phase, operation) {
            (Phase::Acquired, Operation::Open { mode })
                if request.recover.is_some() == (mode == OpenMode::Recover) =>
            {
                lease.validate_db()?;
                let WorkerAck::Open {
                    sqlite,
                    architecture,
                } = worker.exchange(operation, WorkerStatus::Open)?
                else {
                    return Err(ProofError::Worker);
                };
                write_frame(
                    io::stdout().lock(),
                    &json!({
                        "status": "open",
                        "abi": NODE_ABI,
                        "runtimeVersion": NODE_VERSION,
                        "sqlite": sqlite,
                        "architecture": architecture,
                    }),
                )?;
                phase = if mode == OpenMode::Recover {
                    Phase::RecoveryCheck
                } else {
                    Phase::Open
                };
            }
            (Phase::Open, Operation::Commit) => {
                worker.exchange(operation, WorkerStatus::Committed)?;
                emit("committed")?;
            }
            (Phase::Open, Operation::Dirty) => {
                worker.exchange(operation, WorkerStatus::Dirty)?;
                emit("dirty")?;
                phase = Phase::Dirty;
            }
            (Phase::RecoveryCheck, Operation::VerifyCrash) => {
                worker.exchange(operation, WorkerStatus::Recovered)?;
                emit("recovered")?;
                phase = Phase::Open;
            }
            (Phase::Open, Operation::VerifyClean | Operation::VerifyHandback) => {
                worker.exchange(operation, WorkerStatus::Verified)?;
                emit("verified")?;
            }
            (phase, Operation::Close)
                if matches!(phase, Phase::Open)
                    || matches!(phase, Phase::Acquired) && request.recover.is_none() =>
            {
                worker.exchange(operation, WorkerStatus::Closed)?;
                worker.wait_success()?;
                lease.finish()?;
                return emit("closed");
            }
            (Phase::Dirty, Operation::CrashWorker) => {
                worker.child.crash()?;
                emit("worker-crashed")?;
                phase = Phase::Crashed;
            }
            (Phase::Crashed, Operation::Abandon) => {
                drop(lease);
                return emit("abandoned");
            }
            _ => return Err(ProofError::Protocol),
        }
    }
}

struct TrackedChild(Child);

impl TrackedChild {
    fn crash(&mut self) -> Result<(), ProofError> {
        // Only this unreaped direct child can be signaled. On Darwin a child PID is not reused
        // before it has been reaped, and an already exited child must not count as a fault.
        if self.0.try_wait().map_err(|_| ProofError::Worker)?.is_some() {
            return Err(ProofError::Worker);
        }
        self.0.kill().map_err(|_| ProofError::Worker)?;
        let status = self.0.wait().map_err(|_| ProofError::Worker)?;
        if std::os::unix::process::ExitStatusExt::signal(&status) == Some(libc::SIGKILL) {
            Ok(())
        } else {
            Err(ProofError::Worker)
        }
    }
}

impl Drop for TrackedChild {
    fn drop(&mut self) {
        if matches!(self.0.try_wait(), Ok(None)) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

struct Worker {
    child: TrackedChild,
    input: ChildStdin,
    output: FrameReader<ChildStdout>,
    token: String,
}

impl Worker {
    fn start(
        app: &AppHandle,
        request: &HostRequest,
        environment: [(OsString, OsString); 3],
    ) -> Result<(Self, ProcessIdentity), ProofError> {
        let executable = request.root.join(MACOS_DIRECTORY).join(WORKER_EXECUTABLE);
        let script = app
            .path()
            .resource_dir()
            .map_err(|_| ProofError::Fixture)?
            .join(WORKER_RESOURCE);
        let expected = request
            .root
            .join("Harness Tauri Promotion Proof.app/Contents/Resources")
            .join(WORKER_RESOURCE);
        if script != expected || !trusted_file(&script) || !trusted_file(&executable) {
            return Err(ProofError::Fixture);
        }
        let child = Command::new(&executable)
            .arg(script)
            .arg("--ownership-proof")
            .current_dir(&request.root)
            .env_clear()
            .envs(environment)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| ProofError::Worker)?;
        let mut child = TrackedChild(child);
        let input = child.0.stdin.take().ok_or(ProofError::Worker)?;
        let output = child.0.stdout.take().ok_or(ProofError::Worker)?;
        let token: String = rand::thread_rng()
            .sample_iter(&Alphanumeric)
            .take(64)
            .map(char::from)
            .collect();
        let mut worker = Self {
            child,
            input,
            output: FrameReader::new(output),
            token,
        };
        write_frame(
            &mut worker.input,
            &json!({
                "token": worker.token,
                "root": request.root,
                "fixture": request.fixture,
                "holdOrphan": request.hold_orphan,
                "generation": request.generation,
            }),
        )
        .map_err(|_| ProofError::Worker)?;
        worker.expect(WorkerStatus::Ready)?;
        let identity = process_at(worker.child.0.id(), &executable)?;
        Ok((worker, identity))
    }

    fn exchange(
        &mut self,
        operation: Operation,
        status: WorkerStatus,
    ) -> Result<WorkerAck, ProofError> {
        #[derive(Serialize)]
        struct Request<'a> {
            token: &'a str,
            #[serde(flatten)]
            operation: Operation,
        }
        let request = Request {
            token: &self.token,
            operation,
        };
        write_frame(&mut self.input, &request).map_err(|_| ProofError::Worker)?;
        self.expect(status)
    }

    fn expect(&mut self, status: WorkerStatus) -> Result<WorkerAck, ProofError> {
        let response: WorkerResponse = self.output.receive().map_err(|_| ProofError::Worker)?;
        if response.status != status || response.token != self.token {
            return Err(ProofError::Worker);
        }
        match (
            status,
            response.abi,
            response.runtime_version,
            response.sqlite,
            response.architecture,
        ) {
            (
                WorkerStatus::Open,
                Some(NODE_ABI),
                Some(runtime),
                Some(sqlite),
                Some(architecture),
            ) if runtime == NODE_VERSION
                && valid_sqlite_version(&sqlite)
                && architecture == native_architecture() =>
            {
                Ok(WorkerAck::Open {
                    sqlite,
                    architecture,
                })
            }
            (status, None, None, None, None) if status != WorkerStatus::Open => {
                Ok(WorkerAck::Status)
            }
            _ => Err(ProofError::Worker),
        }
    }

    fn wait_success(self) -> Result<(), ProofError> {
        let Self {
            mut child, input, ..
        } = self;
        drop(input);
        let deadline = Instant::now() + WORKER_EXIT_TIMEOUT;
        loop {
            match child.0.try_wait().map_err(|_| ProofError::Worker)? {
                Some(status) if status.success() => return Ok(()),
                Some(_) => return Err(ProofError::Worker),
                None if Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
                None => return Err(ProofError::Worker),
            }
        }
    }
}

fn valid_sqlite_version(version: &str) -> bool {
    version.len() <= 20
        && version.split('.').count() == 3
        && version
            .split('.')
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

fn native_architecture() -> &'static str {
    match env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        _ => "unsupported",
    }
}

fn input_pipe() -> Result<FrameReader<File>, ProofError> {
    // Keep framing independent from Rust's process-global buffered stdin and reserve fd 3 for
    // the helper's lock duplicate. The framing descriptor never escapes through exec.
    let fd = unsafe {
        libc::fcntl(
            libc::STDIN_FILENO,
            libc::F_DUPFD_CLOEXEC,
            INHERITED_LOCK + 1,
        )
    };
    if fd < 0 {
        return Err(ProofError::Protocol);
    }
    Ok(FrameReader::new(unsafe { File::from_raw_fd(fd) }))
}

struct FrameReader<R> {
    input: BufReader<R>,
}

impl<R: Read + AsRawFd> FrameReader<R> {
    fn new(input: R) -> Self {
        Self {
            input: BufReader::with_capacity(MAX_FRAME_BYTES + 1, input),
        }
    }

    fn receive<T: DeserializeOwned>(&mut self) -> Result<T, ProofError> {
        let deadline = Instant::now() + FRAME_TIMEOUT;
        let mut frame = Vec::new();
        loop {
            if self.input.buffer().is_empty() {
                await_readable(self.input.get_ref().as_raw_fd(), deadline)?;
            }
            let bytes = self.input.fill_buf().map_err(|_| ProofError::Protocol)?;
            let newline = bytes.iter().position(|byte| *byte == b'\n');
            let count = newline.unwrap_or(bytes.len());
            if bytes.is_empty() || frame.len() + count > MAX_FRAME_BYTES {
                return Err(ProofError::Protocol);
            }
            frame.extend_from_slice(&bytes[..count]);
            self.input.consume(count + usize::from(newline.is_some()));
            if newline.is_some() {
                return serde_json::from_slice(&frame).map_err(|_| ProofError::Protocol);
            }
        }
    }
}

fn await_readable(fd: libc::c_int, deadline: Instant) -> Result<(), ProofError> {
    loop {
        let timeout = deadline.saturating_duration_since(Instant::now());
        if timeout.is_zero() {
            return Err(ProofError::Protocol);
        }
        let mut descriptor = libc::pollfd {
            fd,
            events: libc::POLLIN,
            revents: 0,
        };
        let ready = unsafe {
            libc::poll(
                &mut descriptor,
                1,
                timeout.as_millis().max(1) as libc::c_int,
            )
        };
        if ready > 0 && descriptor.revents & (libc::POLLIN | libc::POLLHUP) != 0 {
            return Ok(());
        }
        if ready >= 0 || io::Error::last_os_error().kind() != io::ErrorKind::Interrupted {
            return Err(ProofError::Protocol);
        }
    }
}

fn write_frame(output: impl Write, message: &impl Serialize) -> Result<(), ProofError> {
    let mut output = output;
    let bytes = serde_json::to_vec(message).map_err(|_| ProofError::Protocol)?;
    if bytes.len() > MAX_FRAME_BYTES {
        return Err(ProofError::Protocol);
    }
    output
        .write_all(&bytes)
        .and_then(|()| output.write_all(b"\n"))
        .and_then(|()| output.flush())
        .map_err(|_| ProofError::Protocol)
}

fn emit(status: &'static str) -> Result<(), ProofError> {
    write_frame(io::stdout().lock(), &json!({ "status": status }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::net::UnixStream;

    #[test]
    fn reads_pipelined_messages_without_waiting_for_new_pipe_data() {
        let (mut writer, stream) = UnixStream::pair().unwrap();
        writer
            .write_all(b"{\"op\":\"start\"}\n{\"op\":\"close\"}\n")
            .unwrap();
        let mut reader = FrameReader::new(stream);

        assert!(matches!(reader.receive().unwrap(), Operation::Start));
        assert!(matches!(reader.receive().unwrap(), Operation::Close));
    }

    #[test]
    fn rejects_incomplete_oversized_and_open_ended_operations() {
        for input in [
            b"{\"op\":\"start\"}".to_vec(),
            vec![b' '; MAX_FRAME_BYTES + 1],
            b"{\"op\":\"open\",\"mode\":\"current\",\"path\":\"other.db\"}\n".to_vec(),
        ] {
            let (mut writer, stream) = UnixStream::pair().unwrap();
            writer.write_all(&input).unwrap();
            drop(writer);

            assert!(matches!(
                FrameReader::new(stream).receive::<Operation>(),
                Err(ProofError::Protocol)
            ));
        }
    }
}
