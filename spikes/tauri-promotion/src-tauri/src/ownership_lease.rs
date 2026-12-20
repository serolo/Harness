use std::{
    cell::Cell,
    ffi::{CStr, CString},
    fs::{self, File, Metadata, OpenOptions},
    io::{self, Read, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::fs::{MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

use crate::ownership::process_start_identity;

const ROOT_PREFIX: &str = "harness-tauri-ownership-";
const PROFILE_NAME: &CStr = c"profile";
const LOCK_NAME: &CStr = c".ownership-lock";
const JOURNAL_NAME: &CStr = c".ownership-journal.json";
const PENDING_NAME: &CStr = c".ownership-journal.pending";
const DB_NAME: &CStr = c"app.db";
const DB_FILES: [&CStr; 3] = [DB_NAME, c"app.db-wal", c"app.db-shm"];
const JOURNAL_VERSION: u8 = 1;
const MAX_JOURNAL_BYTES: u64 = 2048;

#[derive(Debug)]
pub enum LeaseError {
    Busy,
    RecoveryRequired,
    RecoveryBlocked,
    InvalidGeneration,
    InvalidState,
    InvalidFixture,
    Io(io::Error),
}

impl LeaseError {
    pub fn category(&self) -> &'static str {
        match self {
            Self::Busy => "busy",
            Self::RecoveryRequired => "recovery_required",
            Self::RecoveryBlocked => "recovery_blocked",
            Self::InvalidGeneration => "invalid_generation",
            Self::InvalidState => "invalid_state",
            Self::InvalidFixture => "invalid_fixture",
            Self::Io(_) => "ownership_io",
        }
    }
}

impl std::fmt::Display for LeaseError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.category())
    }
}

impl std::error::Error for LeaseError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(error) => Some(error),
            _ => None,
        }
    }
}

impl From<io::Error> for LeaseError {
    fn from(value: io::Error) -> Self {
        Self::Io(value)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Runtime {
    Electron,
    Tauri,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ProcessIdentity {
    pub pid: u32,
    pub start: String,
}

impl ProcessIdentity {
    pub fn capture(pid: u32) -> Result<Self, LeaseError> {
        let identity = process_start_identity(pid)
            .map_err(|_| LeaseError::RecoveryBlocked)?
            .ok_or(LeaseError::RecoveryBlocked)?;
        let value = Self {
            pid,
            start: identity,
        };
        value.validate()?;
        Ok(value)
    }

    fn validate(&self) -> Result<(), LeaseError> {
        let mut parts = self.start.split(':');
        let valid_start = match parts.next() {
            Some("macos") if cfg!(target_os = "macos") => {
                parts.next().and_then(parse_identity_number).is_some()
                    && parts
                        .next()
                        .and_then(parse_identity_number)
                        .is_some_and(|microseconds| microseconds < 1_000_000)
            }
            Some("linux") if cfg!(target_os = "linux") => {
                parts.next().and_then(parse_identity_number).is_some()
            }
            _ => false,
        };
        if self.pid == 0 || self.pid > i32::MAX as u32 || !valid_start || parts.next().is_some() {
            return Err(LeaseError::InvalidState);
        }
        Ok(())
    }

    fn is_retired(&self) -> Result<bool, LeaseError> {
        self.validate()?;
        retired_identity(&self.start, process_start_identity(self.pid))
    }
}

fn parse_identity_number(value: &str) -> Option<u64> {
    if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value.parse().ok()
}

fn retired_identity(
    recorded: &str,
    observed: Result<Option<String>, crate::ownership::OwnershipError>,
) -> Result<bool, LeaseError> {
    observed
        .map(|current| current.as_deref() != Some(recorded))
        .map_err(|_| LeaseError::RecoveryBlocked)
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct FileIdentity {
    device: u64,
    inode: u64,
}

impl FileIdentity {
    fn of(metadata: &Metadata) -> Self {
        Self {
            device: metadata.dev(),
            inode: metadata.ino(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum State {
    Fresh,
    Owned {
        generation: String,
        runtime: Runtime,
        owner: ProcessIdentity,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        worker: Option<ProcessIdentity>,
    },
    Clean {
        generation: String,
    },
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RecoveryAudit {
    previous_generation: String,
    runtime: Runtime,
    owner: ProcessIdentity,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    worker: Option<ProcessIdentity>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    version: u8,
    lock: FileIdentity,
    state: State,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    recovery: Option<RecoveryAudit>,
}

impl Journal {
    fn validate(&self, expected_lock: FileIdentity) -> Result<(), LeaseError> {
        if self.version != JOURNAL_VERSION || self.lock != expected_lock {
            return Err(LeaseError::InvalidState);
        }
        match &self.state {
            State::Fresh if self.recovery.is_some() => return Err(LeaseError::InvalidState),
            State::Fresh => {}
            State::Clean { generation } => validate_journal_generation(generation)?,
            State::Owned {
                generation,
                runtime,
                owner,
                worker,
            } => {
                validate_journal_generation(generation)?;
                validate_process_roster(*runtime, owner, worker.as_ref())?;
            }
        }
        if let Some(audit) = &self.recovery {
            validate_journal_generation(&audit.previous_generation)?;
            validate_process_roster(audit.runtime, &audit.owner, audit.worker.as_ref())?;
            if matches!(
                &self.state,
                State::Owned { generation, .. } | State::Clean { generation }
                    if *generation == audit.previous_generation
            ) {
                return Err(LeaseError::InvalidState);
            }
        }
        Ok(())
    }
}

fn validate_process_roster(
    runtime: Runtime,
    owner: &ProcessIdentity,
    worker: Option<&ProcessIdentity>,
) -> Result<(), LeaseError> {
    owner.validate()?;
    if let Some(worker) = worker {
        if runtime != Runtime::Tauri || worker.pid == owner.pid {
            return Err(LeaseError::InvalidState);
        }
        worker.validate()?;
    }
    Ok(())
}

fn validate_generation(generation: &str) -> Result<(), LeaseError> {
    if generation.len() != 32 || !generation.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(LeaseError::InvalidGeneration);
    }
    Ok(())
}

fn validate_journal_generation(generation: &str) -> Result<(), LeaseError> {
    validate_generation(generation).map_err(|_| LeaseError::InvalidState)
}

pub fn native_temp_root() -> io::Result<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        let mut bytes = [0_u8; 4096];
        let length = unsafe {
            libc::confstr(
                libc::_CS_DARWIN_USER_TEMP_DIR,
                bytes.as_mut_ptr().cast(),
                bytes.len(),
            )
        };
        if length == 0 || length > bytes.len() {
            return Err(io::Error::other("native temporary directory unavailable"));
        }
        let path = CStr::from_bytes_with_nul(&bytes[..length]).map_err(io::Error::other)?;
        use std::os::unix::ffi::OsStrExt;
        fs::canonicalize(std::ffi::OsStr::from_bytes(path.to_bytes()))
    }
    #[cfg(not(target_os = "macos"))]
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "native macOS proof required",
    ))
}

pub struct Profile {
    root: PathBuf,
    fixture: CString,
    path: PathBuf,
    directory: File,
    directories: [FileIdentity; 3],
    database: Cell<Option<FileIdentity>>,
}

impl Profile {
    pub fn open(root: &Path, fixture: &str) -> Result<Self, LeaseError> {
        let temp = native_temp_root()?;
        let valid_root = root
            .file_name()
            .and_then(|value| value.to_str())
            .is_some_and(|name| {
                root.as_os_str() == temp.join(name).as_os_str()
                    && name.strip_prefix(ROOT_PREFIX).is_some_and(|suffix| {
                        suffix.len() == 6 && suffix.bytes().all(|byte| byte.is_ascii_alphanumeric())
                    })
            });
        let valid_case = fixture.strip_prefix("case-").is_some_and(|suffix| {
            !suffix.is_empty()
                && suffix.len() <= 4
                && suffix.bytes().all(|byte| byte.is_ascii_digit())
        });
        if !valid_root || !valid_case {
            return Err(LeaseError::InvalidFixture);
        }
        let fixture_name = CString::new(fixture).map_err(|_| LeaseError::InvalidFixture)?;
        let (directory, directories) = open_profile_directories(root, &fixture_name)?;
        Ok(Self {
            root: root.to_owned(),
            fixture: fixture_name,
            path: root.join(fixture).join("profile"),
            directory,
            directories,
            database: Cell::new(None),
        })
    }

    pub fn initialize(&self) -> Result<(), LeaseError> {
        self.validate_db()?;
        if fs::read_dir(&self.path)?.next().transpose()?.is_some() {
            return Err(LeaseError::InvalidState);
        }
        let file = open_at(
            &self.directory,
            LOCK_NAME,
            libc::O_RDWR | libc::O_CREAT | libc::O_EXCL,
        )?;
        let lock = self.verify_lock(&file)?;
        lock_exclusive(&file)?;
        self.publish(
            &file,
            &Journal {
                version: JOURNAL_VERSION,
                lock,
                state: State::Fresh,
                recovery: None,
            },
        )
    }

    pub fn db_path(&self) -> PathBuf {
        self.path.join("app.db")
    }

    pub fn lock_path(&self) -> PathBuf {
        self.path.join(".ownership-lock")
    }

    pub fn validate_db(&self) -> Result<(), LeaseError> {
        self.verify_directories()?;
        for entry in fs::read_dir(&self.path)? {
            let entry = entry?;
            if !matches!(
                entry.file_name().to_str(),
                Some(
                    "app.db"
                        | "app.db-wal"
                        | "app.db-shm"
                        | ".ownership-lock"
                        | ".ownership-journal.json"
                        | ".ownership-journal.pending"
                )
            ) {
                return Err(LeaseError::InvalidFixture);
            }
        }
        for name in [LOCK_NAME, JOURNAL_NAME, PENDING_NAME] {
            checked_file_at(&self.directory, name)?;
        }
        let mut database = None;
        for name in DB_FILES {
            let metadata = checked_file_at(&self.directory, name)?;
            if name == DB_NAME {
                database = metadata.map(|metadata| metadata.identity);
            } else if metadata.is_some() && database.is_none() {
                return Err(LeaseError::InvalidFixture);
            }
        }
        if self
            .database
            .get()
            .is_some_and(|expected| Some(expected) != database)
        {
            return Err(LeaseError::InvalidFixture);
        }
        self.database.set(database);
        self.verify_directories()
    }

    fn verify_directories(&self) -> Result<(), LeaseError> {
        let (_, actual) = open_profile_directories(&self.root, &self.fixture)?;
        if actual != self.directories {
            return Err(LeaseError::InvalidFixture);
        }
        Ok(())
    }

    fn verify_lock(&self, file: &File) -> Result<FileIdentity, LeaseError> {
        self.verify_directories()?;
        let lock = checked_file_at(&self.directory, LOCK_NAME)?.ok_or(LeaseError::InvalidState)?;
        let descriptor = file.metadata()?;
        if lock.identity != FileIdentity::of(&descriptor) || lock.length != 0 {
            return Err(LeaseError::InvalidState);
        }
        Ok(lock.identity)
    }

    fn read_journal(&self, lock: FileIdentity) -> Result<Journal, LeaseError> {
        let expected =
            checked_file_at(&self.directory, JOURNAL_NAME)?.ok_or(LeaseError::InvalidState)?;
        if expected.length == 0 || expected.length > MAX_JOURNAL_BYTES {
            return Err(LeaseError::InvalidState);
        }
        let file = open_at(
            &self.directory,
            JOURNAL_NAME,
            libc::O_RDONLY | libc::O_NONBLOCK,
        )?;
        if FileIdentity::of(&file.metadata()?) != expected.identity {
            return Err(LeaseError::InvalidState);
        }
        let mut bytes = Vec::new();
        file.take(MAX_JOURNAL_BYTES + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 != expected.length {
            return Err(LeaseError::InvalidState);
        }
        let journal: Journal =
            serde_json::from_slice(&bytes).map_err(|_| LeaseError::InvalidState)?;
        journal.validate(lock)?;
        Ok(journal)
    }

    fn open_lock(&self) -> Result<File, LeaseError> {
        open_at(&self.directory, LOCK_NAME, libc::O_RDWR | libc::O_NONBLOCK).map_err(|error| {
            if error.kind() == io::ErrorKind::NotFound {
                LeaseError::InvalidState
            } else {
                error.into()
            }
        })
    }

    fn publish(&self, lock: &File, journal: &Journal) -> Result<(), LeaseError> {
        journal.validate(self.verify_lock(lock)?)?;
        let bytes = serde_json::to_vec(journal).map_err(|_| LeaseError::InvalidState)?;
        if bytes.len() as u64 > MAX_JOURNAL_BYTES {
            return Err(LeaseError::InvalidState);
        }
        let directory = self.directory.as_raw_fd();
        // A crash before rename can leave an unpublished file. Only the lease holder may
        // discard it, after the previous committed journal has been read and validated.
        if checked_file_at(&self.directory, PENDING_NAME)?.is_some()
            && unsafe { libc::unlinkat(directory, PENDING_NAME.as_ptr(), 0) } != 0
        {
            return Err(io::Error::last_os_error().into());
        }
        let mut pending = open_at(
            &self.directory,
            PENDING_NAME,
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL,
        )?;
        pending.write_all(&bytes)?;
        pending.sync_all()?;
        self.verify_lock(lock)?;
        let expected = FileIdentity::of(&pending.metadata()?);
        if !checked_file_at(&self.directory, PENDING_NAME)?
            .is_some_and(|metadata| metadata.identity == expected)
        {
            return Err(LeaseError::InvalidState);
        }
        if unsafe {
            libc::renameat(
                directory,
                PENDING_NAME.as_ptr(),
                directory,
                JOURNAL_NAME.as_ptr(),
            )
        } != 0
        {
            return Err(io::Error::last_os_error().into());
        }
        self.directory.sync_all()?;
        Ok(())
    }
}

fn open_profile_directories(
    root: &Path,
    fixture: &CStr,
) -> Result<(File, [FileIdentity; 3]), LeaseError> {
    let root_file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_DIRECTORY | libc::O_CLOEXEC)
        .open(root)
        .map_err(|_| LeaseError::InvalidFixture)?;
    let root_id = validate_directory(&root_file)?;
    let fixture_file = open_at(&root_file, fixture, libc::O_RDONLY | libc::O_DIRECTORY)
        .map_err(|_| LeaseError::InvalidFixture)?;
    let fixture_id = validate_directory(&fixture_file)?;
    let directory = open_at(
        &fixture_file,
        PROFILE_NAME,
        libc::O_RDONLY | libc::O_DIRECTORY,
    )
    .map_err(|_| LeaseError::InvalidFixture)?;
    let profile_id = validate_directory(&directory)?;
    Ok((directory, [root_id, fixture_id, profile_id]))
}

fn validate_directory(file: &File) -> Result<FileIdentity, LeaseError> {
    let metadata = file.metadata()?;
    if !metadata.is_dir()
        || metadata.uid() != unsafe { libc::geteuid() }
        || metadata.mode() & 0o7777 != 0o700
    {
        return Err(LeaseError::InvalidFixture);
    }
    Ok(FileIdentity::of(&metadata))
}

struct FileStat {
    identity: FileIdentity,
    length: u64,
}

fn checked_file_at(directory: &File, name: &CStr) -> Result<Option<FileStat>, LeaseError> {
    let mut metadata = std::mem::MaybeUninit::<libc::stat>::uninit();
    if unsafe {
        libc::fstatat(
            directory.as_raw_fd(),
            name.as_ptr(),
            metadata.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    } != 0
    {
        let error = io::Error::last_os_error();
        if error.kind() == io::ErrorKind::NotFound {
            return Ok(None);
        }
        return Err(error.into());
    }
    let metadata = unsafe { metadata.assume_init() };
    if metadata.st_mode & libc::S_IFMT != libc::S_IFREG
        || metadata.st_mode & 0o7777 != 0o600
        || metadata.st_uid != unsafe { libc::geteuid() }
        || metadata.st_nlink != 1
        || metadata.st_size < 0
    {
        return Err(LeaseError::InvalidFixture);
    }
    Ok(Some(FileStat {
        identity: FileIdentity {
            device: metadata.st_dev as u64,
            inode: metadata.st_ino,
        },
        length: metadata.st_size as u64,
    }))
}

fn open_at(directory: &File, name: &CStr, flags: i32) -> io::Result<File> {
    let descriptor = unsafe {
        libc::openat(
            directory.as_raw_fd(),
            name.as_ptr(),
            flags | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o600 as libc::c_int,
        )
    };
    if descriptor < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_fd(descriptor) })
}

fn lock_exclusive(file: &File) -> Result<(), LeaseError> {
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
        return Ok(());
    }
    let error = io::Error::last_os_error();
    if error.kind() == io::ErrorKind::WouldBlock {
        return Err(LeaseError::Busy);
    }
    Err(error.into())
}

/// Retains the open file description until drop. The Electron helper closes its duplicate
/// without issuing LOCK_UN, so its parent's still-open descriptor keeps the OS lock.
pub struct Lease<'profile> {
    profile: &'profile Profile,
    file: File,
    journal: Journal,
}

impl<'profile> Lease<'profile> {
    pub fn acquire(
        profile: &'profile Profile,
        inherited: Option<File>,
        runtime: Runtime,
        generation: &str,
        owner: ProcessIdentity,
        recover: Option<&str>,
    ) -> Result<Self, LeaseError> {
        validate_generation(generation)?;
        if let Some(expected) = recover {
            validate_generation(expected)?;
            if expected == generation {
                return Err(LeaseError::InvalidGeneration);
            }
        }
        if owner.is_retired()? {
            return Err(LeaseError::InvalidState);
        }
        if runtime == Runtime::Tauri && inherited.is_some() {
            return Err(LeaseError::InvalidState);
        }
        let file = match inherited {
            Some(file) => file,
            None => profile.open_lock()?,
        };
        profile.verify_lock(&file)?;
        lock_exclusive(&file)?;
        let lock = profile.verify_lock(&file)?;
        let mut journal = profile.read_journal(lock)?;
        if journal
            .recovery
            .as_ref()
            .is_some_and(|audit| audit.previous_generation == generation)
        {
            return Err(LeaseError::InvalidGeneration);
        }
        match (&journal.state, recover) {
            (State::Owned { .. }, None) => return Err(LeaseError::RecoveryRequired),
            (
                State::Owned {
                    generation: previous,
                    runtime,
                    owner,
                    worker,
                },
                Some(expected),
            ) => {
                if previous != expected {
                    return Err(LeaseError::InvalidGeneration);
                }
                if !owner.is_retired()?
                    || worker
                        .as_ref()
                        .map(ProcessIdentity::is_retired)
                        .transpose()?
                        == Some(false)
                {
                    return Err(LeaseError::RecoveryBlocked);
                }
                // Publish the audit and successor together. A crash cannot expose an
                // intermediate recovered-but-unclaimed generation to ordinary attempts.
                journal.recovery = Some(RecoveryAudit {
                    previous_generation: previous.clone(),
                    runtime: *runtime,
                    owner: owner.clone(),
                    worker: worker.clone(),
                });
            }
            (State::Clean { generation: last }, None) if last == generation => {
                return Err(LeaseError::InvalidGeneration);
            }
            (State::Clean { .. } | State::Fresh, Some(_)) => {
                return Err(LeaseError::InvalidGeneration);
            }
            (State::Clean { .. } | State::Fresh, None) => {}
        }
        profile.validate_db()?;
        journal.state = State::Owned {
            generation: generation.to_owned(),
            runtime,
            owner,
            worker: None,
        };
        profile.publish(&file, &journal)?;
        Ok(Self {
            profile,
            file,
            journal,
        })
    }

    pub fn register_worker(&mut self, worker: ProcessIdentity) -> Result<(), LeaseError> {
        self.validate_db()?;
        let State::Owned {
            runtime: Runtime::Tauri,
            owner,
            worker: registered,
            ..
        } = &mut self.journal.state
        else {
            return Err(LeaseError::InvalidState);
        };
        if registered.is_some() || worker.pid == owner.pid || worker.is_retired()? {
            return Err(LeaseError::InvalidState);
        }
        *registered = Some(worker);
        self.profile.publish(&self.file, &self.journal)
    }

    pub fn validate_db(&self) -> Result<(), LeaseError> {
        let lock = self.profile.verify_lock(&self.file)?;
        self.profile.validate_db()?;
        if self.profile.read_journal(lock)? != self.journal {
            return Err(LeaseError::InvalidState);
        }
        Ok(())
    }

    pub fn finish(mut self) -> Result<(), LeaseError> {
        self.validate_db()?;
        let State::Owned {
            generation, worker, ..
        } = &self.journal.state
        else {
            return Err(LeaseError::InvalidState);
        };
        if worker
            .as_ref()
            .map(ProcessIdentity::is_retired)
            .transpose()?
            == Some(false)
        {
            return Err(LeaseError::RecoveryBlocked);
        }
        self.journal.state = State::Clean {
            generation: generation.clone(),
        };
        self.profile.publish(&self.file, &self.journal)
    }

    pub fn finish_electron(
        profile: &'profile Profile,
        inherited: File,
        generation: &str,
        owner: ProcessIdentity,
    ) -> Result<(), LeaseError> {
        validate_generation(generation)?;
        if owner.is_retired()? {
            return Err(LeaseError::InvalidState);
        }
        let lock = profile.verify_lock(&inherited)?;
        // Prove a lease already exists on a separate open file description before accepting
        // the parent's inherited descriptor for the clean operation.
        let independent = profile.open_lock()?;
        if profile.verify_lock(&independent)? != lock {
            return Err(LeaseError::InvalidState);
        }
        match lock_exclusive(&independent) {
            Err(LeaseError::Busy) => {}
            Err(error) => return Err(error),
            Ok(()) => return Err(LeaseError::InvalidState),
        }
        lock_exclusive(&inherited)?;
        let lock = profile.verify_lock(&inherited)?;
        let journal = profile.read_journal(lock)?;
        if !matches!(
            &journal.state,
            State::Owned {
                generation: current,
                runtime: Runtime::Electron,
                owner: recorded,
                worker: None,
            } if current == generation && recorded == &owner
        ) {
            return Err(LeaseError::InvalidState);
        }
        Self {
            profile,
            file: inherited,
            journal,
        }
        .finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ownership::OwnershipError;

    #[test]
    fn recovery_distinguishes_matching_reused_absent_and_unknown_identity() {
        let original = "macos:123:456";
        assert!(!retired_identity(original, Ok(Some(original.to_owned()))).unwrap());
        assert!(retired_identity(original, Ok(Some("macos:123:457".to_owned()))).unwrap());
        assert!(retired_identity(original, Ok(None)).unwrap());
        let unavailable = OwnershipError::Io(io::ErrorKind::PermissionDenied.into());
        assert!(matches!(
            retired_identity(original, Err(unavailable)),
            Err(LeaseError::RecoveryBlocked)
        ));
    }
}
