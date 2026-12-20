use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
    },
    path::{Path, PathBuf},
};

use serde::Serialize;
use std::ffi::CString;

const LOCK_NAME: &str = ".harness-runtime-owner";
const MAX_MARKER_BYTES: u64 = 1024;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RuntimeOwner {
    Electron,
    Tauri,
}

#[derive(Debug)]
pub enum OwnershipError {
    InvalidRoot,
    InvalidGeneration,
    InvalidMarker,
    AlreadyOwned,
    RecoveryRequired,
    Io(io::Error),
}

impl From<io::Error> for OwnershipError {
    fn from(value: io::Error) -> Self {
        Self::Io(value)
    }
}

impl std::fmt::Display for OwnershipError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidRoot => formatter.write_str("invalid ownership root"),
            Self::InvalidGeneration => formatter.write_str("invalid ownership generation"),
            Self::InvalidMarker => formatter.write_str("invalid ownership marker"),
            Self::AlreadyOwned => formatter.write_str("profile already owned"),
            Self::RecoveryRequired => formatter.write_str("explicit ownership recovery required"),
            Self::Io(error) => write!(formatter, "ownership I/O failed: {error}"),
        }
    }
}

impl std::error::Error for OwnershipError {}

pub struct ProfileOwner {
    file: File,
    path: PathBuf,
    generation: String,
}

impl ProfileOwner {
    pub fn acquire(
        root: &Path,
        runtime: RuntimeOwner,
        generation: &str,
    ) -> Result<Self, OwnershipError> {
        validate_generation(generation)?;
        let (directory, path) = open_root(root)?;
        let mut file = open_marker(&directory, true)?;
        lock_exclusive(&file)?;

        let previous = read_marker(&mut file)?;
        if !previous.is_empty() {
            let fields = parse_marker(&previous)?;
            match fields.get("state").map(String::as_str) {
                Some("owned") => return Err(OwnershipError::RecoveryRequired),
                Some("clean" | "recovered") => {}
                _ => return Err(OwnershipError::InvalidMarker),
            }
        }

        let owner = match runtime {
            RuntimeOwner::Electron => "electron",
            RuntimeOwner::Tauri => "tauri",
        };
        let pid = std::process::id();
        let start_identity = process_start_identity(pid)?.ok_or(OwnershipError::InvalidMarker)?;
        write_marker(
            &mut file,
            &format!(
                "version=1\nruntime={owner}\ngeneration={generation}\nownerPid={pid}\nstartIdentity={start_identity}\nstate=owned\n"
            ),
        )?;
        Ok(Self {
            file,
            path,
            generation: generation.to_owned(),
        })
    }

    pub fn generation(&self) -> &str {
        &self.generation
    }

    pub fn release(mut self) -> Result<(), OwnershipError> {
        self.finish("clean")
    }

    fn finish(&mut self, state: &str) -> Result<(), OwnershipError> {
        write_marker(
            &mut self.file,
            &format!("version=1\ngeneration={}\nstate={state}\n", self.generation),
        )?;
        unlock(&self.file)
    }

    pub fn marker_path(&self) -> &Path {
        &self.path
    }
}

impl Drop for ProfileOwner {
    fn drop(&mut self) {
        let _ = unsafe { libc::flock(self.file.as_raw_fd(), libc::LOCK_UN) };
    }
}

pub struct RecoveryEvidence {
    pub previous_generation: String,
    pub deliberate_confirmation: bool,
}

/// Recover an abandoned marker only after this process independently proves that the exact
/// recorded process incarnation is gone. A caller cannot supply a liveness boolean, and an
/// advisory-lock release by itself never authorizes ownership theft.
pub fn recover(root: &Path, evidence: &RecoveryEvidence) -> Result<(), OwnershipError> {
    validate_generation(&evidence.previous_generation)?;
    if !evidence.deliberate_confirmation {
        return Err(OwnershipError::InvalidGeneration);
    }

    let (directory, _path) = open_root(root)?;
    let mut file = open_marker(&directory, false)?;
    lock_exclusive(&file)?;
    let marker = read_marker(&mut file)?;
    let fields = parse_marker(&marker)?;
    if fields.get("version").map(String::as_str) != Some("1")
        || fields.get("state").map(String::as_str) != Some("owned")
        || fields.get("generation").map(String::as_str)
            != Some(evidence.previous_generation.as_str())
        || !matches!(
            fields.get("runtime").map(String::as_str),
            Some("electron" | "tauri")
        )
    {
        return Err(OwnershipError::InvalidMarker);
    }

    let owner_pid = fields
        .get("ownerPid")
        .and_then(|value| value.parse::<u32>().ok())
        .filter(|pid| *pid > 0 && *pid <= i32::MAX as u32)
        .ok_or(OwnershipError::InvalidMarker)?;
    let recorded_start = fields
        .get("startIdentity")
        .filter(|value| valid_start_identity(value))
        .ok_or(OwnershipError::InvalidMarker)?;

    if process_start_identity(owner_pid)?.as_deref() == Some(recorded_start.as_str()) {
        return Err(OwnershipError::AlreadyOwned);
    }

    // The OS lock is held, deliberate recovery was requested, and either the PID is absent or it
    // now identifies a different process incarnation. Persist that audit state before unlocking.
    write_marker(
        &mut file,
        &format!(
            "version=1\ngeneration={}\npreviousOwnerPid={owner_pid}\npreviousStartIdentity={recorded_start}\nstate=recovered\n",
            evidence.previous_generation
        ),
    )?;
    unlock(&file)
}

pub fn process_start_identity(pid: u32) -> Result<Option<String>, OwnershipError> {
    if pid == 0 || pid > i32::MAX as u32 {
        return Err(OwnershipError::InvalidMarker);
    }

    #[cfg(target_os = "macos")]
    {
        let mut info = std::mem::MaybeUninit::<libc::proc_bsdinfo>::zeroed();
        let size = std::mem::size_of::<libc::proc_bsdinfo>() as libc::c_int;
        let read = unsafe {
            libc::proc_pidinfo(
                pid as libc::c_int,
                libc::PROC_PIDTBSDINFO,
                0,
                info.as_mut_ptr().cast(),
                size,
            )
        };
        if read == size {
            let info = unsafe { info.assume_init() };
            return Ok(Some(format!(
                "macos:{}:{}",
                info.pbi_start_tvsec, info.pbi_start_tvusec
            )));
        }
        let error = io::Error::last_os_error();
        if error.raw_os_error() == Some(libc::ESRCH) {
            return Ok(None);
        }
        return Err(OwnershipError::Io(error));
    }

    #[cfg(target_os = "linux")]
    {
        let stat = match fs::read_to_string(format!("/proc/{pid}/stat")) {
            Ok(stat) => stat,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(OwnershipError::Io(error)),
        };
        let end = stat.rfind(')').ok_or(OwnershipError::InvalidMarker)?;
        let start_ticks = stat[end + 1..]
            .split_whitespace()
            .nth(19)
            .filter(|value| value.bytes().all(|byte| byte.is_ascii_digit()))
            .ok_or(OwnershipError::InvalidMarker)?;
        return Ok(Some(format!("linux:{start_ticks}")));
    }

    #[allow(unreachable_code)]
    Err(OwnershipError::InvalidRoot)
}

fn open_root(root: &Path) -> Result<(File, PathBuf), OwnershipError> {
    let metadata = fs::symlink_metadata(root).map_err(|_| OwnershipError::InvalidRoot)?;
    if !metadata.is_dir()
        || metadata.file_type().is_symlink()
        || metadata.uid() != unsafe { libc::geteuid() }
        || metadata.permissions().mode() & 0o077 != 0
    {
        return Err(OwnershipError::InvalidRoot);
    }
    let canonical = fs::canonicalize(root)?;
    if canonical != root {
        return Err(OwnershipError::InvalidRoot);
    }
    let directory = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(root)
        .map_err(|_| OwnershipError::InvalidRoot)?;
    let opened = directory.metadata()?;
    if !opened.is_dir()
        || opened.uid() != unsafe { libc::geteuid() }
        || opened.permissions().mode() & 0o077 != 0
        || opened.dev() != metadata.dev()
        || opened.ino() != metadata.ino()
    {
        return Err(OwnershipError::InvalidRoot);
    }
    Ok((directory, canonical.join(LOCK_NAME)))
}

fn open_marker(directory: &File, create: bool) -> Result<File, OwnershipError> {
    let name = CString::new(LOCK_NAME.as_bytes()).map_err(|_| OwnershipError::InvalidMarker)?;
    let mut flags = libc::O_RDWR | libc::O_NOFOLLOW | libc::O_CLOEXEC;
    if create {
        flags |= libc::O_CREAT;
    }
    let descriptor = unsafe { libc::openat(directory.as_raw_fd(), name.as_ptr(), flags, 0o600) };
    if descriptor < 0 {
        let error = io::Error::last_os_error();
        return if error.raw_os_error() == Some(libc::ELOOP) {
            Err(OwnershipError::InvalidRoot)
        } else {
            Err(OwnershipError::Io(error))
        };
    }
    let file = unsafe { File::from_raw_fd(descriptor) };
    let metadata = file.metadata()?;
    if !metadata.is_file()
        || metadata.file_type().is_symlink()
        || metadata.nlink() != 1
        || metadata.uid() != unsafe { libc::geteuid() }
        || metadata.len() > MAX_MARKER_BYTES
    {
        return Err(OwnershipError::InvalidMarker);
    }
    file.set_permissions(fs::Permissions::from_mode(0o600))?;
    Ok(file)
}

fn lock_exclusive(file: &File) -> Result<(), OwnershipError> {
    let locked = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
    if locked == 0 {
        return Ok(());
    }
    let error = io::Error::last_os_error();
    if error.kind() == io::ErrorKind::WouldBlock {
        Err(OwnershipError::AlreadyOwned)
    } else {
        Err(OwnershipError::Io(error))
    }
}

fn unlock(file: &File) -> Result<(), OwnershipError> {
    let result = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_UN) };
    if result == 0 {
        Ok(())
    } else {
        Err(OwnershipError::Io(io::Error::last_os_error()))
    }
}

fn read_marker(file: &mut File) -> Result<String, OwnershipError> {
    let length = file.metadata()?.len();
    if length > MAX_MARKER_BYTES {
        return Err(OwnershipError::InvalidMarker);
    }
    file.seek(SeekFrom::Start(0))?;
    let mut marker = String::new();
    file.take(MAX_MARKER_BYTES + 1)
        .read_to_string(&mut marker)?;
    if marker.len() as u64 != length {
        return Err(OwnershipError::InvalidMarker);
    }
    Ok(marker)
}

fn write_marker(file: &mut File, marker: &str) -> Result<(), OwnershipError> {
    if marker.len() as u64 > MAX_MARKER_BYTES {
        return Err(OwnershipError::InvalidMarker);
    }
    file.set_len(0)?;
    file.seek(SeekFrom::Start(0))?;
    file.write_all(marker.as_bytes())?;
    file.sync_all()?;
    Ok(())
}

fn parse_marker(marker: &str) -> Result<BTreeMap<String, String>, OwnershipError> {
    if marker.is_empty() || marker.len() as u64 > MAX_MARKER_BYTES {
        return Err(OwnershipError::InvalidMarker);
    }
    let mut fields = BTreeMap::new();
    for line in marker.lines() {
        let (key, value) = line.split_once('=').ok_or(OwnershipError::InvalidMarker)?;
        if key.is_empty()
            || value.is_empty()
            || !key.bytes().all(|byte| byte.is_ascii_alphanumeric())
            || fields.insert(key.to_owned(), value.to_owned()).is_some()
        {
            return Err(OwnershipError::InvalidMarker);
        }
    }
    Ok(fields)
}

fn validate_generation(generation: &str) -> Result<(), OwnershipError> {
    if generation.len() == 32 && generation.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err(OwnershipError::InvalidGeneration)
    }
}

fn valid_start_identity(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 96
        && value.bytes().all(|byte| {
            byte.is_ascii_lowercase() || byte.is_ascii_digit() || matches!(byte, b':' | b'-')
        })
}
