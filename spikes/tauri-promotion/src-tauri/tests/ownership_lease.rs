#![cfg(target_os = "macos")]

use std::{
    env,
    fs::{self, File, OpenOptions},
    io::{self, BufRead, BufReader, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::{
            fs::{symlink, MetadataExt, OpenOptionsExt, PermissionsExt},
            process::CommandExt,
        },
    },
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        mpsc::{self, Receiver},
        Mutex, MutexGuard,
    },
    thread,
    time::Duration,
};

use harness_tauri_promotion_spike::ownership_lease::{
    native_temp_root, Lease, LeaseError, ProcessIdentity, Profile, Runtime,
};
use serde_json::Value;
use tempfile::{Builder, TempDir};

const FIXTURE: &str = "case-0";
const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const C: &str = "cccccccccccccccccccccccccccccccc";

fn serial_fixture_case() -> MutexGuard<'static, ()> {
    // Until exec closes CLOEXEC descriptors, a parallel sibling test's fork can
    // temporarily inherit another test's lease and affect a nonblocking attempt.
    static FIXTURE_CASE: Mutex<()> = Mutex::new(());
    FIXTURE_CASE
        .lock()
        .unwrap_or_else(|error| error.into_inner())
}

fn fixture() -> (TempDir, Profile) {
    let root = Builder::new()
        .prefix("harness-tauri-ownership-")
        .rand_bytes(6)
        .tempdir_in(native_temp_root().expect("native temp"))
        .expect("disposable root");
    fs::set_permissions(root.path(), fs::Permissions::from_mode(0o700))
        .expect("private disposable root");
    let case = root.path().join(FIXTURE);
    fs::create_dir(&case).expect("case directory");
    fs::set_permissions(&case, fs::Permissions::from_mode(0o700)).expect("private case directory");
    let profile = case.join("profile");
    fs::create_dir(&profile).expect("profile directory");
    fs::set_permissions(&profile, fs::Permissions::from_mode(0o700))
        .expect("private profile directory");
    let profile = Profile::open(root.path(), FIXTURE).expect("validated profile");
    profile.initialize().expect("durable initialized profile");
    (root, profile)
}

fn identity(pid: u32) -> ProcessIdentity {
    ProcessIdentity::capture(pid).expect("actual process identity")
}

fn acquire<'a>(
    profile: &'a Profile,
    generation: &str,
    recovery: Option<&str>,
) -> Result<Lease<'a>, LeaseError> {
    Lease::acquire(
        profile,
        None,
        Runtime::Tauri,
        generation,
        identity(std::process::id()),
        recovery,
    )
}

fn expect_category(result: Result<Lease<'_>, LeaseError>, category: &str) {
    let error = result.err().expect("contender must fail closed");
    assert_eq!(error.category(), category);
}

fn journal(profile: &Profile) -> PathBuf {
    profile
        .lock_path()
        .with_file_name(".ownership-journal.json")
}

fn write_private(path: &Path, bytes: &[u8]) {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
        .expect("private synthetic file");
    file.write_all(bytes).expect("synthetic file contents");
}

struct Actor {
    child: Child,
    stdin: ChildStdin,
    events: Receiver<String>,
}

impl Actor {
    fn start(root: &TempDir, mode: &str, inherited: Option<&File>) -> Self {
        let mut command = Command::new(env::current_exe().expect("test executable"));
        command
            .args([
                "--exact",
                "disposable_subprocess",
                "--ignored",
                "--nocapture",
            ])
            .env_clear()
            .env("HARNESS_OWNERSHIP_TEST_ROOT", root.path())
            .env("HARNESS_OWNERSHIP_TEST_MODE", mode)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped());
        if let Some(file) = inherited {
            let fd = file.as_raw_fd();
            // Pass exactly one duplicate of the parent's open file description.
            unsafe {
                command.pre_exec(move || {
                    if libc::dup2(fd, 3) == -1 || libc::fcntl(3, libc::F_SETFD, 0) == -1 {
                        return Err(io::Error::last_os_error());
                    }
                    Ok(())
                });
            }
        }
        let mut child = command.spawn().expect("synthetic actor");
        let stdin = child.stdin.take().expect("actor input");
        let stdout = child.stdout.take().expect("actor output");
        let (sender, events) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Some(event) = line.strip_prefix("proof:") {
                    if sender.send(event.to_owned()).is_err() {
                        return;
                    }
                }
            }
        });
        let actor = Self {
            child,
            stdin,
            events,
        };
        actor.expect("waiting");
        actor
    }

    fn send(&mut self, operation: &str) {
        writeln!(self.stdin, "{operation}").expect("command sent to synthetic actor");
        self.stdin.flush().expect("command flushed");
    }

    fn expect(&self, event: &str) {
        let observed = self
            .events
            .recv_timeout(Duration::from_secs(5))
            .expect("actor reaches synchronized event");
        assert_eq!(observed, event);
    }

    fn kill(&mut self) {
        self.child.kill().expect("kill test-owned child");
        assert!(!self.child.wait().expect("reap test-owned child").success());
    }
}

impl Drop for Actor {
    fn drop(&mut self) {
        if matches!(self.child.try_wait(), Ok(None)) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

fn event(event: &str) {
    println!("\nproof:{event}");
    io::stdout().flush().unwrap();
}

fn await_command(command: &str) {
    let mut matched = String::new();
    io::stdin().read_line(&mut matched).unwrap();
    assert_eq!(matched.trim_end(), command);
}

#[test]
#[ignore = "runs only inside the disposable subprocess fixture"]
fn disposable_subprocess() {
    let root = PathBuf::from(env::var_os("HARNESS_OWNERSHIP_TEST_ROOT").expect("disposable root"));
    let mode = env::var("HARNESS_OWNERSHIP_TEST_MODE").expect("closed test mode");
    let profile = Profile::open(&root, FIXTURE).expect("synthetic profile");
    event("waiting");
    await_command("publish");
    if mode == "inherited" {
        // Actor::start passes this descriptor explicitly on its private child.
        let descriptor = unsafe { File::from_raw_fd(3) };
        let parent = identity(u32::try_from(unsafe { libc::getppid() }).expect("parent PID"));
        let lease = Lease::acquire(
            &profile,
            Some(descriptor),
            Runtime::Electron,
            A,
            parent,
            None,
        )
        .expect("acquire on inherited description");
        drop(lease);
        event("helper_closed");
        return;
    }
    let lease = match mode.as_str() {
        "own" => acquire(&profile, A, None),
        "recover" => acquire(&profile, B, Some(A)),
        _ => panic!("unknown test mode"),
    }
    .expect("published ownership state");
    event("owned");
    await_command("clean");
    lease.finish().expect("published clean state");
    event("clean");
    await_command("exit");
}

#[test]
fn duplicated_electron_lock_survives_helper_exit_and_journal_replacement() {
    let _serial = serial_fixture_case();
    let (root, profile) = fixture();
    let descriptor = OpenOptions::new()
        .read(true)
        .write(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(profile.lock_path())
        .expect("parent opens fixed lease inode");
    let original_inode = descriptor.metadata().unwrap().ino();
    let mut helper = Actor::start(&root, "inherited", Some(&descriptor));
    helper.send("publish");
    helper.expect("helper_closed");
    assert!(helper.child.wait().expect("reap helper").success());

    let owned = fs::read(journal(&profile)).unwrap();
    expect_category(acquire(&profile, B, None), "busy");
    assert_eq!(fs::read(journal(&profile)).unwrap(), owned);
    let independent = OpenOptions::new()
        .read(true)
        .write(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(profile.lock_path())
        .expect("independent open of the same inode");
    assert!(
        Lease::finish_electron(&profile, independent, A, identity(std::process::id()),).is_err()
    );
    assert_eq!(fs::read(journal(&profile)).unwrap(), owned);
    Lease::finish_electron(
        &profile,
        descriptor.try_clone().expect("duplicate for clean publish"),
        A,
        identity(std::process::id()),
    )
    .expect("persist clean state after draining Electron");

    assert_eq!(
        fs::metadata(profile.lock_path()).unwrap().ino(),
        original_inode
    );
    expect_category(acquire(&profile, B, None), "busy");
    drop(descriptor);
    acquire(&profile, B, None).unwrap().finish().unwrap();
}

#[test]
fn killed_before_owned_publish_never_leaves_a_phantom_owner() {
    let _serial = serial_fixture_case();
    let (root, profile) = fixture();
    let initial = fs::read(journal(&profile)).unwrap();
    let mut actor = Actor::start(&root, "own", None);
    actor.kill();
    assert_eq!(fs::read(journal(&profile)).unwrap(), initial);
    acquire(&profile, B, None).unwrap().finish().unwrap();
}

#[test]
fn dirty_owner_requires_exact_recovery_and_each_crash_rechecks_the_generation() {
    let _serial = serial_fixture_case();
    let (root, profile) = fixture();
    let mut owner = Actor::start(&root, "own", None);
    owner.send("publish");
    owner.expect("owned");
    owner.kill();

    let held = fs::read(journal(&profile)).unwrap();
    expect_category(acquire(&profile, C, None), "recovery_required");
    assert!(acquire(&profile, C, Some(B)).is_err());
    assert_eq!(fs::read(journal(&profile)).unwrap(), held);

    let mut interrupted_recovery = Actor::start(&root, "recover", None);
    interrupted_recovery.kill();
    assert_eq!(fs::read(journal(&profile)).unwrap(), held);

    let mut recovery = Actor::start(&root, "recover", None);
    recovery.send("publish");
    recovery.expect("owned");
    let state: Value = serde_json::from_slice(&fs::read(journal(&profile)).unwrap()).unwrap();
    assert_eq!(state["state"]["generation"], B);
    assert_eq!(state["recovery"]["previousGeneration"], A);
    expect_category(acquire(&profile, C, Some(B)), "busy");
    recovery.kill();
    expect_category(acquire(&profile, C, None), "recovery_required");
    assert!(acquire(&profile, C, Some(A)).is_err());
    acquire(&profile, C, Some(B)).unwrap().finish().unwrap();
}

#[test]
fn clean_publication_does_not_require_recovery_even_if_the_actor_dies_afterward() {
    let _serial = serial_fixture_case();
    let (root, profile) = fixture();
    let mut actor = Actor::start(&root, "own", None);
    actor.send("publish");
    actor.expect("owned");
    expect_category(acquire(&profile, B, None), "busy");
    actor.send("clean");
    actor.expect("clean");
    actor.kill();
    acquire(&profile, B, None).unwrap().finish().unwrap();
}

#[test]
fn a_released_descriptor_does_not_make_the_recorded_live_owner_recoverable() {
    let _serial = serial_fixture_case();
    let (_root, profile) = fixture();
    let owner = acquire(&profile, A, None).expect("initial owner");
    let held = fs::read(journal(&profile)).unwrap();
    drop(owner);

    expect_category(acquire(&profile, B, None), "recovery_required");
    expect_category(acquire(&profile, B, Some(A)), "recovery_blocked");
    assert_eq!(fs::read(journal(&profile)).unwrap(), held);
}

#[test]
fn registered_worker_must_exit_before_a_clean_release_can_be_published() {
    let _serial = serial_fixture_case();
    let (root, profile) = fixture();
    let mut worker = Actor::start(&root, "own", None);
    let mut owner = acquire(&profile, A, None).expect("initial owner");
    let worker_identity = identity(worker.child.id());
    owner
        .register_worker(worker_identity.clone())
        .expect("persist actual worker identity");
    let owned = fs::read(journal(&profile)).unwrap();
    let state: Value = serde_json::from_slice(&owned).unwrap();
    assert_eq!(state["state"]["worker"]["pid"], worker_identity.pid);
    assert_eq!(state["state"]["worker"]["start"], worker_identity.start);
    assert!(owner.register_worker(worker_identity).is_err());
    assert_eq!(owner.finish().unwrap_err().category(), "recovery_blocked");
    assert_eq!(fs::read(journal(&profile)).unwrap(), owned);
    expect_category(acquire(&profile, B, None), "recovery_required");
    worker.kill();
}

#[test]
fn owner_death_does_not_authorize_recovery_while_a_recorded_worker_survives() {
    let _serial = serial_fixture_case();
    let (root, profile) = fixture();
    let mut owner = Actor::start(&root, "own", None);
    owner.send("publish");
    owner.expect("owned");
    let mut worker = Actor::start(&root, "own", None);
    let worker_identity = identity(worker.child.id());
    owner.kill();

    let path = journal(&profile);
    let mut state: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    state["state"]["worker"] = serde_json::json!({
        "pid": worker_identity.pid,
        "start": worker_identity.start,
    });
    fs::write(&path, serde_json::to_vec(&state).unwrap()).unwrap();
    let stale = fs::read(&path).unwrap();
    expect_category(acquire(&profile, B, Some(A)), "recovery_blocked");
    assert_eq!(fs::read(&path).unwrap(), stale);

    // Model reuse without depending on the OS wrapping its PID counter.
    state["state"]["worker"]["start"] = serde_json::json!("macos:1:1");
    fs::write(path, serde_json::to_vec(&state).unwrap()).unwrap();
    acquire(&profile, B, Some(A)).unwrap().finish().unwrap();
    assert!(worker.child.try_wait().unwrap().is_none());
    worker.kill();
}

#[test]
fn torn_pending_publication_leaves_the_previous_generation_authoritative() {
    let _serial = serial_fixture_case();
    let (root, profile) = fixture();
    let mut owner = Actor::start(&root, "own", None);
    owner.send("publish");
    owner.expect("owned");
    owner.kill();

    let path = journal(&profile);
    let previous = fs::read(&path).unwrap();
    let pending = path.with_file_name(".ownership-journal.pending");
    write_private(&pending, b"{\"state\":");
    expect_category(acquire(&profile, B, None), "recovery_required");
    assert_eq!(fs::read(&path).unwrap(), previous);
    acquire(&profile, B, Some(A)).unwrap().finish().unwrap();
    assert!(!pending.exists());
    let state: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(state["state"]["kind"], "clean");
    assert_eq!(state["recovery"]["previousGeneration"], A);
}

#[test]
fn missing_or_corrupt_authoritative_journal_never_falls_back_to_fresh() {
    let _serial = serial_fixture_case();
    for invalid in [b"".as_slice(), b"{", &[b'x'; 8192]] {
        let (_root, profile) = fixture();
        let path = journal(&profile);
        fs::write(&path, invalid).unwrap();
        assert!(acquire(&profile, A, None).is_err());
        assert!(acquire(&profile, B, Some(A)).is_err());
        assert_eq!(fs::read(path).unwrap(), invalid);
    }
    let (_root, profile) = fixture();
    let path = journal(&profile);
    fs::remove_file(&path).unwrap();
    assert!(acquire(&profile, A, None).is_err());
    assert!(!path.exists());
}

#[test]
fn lock_replacement_and_linked_sqlite_leaves_fail_closed() {
    let _serial = serial_fixture_case();
    let (_root, profile) = fixture();
    let lock = profile.lock_path();
    fs::rename(&lock, lock.with_file_name("old-lock")).unwrap();
    write_private(&lock, b"");
    assert!(acquire(&profile, A, None).is_err());

    for name in ["app.db", "app.db-wal", "app.db-shm"] {
        let (root, profile) = fixture();
        let sentinel = root.path().join("external-sentinel");
        write_private(&sentinel, b"outside profile");
        let leaf = profile.db_path().with_file_name(name);
        symlink(&sentinel, &leaf).unwrap();
        assert!(profile.validate_db().is_err());
        fs::remove_file(&leaf).unwrap();
        fs::hard_link(&sentinel, &leaf).unwrap();
        assert!(profile.validate_db().is_err());
        assert_eq!(fs::read(sentinel).unwrap(), b"outside profile");
    }
}

#[test]
fn pinned_profile_rejects_replaced_directory_even_with_matching_private_mode() {
    let _serial = serial_fixture_case();
    let (root, profile) = fixture();
    let original = root.path().join(FIXTURE).join("profile");
    fs::rename(&original, root.path().join(FIXTURE).join("replaced")).unwrap();
    fs::create_dir(&original).unwrap();
    fs::set_permissions(&original, fs::Permissions::from_mode(0o700)).unwrap();
    assert!(profile.validate_db().is_err());
    assert!(acquire(&profile, A, None).is_err());
}
