//! Match the launcher's bounded pre-order seal, including the checkout's
//! directory identities. No Git command or caller-selected path is involved.
use std::{
    fs::{File, OpenOptions},
    io::Read,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::Path,
};

use sha2::{Digest, Sha256};

use crate::workspace_review::{directory_names, NO_LINKS};

const MAX_ENTRIES: usize = 128;
const MAX_DEPTH: usize = 12;
const MAX_BYTES: u64 = 1024 * 1024;

#[derive(Default)]
struct Snapshot {
    digest: Sha256,
    count: usize,
    bytes: u64,
}

fn open(path: &Path) -> Option<File> {
    OpenOptions::new()
        .read(true)
        .custom_flags(NO_LINKS | libc::O_NONBLOCK | libc::O_NOCTTY)
        .open(path)
        .ok()
}

impl Snapshot {
    fn visit(&mut self, path: &Path, relative: &str, depth: usize) -> Option<()> {
        self.count += 1;
        if self.count > MAX_ENTRIES || depth > MAX_DEPTH {
            return None;
        }
        let mut file = open(path)?;
        let m = file.metadata().ok()?;
        if m.uid() != unsafe { libc::geteuid() }
            || m.mode() & (if depth == 0 { 0o077 } else { 0o022 }) != 0
            || !(m.is_dir() || m.is_file() && m.nlink() == 1)
        {
            return None;
        }
        let stamp = (
            relative,
            m.mode(),
            m.dev().to_string(),
            m.ino().to_string(),
            m.len().to_string(),
        );
        self.digest.update(serde_json::to_vec(&stamp).ok()?);
        if m.is_dir() {
            for name in directory_names(&file, MAX_ENTRIES - self.count)? {
                self.visit(&path.join(&name), &format!("{relative}/{name}"), depth + 1)?;
            }
        } else {
            self.bytes = self.bytes.checked_add(m.len())?;
            if self.bytes > MAX_BYTES {
                return None;
            }
            let mut data = vec![0u8; m.len() as usize];
            file.read_exact(&mut data).ok()?;
            self.digest.update(data);
        }
        // A replacement during traversal or a write to the original inode
        // invalidates the entire snapshot, even if the old name was restored.
        for after in [file.metadata().ok()?, open(path)?.metadata().ok()?] {
            if m.dev() != after.dev()
                || m.ino() != after.ino()
                || m.ctime() != after.ctime()
                || m.ctime_nsec() != after.ctime_nsec()
            {
                return None;
            }
        }
        Some(())
    }
}

pub(super) fn digest(root: &Path) -> Option<String> {
    let mut snapshot = Snapshot::default();
    snapshot.visit(root, "", 0)?;
    Some(format!("{:x}", snapshot.digest.finalize()))
}
