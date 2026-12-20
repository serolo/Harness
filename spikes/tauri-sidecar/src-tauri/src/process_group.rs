use std::{
    thread,
    time::{Duration, Instant},
};

use tauri_plugin_shell::process::CommandChild;

#[cfg(unix)]
pub fn process_group_is_alive(pid: u32) -> bool {
    let result = unsafe { libc::killpg(pid as libc::pid_t, 0) };
    result == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

#[cfg(not(unix))]
pub fn process_group_is_alive(_pid: u32) -> bool {
    true
}

/// Rust retains this owner for the complete generation. The shell plugin was
/// configured with process-group + kill-on-drop, so dropping cannot orphan a
/// helper even after the Node group leader has exited.
pub struct OwnedSidecar {
    child: Option<CommandChild>,
    pid: u32,
}

impl OwnedSidecar {
    pub fn new(child: CommandChild) -> Self {
        let pid = child.pid();
        Self {
            child: Some(child),
            pid,
        }
    }

    pub fn pid(&self) -> u32 {
        self.pid
    }

    pub fn write(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.child
            .as_mut()
            .ok_or_else(|| "sidecar process unavailable".to_owned())?
            .write(bytes)
            .map_err(|_| "sidecar write failed".to_owned())
    }

    #[cfg(unix)]
    pub fn terminate_group(&self) -> Result<(), String> {
        let result = unsafe { libc::killpg(self.pid as libc::pid_t, libc::SIGTERM) };
        if result == 0 {
            return Ok(());
        }
        let error = std::io::Error::last_os_error();
        if error.raw_os_error() == Some(libc::ESRCH) {
            Ok(())
        } else {
            Err("sidecar termination failed".to_owned())
        }
    }

    #[cfg(unix)]
    pub fn group_is_alive(&self) -> bool {
        process_group_is_alive(self.pid)
    }

    #[cfg(not(unix))]
    pub fn group_is_alive(&self) -> bool {
        true
    }

    pub fn wait_for_group_exit(&self, timeout: Duration) -> bool {
        let deadline = Instant::now() + timeout;
        while self.group_is_alive() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        !self.group_is_alive()
    }

    #[cfg(not(unix))]
    pub fn terminate_group(&self) -> Result<(), String> {
        Ok(())
    }

    pub fn kill_and_reap(mut self) -> Result<(), String> {
        let child = self
            .child
            .take()
            .ok_or_else(|| "sidecar process unavailable".to_owned())?;
        child
            .kill()
            .map_err(|_| "sidecar force-kill failed".to_owned())
    }
}
