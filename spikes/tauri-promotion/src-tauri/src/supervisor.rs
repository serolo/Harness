use std::{
    io::{BufRead, BufReader, Write},
    os::{fd::AsRawFd, unix::process::CommandExt},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use rand::{distributions::Alphanumeric, Rng};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

pub struct ManagedSidecar {
    process: Mutex<Option<SidecarProcess>>,
}

struct SidecarProcess {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    token: String,
    process_group: i32,
}

impl Default for ManagedSidecar {
    fn default() -> Self {
        Self {
            process: Mutex::new(None),
        }
    }
}

impl ManagedSidecar {
    pub fn probe(&self, app: &AppHandle) -> Result<Value, String> {
        let mut slot = self
            .process
            .lock()
            .map_err(|_| "sidecar state unavailable".to_owned())?;
        for attempt in 0..=1 {
            if slot.is_none() {
                *slot = Some(SidecarProcess::start(app)?);
            }
            let result = slot
                .as_mut()
                .ok_or_else(|| "sidecar unavailable".to_owned())?
                .exchange("probe");
            if result.is_ok() || attempt == 1 {
                return result;
            }
            if let Some(mut failed) = slot.take() {
                failed.terminate();
            }
        }
        Err("sidecar unavailable".to_owned())
    }

    pub fn process_group(&self) -> Result<i32, String> {
        self.process
            .lock()
            .map_err(|_| "sidecar state unavailable".to_owned())?
            .as_ref()
            .map(|process| process.process_group)
            .ok_or_else(|| "sidecar unavailable".to_owned())
    }

    pub fn shutdown(&self) {
        if let Ok(mut slot) = self.process.lock() {
            if let Some(mut process) = slot.take() {
                let _ = process.exchange("shutdown");
                process.terminate();
            }
        }
    }
}

impl Drop for ManagedSidecar {
    fn drop(&mut self) {
        if let Ok(slot) = self.process.get_mut() {
            if let Some(mut process) = slot.take() {
                process.terminate();
            }
        }
    }
}

impl SidecarProcess {
    fn start(app: &AppHandle) -> Result<Self, String> {
        // Tauri places external binaries beside the main executable on macOS. Derive that fixed,
        // app-owned sibling instead of accepting a path or relying on BaseDirectory resolution,
        // which does not resolve externalBin siblings in packaged applications.
        let main_executable =
            std::env::current_exe().map_err(|_| "sidecar executable unavailable".to_owned())?;
        let executable_root = main_executable
            .parent()
            .ok_or_else(|| "sidecar executable unavailable".to_owned())?;
        let executable = executable_root.join("harness-promotion-node");
        let metadata = std::fs::symlink_metadata(&executable)
            .map_err(|_| "sidecar executable unavailable".to_owned())?;
        if !metadata.is_file() || metadata.file_type().is_symlink() {
            return Err("sidecar executable unavailable".to_owned());
        }
        let script = app
            .path()
            .resource_dir()
            .map_err(|_| "sidecar resource unavailable")?
            .join("promotion/main.mjs");
        let mut command = Command::new(executable);
        command
            .arg(script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        unsafe {
            command.pre_exec(|| {
                if libc::setpgid(0, 0) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let mut child = command
            .spawn()
            .map_err(|_| "sidecar launch failed".to_owned())?;
        let process_group = child.id() as i32;
        let Some(stdin) = child.stdin.take() else {
            terminate_child_group(&mut child, process_group);
            return Err("sidecar stdin unavailable".to_owned());
        };
        let Some(stdout) = child.stdout.take() else {
            terminate_child_group(&mut child, process_group);
            return Err("sidecar stdout unavailable".to_owned());
        };
        let stdout = BufReader::new(stdout);
        let token: String = rand::thread_rng()
            .sample_iter(&Alphanumeric)
            .take(64)
            .map(char::from)
            .collect();
        let mut process = Self {
            child,
            stdin,
            stdout,
            token,
            process_group,
        };
        process.write(json!({ "kind": "bootstrap", "token": process.token }))?;
        let ready = process.read()?;
        if ready.get("kind") != Some(&Value::String("ready".to_owned())) {
            process.terminate();
            return Err("sidecar readiness failed".to_owned());
        }
        Ok(process)
    }

    fn exchange(&mut self, kind: &str) -> Result<Value, String> {
        self.write(json!({ "kind": kind, "token": self.token }))?;
        self.read()
    }

    fn write(&mut self, value: Value) -> Result<(), String> {
        let encoded = serde_json::to_vec(&value).map_err(|_| "sidecar encode failed")?;
        if encoded.len() > 64 * 1024 {
            return Err("sidecar frame too large".to_owned());
        }
        self.stdin
            .write_all(&encoded)
            .and_then(|_| self.stdin.write_all(b"\n"))
            .and_then(|_| self.stdin.flush())
            .map_err(|_| "sidecar write failed".to_owned())
    }

    fn read(&mut self) -> Result<Value, String> {
        let mut descriptor = libc::pollfd {
            fd: self.stdout.get_ref().as_raw_fd(),
            events: libc::POLLIN,
            revents: 0,
        };
        let polled = unsafe { libc::poll(&mut descriptor, 1, 5_000) };
        if polled <= 0 || descriptor.revents & (libc::POLLIN | libc::POLLHUP) == 0 {
            return Err("sidecar response timeout".to_owned());
        }
        let mut line = String::new();
        self.stdout
            .read_line(&mut line)
            .map_err(|_| "sidecar read failed".to_owned())?;
        if line.len() > 64 * 1024 || line.is_empty() {
            return Err("sidecar response invalid".to_owned());
        }
        serde_json::from_str(&line).map_err(|_| "sidecar response invalid".to_owned())
    }

    fn terminate(&mut self) {
        terminate_child_group(&mut self.child, self.process_group);
    }
}

impl Drop for SidecarProcess {
    fn drop(&mut self) {
        if self.child.try_wait().ok().flatten().is_none() {
            terminate_child_group(&mut self.child, self.process_group);
        }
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
