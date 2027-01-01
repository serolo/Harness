//! Disposable comparison data only. The daily launcher's private slots remain
//! untouched. Descriptor-relative operations pin the private directory.
use super::{Error, Result};
use crate::workspace_review::NO_LINKS;
use rustix::fs::{openat, renameat, unlinkat, AtFlags, Mode, OFlags};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{File, OpenOptions},
    io::{Read, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

const SLOT_BYTES: u64 = 512;
const STAGE: &str = "stage";
// Keep the descriptor alive across worker restart so inode recycling cannot
// disguise a replacement. Exact bytes catch in-place rollback with a valid checksum.
#[derive(Debug)]
struct Commit {
    file: File,
    bytes: Vec<u8>,
}
#[derive(Debug, Default)]
pub(in crate::runtime) struct Witness(Mutex<HashMap<&'static str, Commit>>);

pub(super) struct Store {
    witness: Arc<Witness>,
    root: PathBuf,
    dir: File,
}

impl Store {
    pub(super) fn new(root: &Path, witness: Arc<Witness>) -> Result<Self> {
        let dir = OpenOptions::new()
            .read(true)
            .custom_flags(NO_LINKS | libc::O_DIRECTORY)
            .open(root)
            .map_err(|_| Error::Conflict)?;
        let store = Self {
            witness,
            root: root.to_owned(),
            dir,
        };
        store.verify()?;
        // A crash before rename leaves an unpublished stage. Discard only
        // private regular files in this session's exclusive directory.
        match store.root.join(STAGE).symlink_metadata() {
            Ok(meta)
                if meta.is_file()
                    && meta.nlink() == 1
                    && meta.mode() & 0o7777 == 0o600
                    && meta.uid() == store.dir.metadata().map_err(|_| Error::Conflict)?.uid() =>
            {
                unlinkat(&store.dir, STAGE, AtFlags::empty()).map_err(|_| Error::Conflict)?;
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            _ => return Err(Error::Conflict),
        }
        Ok(store)
    }

    fn verify(&self) -> Result<()> {
        let pin = self.dir.metadata().map_err(|_| Error::Conflict)?;
        let live = self.root.symlink_metadata().map_err(|_| Error::Conflict)?;
        // SAFETY: geteuid has no preconditions.
        if !live.is_dir()
            || live.uid() != unsafe { libc::geteuid() }
            || live.mode() & 0o7777 != 0o700
            || (live.dev(), live.ino()) != (pin.dev(), pin.ino())
            || self.root.canonicalize().ok().as_ref() != Some(&self.root)
        {
            return Err(Error::Conflict);
        }
        Ok(())
    }

    pub(super) fn read(&self, name: &'static str, default: Value) -> Result<Value> {
        let known = self.witness.0.lock().map_err(|_| Error::Conflict)?;
        self.checked_read(name, default, known.get(name))
    }

    fn checked_read(&self, name: &str, default: Value, expected: Option<&Commit>) -> Result<Value> {
        self.verify()?;
        let file = match openat(
            &self.dir,
            name,
            OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
            Mode::empty(),
        ) {
            Ok(fd) => File::from(fd),
            Err(rustix::io::Errno::NOENT) if expected.is_none() => return Ok(default),
            Err(_) => return Err(Error::Conflict),
        };
        let expected = expected.ok_or(Error::Conflict)?;
        let pin = expected.file.metadata().map_err(|_| Error::Conflict)?;
        let meta = file.metadata().map_err(|_| Error::Conflict)?;
        if (meta.dev(), meta.ino()) != (pin.dev(), pin.ino())
            || !meta.is_file()
            || meta.nlink() != 1
            || meta.mode() & 0o7777 != 0o600
            || meta.len() > SLOT_BYTES
            || meta.uid() != self.dir.metadata().map_err(|_| Error::Conflict)?.uid()
        {
            return Err(Error::Conflict);
        }
        let mut data = Vec::new();
        file.take(SLOT_BYTES + 1)
            .read_to_end(&mut data)
            .map_err(|_| Error::Conflict)?;
        if data != expected.bytes {
            return Err(Error::Conflict);
        }
        let mut value: Value = serde_json::from_slice(&data).map_err(|_| Error::Conflict)?;
        // Reject duplicate fields or unpublished lease data before projection.
        if data.len() as u64 > SLOT_BYTES
            || serde_json::to_vec(&value).ok().as_ref() != Some(&data)
            || !value.is_object()
            || value.get("token").is_some()
            || value.get("pending").is_some()
        {
            return Err(Error::Conflict);
        }
        let checksum = value
            .as_object_mut()
            .and_then(|v| v.remove("checksum"))
            .ok_or(Error::Conflict)?;
        if checksum != format!("{:x}", Sha256::digest(value.to_string().as_bytes())) {
            return Err(Error::Conflict);
        }
        value["token"] = Value::String("0".repeat(32));
        value["pending"] = Value::Bool(false);
        Ok(value)
    }

    pub(super) fn publish(
        &self,
        name: &'static str,
        reply: &Value,
        authorize: &dyn Fn() -> Result<()>,
    ) -> Result<()> {
        let mut state = reply.clone();
        let fields = state.as_object_mut().ok_or(Error::Internal)?;
        fields.remove("token");
        fields.remove("pending");
        state["checksum"] = json!(format!(
            "{:x}",
            Sha256::digest(state.to_string().as_bytes())
        ));
        let data = serde_json::to_vec(&state).map_err(|_| Error::Internal)?;
        if data.len() as u64 > SLOT_BYTES {
            return Err(Error::Conflict);
        }
        let mut file = File::from(
            openat(
                &self.dir,
                STAGE,
                OFlags::CREATE | OFlags::EXCL | OFlags::WRONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW,
                Mode::RUSR | Mode::WUSR,
            )
            .map_err(|_| Error::Conflict)?,
        );
        let held = file.metadata().map_err(|_| Error::Conflict)?;
        let pinned = || {
            self.root.join(STAGE).symlink_metadata().is_ok_and(|live| {
                live.is_file()
                    && live.nlink() == 1
                    && (live.dev(), live.ino()) == (held.dev(), held.ino())
            })
        };
        let result = (|| {
            file.write_all(&data)
                .and_then(|()| file.sync_all())
                .map_err(|_| Error::Conflict)?;
            authorize()?;
            // Keep the witness locked from final revalidation through publication.
            // A lost reply must leave the next worker observing the new commit.
            let mut known = self.witness.0.lock().map_err(|_| Error::Conflict)?;
            let before = self.checked_read(name, Value::Null, known.get(name))?;
            let revision = before["revision"].as_u64().unwrap_or(0);
            if reply["revision"] != revision + 1 || !pinned() {
                return Err(Error::Conflict);
            }
            let successor = Commit { file, bytes: data };
            self.checked_read(STAGE, Value::Null, Some(&successor))?;
            renameat(&self.dir, STAGE, &self.dir, name).map_err(|_| Error::Conflict)?;
            known.insert(name, successor);
            Ok(())
        })();
        if result.is_err() && pinned() {
            let _ = unlinkat(&self.dir, STAGE, AtFlags::empty());
        }
        result
    }
}
