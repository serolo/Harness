use std::{
    ffi::{CStr, CString},
    fs::{File, Metadata},
    io::{self, Read},
    mem::MaybeUninit,
    os::{
        fd::{AsRawFd, FromRawFd, RawFd},
        unix::fs::MetadataExt,
    },
};

const MAX_PATH_BYTES: usize = 4 * 1024;
const MAX_HEAD_BYTES: usize = 4 * 1024;
const DIRECTORY_FLAGS: libc::c_int =
    libc::O_RDONLY | libc::O_CLOEXEC | libc::O_DIRECTORY | libc::O_NOFOLLOW;
const HEAD_FLAGS: libc::c_int =
    libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK;

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum RepositoryReadError {
    Unavailable,
    DirectoryChanged,
}

/// Owns the one checkout selected at launch. The `.git` pin is populated only after the first
/// authorized project lookup. Holding descriptors prevents deleted directories from being reused
/// as the pinned identity.
pub(crate) struct VerifiedRepository {
    approved_path: String,
    root: File,
    git_dir: Option<File>,
    uid: libc::uid_t,
}

impl VerifiedRepository {
    pub(crate) fn pin(approved_path: String) -> io::Result<Self> {
        let uid = unsafe { libc::geteuid() };
        let root = open_checkout(&approved_path, uid)?;
        Ok(Self {
            approved_path,
            root,
            git_dir: None,
            uid,
        })
    }

    pub(crate) fn approved_path(&self) -> &str {
        &self.approved_path
    }

    /// The supervisor calls this only after the active imported project matches the pinned path.
    pub(crate) fn read_branch(&mut self) -> Result<String, RepositoryReadError> {
        use RepositoryReadError::{DirectoryChanged, Unavailable};

        let device = self.check_checkout_identity()?;
        let git_dir = open_git_dir(&self.root, device, self.uid).map_err(|_| {
            if self.git_dir.is_some() {
                DirectoryChanged
            } else {
                Unavailable
            }
        })?;
        if let Some(pinned) = self.git_dir.as_ref() {
            check_same_directory(pinned, &git_dir).map_err(|_| DirectoryChanged)?;
        } else {
            self.git_dir = Some(git_dir);
        }
        let pinned = self.git_dir.as_ref().ok_or(Unavailable)?;
        let head = read_head(pinned, device, self.uid);

        // Check again even if HEAD was invalid. Directory replacement must revoke the grant
        // independently of the new directory's contents.
        self.check_checkout_identity()?;
        let current_git_dir =
            open_git_dir(&self.root, device, self.uid).map_err(|_| DirectoryChanged)?;
        check_same_directory(pinned, &current_git_dir).map_err(|_| DirectoryChanged)?;
        head.and_then(|head| head.confirm(pinned, device, self.uid))
            .map_err(|_| Unavailable)
    }

    fn check_checkout_identity(&self) -> Result<u64, RepositoryReadError> {
        let check = || {
            let current = open_checkout(&self.approved_path, self.uid)?;
            check_same_directory(&self.root, &current)
        };
        check().map_err(|_| RepositoryReadError::DirectoryChanged)
    }
}

fn rejected() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "repository metadata rejected")
}

fn open_at(parent: RawFd, name: &CStr, flags: libc::c_int) -> io::Result<File> {
    // `name` is a C string and no creation flag is supplied. On success we uniquely own the fd.
    let fd = unsafe { libc::openat(parent, name.as_ptr(), flags) };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}

fn stat_at(parent: &File, name: &CStr) -> io::Result<libc::stat> {
    let mut metadata = MaybeUninit::uninit();
    // The kernel fully initializes the output only on success. Never follow a leaf symlink.
    let result = unsafe {
        libc::fstatat(
            parent.as_raw_fd(),
            name.as_ptr(),
            metadata.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    };
    if result != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { metadata.assume_init() })
}

#[cfg(target_os = "macos")]
fn require_local(file: &File) -> io::Result<()> {
    let mut info = MaybeUninit::<libc::statfs>::uninit();
    // `fstatfs` describes the mount of the held descriptor, not of a path resolved again.
    if unsafe { libc::fstatfs(file.as_raw_fd(), info.as_mut_ptr()) } != 0 {
        return Err(io::Error::last_os_error());
    }
    if unsafe { info.assume_init() }.f_flags & libc::MNT_LOCAL as u32 == 0 {
        return Err(rejected());
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn require_local(_file: &File) -> io::Result<()> {
    Err(rejected())
}

fn open_checkout(path: &str, uid: libc::uid_t) -> io::Result<File> {
    let components = path.strip_prefix('/').ok_or_else(rejected)?;
    if path.len() > MAX_PATH_BYTES || path.chars().any(char::is_control) {
        return Err(rejected());
    }
    let mut directory = open_at(libc::AT_FDCWD, c"/", DIRECTORY_FLAGS)?;
    require_local(&directory)?;
    for component in components.split('/') {
        if matches!(component, "" | "." | "..") {
            return Err(rejected());
        }
        let component = CString::new(component).map_err(|_| rejected())?;
        directory = open_at(directory.as_raw_fd(), &component, DIRECTORY_FLAGS)?;
        let metadata = directory.metadata()?;
        require_local(&directory)?;
        // Permit root-owned system ancestors and sticky temporary directories. The selected
        // checkout itself must be owned by this local user and have no group/world write bit.
        if (metadata.uid() != 0 && metadata.uid() != uid)
            || (metadata.mode() & 0o022 != 0 && metadata.mode() & 0o1000 == 0)
        {
            return Err(rejected());
        }
    }
    if !owned_entry(&directory.metadata()?, uid) {
        return Err(rejected());
    }
    Ok(directory)
}

fn owned_entry(metadata: &Metadata, uid: libc::uid_t) -> bool {
    metadata.uid() == uid && metadata.mode() & 0o022 == 0
}

fn open_git_dir(root: &File, device: u64, uid: libc::uid_t) -> io::Result<File> {
    let directory = open_at(root.as_raw_fd(), c".git", DIRECTORY_FLAGS)?;
    let metadata = directory.metadata()?;
    if !owned_entry(&metadata, uid) || metadata.dev() != device {
        return Err(rejected());
    }
    require_local(&directory)?;
    Ok(directory)
}

fn check_same_directory(pinned: &File, current: &File) -> io::Result<u64> {
    let pinned = pinned.metadata()?;
    let current = current.metadata()?;
    if pinned.dev() != current.dev() || pinned.ino() != current.ino() {
        return Err(rejected());
    }
    Ok(pinned.dev())
}

fn no_redirects(git_dir: &File) -> io::Result<()> {
    for name in [c"gitdir", c"commondir"] {
        match stat_at(git_dir, name) {
            Err(error) if error.raw_os_error() == Some(libc::ENOENT) => (),
            _ => return Err(rejected()),
        }
    }
    Ok(())
}

fn valid_head_entry(metadata: &Metadata, device: u64, uid: libc::uid_t) -> bool {
    metadata.is_file()
        && metadata.dev() == device
        && metadata.nlink() == 1
        && owned_entry(metadata, uid)
        && metadata.len() <= MAX_HEAD_BYTES as u64
}

fn stat_matches_head(named: &libc::stat, opened: &Metadata) -> bool {
    named.st_mode as u32 == opened.mode()
        && named.st_dev as u64 == opened.dev()
        && named.st_ino == opened.ino()
        && named.st_nlink as u64 == opened.nlink()
        && named.st_uid == opened.uid()
        && u64::try_from(named.st_size).ok() == Some(opened.len())
        && named.st_mtime == opened.mtime()
        && named.st_mtime_nsec == opened.mtime_nsec()
        && named.st_ctime == opened.ctime()
        && named.st_ctime_nsec == opened.ctime_nsec()
}

struct HeadRead {
    file: File,
    before: Metadata,
    branch: String,
}

impl HeadRead {
    fn confirm(self, git_dir: &File, device: u64, uid: libc::uid_t) -> io::Result<String> {
        let after = self.file.metadata()?;
        // Git can replace HEAD atomically. Confirm the name's target and version after the
        // directory checks so the caller never receives a value from a displaced file.
        if !valid_head_entry(&after, device, uid)
            || self.before.len() != after.len()
            || self.before.mtime() != after.mtime()
            || self.before.mtime_nsec() != after.mtime_nsec()
            || self.before.ctime() != after.ctime()
            || self.before.ctime_nsec() != after.ctime_nsec()
            || !stat_matches_head(&stat_at(git_dir, c"HEAD")?, &after)
        {
            return Err(rejected());
        }
        no_redirects(git_dir)?;
        Ok(self.branch)
    }
}

fn read_head(git_dir: &File, device: u64, uid: libc::uid_t) -> io::Result<HeadRead> {
    no_redirects(git_dir)?;
    let named = stat_at(git_dir, c"HEAD")?;
    if named.st_mode & libc::S_IFMT != libc::S_IFREG
        || named.st_nlink != 1
        || named.st_uid != uid
        || named.st_mode & 0o022 != 0
        || named.st_dev as u64 != device
        || !(0..=MAX_HEAD_BYTES as i64).contains(&named.st_size)
    {
        return Err(rejected());
    }
    // O_NONBLOCK makes even a FIFO substituted between the checks safe to open. Do not read
    // until type, ownership, local mount and the name's previously observed identity match.
    let mut file = open_at(git_dir.as_raw_fd(), c"HEAD", HEAD_FLAGS)?;
    let before = file.metadata()?;
    if !valid_head_entry(&before, device, uid) || !stat_matches_head(&named, &before) {
        return Err(rejected());
    }
    require_local(&file)?;
    let mut contents = Vec::new();
    (&mut file)
        .take((MAX_HEAD_BYTES + 1) as u64)
        .read_to_end(&mut contents)?;
    if contents.len() as u64 != before.len() {
        return Err(rejected());
    }
    Ok(HeadRead {
        file,
        before,
        branch: parse_head(&contents)
            .map(str::to_owned)
            .ok_or_else(rejected)?,
    })
}

fn parse_head(contents: &[u8]) -> Option<&str> {
    let line = contents.strip_suffix(b"\n")?;
    if matches!(line.len(), 40 | 64) && line.iter().all(u8::is_ascii_hexdigit) {
        return Some("HEAD");
    }
    let branch = std::str::from_utf8(line.strip_prefix(b"ref: refs/heads/")?).ok()?;
    (branch != "HEAD"
        && !branch.starts_with('-')
        && !branch.ends_with('.')
        && !branch.contains("..")
        && branch
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-' | b'/'))
        && branch.split('/').all(|component| {
            !component.is_empty() && !component.starts_with('.') && !component.ends_with(".lock")
        }))
    .then_some(branch)
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::symlink, path::Path};

    fn fixture() -> (tempfile::TempDir, std::path::PathBuf) {
        let temporary = tempfile::tempdir().unwrap();
        let checkout = temporary.path().canonicalize().unwrap().join("checkout");
        fs::create_dir(&checkout).unwrap();
        (temporary, checkout)
    }

    fn pin(checkout: &Path) -> VerifiedRepository {
        VerifiedRepository::pin(checkout.to_str().unwrap().to_owned()).unwrap()
    }

    #[test]
    fn reads_attached_unborn_and_detached_without_resolving_refs() {
        let (_temporary, checkout) = fixture();
        let mut grant = pin(&checkout);
        assert_eq!(grant.read_branch(), Err(RepositoryReadError::Unavailable));
        let git_dir = checkout.join(".git");
        fs::create_dir(&git_dir).unwrap();
        fs::write(git_dir.join("HEAD"), "ref: refs/heads/feature/a-1.2\n").unwrap();
        assert_eq!(grant.read_branch().as_deref(), Ok("feature/a-1.2"));
        fs::write(git_dir.join("HEAD.lock"), format!("{}\n", "a".repeat(64))).unwrap();
        fs::rename(git_dir.join("HEAD.lock"), git_dir.join("HEAD")).unwrap();
        assert_eq!(grant.read_branch().as_deref(), Ok("HEAD"));
        assert_eq!(grant.approved_path(), checkout.to_str().unwrap());
    }

    #[test]
    fn rejects_unsafe_paths_and_directory_replacement() {
        let (temporary, checkout) = fixture();
        let alias = temporary.path().canonicalize().unwrap().join("alias");
        symlink(&checkout, &alias).unwrap();
        assert!(VerifiedRepository::pin(alias.to_str().unwrap().to_owned()).is_err());
        assert!(VerifiedRepository::pin(format!("{}/../checkout", checkout.display())).is_err());
        let mut grant = pin(&checkout);
        fs::rename(&checkout, checkout.with_extension("old")).unwrap();
        fs::create_dir(&checkout).unwrap();
        assert_eq!(
            grant.read_branch(),
            Err(RepositoryReadError::DirectoryChanged)
        );

        let mut fresh_grant = pin(&checkout);
        let git_dir = checkout.join(".git");
        fs::create_dir(&git_dir).unwrap();
        fs::write(git_dir.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        assert_eq!(fresh_grant.read_branch().as_deref(), Ok("main"));
        fs::rename(&git_dir, checkout.join(".previous-git")).unwrap();
        fs::create_dir(&git_dir).unwrap();
        fs::write(git_dir.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        assert_eq!(
            fresh_grant.read_branch(),
            Err(RepositoryReadError::DirectoryChanged)
        );
    }

    #[test]
    fn rejects_git_pointer_and_redirection_markers() {
        let (_temporary, checkout) = fixture();
        let mut grant = pin(&checkout);
        let git_dir = checkout.join(".git");
        let target = checkout.join("target");
        fs::create_dir(&target).unwrap();
        fs::write(target.join("HEAD"), "ref: refs/heads/other\n").unwrap();
        symlink(&target, &git_dir).unwrap();
        assert_eq!(grant.read_branch(), Err(RepositoryReadError::Unavailable));
        fs::remove_file(&git_dir).unwrap();
        fs::write(&git_dir, "gitdir: target\n").unwrap();
        assert_eq!(grant.read_branch(), Err(RepositoryReadError::Unavailable));
        fs::remove_file(&git_dir).unwrap();
        fs::create_dir(&git_dir).unwrap();
        fs::write(git_dir.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        for name in ["gitdir", "commondir"] {
            symlink("nonexistent", git_dir.join(name)).unwrap();
            assert_eq!(grant.read_branch(), Err(RepositoryReadError::Unavailable));
            fs::remove_file(git_dir.join(name)).unwrap();
        }
    }

    #[test]
    fn rejects_head_symlinks_hardlinks_and_special_files() {
        let (_temporary, checkout) = fixture();
        let git_dir = checkout.join(".git");
        fs::create_dir(&git_dir).unwrap();
        let mut grant = pin(&checkout);
        let target = checkout.join("target");
        let head = git_dir.join("HEAD");
        fs::write(&target, "ref: refs/heads/other\n").unwrap();
        symlink(&target, &head).unwrap();
        assert_eq!(grant.read_branch(), Err(RepositoryReadError::Unavailable));
        fs::remove_file(&head).unwrap();
        fs::hard_link(&target, &head).unwrap();
        assert_eq!(grant.read_branch(), Err(RepositoryReadError::Unavailable));
        fs::remove_file(&head).unwrap();
        let fifo_path = CString::new(head.to_str().unwrap()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(fifo_path.as_ptr(), 0o600) }, 0);
        assert_eq!(grant.read_branch(), Err(RepositoryReadError::Unavailable));
        fs::remove_file(&head).unwrap();
        fs::create_dir(&head).unwrap();
        assert_eq!(grant.read_branch(), Err(RepositoryReadError::Unavailable));
    }

    #[test]
    fn rejects_group_writable_and_oversized_head() {
        use std::os::unix::fs::PermissionsExt;

        let (_temporary, checkout) = fixture();
        let git_dir = checkout.join(".git");
        fs::create_dir(&git_dir).unwrap();
        let head = git_dir.join("HEAD");
        fs::write(&head, "ref: refs/heads/main\n").unwrap();
        fs::set_permissions(&head, fs::Permissions::from_mode(0o660)).unwrap();
        let mut grant = pin(&checkout);
        assert_eq!(grant.read_branch(), Err(RepositoryReadError::Unavailable));
        fs::set_permissions(&head, fs::Permissions::from_mode(0o600)).unwrap();
        fs::write(
            &head,
            format!("ref: refs/heads/{}\n", "a".repeat(MAX_HEAD_BYTES)),
        )
        .unwrap();
        assert_eq!(grant.read_branch(), Err(RepositoryReadError::Unavailable));
    }

    #[test]
    fn discards_head_replaced_between_read_and_confirmation() {
        let (_temporary, checkout) = fixture();
        let git_dir = checkout.join(".git");
        fs::create_dir(&git_dir).unwrap();
        fs::write(git_dir.join("HEAD"), "ref: refs/heads/old\n").unwrap();
        let grant = pin(&checkout);
        let device = grant.root.metadata().unwrap().dev();
        let descriptor = open_git_dir(&grant.root, device, grant.uid).unwrap();
        let snapshot = read_head(&descriptor, device, grant.uid).unwrap();

        fs::write(git_dir.join("HEAD.lock"), "ref: refs/heads/new\n").unwrap();
        fs::rename(git_dir.join("HEAD.lock"), git_dir.join("HEAD")).unwrap();

        assert!(snapshot.confirm(&descriptor, device, grant.uid).is_err());
    }

    #[test]
    fn accepts_only_one_bounded_subset_of_branch_ref_syntax() {
        assert_eq!(
            parse_head(format!("{}\n", "b".repeat(40)).as_bytes()),
            Some("HEAD")
        );
        for input in [
            "ref: refs/heads/\n",
            "ref: refs/tags/main\n",
            "ref: refs/heads/main\nref: refs/heads/other\n",
            "ref: refs/heads/main",
            "ref: refs/heads/main\r\n",
            "ref: refs/heads/a//b\n",
            "ref: refs/heads/a/../b\n",
            "ref: refs/heads/a/.b\n",
            "ref: refs/heads/a.lock/b\n",
            "ref: refs/heads/a.\n",
            "ref: refs/heads/-a\n",
            "ref: refs/heads/HEAD\n",
            "ref: refs/heads/@{b}\n",
            "ref: refs/heads/a b\n",
        ] {
            assert_eq!(parse_head(input.as_bytes()), None);
        }
    }
}
