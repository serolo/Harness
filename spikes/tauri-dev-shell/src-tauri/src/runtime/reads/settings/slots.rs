//! Publish only to the inactive pinned descriptor. Sequence numbers and
//! checksums use the Node v1 representation, including insertion order.
use super::{Error, Layer, Result, MAX_LAYER_BYTES};
use rustix::fs::{openat, Mode, OFlags};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io,
    os::unix::fs::{FileExt, MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

const MAX_SEQUENCE: u64 = (1 << 53) - 1;
const NAMES: [&str; 4] = [
    ".tauri-settings-user-a",
    ".tauri-settings-user-b",
    ".tauri-settings-local-a",
    ".tauri-settings-local-b",
];

pub(super) struct Slots {
    path: PathBuf,
    root: File,
    files: [File; 4],
}

fn pinned(path: &Path, file: &File) -> io::Result<()> {
    let live = fs::symlink_metadata(path)?;
    let held = file.metadata()?;
    if live.dev() == held.dev()
        && live.ino() == held.ino()
        && live.mode() & 0o077 == 0
        && live.uid() == unsafe { libc::geteuid() }
        && (live.is_dir() || (live.is_file() && live.nlink() == 1))
    {
        return Ok(());
    }
    Err(io::ErrorKind::PermissionDenied.into())
}

impl Slots {
    pub(super) fn open(path: &Path) -> io::Result<Self> {
        let root = OpenOptions::new()
            .read(true)
            .custom_flags(crate::workspace_review::NO_LINKS | libc::O_DIRECTORY)
            .open(path)?;
        pinned(path, &root)?;
        if path.canonicalize()?.as_os_str() != path.as_os_str() {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let mut flags = OFlags::RDWR | OFlags::CLOEXEC | OFlags::NOFOLLOW | OFlags::NONBLOCK;
        if fs::read_dir(path)?.next().is_none() {
            flags |= OFlags::CREATE | OFlags::EXCL;
        }
        let pin = |name: &str| -> io::Result<File> {
            if !flags.contains(OFlags::CREATE) {
                let live = fs::symlink_metadata(path.join(name))?;
                if !live.is_file()
                    || live.nlink() != 1
                    || live.mode() & 0o077 != 0
                    || live.uid() != root.metadata()?.uid()
                {
                    return Err(io::ErrorKind::PermissionDenied.into());
                }
            }
            let file = File::from(openat(&root, name, flags, Mode::RUSR | Mode::WUSR)?);
            pinned(&path.join(name), &file)?;
            Ok(file)
        };
        let [a, b, c, d] = NAMES;
        let files = [pin(a)?, pin(b)?, pin(c)?, pin(d)?];
        Ok(Self {
            path: path.into(),
            root,
            files,
        })
    }

    pub(super) fn verify(&self) -> Result<()> {
        if self
            .path
            .canonicalize()
            .map_err(|_| Error::Conflict)?
            .as_os_str()
            != self.path.as_os_str()
        {
            return Err(Error::Conflict);
        }
        pinned(&self.path, &self.root).map_err(|_| Error::Conflict)?;
        for (name, file) in NAMES.iter().zip(&self.files) {
            pinned(&self.path.join(name), file).map_err(|_| Error::Conflict)?;
        }
        Ok(())
    }

    pub(super) fn load(&self, layer: Layer) -> Result<(Option<Value>, Destination<'_>)> {
        let offset = match layer {
            Layer::User => 0,
            Layer::Local => 2,
            Layer::Shared => return Err(Error::Internal),
        };
        let a = read(&self.files[offset], layer).map_err(|_| Error::Conflict)?;
        let b = read(&self.files[offset + 1], layer).map_err(|_| Error::Conflict)?;
        let (index, selected) = match (a, b) {
            (Some((n, _)), Some((m, _))) if n == m && n > 0 => (0, None),
            (Some((n, _)), Some((m, v))) if m > n => (0, Some((m, v))),
            (Some((n, v)), _) => (usize::from(n > 0), Some((n, v))),
            (None, b) => (0, b),
        };
        let (sequence, contents) = selected.unwrap_or((0, Value::Null));
        Ok((
            super::schema::normalized(layer, contents),
            Destination {
                file: &self.files[offset + index],
                sequence: sequence + 1,
                layer,
            },
        ))
    }
}

pub(super) struct Destination<'a> {
    file: &'a File,
    sequence: u64,
    layer: Layer,
}

fn body(layer: Layer, sequence: u64, contents: &Value) -> Value {
    json!({"version":1,"sequence":sequence,"layer":layer.tag(),"contents":contents})
}

fn checksum(record: &Value) -> String {
    format!("{:x}", Sha256::digest(record.to_string().as_bytes()))
}

fn decode(bytes: &[u8], layer: Layer) -> Option<(u64, Value)> {
    let mut record: Value = serde_json::from_slice(bytes).ok()?;
    let sequence = record["sequence"].as_u64()?;
    if !(1..=MAX_SEQUENCE).contains(&sequence)
        || record.as_object()?.len() != 5
        || record["version"] != 1
        || record["layer"] != layer.tag()
        || !record["contents"].is_object()
        || record["checksum"] != checksum(&body(layer, sequence, &record["contents"]))
    {
        return None;
    }
    Some((sequence, record["contents"].take()))
}

fn read(file: &File, layer: Layer) -> io::Result<Option<(u64, Value)>> {
    let before = file.metadata()?;
    if before.len() == 0 {
        return Ok(Some((0, json!({}))));
    }
    if before.len() > (MAX_LAYER_BYTES + 256) as u64 {
        return Ok(None);
    }
    let mut bytes = vec![0; before.len() as usize];
    file.read_exact_at(&mut bytes, 0)?;
    let after = file.metadata()?;
    if before.ctime() != after.ctime() || before.ctime_nsec() != after.ctime_nsec() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(decode(&bytes, layer))
}

impl Destination<'_> {
    pub(super) fn publish(self, value: &Value) -> Result<()> {
        if self.sequence > MAX_SEQUENCE {
            return Err(Error::Conflict);
        }
        let mut record = body(self.layer, self.sequence, value);
        record["checksum"] = json!(checksum(&record));
        let bytes = serde_json::to_vec(&record).map_err(|_| Error::Internal)?;
        if self
            .file
            .write_all_at(&bytes, 0)
            .and_then(|_| self.file.set_len(bytes.len() as u64))
            .and_then(|_| self.file.sync_all())
            .is_err()
        {
            self.file
                .set_len(0)
                .and_then(|_| self.file.sync_all())
                .map_err(|_| Error::Conflict)?;
            return Err(Error::Internal);
        }
        Ok(())
    }
}
