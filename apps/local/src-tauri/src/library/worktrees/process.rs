//! Git runs under the library mutex. Never block on a pipe, a descendant
//! holding stdout open, or an uninterruptible child during cleanup.
use rustix::fs::{fcntl_setfl, OFlags};
use std::{
    fs::File,
    io::{self, Read},
    os::{fd::AsRawFd, unix::process::CommandExt},
    process::{Child, Command, ExitStatus, Stdio},
    thread,
    time::{Duration, Instant},
};

const LIMIT: usize = 1024 * 1024;
const FAILED: &str = "Git operation failed.";
const TIMEOUT: &str = "Git timed out. Check the repository and try again.";

pub(super) fn run(root: &File, command: Command, deadline: Instant) -> Result<String, String> {
    let mut bytes = Vec::new();
    stream(root, command, deadline, |chunk| {
        if bytes.len() + chunk.len() > LIMIT {
            return Err("Git output exceeded 1 MiB.");
        }
        bytes.extend_from_slice(chunk);
        Ok(())
    })?;
    String::from_utf8(bytes)
        .map(|s| s.trim_end_matches('\n').to_owned())
        .map_err(|_| FAILED.into())
}

pub(super) fn stream(
    root: &File,
    command: Command,
    deadline: Instant,
    consume: impl FnMut(&[u8]) -> Result<(), &'static str>,
) -> Result<(), String> {
    stream_with_input(root, command, Stdio::null(), deadline, consume)
}

pub(super) fn stream_with_input(
    root: &File,
    mut command: Command,
    input: Stdio,
    deadline: Instant,
    consume: impl FnMut(&[u8]) -> Result<(), &'static str>,
) -> Result<(), String> {
    if Instant::now() >= deadline {
        return Err(TIMEOUT.into());
    }
    let fd = root.as_raw_fd();
    command
        .stdin(input)
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .process_group(0);
    // SAFETY: root lives through spawn. Only async-signal-safe fchdir runs
    // between fork and exec, before the close-on-exec descriptor is dropped.
    unsafe {
        command.pre_exec(move || {
            if libc::fchdir(fd) < 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let mut child = command
        .spawn()
        .map_err(|_| "Git is unavailable. Check the Apple Command Line Tools.")?;
    match collect(&mut child, deadline, consume) {
        Ok(status) if status.success() => Ok(()),
        Ok(_) => Err(FAILED.into()),
        Err(error) => {
            // SAFETY: collect only reaps on Ok. The unreaped group leader
            // pins the PID even if a descendant alone is holding the pipe.
            if unsafe { libc::killpg(child.id() as libc::pid_t, libc::SIGKILL) } < 0 {
                let _ = child.kill();
            }
            if !matches!(child.try_wait(), Ok(Some(_))) {
                let _ = thread::Builder::new()
                    .name("git-reaper".into())
                    .spawn(move || {
                        let _ = child.wait();
                    });
            }
            Err(error.into())
        }
    }
}

fn collect(
    child: &mut Child,
    deadline: Instant,
    mut consume: impl FnMut(&[u8]) -> Result<(), &'static str>,
) -> Result<ExitStatus, &'static str> {
    let mut stdout = child.stdout.take().ok_or(FAILED)?;
    fcntl_setfl(&stdout, OFlags::NONBLOCK).map_err(|_| FAILED)?;
    let mut chunk = [0; 16384];
    while Instant::now() < deadline {
        match stdout.read(&mut chunk) {
            Ok(0) => {
                if let Some(status) = child.try_wait().map_err(|_| FAILED)? {
                    return Ok(status);
                }
            }
            Ok(n) => {
                consume(&chunk[..n])?;
                continue;
            }
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => (),
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(FAILED),
        }
        thread::sleep(Duration::from_millis(5));
    }
    Err(TIMEOUT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stops_and_reaps_stalled_child_even_after_stdout_closes() {
        let temp = tempfile::tempdir().unwrap();
        let root = File::open(temp.path()).unwrap();
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", "echo $$ > pid; exec /bin/sleep 20 >&-"]);
        let start = Instant::now();
        assert_eq!(
            run(&root, cmd, start + Duration::from_millis(500)).unwrap_err(),
            TIMEOUT
        );
        let pid = std::fs::read_to_string(temp.path().join("pid"))
            .unwrap()
            .trim()
            .parse::<i32>()
            .unwrap();
        // SAFETY: signal zero only probes for existence, including zombies.
        while unsafe { libc::kill(pid, 0) } == 0 {
            assert!(start.elapsed() < Duration::from_secs(3));
            thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(io::Error::last_os_error().raw_os_error(), Some(libc::ESRCH));
    }

    #[test]
    fn stops_unbounded_output() {
        let temp = tempfile::tempdir().unwrap();
        let root = File::open(temp.path()).unwrap();
        assert_eq!(
            run(
                &root,
                Command::new("/usr/bin/yes"),
                Instant::now() + Duration::from_secs(5)
            )
            .unwrap_err(),
            "Git output exceeded 1 MiB."
        );
    }
}
