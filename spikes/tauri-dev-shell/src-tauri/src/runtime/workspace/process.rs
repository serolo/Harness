//! Bounded Git for the disposable, sealed launcher repository only. Callers
//! build argument arrays from trusted operations and recheck ownership before
//! consuming results. No renderer command line or mutable review checkout.
use std::{
    fs::File,
    io::{self, Read},
    os::{fd::AsRawFd, unix::process::CommandExt},
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

const MAX_STDOUT: usize = 256 * 1024;
const MAX_STDERR: usize = 8 * 1024;
const TIMEOUT: Duration = Duration::from_secs(5);
const POLL: Duration = Duration::from_millis(2);

// The leader must remain unreaped until both pipes close. Otherwise a helper
// retaining one pipe could outlive the owner and the numeric PID could be reused.
struct Group(Option<Child>);

impl Drop for Group {
    fn drop(&mut self) {
        if let Some(child) = &mut self.0 {
            let pid = child.id() as libc::pid_t;
            // SAFETY: process_group(0) made this unreaped child the leader.
            // Never signal a group once try_wait has reaped the child.
            if pid > 1 && unsafe { libc::getpgid(pid) } == pid {
                unsafe { libc::kill(-pid, libc::SIGKILL) };
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn nonblocking(pipe: &impl AsRawFd) -> io::Result<()> {
    let fd = pipe.as_raw_fd();
    // SAFETY: the borrowed pipe is open, and its flags are changed only
    // on the parent's read end. The child retains a blocking writer.
    unsafe {
        let flags = libc::fcntl(fd, libc::F_GETFL);
        if flags < 0 || libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) < 0 {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(())
}

// Read one chunk per turn to fairly drain both streams. Diagnostics count
// against the limit but never enter a result, log or error boundary.
fn drain(
    pipe: &mut impl Read,
    remaining: &mut usize,
    output: Option<&mut Vec<u8>>,
) -> io::Result<bool> {
    let mut bytes = [0; 8192];
    match pipe.read(&mut bytes) {
        Ok(0) => Ok(true),
        Ok(n) => {
            *remaining = remaining.checked_sub(n).ok_or(io::ErrorKind::InvalidData)?;
            if let Some(output) = output {
                output.extend_from_slice(&bytes[..n]);
            }
            Ok(false)
        }
        Err(e)
            if matches!(
                e.kind(),
                io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
            ) =>
        {
            Ok(false)
        }
        Err(e) => Err(e),
    }
}

fn check(current: &dyn Fn() -> bool, until: Instant) -> io::Result<()> {
    if !current() {
        return Err(io::ErrorKind::Interrupted.into());
    }
    if Instant::now() >= until {
        return Err(io::ErrorKind::TimedOut.into());
    }
    Ok(())
}

fn collect(child: Child, current: &dyn Fn() -> bool, until: Instant) -> io::Result<Vec<u8>> {
    let mut group = Group(Some(child));
    let child = group.0.as_mut().ok_or(io::ErrorKind::InvalidInput)?;
    let mut stdout = child.stdout.take().ok_or(io::ErrorKind::InvalidInput)?;
    let mut stderr = child.stderr.take().ok_or(io::ErrorKind::InvalidInput)?;
    nonblocking(&stdout)?;
    nonblocking(&stderr)?;
    let mut value = Vec::new();
    let mut out = MAX_STDOUT;
    let mut err = MAX_STDERR;
    loop {
        check(current, until)?;
        let before = (out, err);
        let finished = drain(&mut stdout, &mut out, Some(&mut value))?;
        if drain(&mut stderr, &mut err, None)? && finished {
            let status = match child.try_wait() {
                Ok(status) => status,
                // A foreign reaper would invalidate PID ownership. Never
                // pass an unowned identifier into the cleanup guard.
                Err(e) if e.raw_os_error() == Some(libc::ECHILD) => {
                    group.0 = None;
                    return Err(e);
                }
                Err(e) => return Err(e),
            };
            if let Some(status) = status {
                group.0 = None;
                check(current, until)?;
                return if status.success() {
                    Ok(value)
                } else {
                    Err(io::ErrorKind::Other.into())
                };
            }
        }
        if before == (out, err) {
            thread::sleep(POLL);
        }
    }
}

pub(in crate::runtime) fn git(
    cwd: &File,
    args: &[&str],
    current: &dyn Fn() -> bool,
) -> io::Result<Vec<u8>> {
    let until = Instant::now() + TIMEOUT;
    check(current, until)?;
    if !cwd.metadata()?.is_dir()
        || !matches!(
            args.first().copied(),
            Some(
                "init"
                    | "config"
                    | "add"
                    | "commit"
                    | "mv"
                    | "status"
                    | "switch"
                    | "branch"
                    | "symbolic-ref"
                    | "rev-parse"
                    | "show-ref"
                    | "for-each-ref"
                    | "worktree"
                    | "diff"
                    | "ls-files"
                    | "ls-tree"
                    | "cat-file"
            )
        )
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let mut command = Command::new("/usr/bin/git");
    command
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("HOME", "/dev/null")
        .env("LC_ALL", "C")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_ATTR_NOSYSTEM", "1")
        .env("GIT_ALLOW_PROTOCOL", "")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TEMPLATE_DIR", "")
        .args(["--no-pager", "--no-replace-objects", "--literal-pathspecs"]);
    for setting in [
        "core.hooksPath=/dev/null",
        "core.fsmonitor=false",
        "core.attributesFile=/dev/null",
        "core.excludesFile=/dev/null",
        "credential.helper=",
        "commit.gpgSign=false",
        "protocol.allow=never",
        "submodule.recurse=false",
        "diff.ignoreSubmodules=all",
        "gc.auto=0",
        "maintenance.auto=false",
        "diff.autoRefreshIndex=false",
    ] {
        command.args(["-c", setting]);
    }
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0);
    let fd = cwd.as_raw_fd();
    // SAFETY: the caller retains the directory descriptor through spawn.
    // Only async-signal-safe fchdir and errno capture run after fork.
    unsafe {
        command.pre_exec(move || {
            if libc::fchdir(fd) != 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }
    check(current, until)?;
    collect(command.spawn()?, current, until)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn uses_open_directory_and_disables_hooks_and_external_protocols() {
        let root = tempfile::tempdir().unwrap();
        let old = root.path().join("repo");
        fs::create_dir(&old).unwrap();
        let pin = File::open(&old).unwrap();
        let moved = root.path().join("moved");
        fs::rename(&old, &moved).unwrap();
        fs::create_dir(&old).unwrap();
        let run = |args: &[&str]| git(&pin, args, &|| true).unwrap();
        run(&["init", "--template=", "-b", "main"]);
        assert!(moved.join(".git").is_dir());
        assert!(!old.join(".git").exists());
        assert_eq!(run(&["config", "--get", "core.hooksPath"]), b"/dev/null\n");
        assert_eq!(run(&["config", "--get", "protocol.allow"]), b"never\n");
        assert_eq!(run(&["status", "--porcelain=v1", "-z"]), b"");
        assert_eq!(
            git(&pin, &["-C", "..", "status"], &|| true)
                .unwrap_err()
                .kind(),
            io::ErrorKind::InvalidInput
        );
        assert_eq!(
            git(&pin, &["fetch"], &|| true).unwrap_err().kind(),
            io::ErrorKind::InvalidInput
        );
        let message =
            git(&pin, &["rev-parse", "--verify", "private-marker"], &|| true).unwrap_err();
        assert!(!message.to_string().contains("private-marker"));
    }

    #[test]
    fn late_revocation_prevents_spawn_and_stderr_has_a_separate_limit() {
        use std::cell::Cell;
        let root = tempfile::tempdir().unwrap();
        let pin = File::open(root.path()).unwrap();
        let current = Cell::new(true);
        let error = git(&pin, &["init", "--template=", "-b", "main"], &|| {
            current.replace(false)
        })
        .unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::Interrupted);
        assert!(!root.path().join(".git").exists());
        let mut quota = MAX_STDERR;
        let mut bytes = &[0u8; MAX_STDERR + 1][..];
        assert!(!drain(&mut bytes, &mut quota, None).unwrap());
        assert_eq!(
            drain(&mut bytes, &mut quota, None).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
    }

    #[test]
    fn bounded_output_keeps_binary_bytes_and_rejects_overflow() {
        let root = tempfile::tempdir().unwrap();
        let pin = File::open(root.path()).unwrap();
        let run = |args: &[&str]| git(&pin, args, &|| true);
        run(&["init", "--template=", "-b", "main"]).unwrap();
        let data = vec![0xff; MAX_STDOUT];
        fs::write(root.path().join("limit"), &data).unwrap();
        fs::write(root.path().join("more"), vec![0u8; MAX_STDOUT + 1]).unwrap();
        run(&["add", "--", "limit", "more"]).unwrap();
        assert_eq!(run(&["cat-file", "blob", ":limit"]).unwrap(), data);
        assert_eq!(
            run(&["cat-file", "blob", ":more"]).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
    }

    #[test]
    fn cancellation_and_deadline_reap_only_the_owned_child() {
        let spawn = || {
            Command::new("/bin/sleep")
                .arg("10")
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .process_group(0)
                .spawn()
                .unwrap()
        };
        let mut sentinel = spawn();
        for active in [false, true] {
            let child = spawn();
            let pid = child.id() as libc::pid_t;
            let error =
                collect(child, &|| active, Instant::now() + Duration::from_millis(5)).unwrap_err();
            assert_eq!(
                error.kind(),
                if active {
                    io::ErrorKind::TimedOut
                } else {
                    io::ErrorKind::Interrupted
                }
            );
            // SAFETY: the PID is positive and WNOHANG permits a null status.
            assert_eq!(
                unsafe { libc::waitpid(pid, std::ptr::null_mut(), libc::WNOHANG) },
                -1
            );
            assert_eq!(
                io::Error::last_os_error().raw_os_error(),
                Some(libc::ECHILD)
            );
        }
        assert!(sentinel.try_wait().unwrap().is_none());
        sentinel.kill().unwrap();
        sentinel.wait().unwrap();
    }
}
