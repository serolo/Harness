//! Own the disposable filesystem for one Rust backend session. No caller
//! supplies a path, and restart retains the original descriptors.
mod history;
mod managed;
mod objects;
mod primary;
mod primary_delta;
mod rename;
mod transition;
mod worktree_delta;
use crate::workspace_review::NO_LINKS;
use rename::Seal;
use std::sync::Mutex;
use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions, Permissions},
    io::{self, Read, Write},
    os::{
        fd::AsRawFd,
        unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt},
    },
    path::{Path, PathBuf},
};
use tempfile::TempDir;

const README: &[u8] = b"# Disposable Tauri development workspace\n";
const BRANCH: &str = "feature/tauri-dev-shell";
const TREE: &str = "managed-worktrees/development";
const MAX_ENTRIES: usize = 1024;
const MAX_BYTES: u64 = 2 * 1024 * 1024;

fn require(valid: bool) -> io::Result<()> {
    if valid {
        Ok(())
    } else {
        Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "invalid disposable profile",
        ))
    }
}

fn private_file(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .create_new(true)
        .read(true)
        .write(true)
        .mode(0o600)
        .custom_flags(NO_LINKS | libc::O_NONBLOCK)
        .open(path)
}

fn lock(file: &File) -> io::Result<()> {
    // SAFETY: the borrowed descriptor is live throughout this nonblocking call.
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

fn verify_pin(path: &Path, pin: &File) -> io::Result<()> {
    let live = fs::symlink_metadata(path)?;
    let held = pin.metadata()?;
    require(
        live.dev() == held.dev()
            && live.ino() == held.ino()
            && live.mode() & 0o077 == 0
            && (live.is_dir() || (live.is_file() && live.nlink() == 1))
            && live.uid() == unsafe { libc::geteuid() },
    )
}

fn directory(path: &Path) -> io::Result<File> {
    let pin = OpenOptions::new()
        .read(true)
        .custom_flags(NO_LINKS | libc::O_DIRECTORY)
        .open(path)?;
    verify_pin(path, &pin)?;
    Ok(pin)
}

// Snapshot every entry. Compare mutable primary files separately from linked trees.
#[derive(Clone, PartialEq, Eq)]
struct Stamp {
    digest: Option<[u8; 32]>,
    inode: u64,
    changed: (i64, i64),
    size: u64,
    mode: u32,
}

type Snapshot = BTreeMap<PathBuf, Stamp>;

fn capture(
    path: &Path,
    device: u64,
    depth: usize,
    entries: &mut Snapshot,
    remaining: &mut u64,
) -> io::Result<()> {
    require(depth <= 12 && entries.len() < MAX_ENTRIES)?;
    let stat = fs::symlink_metadata(path)?;
    require(
        stat.dev() == device
            && stat.uid() == unsafe { libc::geteuid() }
            && stat.mode() & 0o022 == 0
            && (stat.is_dir() || (stat.is_file() && stat.nlink() == 1)),
    )?;
    if stat.is_file() {
        *remaining = remaining
            .checked_sub(stat.len())
            .ok_or(io::ErrorKind::InvalidData)?;
    }
    entries.insert(
        path.into(),
        Stamp {
            digest: if stat.is_file() {
                transition::digest(path)?
            } else {
                None
            },
            inode: stat.ino(),
            changed: (stat.ctime(), stat.ctime_nsec()),
            size: stat.len(),
            mode: stat.mode(),
        },
    );
    if stat.is_dir() {
        let before = OpenOptions::new()
            .read(true)
            .custom_flags(NO_LINKS | libc::O_DIRECTORY)
            .open(path)?;
        let held = before.metadata()?;
        require((held.dev(), held.ino()) == (stat.dev(), stat.ino()))?;
        for child in rustix::fs::Dir::read_from(&before)? {
            let child = child?;
            let name = child
                .file_name()
                .to_str()
                .map_err(|_| io::ErrorKind::InvalidData)?;
            if !matches!(name, "." | "..") {
                capture(&path.join(name), device, depth + 1, entries, remaining)?;
            }
        }
        let after = fs::symlink_metadata(path)?;
        let stamp = &entries[path];
        require(
            after.dev() == device
                && after.ino() == stamp.inode
                && (after.ctime(), after.ctime_nsec()) == stamp.changed,
        )?;
    }
    Ok(())
}

fn snapshot(root: &Path, device: u64) -> io::Result<Snapshot> {
    let mut entries = Snapshot::new();
    for name in ["repository", "managed-worktrees"] {
        let mut remaining = MAX_BYTES;
        capture(&root.join(name), device, 0, &mut entries, &mut remaining)?;
    }
    Ok(entries)
}

fn check_contents(path: &Path, expected: &[u8]) -> io::Result<()> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(NO_LINKS | libc::O_NONBLOCK)
        .open(path)?;
    let metadata = file.metadata()?;
    require(
        metadata.is_file()
            && metadata.nlink() == 1
            && metadata.len() == expected.len() as u64
            && metadata.uid() == unsafe { libc::geteuid() },
    )?;
    let mut contents = Vec::new();
    file.take(expected.len() as u64 + 1)
        .read_to_end(&mut contents)?;
    require(contents == expected)
}

fn seed_git(root: &Path, root_pin: &File, repository: &Path, checkout: &Path) -> io::Result<()> {
    let repo_pin = directory(repository)?;
    let trees = root.join("managed-worktrees");
    let trees_pin = directory(&trees)?;
    let git = |args: &[&str]| -> io::Result<()> {
        verify_pin(root, root_pin)?;
        verify_pin(repository, &repo_pin)?;
        verify_pin(&trees, &trees_pin)?;
        crate::runtime::workspace::process::git(&repo_pin, args, &|| true)?;
        verify_pin(root, root_pin)?;
        verify_pin(repository, &repo_pin)?;
        verify_pin(&trees, &trees_pin)
    };
    git(&["init", "--template=", "-b", "main"])?;
    git(&["config", "user.email", "tauri-dev-shell@example.invalid"])?;
    git(&["config", "user.name", "Harness Tauri Development"])?;
    private_file(&repository.join("README.md"))?.write_all(README)?;
    git(&["add", "--", "README.md"])?;
    git(&["commit", "-m", "Seed disposable Tauri workspace"])?;
    git(&[
        "worktree",
        "add",
        "-b",
        BRANCH,
        checkout.to_str().ok_or(io::ErrorKind::InvalidInput)?,
    ])?;
    let linked = repository.join(".git/worktrees/development");
    check_contents(
        &checkout.join(".git"),
        format!("gitdir: {}\n", linked.display()).as_bytes(),
    )?;
    check_contents(
        &linked.join("gitdir"),
        format!("{}/.git\n", checkout.display()).as_bytes(),
    )?;
    check_contents(
        &linked.join("HEAD"),
        format!("ref: refs/heads/{BRANCH}\n").as_bytes(),
    )?;
    check_contents(&linked.join("commondir"), b"../..\n")?;
    check_contents(&repository.join(".git/HEAD"), b"ref: refs/heads/main\n")?;
    check_contents(&checkout.join("README.md"), README)
}

pub(super) struct Profile {
    root: TempDir,
    root_pin: File,
    lease: File,
    profile_pin: File,
    services: PathBuf,
    service_pins: Vec<(PathBuf, File)>,
    database_pin: File,
    database: PathBuf,
    repository: PathBuf,
    checkout: PathBuf,
    pub(super) folders: Mutex<super::folders::Registry>,
    seal: Mutex<Seal>,
    journal: File,
    managed_journal: File,
    oid: Vec<u8>,
    repository_pin: File,
    checkout_pin: File,
    checkout_identity: Vec<u8>,
}

impl Profile {
    pub(super) fn create() -> io::Result<Self> {
        let base = std::env::temp_dir().canonicalize()?;
        // Until all pins are established even a failed bootstrap must not
        // recursively clean a path by name.
        let root = tempfile::Builder::new()
            .disable_cleanup(true)
            .prefix("harness-rust-")
            .permissions(Permissions::from_mode(0o700))
            .tempdir_in(base)?;
        let path = root.path();
        let root_pin = directory(path)?;
        let lease = private_file(&path.join("owner.lock"))?;
        lock(&lease)?;
        let repository = path.join("repository");
        let checkout = path.join(TREE);
        let profile = path.join("runtime-profile");
        for dir in [&profile, &repository, &path.join("managed-worktrees")] {
            verify_pin(path, &root_pin)?;
            fs::DirBuilder::new().mode(0o700).create(dir)?;
        }
        let profile_pin = directory(&profile)?;
        let services = path.join("services");
        let mut service_pins = Vec::new();
        for dir in [
            services.clone(),
            services.join("settings"),
            services.join("offline"),
        ] {
            verify_pin(path, &root_pin)?;
            fs::DirBuilder::new().mode(0o700).create(&dir)?;
            let pin = directory(&dir)?;
            service_pins.push((dir, pin));
        }
        for name in [
            ".tauri-settings-user-a",
            ".tauri-settings-user-b",
            ".tauri-settings-local-a",
            ".tauri-settings-local-b",
        ] {
            let path = services.join("settings").join(name);
            let pin = private_file(&path)?;
            service_pins.push((path, pin));
        }
        let database = profile.join("app.db");
        let database_pin = private_file(&database)?;
        seed_git(path, &root_pin, &repository, &checkout)?;
        let git = snapshot(path, root_pin.metadata()?.dev())?;
        // Capture the initial linked checkout for launch evidence. Persist its
        // registration before any SQL lifecycle change can reference it.
        let repository_pin = directory(&repository)?;
        let checkout_pin = OpenOptions::new()
            .read(true)
            .custom_flags(NO_LINKS | libc::O_DIRECTORY)
            .open(&checkout)?;
        let held = checkout_pin.metadata()?;
        let checkout_identity = format!("v2 {TREE} {} {}\n", held.dev(), held.ino()).into_bytes();
        let record = services.join("checkout.identity");
        let mut file = private_file(&record)?;
        file.write_all(&checkout_identity)?;
        file.sync_all()?;
        service_pins.push((record, file));
        let journal_path = services.join("rename.intent");
        let journal = private_file(&journal_path)?;
        service_pins.push((journal_path, journal.try_clone()?));
        let intent = services.join("managed.intent");
        let managed_journal = private_file(&intent)?;
        service_pins.push((intent, managed_journal.try_clone()?));
        let oid = rename::read_oid(&repository)?;
        let session = Self {
            journal,
            managed_journal,
            oid,
            repository_pin,
            checkout_pin,
            checkout_identity,
            root,
            root_pin,
            lease,
            profile_pin,
            services,
            service_pins,
            database_pin,
            database,
            repository,
            checkout,
            folders: Mutex::default(),
            seal: Mutex::new(Seal::new(git)),
        };
        session.verify_closed()?;
        Ok(session)
    }

    pub(super) fn roots(&self) -> (&File, &File) {
        (&self.repository_pin, &self.checkout_pin)
    }
    pub(super) fn services(&self) -> &Path {
        &self.services
    }
    pub(super) fn database(&self) -> &Path {
        &self.database
    }
    pub(super) fn repository(&self) -> &Path {
        &self.repository
    }
    pub(super) fn checkout(&self) -> &Path {
        &self.checkout
    }

    // A registered tree adds a small index, pointers and reflogs. Leave
    // room for the entire transition and compensation before writing intent.
    fn reserve_git_growth(&self) -> io::Result<()> {
        let seal = self.sealed()?;
        let bytes: u64 = seal
            .files
            .iter()
            .filter(|(p, s)| p.starts_with(&self.repository) && s.digest.is_some())
            .map(|(_, s)| s.size)
            .sum();
        require(bytes + 64 * 1024 <= MAX_BYTES && seal.files.len() + 32 <= MAX_ENTRIES)
    }

    pub(super) fn verify(&self) -> io::Result<()> {
        self.verify_files(true)
    }

    pub(super) fn verify_closed(&self) -> io::Result<()> {
        self.verify_files(false)
    }

    fn verify_files(&self, connected: bool) -> io::Result<()> {
        self.verify_base(connected)?;
        let state = self.sealed()?;
        require(
            state.managed.is_none()
                && self.managed_journal.metadata()?.len() == 0
                && state.pending.is_none()
                && self.journal.metadata()?.len() == 0,
        )?;
        require(self.observe()? == state.files)?;
        self.verify_base(connected)
    }

    pub(super) fn verify_base(&self, connected: bool) -> io::Result<()> {
        let root = self.root.path();
        verify_pin(root, &self.root_pin)?;
        verify_pin(&root.join("owner.lock"), &self.lease)?;
        verify_pin(&self.repository, &self.repository_pin)?;
        check_contents(
            &self.services.join("checkout.identity"),
            &self.checkout_identity,
        )?;
        let profile = root.join("runtime-profile");
        verify_pin(&profile, &self.profile_pin)?;
        verify_pin(&self.database, &self.database_pin)?;
        require(root.canonicalize()? == root)?;
        for (path, pin) in &self.service_pins {
            verify_pin(path, pin)?;
        }
        for entry in fs::read_dir(root)? {
            require(matches!(
                entry?.file_name().to_str(),
                Some(
                    "services"
                        | "owner.lock"
                        | "repository"
                        | "managed-worktrees"
                        | "runtime-profile"
                )
            ))?;
        }
        for entry in fs::read_dir(&profile)? {
            let entry = entry?;
            if entry.file_name() == "app.db" {
                continue;
            }
            require(
                connected
                    && matches!(
                        entry.file_name().to_str(),
                        Some("app.db-wal" | "app.db-shm")
                    ),
            )?;
            let meta = fs::symlink_metadata(entry.path())?;
            require(
                meta.is_file()
                    && meta.nlink() == 1
                    && meta.uid() == unsafe { libc::geteuid() }
                    && meta.mode() & 0o077 == 0,
            )?;
        }

        verify_pin(root, &self.root_pin)?;
        verify_pin(&profile, &self.profile_pin)?;
        verify_pin(&self.database, &self.database_pin)
    }
}

// Only remove known basenames relative to already pinned directories.
// Never recursively delete a live pathname, even after a successful check.
fn remove_pinned(parent: &File, name: &std::ffi::OsStr, expected: &fs::Metadata) -> io::Result<()> {
    use rustix::fs::{statat, unlinkat, AtFlags};
    let live = statat(parent, name, AtFlags::SYMLINK_NOFOLLOW)?;
    require(live.st_dev as u64 == expected.dev() && live.st_ino == expected.ino())?;
    let flags = if expected.is_dir() {
        AtFlags::REMOVEDIR
    } else {
        AtFlags::empty()
    };
    unlinkat(parent, name, flags)?;
    Ok(())
}

impl Profile {
    fn cleanup(&self) -> io::Result<()> {
        use rustix::fs::{openat, Mode, OFlags};
        self.verify_closed()?;
        // Observing primary edits does not grant deletion authority over them.
        require(self.sealed()?.revision == 0)?;
        let root = self.root.path();
        let device = self.root_pin.metadata()?.dev();
        // BTreeMap path order visits parents before their children. Retain
        // each descriptor until the last unlink to prevent inode reuse.
        let mut pins = BTreeMap::new();
        pins.insert(root.to_owned(), self.root_pin.try_clone()?);
        let git = self.sealed()?.files.clone();
        for (path, stamp) in &git {
            let parent = pins
                .get(path.parent().ok_or(io::ErrorKind::InvalidInput)?)
                .ok_or(io::ErrorKind::NotFound)?;
            let name = path.file_name().ok_or(io::ErrorKind::InvalidInput)?;
            let pin = File::from(openat(
                parent,
                name,
                OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
                Mode::empty(),
            )?);
            let stat = pin.metadata()?;
            require(
                stat.dev() == device && stat.ino() == stamp.inode && stat.mode() == stamp.mode,
            )?;
            pins.insert(path.clone(), pin);
        }
        self.verify_closed()?;
        for (path, pin) in &self.service_pins {
            pins.insert(path.clone(), pin.try_clone()?);
        }
        let offline = self.services.join("offline");
        let mut files = vec![];
        for entry in fs::read_dir(&offline)? {
            let entry = entry?;
            let name = entry.file_name();
            require(
                matches!(
                    name.to_str(),
                    Some(
                        "codex.json"
                            | "claude.json"
                            | "environment.json"
                            | "integrations.json"
                            | "stage"
                    )
                ) && entry.file_type()?.is_file(),
            )?;
            let file = File::from(openat(
                &pins[&offline],
                &name,
                OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
                Mode::empty(),
            )?);
            verify_pin(&entry.path(), &file)?;
            files.push((name, file));
        }
        for (name, file) in files {
            remove_pinned(&pins[&offline], &name, &file.metadata()?)?;
        }
        for (path, file) in self.service_pins.iter().rev() {
            remove_pinned(
                &pins[path.parent().ok_or(io::ErrorKind::InvalidInput)?],
                path.file_name().ok_or(io::ErrorKind::InvalidInput)?,
                &file.metadata()?,
            )?;
        }
        for path in git.keys().rev() {
            let parent = pins
                .get(path.parent().ok_or(io::ErrorKind::InvalidInput)?)
                .ok_or(io::ErrorKind::NotFound)?;
            remove_pinned(
                parent,
                path.file_name().ok_or(io::ErrorKind::InvalidInput)?,
                &pins[path].metadata()?,
            )?;
        }
        remove_pinned(
            &self.profile_pin,
            "app.db".as_ref(),
            &self.database_pin.metadata()?,
        )?;
        remove_pinned(
            &self.root_pin,
            "runtime-profile".as_ref(),
            &self.profile_pin.metadata()?,
        )?;
        remove_pinned(
            &self.root_pin,
            "owner.lock".as_ref(),
            &self.lease.metadata()?,
        )?;
        verify_pin(root, &self.root_pin)?;
        fs::remove_dir(root)
    }
}

impl Drop for Profile {
    fn drop(&mut self) {
        // Leave uncertain contents in place. TempDir cleanup stays disabled.
        let _ = self.cleanup();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn private_checkout_excludes_second_owner_and_cleans_up() {
        let session = Profile::create().unwrap();
        let root = session.root.path().to_owned();
        let contender = File::open(root.join("owner.lock")).unwrap();
        assert_eq!(
            lock(&contender).unwrap_err().kind(),
            io::ErrorKind::WouldBlock
        );
        assert_eq!(
            fs::read(session.checkout().join("README.md")).unwrap(),
            README
        );
        assert_eq!(
            fs::read(session.repository().join(".git/HEAD")).unwrap(),
            b"ref: refs/heads/main\n"
        );
        assert_eq!(session.database().metadata().unwrap().len(), 0);
        session.verify().unwrap();
        drop(session);
        assert!(!root.exists());
    }

    #[test]
    fn rejects_linked_files_rewritten_git_pointer_and_unknown_profile_entries() {
        let session = Profile::create().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let alias = dir.path().join("alias");
        fs::hard_link(session.database(), &alias).unwrap();
        assert!(session.verify().is_err());
        fs::remove_file(alias).unwrap();
        let wal = session.database().with_file_name("app.db-wal");
        symlink(dir.path(), &wal).unwrap();
        assert!(session.verify().is_err());
        fs::remove_file(&wal).unwrap();
        private_file(&wal).unwrap();
        session.verify().unwrap();
        assert!(session.verify_closed().is_err());
        fs::remove_file(wal).unwrap();
        let saved = dir.path().join("original.db");
        fs::rename(session.database(), &saved).unwrap();
        private_file(session.database()).unwrap();
        assert!(session.verify().is_err());
        fs::rename(saved, session.database()).unwrap();
        let unexpected = session.database().with_file_name("unexpected");
        fs::write(&unexpected, []).unwrap();
        assert!(session.verify().is_err());
        fs::remove_file(unexpected).unwrap();
        session.verify_closed().unwrap();
        let root = session.root.path().to_owned();
        let pointer = session.checkout().join(".git");
        fs::write(&pointer, "gitdir: /invalid\n").unwrap();
        assert!(session.verify().is_err());
        drop(session);
        assert!(pointer.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn replaced_root_is_never_removed() {
        let session = Profile::create().unwrap();
        let path = session.root.path().to_owned();
        let backup = tempfile::tempdir().unwrap();
        fs::rename(&path, backup.path().join("original")).unwrap();
        fs::create_dir(&path).unwrap();
        assert!(session.verify().is_err());
        drop(session);
        assert!(path.exists());
        fs::remove_dir(path).unwrap();
    }
}
