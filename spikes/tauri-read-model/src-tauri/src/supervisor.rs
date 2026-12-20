use std::{
    fs,
    io::{ErrorKind, Read, Write},
    os::fd::AsRawFd,
    path::PathBuf,
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicI32, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use rand::RngCore;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::protocol::{encode, Decoder, Frame, PROTOCOL_VERSION};

const PROFILE_ENV: &str = "HARNESS_TAURI_READ_MODEL_SOURCE_PROFILE";
const PROFILE_PREFIX: &str = "harness-tauri-read-model-";
const IO_TIMEOUT: Duration = Duration::from_secs(5);

pub struct ManagedReadModel {
    inner: Mutex<State>,
    control: Arc<Control>,
}

struct Control {
    process_group: AtomicI32,
    shutting_down: AtomicBool,
    destination_root: Mutex<Option<PathBuf>>,
}

struct State {
    control: Arc<Control>,
    process: Option<Process>,
    generation: u64,
    next_sequence: u64,
    restart_count: u8,
    circuit_open: bool,
    destination_root: Option<PathBuf>,
    exclusive_ownership: bool,
    smoke_startup_hold_ms: u64,
    smoke_snapshot_hold_ms: u64,
    smoke_read_hold_ms: u64,
    interrupted_attempts: u64,
}

struct Process {
    child: Child,
    stdin: ChildStdin,
    stdout: ChildStdout,
    decoder: Decoder,
    key: [u8; 32],
    process_group: u32,
}

impl Default for ManagedReadModel {
    fn default() -> Self {
        let read_hold = if std::env::var_os("HARNESS_TAURI_READ_MODEL_SMOKE_RESULT").is_some() {
            250
        } else {
            0
        };
        Self::with_smoke_delays(0, 0, read_hold)
    }
}

impl Drop for ManagedReadModel {
    fn drop(&mut self) {
        self.shutdown();
    }
}

impl ManagedReadModel {
    pub fn with_smoke_delays(startup_ms: u64, snapshot_ms: u64, read_ms: u64) -> Self {
        let control = Arc::new(Control {
            process_group: AtomicI32::new(0),
            shutting_down: AtomicBool::new(false),
            destination_root: Mutex::new(None),
        });
        Self {
            inner: Mutex::new(State {
                control: Arc::clone(&control),
                process: None,
                generation: 1,
                next_sequence: 1,
                restart_count: 0,
                circuit_open: false,
                destination_root: None,
                exclusive_ownership: false,
                smoke_startup_hold_ms: startup_ms,
                smoke_snapshot_hold_ms: snapshot_ms,
                smoke_read_hold_ms: read_ms,
                interrupted_attempts: 0,
            }),
            control,
        }
    }
    pub fn request(&self, app: &AppHandle, route: &str, payload: Value) -> Result<Value, String> {
        let mut state = self
            .inner
            .lock()
            .map_err(|_| "read-model state unavailable")?;
        if state.circuit_open {
            return Err("read-model circuit open".to_owned());
        }
        if state.process.is_none() {
            state.start(app)?;
        }
        let generation = state.generation;
        let sequence = state.next_sequence;
        state.next_sequence += 1;
        let request_id = format!("request-{generation}-{sequence}");
        let frame = Frame {
            version: PROTOCOL_VERSION,
            generation,
            sequence,
            request_id: request_id.clone(),
            kind: "request".to_owned(),
            payload: json!({ "route": route, "request": payload }),
        };
        let result = state.exchange(&frame, &request_id);
        if matches!(&result, Err(error) if !error.starts_with("remote:")) {
            if state
                .destination_root
                .as_ref()
                .is_some_and(|root| root.join("active-read-attempt").is_file())
            {
                state.interrupted_attempts += 1;
            }
            state.reap();
            state.cleanup_destination();
            if self.control.shutting_down.load(Ordering::SeqCst) {
                state.circuit_open = true;
            } else if state.restart_count == 0 {
                state.restart_count = 1;
                state.generation += 1;
                state.next_sequence = 1;
                // Interrupted work fails exactly once. Prepare a clean generation for the next
                // caller, but never replay the interrupted request.
                if state.start(app).is_err() {
                    state.circuit_open = true;
                }
            } else {
                state.circuit_open = true;
            }
        }
        result
    }

    pub fn shutdown(&self) {
        self.control.shutting_down.store(true, Ordering::SeqCst);
        self.control.terminate_current(libc::SIGTERM);
        if let Ok(mut state) = self.inner.lock() {
            state.graceful_shutdown();
            state.cleanup_destination();
        }
    }

    pub fn snapshot(&self) -> Value {
        match self.inner.lock() {
            Ok(state) => json!({
                "generation": state.generation,
                "restartCount": state.restart_count,
                "circuitOpen": state.circuit_open,
                "running": state.process.is_some(),
            }),
            Err(_) => json!({ "running": false, "circuitOpen": true }),
        }
    }

    pub fn process_identity(&self) -> Option<(u32, u32)> {
        let group = self.control.process_group.load(Ordering::SeqCst);
        (group > 0).then_some((group as u32, group as u32))
    }

    pub fn destination_root(&self) -> Option<PathBuf> {
        self.control
            .destination_root
            .lock()
            .ok()
            .and_then(|root| root.clone())
    }

    pub fn exclusive_ownership(&self) -> bool {
        self.inner
            .lock()
            .map(|state| state.exclusive_ownership)
            .unwrap_or(false)
    }

    pub fn interrupted_attempts(&self) -> u64 {
        self.inner
            .lock()
            .map(|state| state.interrupted_attempts)
            .unwrap_or_default()
    }

    /// Packaged-smoke fault injection. The next request observes the broken
    /// transport and exercises the normal reap/restart path; no request is replayed.
    pub fn force_crash_for_smoke(&self) -> bool {
        self.control.terminate_current(libc::SIGKILL)
    }

    pub fn wait_for_phase(&self, marker: &str, timeout: Duration) -> bool {
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            if self
                .destination_root()
                .is_some_and(|root| root.join(marker).is_file())
            {
                return true;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        false
    }
}

impl Control {
    fn terminate_current(&self, signal: i32) -> bool {
        let group = self.process_group.load(Ordering::SeqCst);
        if group <= 0 {
            return false;
        }
        #[cfg(unix)]
        unsafe {
            libc::kill(-group, signal) == 0
        }
        #[cfg(not(unix))]
        {
            let _ = signal;
            false
        }
    }
}

impl State {
    fn start(&mut self, app: &AppHandle) -> Result<(), String> {
        let result = self.start_inner(app);
        if result.is_err() {
            self.reap();
            self.cleanup_destination();
        }
        result
    }

    fn start_inner(&mut self, app: &AppHandle) -> Result<(), String> {
        let source_profile_root = fixed_smoke_profile()?;
        let destination_root = create_private_destination_parent()?;
        self.destination_root = Some(destination_root.clone());
        if let Ok(mut root) = self.control.destination_root.lock() {
            *root = Some(destination_root.clone());
        }
        let script = app
            .path()
            .resource_dir()
            .map_err(|_| "read-model resource unavailable".to_owned())?
            .join("read-model/main.js");
        if !script.is_file() {
            return Err("read-model resource unavailable".to_owned());
        }
        let mut command = Command::new(packaged_node()?);
        command
            .arg(script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(
                if std::env::var_os("HARNESS_TAURI_READ_MODEL_DEBUG").is_some() {
                    Stdio::inherit()
                } else {
                    Stdio::null()
                },
            )
            .env_clear();
        #[cfg(unix)]
        unsafe {
            use std::os::unix::process::CommandExt;
            command.pre_exec(|| {
                if libc::setsid() == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let mut child = command
            .spawn()
            .map_err(|_| "read-model launch failed".to_owned())?;
        let process_group = child.id();
        let Some(stdin) = child.stdin.take() else {
            let _ = child.kill();
            let _ = child.wait();
            return Err("read-model pipe failed".to_owned());
        };
        let Some(stdout) = child.stdout.take() else {
            let _ = child.kill();
            let _ = child.wait();
            return Err("read-model pipe failed".to_owned());
        };
        if set_nonblocking(stdin.as_raw_fd()).is_err()
            || set_nonblocking(stdout.as_raw_fd()).is_err()
        {
            let _ = child.kill();
            let _ = child.wait();
            return Err("read-model pipe failed".to_owned());
        }
        self.control
            .process_group
            .store(process_group as i32, Ordering::SeqCst);
        let mut key = [0_u8; 32];
        rand::rngs::OsRng.fill_bytes(&mut key);
        let bootstrap = serde_json::to_vec(&json!({
            "version": PROTOCOL_VERSION,
            "generation": self.generation,
            "keyBase64": BASE64.encode(key),
            "sourceProfileRoot": source_profile_root,
            "destinationParent": destination_root,
            "smokeHoldMs": self.smoke_read_hold_ms,
            "smokeStartupHoldMs": self.smoke_startup_hold_ms,
            "smokeSnapshotHoldMs": self.smoke_snapshot_hold_ms,
        }))
        .map_err(|_| "read-model bootstrap failed".to_owned())?;
        let length =
            u32::try_from(bootstrap.len()).map_err(|_| "read-model bootstrap failed".to_owned())?;
        self.process = Some(Process {
            child,
            stdin,
            stdout,
            decoder: Decoder::new(key, self.generation),
            key,
            process_group,
        });
        let process = self
            .process
            .as_mut()
            .ok_or_else(|| "read-model launch failed".to_owned())?;
        let mut encoded_bootstrap = length.to_be_bytes().to_vec();
        encoded_bootstrap.extend_from_slice(&bootstrap);
        write_all_bounded(&mut process.stdin, &encoded_bootstrap, IO_TIMEOUT)
            .map_err(|_| "read-model bootstrap failed".to_owned())?;
        let readiness = self.read_frame()?;
        if readiness.kind != "ready"
            || readiness.payload["exclusiveOwnership"].as_bool() != Some(true)
        {
            return Err("read-model readiness failed".to_owned());
        }
        self.exclusive_ownership = true;
        Ok(())
    }

    fn exchange(&mut self, frame: &Frame, request_id: &str) -> Result<Value, String> {
        let process = self
            .process
            .as_mut()
            .ok_or_else(|| "read-model unavailable".to_owned())?;
        let encoded = encode(frame, &process.key).map_err(|_| "read-model protocol failed")?;
        write_all_bounded(&mut process.stdin, &encoded, IO_TIMEOUT)
            .map_err(|_| "read-model transport failed".to_owned())?;
        let response = self.read_frame()?;
        if response.request_id != request_id {
            return Err("read-model protocol failed".to_owned());
        }
        match response.kind.as_str() {
            "response" => Ok(response.payload),
            "error" => serde_json::to_string(&response.payload)
                .map(|encoded| Err(format!("remote:{encoded}")))
                .unwrap_or_else(|_| Err("read-model protocol failed".to_owned())),
            _ => Err("read-model protocol failed".to_owned()),
        }
    }

    fn read_frame(&mut self) -> Result<Frame, String> {
        let process = self
            .process
            .as_mut()
            .ok_or_else(|| "read-model unavailable".to_owned())?;
        let mut prefix = [0_u8; 4];
        read_exact_bounded(&mut process.stdout, &mut prefix, IO_TIMEOUT)
            .map_err(|_| "read-model transport failed".to_owned())?;
        let length = u32::from_be_bytes(prefix) as usize;
        if length == 0 || length > crate::protocol::MAX_FRAME_BYTES {
            return Err("read-model protocol failed".to_owned());
        }
        let mut bytes = Vec::with_capacity(4 + length);
        bytes.extend_from_slice(&prefix);
        bytes.resize(4 + length, 0);
        read_exact_bounded(&mut process.stdout, &mut bytes[4..], IO_TIMEOUT)
            .map_err(|_| "read-model transport failed".to_owned())?;
        let frames = process
            .decoder
            .push(&bytes)
            .map_err(|_| "read-model protocol failed".to_owned())?;
        if frames.len() != 1 {
            return Err("read-model protocol failed".to_owned());
        }
        Ok(frames.into_iter().next().expect("one frame"))
    }

    fn reap(&mut self) {
        if let Some(mut process) = self.process.take() {
            #[cfg(unix)]
            unsafe {
                libc::kill(-(process.process_group as i32), libc::SIGTERM);
            }
            for _ in 0..50 {
                if matches!(process.child.try_wait(), Ok(Some(_))) {
                    self.control.process_group.store(0, Ordering::SeqCst);
                    return;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            #[cfg(unix)]
            unsafe {
                libc::kill(-(process.process_group as i32), libc::SIGKILL);
            }
            let _ = process.child.wait();
        }
        self.control.process_group.store(0, Ordering::SeqCst);
    }

    fn graceful_shutdown(&mut self) {
        if let Some(process) = self.process.as_mut() {
            let frame = Frame {
                version: PROTOCOL_VERSION,
                generation: self.generation,
                sequence: self.next_sequence,
                request_id: "shutdown".to_owned(),
                kind: "shutdown".to_owned(),
                payload: json!({}),
            };
            if let Ok(encoded) = encode(&frame, &process.key) {
                let _ = write_all_bounded(&mut process.stdin, &encoded, Duration::from_secs(1));
                std::thread::sleep(Duration::from_millis(100));
            }
        }
        self.reap();
    }

    fn cleanup_destination(&mut self) {
        if let Some(root) = self.destination_root.take() {
            let _ = fs::remove_dir_all(root);
        }
        if let Ok(mut root) = self.control.destination_root.lock() {
            *root = None;
        }
    }
}

fn set_nonblocking(fd: i32) -> Result<(), String> {
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
        return Err("read-model pipe failed".to_owned());
    }
    Ok(())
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

fn write_all_bounded<T: Write + AsRawFd>(
    writer: &mut T,
    mut bytes: &[u8],
    timeout: Duration,
) -> std::io::Result<()> {
    let deadline = Instant::now() + timeout;
    while !bytes.is_empty() {
        match writer.write(bytes) {
            Ok(0) => return Err(std::io::Error::new(ErrorKind::WriteZero, "closed")),
            Ok(written) => bytes = &bytes[written..],
            Err(error) if error.kind() == ErrorKind::Interrupted => {}
            Err(error) if error.kind() == ErrorKind::WouldBlock => {
                wait_fd(writer.as_raw_fd(), libc::POLLOUT, deadline)?;
            }
            Err(error) => return Err(error),
        }
    }
    Ok(())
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

fn fixed_smoke_profile() -> Result<PathBuf, String> {
    let value =
        std::env::var_os(PROFILE_ENV).ok_or_else(|| "read-model fixture unavailable".to_owned())?;
    let path = fs::canonicalize(value).map_err(|_| "read-model fixture unavailable".to_owned())?;
    if !path.is_dir() || !path.join("app.db").is_file() {
        return Err("read-model fixture invalid".to_owned());
    }
    let parent = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    if !parent.starts_with(PROFILE_PREFIX) {
        return Err("read-model fixture invalid".to_owned());
    }
    Ok(path)
}

fn create_private_destination_parent() -> Result<PathBuf, String> {
    let mut random = [0_u8; 16];
    rand::rngs::OsRng.fill_bytes(&mut random);
    let suffix = random
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let root = std::env::temp_dir().join(format!("{PROFILE_PREFIX}{suffix}"));
    fs::create_dir(&root).map_err(|_| "read-model destination failed".to_owned())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700))
            .map_err(|_| "read-model destination failed".to_owned())?;
    }
    Ok(root)
}

fn packaged_node() -> Result<PathBuf, String> {
    let executable =
        std::env::current_exe().map_err(|_| "read-model runtime unavailable".to_owned())?;
    let candidate = executable
        .parent()
        .ok_or_else(|| "read-model runtime unavailable".to_owned())?
        .join("harness-read-model-node");
    if !candidate.is_file() {
        return Err("read-model runtime unavailable".to_owned());
    }
    Ok(candidate)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::net::UnixStream;

    #[test]
    fn bounded_read_times_out_for_a_silent_sidecar() {
        let (mut reader, _writer) = UnixStream::pair().expect("socket pair");
        reader.set_nonblocking(true).expect("nonblocking");
        let mut byte = [0_u8; 1];
        let error = read_exact_bounded(&mut reader, &mut byte, Duration::from_millis(20))
            .expect_err("silent peer must time out");
        assert_eq!(error.kind(), ErrorKind::TimedOut);
    }
}
