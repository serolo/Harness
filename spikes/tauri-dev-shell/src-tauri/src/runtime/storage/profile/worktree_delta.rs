//! Accept only the exact files of one disposable worktree or loose branch.
//! No Git command may run against the new checkout until it passes these checks.
use super::*;
use crate::runtime::workspace::managed::{valid_branch, valid_relative};
use transition::{read_bounded, reflog_line, ZERO};

pub(super) enum Change<'a> {
    Add { base: Option<&'a str> },
    Remove,
    DropBranch,
    CreateBranch { base: &'a str },
}

pub(super) const PACKED: &[u8] = b"# pack-refs with: peeled fully-peeled sorted \n";

fn log(path: &Path) -> io::Result<String> {
    let mut text =
        String::from_utf8(read_bounded(path, 1024)?).map_err(|_| io::ErrorKind::InvalidData)?;
    require(text.pop() == Some('\n'))?;
    Ok(text)
}

fn check_branch(
    git: &Path,
    before: &Snapshot,
    path: &Path,
    base: &str,
    hash: &str,
    oid: &[u8],
) -> io::Result<()> {
    let line = log(path)?;
    require(valid_branch(base))?;
    let reference = git.join("refs/heads").join(base);
    require(before.contains_key(&reference))?;
    check_contents(&reference, oid)?;
    reflog_line(&line, ZERO, hash, &format!("branch: Created from {hash}"))
}

// Verify Git object and index integrity within the disposable repository.
pub(super) fn check_sha1(actual: &[u8]) -> io::Result<()> {
    #[cfg(target_os = "macos")]
    {
        unsafe extern "C" {
            fn CC_SHA1(data: *const u8, len: u32, out: *mut u8) -> *mut u8;
        }
        let end = actual
            .len()
            .checked_sub(20)
            .ok_or(io::ErrorKind::InvalidData)?;
        let mut checksum = [0u8; 20];
        // SAFETY: the checked slice contains end bytes and CommonCrypto writes
        // exactly 20 bytes. This is Git's index checksum, never an authority.
        let result = unsafe {
            CC_SHA1(
                actual.as_ptr(),
                end.try_into().map_err(|_| io::ErrorKind::InvalidData)?,
                checksum.as_mut_ptr(),
            )
        };
        require(!result.is_null() && checksum == actual[end..])
    }
    #[cfg(not(target_os = "macos"))]
    Err(io::ErrorKind::Unsupported.into())
}

fn check_checkout(
    linked: &Path,
    checkout: &Path,
    branch: &str,
    hash: &str,
    oid: &[u8],
) -> io::Result<()> {
    check_contents(
        &checkout.join(".git"),
        format!("gitdir: {}\n", linked.display()).as_bytes(),
    )?;
    check_contents(
        &linked.join("gitdir"),
        format!("{}/.git\n", checkout.display()).as_bytes(),
    )?;
    check_contents(&linked.join("commondir"), b"../..\n")?;
    check_contents(
        &linked.join("HEAD"),
        format!("ref: refs/heads/{branch}\n").as_bytes(),
    )?;
    check_contents(&linked.join("ORIG_HEAD"), oid)?;
    let text = log(&linked.join("logs/HEAD"))?;
    let (first, second) = text.split_once('\n').ok_or(io::ErrorKind::InvalidData)?;
    // The initial HEAD assignment has no message or tab.
    reflog_line(&format!("{first}\t"), ZERO, hash, "")?;
    reflog_line(second, hash, hash, "reset: moving to HEAD")?;
    Ok(())
}

// Strip expected entries from the larger snapshot, in either direction.
// A parent may change its directory timestamps, never its identity or mode.
struct Delta {
    smaller: Snapshot,
    larger: Snapshot,
}

impl Delta {
    fn entry(&mut self, path: &Path, dir: bool) -> io::Result<()> {
        self.entry_mode(path, dir, 0)
    }
    fn entry_mode(&mut self, path: &Path, dir: bool, executable: u32) -> io::Result<()> {
        require(!self.smaller.contains_key(path))?;
        let stamp = self.larger.remove(path).ok_or(io::ErrorKind::InvalidData)?;
        let kind = if dir { libc::S_IFDIR } else { libc::S_IFREG };
        require(
            stamp.mode & libc::S_IFMT as u32 == kind as u32
                && stamp.mode & 0o7000 == 0
                && (dir
                    || if executable == 0 {
                        stamp.mode & 0o111 == 0
                    } else {
                        // A restrictive umask may remove group and other execute bits.
                        stamp.mode & 0o100 != 0
                    }),
        )
    }

    fn parent(&mut self, path: &Path) -> io::Result<()> {
        let old = self.smaller.get(path).ok_or(io::ErrorKind::InvalidData)?;
        let new = self
            .larger
            .get_mut(path)
            .ok_or(io::ErrorKind::InvalidData)?;
        require(old.inode == new.inode && old.mode == new.mode)?;
        *new = old.clone();
        Ok(())
    }

    fn namespace(&mut self, path: &Path, base: &Path) -> io::Result<()> {
        let mut dir = path;
        while dir != base && !self.smaller.contains_key(dir) {
            self.entry(dir, true)?;
            dir = dir.parent().ok_or(io::ErrorKind::InvalidData)?;
        }
        self.parent(dir)
    }

    fn drop_metadata(&mut self, git: &Path) -> io::Result<()> {
        // Apple Git rewrites config even without any tracking configuration,
        // and materializes an empty packed-refs file on the first deletion.
        self.parent(git)?;
        let config = git.join("config");
        let prior = self
            .larger
            .remove(&config)
            .ok_or(io::ErrorKind::InvalidData)?;
        let current = self
            .smaller
            .remove(&config)
            .ok_or(io::ErrorKind::InvalidData)?;
        require(
            prior.digest.is_some() && prior.digest == current.digest && prior.mode == current.mode,
        )?;
        let packed = git.join("packed-refs");
        check_contents(&packed, PACKED)?;
        let current = self
            .smaller
            .remove(&packed)
            .ok_or(io::ErrorKind::InvalidData)?;
        if let Some(prior) = self.larger.remove(&packed) {
            require(prior.mode == current.mode)?;
        }
        Ok(())
    }
}

pub(super) fn validate(
    root: &Path,
    before: &Snapshot,
    after: &Snapshot,
    relative: &str,
    branch: &str,
    oid: &[u8],
    change: Change<'_>,
) -> io::Result<()> {
    require(valid_relative(relative) && valid_branch(branch))?;
    require(!branch.eq_ignore_ascii_case("main"))?;
    let hash = std::str::from_utf8(oid)
        .ok()
        .and_then(|s| s.strip_suffix('\n'))
        .ok_or(io::ErrorKind::InvalidData)?;
    require(hash.len() == 40 && hash.bytes().all(|c| c.is_ascii_hexdigit()))?;
    let git = root.join("repository/.git");

    // Delta equality below keeps the verified primary HEAD unchanged.
    let refs = git.join("refs/heads");
    let logs = git.join("logs/refs/heads");
    let reference = refs.join(branch);
    let reflog = logs.join(branch);
    let trees = root.join("managed-worktrees");
    let checkout = trees.join(relative);
    let registrations = git.join("worktrees");
    let linked = registrations.join(relative);
    let (smaller, larger) = match change {
        Change::Remove | Change::DropBranch => (after, before),
        _ => (before, after),
    };
    let mut delta = Delta {
        smaller: smaller.clone(),
        larger: larger.clone(),
    };
    if matches!(change, Change::Add { .. } | Change::Remove) {
        delta.entry(&checkout, true)?;
        let objects = objects::load(&git, before)?;
        let files = objects.files(hash)?;
        let mut dirs = std::collections::BTreeSet::new();
        for (relative, (mode, blob)) in &files {
            let path = checkout.join(relative);
            if matches!(change, Change::Add { .. }) {
                check_contents(&path, objects.blob(blob)?)?;
            }
            dirs.extend(
                relative
                    .ancestors()
                    .skip(1)
                    .filter(|p| !p.as_os_str().is_empty()),
            );
            delta.entry_mode(&path, false, mode & 0o111)?;
        }
        for dir in dirs {
            delta.entry(&checkout.join(dir), true)?;
        }
        if matches!(change, Change::Add { .. }) {
            require(primary_delta::index(&linked.join("index"), &objects)? == files)?;
        }
        delta.entry(&checkout.join(".git"), false)?;
        delta.entry(&linked, true)?;
        delta.entry(&linked.join("logs"), true)?;
        for name in [
            "HEAD",
            "ORIG_HEAD",
            "commondir",
            "gitdir",
            "index",
            "logs/HEAD",
        ] {
            delta.entry(&linked.join(name), false)?;
        }
        delta.parent(&trees)?;
        delta.namespace(&registrations, &git)?;
        if let Change::Add { .. } = change {
            check_checkout(&linked, &checkout, branch, hash, oid)?;
        }
    } else {
        require(!after.contains_key(&checkout) && !after.contains_key(&linked))?;
    }
    if !matches!(change, Change::DropBranch) {
        check_contents(&reference, oid)?;
        require(after.contains_key(&reference) && after.contains_key(&reflog))?;
    }
    match change {
        Change::Add { base: Some(_), .. } | Change::CreateBranch { .. } | Change::DropBranch => {
            for (file, base) in [(&reference, &refs), (&reflog, &logs)] {
                delta.entry(file, false)?;
                delta.namespace(file.parent().ok_or(io::ErrorKind::InvalidData)?, base)?;
            }
            if let Change::Add {
                base: Some(base), ..
            }
            | Change::CreateBranch { base } = change
            {
                check_branch(&git, before, &reflog, base, hash, oid)?;
            } else {
                delta.drop_metadata(&git)?;
            }
        }
        Change::Add { base: None, .. } => {
            delta.parent(reference.parent().ok_or(io::ErrorKind::InvalidData)?)?
        }
        Change::Remove => {}
    }
    require(delta.smaller == delta.larger)
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use crate::runtime::workspace::process::git;

    fn fixture() -> (TempDir, PathBuf, File, u64, Vec<u8>) {
        let tmp = tempfile::Builder::new()
            .permissions(Permissions::from_mode(0o700))
            .tempdir()
            .unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let root_pin = directory(&root).unwrap();
        let device = root_pin.metadata().unwrap().dev();
        let repo = root.join("repository");
        for dir in [&repo, &root.join("managed-worktrees")] {
            fs::DirBuilder::new().mode(0o700).create(dir).unwrap();
        }
        seed_git(&root, &root_pin, &repo, &root.join(TREE)).unwrap();
        let oid = fs::read(repo.join(".git/refs/heads/main")).unwrap();
        (tmp, root, directory(&repo).unwrap(), device, oid)
    }

    #[test]
    fn accepts_only_expected_git_transitions() {
        let (_tmp, root, repo, device, oid) = fixture();
        let observe = || snapshot(&root, device).unwrap();
        let run = |args: &[&str]| git(&repo, args, &|| true).unwrap();
        let target = root.join("managed-worktrees/example");
        let path = target.to_str().unwrap();
        let commit = std::str::from_utf8(&oid).unwrap().trim_end();
        for branch in ["topic", "feature/existing-parent", "new/team/nested"] {
            let check = |before: &Snapshot, after: &Snapshot, change| {
                validate(&root, before, after, "example", branch, &oid, change).unwrap()
            };
            let before = observe();
            run(&["worktree", "add", "--no-track", "-b", branch, path, commit]);
            let added = observe();
            check(&before, &added, Change::Add { base: Some("main") });
            run(&["worktree", "remove", path]);
            let removed = observe();
            check(&added, &removed, Change::Remove);
            run(&["worktree", "add", path, branch]);
            let restored = observe();
            check(&removed, &restored, Change::Add { base: None });
            run(&["worktree", "remove", path]);
            let removed = observe();
            check(&restored, &removed, Change::Remove);
            run(&["branch", "-D", branch]);
            let dropped = observe();
            check(&removed, &dropped, Change::DropBranch);
            run(&["branch", "--no-track", branch, commit]);
            check(&dropped, &observe(), Change::CreateBranch { base: BRANCH });
        }
        let path = root.join(TREE);
        let before = observe();
        run(&["worktree", "remove", path.to_str().unwrap()]);
        let removed = observe();
        validate(
            &root,
            &before,
            &removed,
            "development",
            BRANCH,
            &oid,
            Change::Remove,
        )
        .unwrap();
        run(&["worktree", "add", path.to_str().unwrap(), BRANCH]);
        validate(
            &root,
            &removed,
            &observe(),
            "development",
            BRANCH,
            &oid,
            Change::Add { base: None },
        )
        .unwrap();
    }

    #[test]
    fn rejects_changed_files_and_unexpected_entries() {
        let (_tmp, root, repo, device, oid) = fixture();
        let target = root.join("managed-worktrees/example");
        let before = snapshot(&root, device).unwrap();
        git(
            &repo,
            &[
                "worktree",
                "add",
                "--no-track",
                "-b",
                "topic",
                target.to_str().unwrap(),
                std::str::from_utf8(&oid).unwrap().trim_end(),
            ],
            &|| true,
        )
        .unwrap();
        let check = || {
            validate(
                &root,
                &before,
                &snapshot(&root, device).unwrap(),
                "example",
                "topic",
                &oid,
                Change::Add { base: Some("main") },
            )
        };
        check().unwrap();
        fs::write(target.join("extra"), b"unexpected").unwrap();
        assert!(check().is_err());
        fs::remove_file(target.join("extra")).unwrap();
        check().unwrap();
        for name in [
            "managed-worktrees/example/.git",
            "repository/.git/worktrees/example/HEAD",
            "repository/.git/worktrees/example/logs/HEAD",
            "repository/.git/worktrees/example/index",
            "repository/.git/logs/refs/heads/topic",
        ] {
            let path = root.join(name);
            let original = fs::read(&path).unwrap();
            let mut corrupt = original.clone();
            *corrupt.last_mut().unwrap() ^= 1;
            fs::write(&path, corrupt).unwrap();
            assert!(check().is_err(), "{name}");
            fs::write(&path, original).unwrap();
            check().unwrap();
        }
        fs::write(target.join("README.md"), b"other").unwrap();
        assert!(check().is_err());
    }
}
