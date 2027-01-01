//! One controlling terminal per CLI. The caller supplies a trusted executable
//! and a pinned repository directory. No shell parses the command or path.
use std::{
    collections::VecDeque,
    fs::File,
    io::{self, ErrorKind, Read, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::process::{CommandExt, ExitStatusExt},
    },
    process::{Child, Command},
    time::{Duration, Instant},
};

const READ_LIMIT: usize = 64 * 1024;
const SHUTDOWN_GRACE: Duration = Duration::from_millis(300);
const INPUT_LIMIT: usize = 1024 * 1024;
const OPEN: &str = "Could not open a local terminal.";
const CLOSED: &str = "The agent terminal has closed.";

pub struct Pty {
    master: File,
    child: Child,
    pending: VecDeque<u8>,
    exit: Option<i32>,
}

fn size(cols: u16, rows: u16) -> libc::winsize {
    libc::winsize {
        ws_row: rows,
        ws_col: cols,
        ws_xpixel: 0,
        ws_ypixel: 0,
    }
}

fn pair(cols: u16, rows: u16) -> Result<(File, File), String> {
    let (mut master, mut slave) = (-1, -1);
    // SAFETY: openpty initializes both descriptors on success. NULL requests
    // default terminal settings and avoids an unbounded device name write.
    unsafe {
        if libc::openpty(
            &mut master,
            &mut slave,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut size(cols, rows),
        ) < 0
        {
            return Err(OPEN.into());
        }
        let master = File::from_raw_fd(master);
        let slave = File::from_raw_fd(slave);
        for fd in [&master, &slave] {
            if libc::fcntl(fd.as_raw_fd(), libc::F_SETFD, libc::FD_CLOEXEC) < 0 {
                return Err(OPEN.into());
            }
        }
        let flags = libc::fcntl(master.as_raw_fd(), libc::F_GETFL);
        if flags < 0 || libc::fcntl(master.as_raw_fd(), libc::F_SETFL, flags | libc::O_NONBLOCK) < 0
        {
            return Err(OPEN.into());
        }
        Ok((master, slave))
    }
}

impl Pty {
    pub fn spawn(mut command: Command, root: &File, cols: u16, rows: u16) -> Result<Self, String> {
        let (master, slave) = pair(cols, rows)?;
        let root = root.as_raw_fd();
        command
            .stdin(slave.try_clone().map_err(|_| OPEN)?)
            .stdout(slave.try_clone().map_err(|_| OPEN)?)
            .stderr(slave);
        // SAFETY: Only raw system calls between fork and exec. The borrowed
        // root remains open until spawn returns. stdin is the slave by now.
        unsafe {
            command.pre_exec(move || {
                if libc::fchdir(root) < 0
                    || libc::setsid() < 0
                    || libc::ioctl(libc::STDIN_FILENO, libc::TIOCSCTTY.into(), 0) < 0
                {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let child = command.spawn().map_err(|_| {
            "Could not start the installed agent. Check its executable and permissions."
        })?;
        Ok(Self {
            master,
            child,
            pending: VecDeque::new(),
            exit: None,
        })
    }

    pub fn resize(&mut self, cols: u16, rows: u16) -> Result<(), String> {
        // SAFETY: The master descriptor and winsize remain valid for ioctl.
        if unsafe { libc::ioctl(self.master.as_raw_fd(), libc::TIOCSWINSZ, &size(cols, rows)) } < 0
        {
            return Err("Could not resize the terminal.".into());
        }
        Ok(())
    }

    pub fn write(&mut self, input: &[u8]) -> Result<(), String> {
        if self.exit.is_some() {
            return Err(CLOSED.into());
        }
        if input.len() > INPUT_LIMIT - self.pending.len() {
            return Err("Terminal input is full. Try a smaller paste.".into());
        }
        self.pending.extend(input);
        self.flush_pending()
    }

    // A paste can exceed the kernel's input queue. Retry the remainder on
    // subsequent polls without blocking output or other sessions.
    fn flush_pending(&mut self) -> Result<(), String> {
        if !self.pending.is_empty() {
            match self.master.write(self.pending.as_slices().0) {
                Ok(0) => return Err(CLOSED.into()),
                Ok(count) => {
                    self.pending.drain(..count);
                }
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::Interrupted) => {}
                Err(_) => return Err(CLOSED.into()),
            }
        }
        Ok(())
    }

    pub fn read(&mut self) -> Result<(Vec<u8>, Option<i32>), String> {
        // Observe exit before draining so a final burst cannot be lost
        // between reading EAGAIN and reporting the child status.
        if self.exit.is_none() && self.exited()? {
            self.reap()?;
        }
        if self.exit.is_none() {
            self.flush_pending()?;
        }
        let mut out = Vec::new();
        let mut chunk = [0; 8192];
        while out.len() < READ_LIMIT {
            let len = chunk.len().min(READ_LIMIT - out.len());
            match self.master.read(&mut chunk[..len]) {
                Ok(0) => break,
                Ok(n) => out.extend_from_slice(&chunk[..n]),
                Err(e)
                    if e.kind() == ErrorKind::WouldBlock || e.raw_os_error() == Some(libc::EIO) =>
                {
                    break
                }
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(_) => return Err("Could not read the agent terminal.".into()),
            }
        }
        let drained = out.len() < READ_LIMIT;
        Ok((out, if drained { self.exit } else { None }))
    }

    fn exited(&self) -> Result<bool, String> {
        // SAFETY: WNOWAIT pins the leader PID until group cleanup. A zeroed
        // siginfo lets us distinguish WNOHANG with no event.
        unsafe {
            let mut info: libc::siginfo_t = std::mem::zeroed();
            if libc::waitid(
                libc::P_PID,
                self.child.id(),
                &mut info,
                libc::WEXITED | libc::WNOHANG | libc::WNOWAIT,
            ) < 0
            {
                if io::Error::last_os_error().kind() == ErrorKind::Interrupted {
                    return Ok(false);
                }
                return Err("Could not check agent status.".into());
            }
            Ok(info.si_pid != 0)
        }
    }

    fn signal_group(&mut self, signal: libc::c_int) {
        // SAFETY: setsid made the child its own process group leader. Signal
        // only before wait, so the group ID cannot have been reused.
        let pid = self.child.id() as libc::pid_t;
        if unsafe { libc::killpg(pid, signal) } < 0 && signal == libc::SIGKILL {
            let _ = self.child.kill();
        }
    }

    // Only called after waitid reports an exit. Clean up any remaining group
    // members before reaping the leader and releasing its process ID.
    fn reap(&mut self) -> Result<(), String> {
        self.signal_group(libc::SIGKILL);
        let status = self
            .child
            .wait()
            .map_err(|_| "Could not collect agent exit status.")?;
        self.exit = Some(
            status
                .code()
                .unwrap_or_else(|| 128 + status.signal().unwrap_or(0)),
        );
        Ok(())
    }
}

impl Drop for Pty {
    fn drop(&mut self) {
        if self.exit.is_some() {
            return;
        }
        self.signal_group(libc::SIGTERM);
        let deadline = Instant::now() + SHUTDOWN_GRACE;
        while Instant::now() < deadline {
            match self.exited() {
                Ok(true) => {
                    let _ = self.reap();
                    return;
                }
                Ok(false) => std::thread::sleep(Duration::from_millis(10)),
                Err(_) => break,
            }
        }
        self.signal_group(libc::SIGKILL);
        if matches!(self.child.try_wait(), Ok(None)) {
            // Never block shutdown indefinitely on a stuck process. Child
            // has no automatic wait on drop, so transfer reaping to a worker.
            let pid = self.child.id() as libc::pid_t;
            let _ = std::thread::Builder::new()
                .name("pty-reaper".into())
                .spawn(move || {
                    // SAFETY: the child was not reaped and has no other waiter.
                    while unsafe { libc::waitpid(pid, std::ptr::null_mut(), 0) } < 0
                        && io::Error::last_os_error().kind() == ErrorKind::Interrupted
                    {
                    }
                });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_round_trip_and_exit() {
        let dir = tempfile::tempdir().unwrap();
        let root = File::open(dir.path()).unwrap();
        let mut terminal = Pty::spawn(Command::new("/bin/cat"), &root, 80, 24).unwrap();
        assert_eq!(terminal.read().unwrap(), (vec![], None));
        terminal.resize(100, 40).unwrap();
        terminal.write(b"hello terminal\n\x04").unwrap();
        let (output, code) = collect(terminal);
        assert_eq!(code, 0);
        // Once from the tty's echo and once from cat.
        assert_eq!(output.matches("hello terminal").count(), 2);
    }

    #[test]
    fn launches_in_the_pinned_directory_and_drains_final_output() {
        let dir = tempfile::tempdir().unwrap();
        let root = File::open(dir.path()).unwrap();
        let data = "a".repeat(READ_LIMIT + 256);
        std::fs::write(dir.path().join("fixture.txt"), &data).unwrap();
        let mut command = Command::new("/bin/cat");
        command.arg("fixture.txt");
        let (output, code) = collect(Pty::spawn(command, &root, 80, 24).unwrap());
        assert_eq!(code, 0);
        assert_eq!(output.len(), data.len());
        assert_eq!(output, data);
    }

    #[test]
    fn dropping_a_running_session_reaps_the_child() {
        let dir = tempfile::tempdir().unwrap();
        let root = File::open(dir.path()).unwrap();
        let terminal = Pty::spawn(Command::new("/bin/cat"), &root, 80, 24).unwrap();
        let pid = terminal.child.id() as libc::pid_t;
        drop(terminal);
        // SAFETY: WNOHANG is a nonblocking check for our specific child.
        assert_eq!(
            unsafe { libc::waitpid(pid, std::ptr::null_mut(), libc::WNOHANG) },
            -1
        );
        assert_eq!(
            io::Error::last_os_error().raw_os_error(),
            Some(libc::ECHILD)
        );
    }

    fn collect(mut terminal: Pty) -> (String, i32) {
        let mut output = Vec::new();
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let (bytes, status) = terminal.read().unwrap();
            assert!(bytes.len() <= READ_LIMIT);
            output.extend(bytes);
            if let Some(code) = status {
                return (String::from_utf8(output).unwrap(), code);
            }
            assert!(Instant::now() < deadline, "Timed out waiting for cat");
            std::thread::sleep(Duration::from_millis(5));
        }
    }
}
