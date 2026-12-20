use std::{
    ffi::CStr,
    fs::{self, File, Metadata, OpenOptions},
    io::{self, Read, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::fs::{MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
    sync::atomic::{compiler_fence, Ordering},
};

use serde::{Deserialize, Serialize};

const LOCK: &CStr = c"credential.lock";
const MARKER: &CStr = c"credential-state.json";
const PENDING: &CStr = c".credential-state.pending";
const VERSION: u8 = 1;
const MAX_MARKER_BYTES: u64 = 1024;
const MAX_SECRET_BYTES: usize = 4096;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CredentialError {
    Ineligible,
    InvalidFixture,
    Busy,
    InvalidState,
    InvalidCredential,
    Unavailable,
    Conflict,
    Io,
    Interrupted,
}

impl CredentialError {
    pub fn category(self) -> &'static str {
        match self {
            Self::Ineligible => "ineligible",
            Self::InvalidFixture => "invalid_fixture",
            Self::Busy => "busy",
            Self::InvalidState => "invalid_state",
            Self::InvalidCredential => "invalid_credential",
            Self::Unavailable => "unavailable",
            Self::Conflict => "conflict",
            Self::Io => "io",
            Self::Interrupted => "interrupted",
        }
    }
}

impl From<io::Error> for CredentialError {
    fn from(_: io::Error) -> Self {
        Self::Io
    }
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ItemRef {
    pub account: String,
    pub owner: String,
}

impl ItemRef {
    pub fn is_valid(&self) -> bool {
        valid_identifier(&self.account) && valid_identifier(&self.owner)
    }
}

fn valid_identifier(value: &str) -> bool {
    value.len() == 32
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || matches!(byte, b'a'..=b'f'))
}

pub struct Secret(Vec<u8>);

impl Secret {
    pub fn new(bytes: Vec<u8>) -> Self {
        Self(bytes)
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }
}

impl Drop for Secret {
    fn drop(&mut self) {
        // Volatile writes clear the owned bytes even when no later read can be observed.
        for byte in &mut self.0 {
            unsafe { std::ptr::write_volatile(byte, 0) };
        }
        compiler_fence(Ordering::SeqCst);
    }
}

pub trait Vault {
    /// Return `None` only for confirmed absence. A mismatched owner is a conflict.
    fn lookup(&mut self, item: &ItemRef) -> Result<Option<Secret>, CredentialError>;

    /// Add exclusively. A conflict means the add definitely did not write.
    fn insert(&mut self, item: &ItemRef, secret: &[u8]) -> Result<(), CredentialError>;

    /// Delete only the exact owned item. Revalidate ownership at the deletion boundary.
    fn delete(&mut self, item: &ItemRef) -> Result<(), CredentialError>;
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    ReauthenticationRequired,
    Connected,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Checkpoint {
    WriteIntent,
    ItemWritten,
    ConnectedPublished,
    RollbackIntent,
    ItemDeleted,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum State {
    ReauthenticationRequired {},
    WritePending { item: ItemRef },
    Connected { item: ItemRef },
    RollbackPending { item: ItemRef },
}

#[derive(Clone, Copy, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Identity {
    device: u64,
    inode: u64,
}

impl Identity {
    fn of(metadata: &Metadata) -> Self {
        Self {
            device: metadata.dev(),
            inode: metadata.ino(),
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Marker {
    version: u8,
    generation: String,
    lock: Identity,
    last_attempt: u32,
    state: State,
}

#[derive(Eq, PartialEq)]
struct Snapshot {
    identity: Identity,
    last_attempt: u32,
    state: State,
}

struct FileStat {
    identity: Identity,
    length: u64,
}

/// Native callers first validate the runner-owned root and its private session.
/// The journal pins the supplied directory and never inherits the database lease.
pub struct CredentialJournal {
    path: PathBuf,
    directory: File,
    lock: File,
    generation: String,
    snapshot: Option<Snapshot>,
}

impl CredentialJournal {
    pub fn initialize(path: &Path, generation: &str) -> Result<Self, CredentialError> {
        let mut journal = Self::acquire(path, generation, true)?;
        journal.publish(State::ReauthenticationRequired {})?;
        Ok(journal)
    }

    pub fn open(path: &Path, generation: &str) -> Result<Self, CredentialError> {
        Self::acquire(path, generation, false)
    }

    fn acquire(path: &Path, generation: &str, initialize: bool) -> Result<Self, CredentialError> {
        if !valid_identifier(generation) {
            return Err(CredentialError::InvalidState);
        }
        let directory = open_directory(path)?;
        let flags = if initialize {
            if named_file(&directory, MARKER)?.is_some()
                || named_file(&directory, PENDING)?.is_some()
            {
                return Err(CredentialError::InvalidState);
            }
            libc::O_CREAT | libc::O_EXCL
        } else {
            named_file(&directory, LOCK)?.ok_or(CredentialError::InvalidState)?;
            0
        };
        let lock = open_at(&directory, LOCK, libc::O_RDWR | flags).map_err(|error| match error
            .kind()
        {
            io::ErrorKind::AlreadyExists | io::ErrorKind::NotFound => CredentialError::InvalidState,
            _ => error.into(),
        })?;
        if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            let error = io::Error::last_os_error();
            return Err(match error.kind() {
                io::ErrorKind::WouldBlock => CredentialError::Busy,
                _ => error.into(),
            });
        }
        let mut journal = Self {
            path: path.to_owned(),
            directory,
            lock,
            generation: generation.to_owned(),
            snapshot: None,
        };
        let lock_id = journal.check_lock()?;
        if !initialize {
            journal.snapshot = Some(journal.read_marker(lock_id)?);
        }
        Ok(journal)
    }

    pub fn reconcile(&mut self, vault: &mut impl Vault) -> Result<Status, CredentialError> {
        match self.current()?.state.clone() {
            State::ReauthenticationRequired {} => Ok(Status::ReauthenticationRequired),
            State::Connected { item } => {
                let value = vault.lookup(&item)?.ok_or(CredentialError::Unavailable)?;
                validate_secret(value.as_bytes())?;
                self.current()?;
                Ok(Status::Connected)
            }
            State::WritePending { item } | State::RollbackPending { item } => {
                self.remove_owned(vault, &item)?;
                self.publish(State::ReauthenticationRequired {})?;
                Ok(Status::ReauthenticationRequired)
            }
        }
    }

    pub fn check_attempt(&self, attempt: u32) -> Result<(), CredentialError> {
        let current = self.current()?;
        if !matches!(current.state, State::ReauthenticationRequired {}) {
            return Err(CredentialError::InvalidState);
        }
        if current.last_attempt.checked_add(1) != Some(attempt) {
            return Err(CredentialError::InvalidCredential);
        }
        Ok(())
    }

    /// The native entry point owns explicit, one-use authorization of the callback.
    pub fn connect(
        &mut self,
        vault: &mut impl Vault,
        attempt: u32,
        item: &ItemRef,
        secret: &[u8],
        checkpoint: impl FnMut(Checkpoint) -> Result<(), CredentialError>,
    ) -> Result<(), CredentialError> {
        self.consume_attempt(attempt, item, secret)?;
        self.connect_reserved(vault, item, secret, checkpoint)
    }

    /// Opening or auditing a native store can fail before the first lookup.
    /// Consume the callback before obtaining a store handle.
    pub fn connect_with<V: Vault>(
        &mut self,
        attempt: u32,
        item: &ItemRef,
        secret: &[u8],
        open_vault: impl FnOnce() -> Result<V, CredentialError>,
        checkpoint: impl FnMut(Checkpoint) -> Result<(), CredentialError>,
    ) -> Result<(), CredentialError> {
        self.consume_attempt(attempt, item, secret)?;
        let mut vault = open_vault()?;
        self.connect_reserved(&mut vault, item, secret, checkpoint)
    }

    fn consume_attempt(
        &mut self,
        attempt: u32,
        item: &ItemRef,
        secret: &[u8],
    ) -> Result<(), CredentialError> {
        validate_secret(secret)?;
        if !item.is_valid() {
            return Err(CredentialError::InvalidCredential);
        }
        self.check_attempt(attempt)?;
        // Consume a confirmed callback before making any provider call. Keep
        // the state unconnected until absence has been verified, so this
        // attempt cannot make an existing item eligible for rollback.
        self.publish_attempt(State::ReauthenticationRequired {}, attempt)
    }

    fn connect_reserved(
        &mut self,
        vault: &mut impl Vault,
        item: &ItemRef,
        secret: &[u8],
        mut checkpoint: impl FnMut(Checkpoint) -> Result<(), CredentialError>,
    ) -> Result<(), CredentialError> {
        self.current()?;
        if vault.lookup(item)?.is_some() {
            return Err(CredentialError::Conflict);
        }
        self.publish(State::WritePending { item: item.clone() })?;
        checkpoint(Checkpoint::WriteIntent)?;
        self.current()?;
        if let Err(error) = vault.insert(item, secret) {
            // An exclusive duplicate was never ours. Preserve it even if its
            // identifiers match. Ambiguous errors leave the intent for recovery.
            if error == CredentialError::Conflict {
                self.publish(State::ReauthenticationRequired {})?;
            }
            return Err(error);
        }
        checkpoint(Checkpoint::ItemWritten)?;
        self.current()?;
        let value = vault.lookup(item)?.ok_or(CredentialError::Unavailable)?;
        if !same_bytes(value.as_bytes(), secret) {
            return Err(CredentialError::Unavailable);
        }
        self.publish(State::Connected { item: item.clone() })?;
        checkpoint(Checkpoint::ConnectedPublished)?;
        self.current()?;
        Ok(())
    }

    pub fn verify(&self, vault: &mut impl Vault, expected: &[u8]) -> Result<bool, CredentialError> {
        validate_secret(expected)?;
        let State::Connected { item } = &self.current()?.state else {
            return Err(CredentialError::InvalidState);
        };
        let value = vault.lookup(item)?.ok_or(CredentialError::Unavailable)?;
        self.current()?;
        Ok(same_bytes(value.as_bytes(), expected))
    }

    pub fn rollback(
        &mut self,
        vault: &mut impl Vault,
        mut checkpoint: impl FnMut(Checkpoint) -> Result<(), CredentialError>,
    ) -> Result<(), CredentialError> {
        let item = match self.current()?.state.clone() {
            State::ReauthenticationRequired {} => return Ok(()),
            State::Connected { item } => {
                self.publish(State::RollbackPending { item: item.clone() })?;
                checkpoint(Checkpoint::RollbackIntent)?;
                item
            }
            State::WritePending { item } | State::RollbackPending { item } => item,
        };
        self.remove_owned(vault, &item)?;
        checkpoint(Checkpoint::ItemDeleted)?;
        self.publish(State::ReauthenticationRequired {})
    }

    fn remove_owned(&self, vault: &mut impl Vault, item: &ItemRef) -> Result<(), CredentialError> {
        self.current()?;
        if vault.lookup(item)?.is_some() {
            self.current()?;
            vault.delete(item)?;
            self.current()?;
            if vault.lookup(item)?.is_some() {
                return Err(CredentialError::Unavailable);
            }
        }
        Ok(())
    }

    fn current(&self) -> Result<&Snapshot, CredentialError> {
        let expected = self
            .snapshot
            .as_ref()
            .ok_or(CredentialError::InvalidState)?;
        let lock = self.check_lock()?;
        if &self.read_marker(lock)? != expected {
            return Err(CredentialError::InvalidState);
        }
        Ok(expected)
    }

    fn check_lock(&self) -> Result<Identity, CredentialError> {
        let current_directory = open_directory(&self.path)?;
        if Identity::of(&current_directory.metadata()?) != Identity::of(&self.directory.metadata()?)
        {
            return Err(CredentialError::InvalidFixture);
        }
        let lock = named_file(&self.directory, LOCK)?.ok_or(CredentialError::InvalidState)?;
        if lock.length != 0 || lock.identity != Identity::of(&self.lock.metadata()?) {
            return Err(CredentialError::InvalidState);
        }
        if named_file(&self.directory, PENDING)?.is_some_and(|file| file.length > MAX_MARKER_BYTES)
        {
            return Err(CredentialError::InvalidState);
        }
        Ok(lock.identity)
    }

    fn read_marker(&self, lock: Identity) -> Result<Snapshot, CredentialError> {
        let stat = named_file(&self.directory, MARKER)?.ok_or(CredentialError::InvalidState)?;
        if stat.length == 0 || stat.length > MAX_MARKER_BYTES {
            return Err(CredentialError::InvalidState);
        }
        let file = open_at(&self.directory, MARKER, libc::O_RDONLY)?;
        if Identity::of(&file.metadata()?) != stat.identity {
            return Err(CredentialError::InvalidState);
        }
        let mut bytes = Vec::new();
        file.take(MAX_MARKER_BYTES + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 != stat.length {
            return Err(CredentialError::InvalidState);
        }
        let marker: Marker =
            serde_json::from_slice(&bytes).map_err(|_| CredentialError::InvalidState)?;
        if marker.version != VERSION || marker.generation != self.generation || marker.lock != lock
        {
            return Err(CredentialError::InvalidState);
        }
        match &marker.state {
            State::ReauthenticationRequired {} => {}
            State::WritePending { item }
            | State::Connected { item }
            | State::RollbackPending { item }
                if marker.last_attempt > 0 && item.is_valid() => {}
            _ => return Err(CredentialError::InvalidState),
        }
        Ok(Snapshot {
            identity: stat.identity,
            last_attempt: marker.last_attempt,
            state: marker.state,
        })
    }

    fn publish(&mut self, state: State) -> Result<(), CredentialError> {
        let last_attempt = self
            .snapshot
            .as_ref()
            .map_or(0, |snapshot| snapshot.last_attempt);
        self.publish_attempt(state, last_attempt)
    }

    fn publish_attempt(&mut self, state: State, last_attempt: u32) -> Result<(), CredentialError> {
        let lock = self.check_lock()?;
        let previous = match &self.snapshot {
            Some(expected) if &self.read_marker(lock)? == expected => Some(expected.identity),
            None if named_file(&self.directory, MARKER)?.is_none() => None,
            _ => return Err(CredentialError::InvalidState),
        };
        let marker = Marker {
            version: VERSION,
            generation: self.generation.clone(),
            lock,
            last_attempt,
            state,
        };
        let bytes = serde_json::to_vec(&marker).map_err(|_| CredentialError::InvalidState)?;
        let directory = self.directory.as_raw_fd();
        // An unpublished write provides no authority. It is safe to discard it
        // only after verifying the authoritative marker under the original lock.
        if named_file(&self.directory, PENDING)?.is_some()
            && unsafe { libc::unlinkat(directory, PENDING.as_ptr(), 0) } != 0
        {
            return Err(io::Error::last_os_error().into());
        }
        let mut pending = open_at(
            &self.directory,
            PENDING,
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL,
        )?;
        pending.write_all(&bytes)?;
        pending.sync_all()?;
        let pending_identity = Identity::of(&pending.metadata()?);
        if self.check_lock()? != lock
            || named_file(&self.directory, PENDING)?.map(|file| file.identity)
                != Some(pending_identity)
            || named_file(&self.directory, MARKER)?.map(|file| file.identity) != previous
        {
            return Err(CredentialError::InvalidState);
        }
        if unsafe { libc::renameat(directory, PENDING.as_ptr(), directory, MARKER.as_ptr()) } != 0 {
            return Err(io::Error::last_os_error().into());
        }
        // If directory synchronization fails after rename, this handle may no
        // longer act on its stale view. A new process must inspect the marker.
        self.snapshot = None;
        self.directory.sync_all()?;
        self.snapshot = Some(Snapshot {
            identity: pending_identity,
            last_attempt: marker.last_attempt,
            state: marker.state,
        });
        Ok(())
    }
}

fn validate_secret(value: &[u8]) -> Result<(), CredentialError> {
    if value.is_empty() || value.len() > MAX_SECRET_BYTES {
        return Err(CredentialError::InvalidCredential);
    }
    Ok(())
}

fn same_bytes(existing: &[u8], expected: &[u8]) -> bool {
    existing.len() == expected.len()
        && existing
            .iter()
            .zip(expected)
            .fold(0, |different, (left, right)| different | (left ^ right))
            == 0
}

fn open_directory(path: &Path) -> Result<File, CredentialError> {
    if !path.is_absolute() || fs::canonicalize(path).ok().as_deref() != Some(path) {
        return Err(CredentialError::InvalidFixture);
    }
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(path)
        .map_err(|_| CredentialError::InvalidFixture)?;
    let stat = file.metadata()?;
    if !stat.is_dir() || stat.uid() != unsafe { libc::geteuid() } || stat.mode() & 0o7777 != 0o700 {
        return Err(CredentialError::InvalidFixture);
    }
    Ok(file)
}

fn open_at(directory: &File, name: &CStr, flags: libc::c_int) -> io::Result<File> {
    let descriptor = unsafe {
        libc::openat(
            directory.as_raw_fd(),
            name.as_ptr(),
            flags | libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK,
            0o600 as libc::c_int,
        )
    };
    if descriptor < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_fd(descriptor) })
}

fn named_file(directory: &File, name: &CStr) -> Result<Option<FileStat>, CredentialError> {
    let mut stat = std::mem::MaybeUninit::<libc::stat>::uninit();
    if unsafe {
        libc::fstatat(
            directory.as_raw_fd(),
            name.as_ptr(),
            stat.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    } != 0
    {
        let error = io::Error::last_os_error();
        return if error.kind() == io::ErrorKind::NotFound {
            Ok(None)
        } else {
            Err(error.into())
        };
    }
    let stat = unsafe { stat.assume_init() };
    if stat.st_mode & libc::S_IFMT != libc::S_IFREG
        || stat.st_mode & 0o7777 != 0o600
        || stat.st_uid != unsafe { libc::geteuid() }
        || stat.st_nlink != 1
        || stat.st_size < 0
    {
        return Err(CredentialError::InvalidFixture);
    }
    Ok(Some(FileStat {
        identity: Identity {
            device: stat.st_dev as u64,
            inode: stat.st_ino,
        },
        length: stat.st_size as u64,
    }))
}
