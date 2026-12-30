//! Match the launcher's bounded pre-order seal, including the checkout's
//! directory identities. No Git command or caller-selected path is involved.
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{File, Metadata, OpenOptions},
    io::Read,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

use sha2::{Digest, Sha256};

use crate::workspace_review::{directory_names, NO_LINKS};

const MAX_ENTRIES: usize = 128;
const MAX_DEPTH: usize = 12;
const MAX_BYTES: u64 = 1024 * 1024;
const MAX_FILE: u64 = 64 * 1024;

type Identity = (u64, u64);
type Version = (i64, i64);

#[derive(PartialEq, Eq)]
struct Stamp {
    identity: Identity,
    mode: u32,
    size: u64,
    changed: Version,
}

impl Stamp {
    fn inspect(m: &Metadata, root: bool) -> Option<Self> {
        if m.uid() != unsafe { libc::geteuid() }
            || m.mode() & (if root { 0o077 } else { 0o022 }) != 0
            || !(m.is_dir() || !root && m.is_file() && m.nlink() == 1 && m.len() <= MAX_FILE)
        {
            return None;
        }
        Some(Self {
            identity: (m.dev(), m.ino()),
            mode: m.mode(),
            size: m.len(),
            changed: (m.ctime(), m.ctime_nsec()),
        })
    }
}

struct Entry {
    stamp: Stamp,
    members: Option<BTreeSet<String>>,
}

pub(super) struct Pin {
    digest: String,
    parents: [Identity; 2],
    entries: BTreeMap<PathBuf, Entry>,
}

impl Pin {
    pub(super) fn intact(&self, root: &Path) -> bool {
        self.matches(root, true)
    }

    // Legacy registration permits restoring the original inode and bytes
    // between operations. Combined also requires the original change times.
    pub(super) fn registration_intact(&self, root: &Path, expected: &str) -> bool {
        self.digest == expected && self.matches(root, false)
    }

    fn matches(&self, root: &Path, strict: bool) -> bool {
        snapshot(root, Some(self), strict).is_some_and(|current| current.digest == self.digest)
    }
}

struct Snapshot<'a> {
    root: &'a Path,
    pin: Pin,
    expected: Option<&'a Pin>,
    strict: bool,
    hash: Sha256,
    bytes: u64,
}

fn open(path: &Path, directory: bool) -> Option<File> {
    let flags = if directory { libc::O_DIRECTORY } else { 0 };
    OpenOptions::new()
        .read(true)
        .custom_flags(NO_LINKS | flags | libc::O_NONBLOCK | libc::O_NOCTTY)
        .open(path)
        .ok()
}

// The session and control directories also contain mutable siblings. Bind
// their identities without freezing unrelated lifecycle or journal writes.
fn parents(root: &Path) -> Option<[Identity; 2]> {
    let identity = |path: &Path| {
        let m = open(path, true)?.metadata().ok()?;
        // Preserve VerifiedRepository's ownership and sticky-temp policy.
        ((m.uid() == 0 || m.uid() == unsafe { libc::geteuid() })
            && (m.mode() & 0o022 == 0 || m.mode() & 0o1000 != 0))
            .then_some((m.dev(), m.ino()))
    };
    let control = root.parent()?;
    Some([identity(control.parent()?)?, identity(control)?])
}

impl Snapshot<'_> {
    fn visit(&mut self, path: &Path, relative: &str, depth: usize) -> Option<()> {
        if self.pin.entries.len() >= MAX_ENTRIES || depth > MAX_DEPTH {
            return None;
        }
        let named = path.symlink_metadata().ok()?;
        let stamp = Stamp::inspect(&named, depth == 0)?;
        let directory = named.is_dir();
        let mut limit = MAX_ENTRIES - self.pin.entries.len() - 1;
        if let Some(original) = self.expected {
            let entry = original.entries.get(path)?;
            if entry.stamp.identity != stamp.identity
                || entry.stamp.mode != stamp.mode
                || entry.stamp.size != stamp.size
                || (self.strict && entry.stamp.changed != stamp.changed)
            {
                return None;
            }
            if directory {
                limit = entry.members.as_ref()?.len();
            }
        }
        let mut file = open(path, directory)?;
        let unchanged = |file: &File| {
            (Stamp::inspect(&file.metadata().ok()?, depth == 0)? == stamp
                && Stamp::inspect(&open(path, directory)?.metadata().ok()?, depth == 0)? == stamp)
                .then_some(())
        };
        let record = (
            relative,
            stamp.mode,
            stamp.identity.0.to_string(),
            stamp.identity.1.to_string(),
            stamp.size.to_string(),
        );
        self.hash.update(serde_json::to_vec(&record).ok()?);
        self.check_parents(path, depth)?;
        unchanged(&file)?;
        let members = if directory {
            let names = directory_names(&file, limit)?;
            if let Some(original) = self.expected {
                if original.entries.get(path)?.members.as_ref()? != &names {
                    return None;
                }
            }
            Some(names)
        } else {
            self.hash_file(path, &mut file, stamp.size)?;
            None
        };
        unchanged(&file)?;
        self.check_parents(path, depth)?;
        self.pin.entries.insert(
            path.to_owned(),
            Entry {
                stamp,
                members: members.clone(),
            },
        );
        if let Some(names) = members {
            for name in names {
                self.visit(&path.join(&name), &format!("{relative}/{name}"), depth + 1)?;
            }
        }
        Some(())
    }

    fn hash_file(&mut self, path: &Path, file: &mut File, size: u64) -> Option<()> {
        self.bytes = self.bytes.checked_add(size)?;
        if self.bytes > MAX_BYTES {
            return None;
        }
        let mut data = vec![0u8; size as usize];
        #[cfg(test)]
        tests::before_read(path);
        file.read_exact(&mut data).ok()?;
        // Use this verified descriptor for the branch check as well.
        // Reopening HEAD separately could read an unpinned replacement.
        if path == self.root.join(".git/HEAD") && data != b"ref: refs/heads/main\n" {
            return None;
        }
        self.hash.update(data);
        Some(())
    }

    fn check_parents(&self, path: &Path, depth: usize) -> Option<()> {
        let mut parent = path;
        for _ in 0..depth {
            parent = parent.parent()?;
            self.check_named(parent)?;
        }
        (parents(parent)? == self.pin.parents).then_some(())
    }

    fn check_named(&self, path: &Path) -> Option<()> {
        let entry = self.pin.entries.get(path)?;
        let current = open(path, entry.members.is_some())?.metadata().ok()?;
        (Stamp::inspect(&current, false)? == entry.stamp).then_some(())
    }
}

fn snapshot(root: &Path, expected: Option<&Pin>, strict: bool) -> Option<Pin> {
    let anchors = parents(root)?;
    if expected.is_some_and(|pin| pin.parents != anchors) {
        return None;
    }
    let mut snapshot = Snapshot {
        root,
        pin: Pin {
            digest: String::new(),
            parents: anchors,
            entries: BTreeMap::new(),
        },
        expected,
        strict,
        hash: Sha256::new(),
        bytes: 0,
    };
    snapshot.visit(root, "", 0)?;
    // Recheck earlier siblings after processing the final file. A swap
    // followed by restoration changes the enclosing directory's version.
    for path in snapshot.pin.entries.keys() {
        snapshot.check_named(path)?;
    }
    let git = root.join(".git");
    if parents(root)? != anchors
        || snapshot
            .pin
            .entries
            .get(&git.join("HEAD"))?
            .members
            .is_some()
        || snapshot.pin.entries.contains_key(&git.join("gitdir"))
        || snapshot.pin.entries.contains_key(&git.join("commondir"))
    {
        return None;
    }
    snapshot.pin.digest = format!("{:x}", snapshot.hash.finalize());
    Some(snapshot.pin)
}

pub(super) fn pin(root: &Path, expected: &str) -> Option<Pin> {
    let original = snapshot(root, None, true)?;
    (original.digest == expected).then_some(original)
}

#[cfg(test)]
pub(super) fn digest(root: &Path) -> Option<String> {
    Some(snapshot(root, None, true)?.digest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        cell::{Cell, RefCell},
        fs,
        os::unix::fs::PermissionsExt,
        path::PathBuf,
    };
    use tempfile::TempDir;

    const HEAD: &[u8] = b"ref: refs/heads/main\n";
    type Mutation = fn(&Path);
    thread_local! {
        static READS: RefCell<Vec<PathBuf>> = const { RefCell::new(Vec::new()) };
        static MUTATE: Cell<Option<Mutation>> = const { Cell::new(None) };
    }

    // Observe the actual read boundary. A final digest mismatch alone cannot
    // show that a replacement's bytes were never consumed.
    pub(super) fn before_read(path: &Path) {
        READS.with_borrow_mut(|reads| reads.push(path.to_owned()));
        if let Some(mutate) = MUTATE.take() {
            mutate(path);
        }
    }

    fn fixture() -> (TempDir, PathBuf, String) {
        let temp = tempfile::tempdir().unwrap();
        let root = temp
            .path()
            .canonicalize()
            .unwrap()
            .join("control/onboarding-repository");
        fs::create_dir_all(root.join(".git")).unwrap();
        for dir in [root.parent().unwrap(), &root] {
            fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).unwrap();
        }
        fs::write(root.join(".git/HEAD"), HEAD).unwrap();

        // Independent launcher pre-order for this fixed synthetic checkout.
        let mut hash = Sha256::new();
        for relative in ["", "/.git", "/.git/HEAD"] {
            let m = root
                .join(relative.trim_start_matches('/'))
                .metadata()
                .unwrap();
            hash.update(
                serde_json::json!([
                    relative,
                    m.mode(),
                    m.dev().to_string(),
                    m.ino().to_string(),
                    m.len().to_string()
                ])
                .to_string(),
            );
        }
        hash.update(HEAD);
        (temp, root, format!("{:x}", hash.finalize()))
    }

    #[test]
    fn only_the_authenticated_launch_seal_allows_repeated_checks() {
        let (_temp, root, expected) = fixture();
        assert!(pin(&root, &"0".repeat(64)).is_none());
        let seal = pin(&root, &expected).unwrap();
        for _ in 0..2 {
            READS.take();
            assert!(seal.intact(&root));
            assert_eq!(READS.take(), [root.join(".git/HEAD")]);
        }
        fs::write(root.join(".git/HEAD"), b"ref: refs/heads/next\n").unwrap();
        assert!(!seal.intact(&root));
    }

    fn replace_parent(path: &Path) {
        let parent = path.parent().unwrap();
        let saved = parent.with_file_name("saved");
        fs::rename(parent, &saved).unwrap();
        fs::create_dir(parent).unwrap();
        fs::rename(saved.join("HEAD"), path).unwrap();
    }

    fn replace_file(path: &Path) {
        fs::rename(path, path.with_file_name("old")).unwrap();
        fs::write(path, HEAD).unwrap();
        fs::remove_file(path.with_file_name("old")).unwrap();
    }

    #[test]
    fn refuses_unlisted_or_changed_entries_before_reading_their_bytes() {
        let cases: [(&str, Mutation); 5] = [
            ("new member", |path| {
                fs::write(path.with_file_name("ADDED"), HEAD).unwrap()
            }),
            ("renamed member", |path| {
                fs::rename(path, path.with_file_name("NEW")).unwrap()
            }),
            ("changed mode", |path| {
                fs::set_permissions(path, fs::Permissions::from_mode(0o400)).unwrap()
            }),
            ("identical replacement", replace_file),
            ("same file in a different parent", replace_parent),
        ];
        for (name, change) in cases {
            let (_temp, root, expected) = fixture();
            let seal = pin(&root, &expected).unwrap();
            let head = root.join(".git/HEAD");
            change(&head);
            READS.take();
            assert!(!seal.intact(&root), "{name}");
            assert!(READS.take().is_empty(), "{name}");
        }
    }

    #[test]
    fn discards_a_read_if_the_path_or_parent_changes_after_open() {
        for change in [replace_file as Mutation, replace_parent] {
            let (_temp, root, expected) = fixture();
            let seal = pin(&root, &expected).unwrap();
            MUTATE.set(Some(change));
            assert!(!seal.intact(&root));
            assert!(MUTATE.take().is_none(), "read boundary not reached");
        }
    }

    #[test]
    fn restoring_original_bytes_allows_registration_but_not_combined_reads() {
        let (_temp, root, expected) = fixture();
        let head = root.join(".git/HEAD");
        let original = head.metadata().unwrap();
        let seal = pin(&root, &expected).unwrap();
        fs::write(&head, b"ref: refs/heads/next\n").unwrap();
        assert!(!seal.registration_intact(&root, &expected));

        fs::write(&head, HEAD).unwrap();
        let restored = head.metadata().unwrap();
        assert_eq!(original.ino(), restored.ino());
        assert_ne!(
            (original.ctime(), original.ctime_nsec()),
            (restored.ctime(), restored.ctime_nsec())
        );
        READS.take();
        assert!(seal.registration_intact(&root, &expected));
        assert_eq!(READS.take(), [head]);
        assert!(!seal.intact(&root));
        assert!(READS.take().is_empty());
    }
}
