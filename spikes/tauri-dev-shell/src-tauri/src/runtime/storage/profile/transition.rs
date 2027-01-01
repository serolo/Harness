//! The disposable branch is a loose ref. Rename must preserve all objects,
//! checkout contents, registration, index and primary branch.
use super::*;
use sha2::{Digest, Sha256};

const CONFIG: &str = ".git/config";
const HEAD_LOG: &str = ".git/worktrees/development/logs/HEAD";
const LOG_DIR: &str = ".git/logs/refs/heads/feature";
const REF_DIR: &str = ".git/refs/heads/feature";
const MAX_LOG: u64 = 8 * 1024 * 1024;
pub(super) const ZERO: &str = "0000000000000000000000000000000000000000";

pub(super) fn read_bounded(path: &Path, limit: u64) -> io::Result<Vec<u8>> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(NO_LINKS | libc::O_NONBLOCK)
        .open(path)?;
    let held = file.metadata()?;
    require(
        held.is_file()
            && held.len() <= limit
            && held.nlink() == 1
            && held.uid() == unsafe { libc::geteuid() },
    )?;
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes)?;
    let live = path.symlink_metadata()?;
    require(
        bytes.len() as u64 == held.len()
            && held.dev() == live.dev()
            && held.ino() == live.ino()
            && held.ctime() == live.ctime()
            && held.ctime_nsec() == live.ctime_nsec(),
    )?;
    Ok(bytes)
}

pub(super) fn digest(path: &Path) -> io::Result<Option<[u8; 32]>> {
    let limit = if path.ends_with(CONFIG) {
        4096
    } else {
        MAX_LOG
    };
    Ok(Some(Sha256::digest(read_bounded(path, limit)?).into()))
}

fn leaf(branch: &str) -> io::Result<&str> {
    let value = branch
        .strip_prefix("feature/")
        .ok_or(io::ErrorKind::InvalidInput)?;
    require(
        (1..=63).contains(&value.len())
            && !value.starts_with('-')
            && value
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-'),
    )?;
    Ok(value)
}

fn stamp<'a>(snapshot: &'a Snapshot, path: &Path) -> io::Result<&'a Stamp> {
    snapshot
        .get(path)
        .ok_or_else(|| io::ErrorKind::InvalidData.into())
}

fn appended<'a>(bytes: &'a [u8], prior: &Stamp, latest: &Stamp) -> io::Result<&'a str> {
    require(
        prior.inode == latest.inode
            && bytes.len() as u64 == latest.size
            && prior.size <= latest.size
            && latest.size - prior.size <= 1024,
    )?;
    let (prefix, tail) = bytes.split_at(prior.size as usize);
    require(
        prior.digest == Some(Sha256::digest(prefix).into())
            && latest.digest == Some(Sha256::digest(bytes).into()),
    )?;
    std::str::from_utf8(tail).map_err(|_| io::ErrorKind::InvalidData.into())
}

pub(super) fn reflog_line(line: &str, from: &str, to: &str, message: &str) -> io::Result<()> {
    let prefix =
        format!("{from} {to} Harness Tauri Development <tauri-dev-shell@example.invalid> ");
    let (clock, note) = line
        .strip_prefix(&prefix)
        .and_then(|s| s.split_once('\t'))
        .ok_or(io::ErrorKind::InvalidData)?;
    let (seconds, offset) = clock.split_once(' ').ok_or(io::ErrorKind::InvalidData)?;
    require(
        note == message
            && seconds.len() <= 12
            && seconds.parse::<u64>().is_ok()
            && offset.len() == 5
            && offset.starts_with(['+', '-'])
            && offset[1..].bytes().all(|c| c.is_ascii_digit()),
    )
}

pub(super) fn validate(
    root: &Path,
    before: &Snapshot,
    after: &Snapshot,
    old: &str,
    new: &str,
    oid: &[u8],
) -> io::Result<()> {
    let repo = root.join("repository");
    let linked = repo.join(".git/worktrees/development");
    let old_leaf = leaf(old)?;
    let new_leaf = leaf(new)?;
    let old_ref = repo.join(REF_DIR).join(old_leaf);
    let new_ref = repo.join(REF_DIR).join(new_leaf);
    let old_log = repo.join(LOG_DIR).join(old_leaf);
    let new_log = repo.join(LOG_DIR).join(new_leaf);
    let head_log = repo.join(HEAD_LOG);
    let hash = std::str::from_utf8(oid)
        .ok()
        .and_then(|s| s.strip_suffix('\n'))
        .ok_or(io::ErrorKind::InvalidData)?;
    require(hash.len() == 40 && hash.bytes().all(|c| c.is_ascii_hexdigit()))?;
    // main may advance independently. Its stamp must remain unchanged below.
    // The complete delta below keeps the verified primary HEAD unchanged.
    check_contents(
        &root.join(TREE).join(".git"),
        format!("gitdir: {}\n", linked.display()).as_bytes(),
    )?;
    check_contents(
        &linked.join("gitdir"),
        format!("{}/{TREE}/.git\n", root.display()).as_bytes(),
    )?;
    check_contents(&linked.join("commondir"), b"../..\n")?;
    check_contents(
        &linked.join("HEAD"),
        format!("ref: refs/heads/{new}\n").as_bytes(),
    )?;
    check_contents(&new_ref, oid)?;
    if old == new {
        return require(before == after);
    }
    require(
        before.len() == after.len()
            && before.contains_key(&old_ref)
            && !before.contains_key(&new_ref)
            && !before.contains_key(&new_log)
            && !after.contains_key(&old_ref)
            && !after.contains_key(&old_log),
    )?;
    let parents = [
        ".git",
        ".git/logs/refs",
        ".git/logs/refs/heads",
        ".git/refs/heads",
        ".git/worktrees/development",
    ]
    .map(|s| repo.join(s));
    for (path, prior) in before {
        let target = if path == &old_ref {
            &new_ref
        } else if path == &old_log {
            &new_log
        } else {
            path
        };
        let latest = stamp(after, target)?;
        require(prior.mode == latest.mode)?;
        if prior == latest {
            continue;
        }
        // Apple Git recreates the two empty namespace directories, rewrites
        // config byte-for-byte and replaces the loose ref and linked HEAD.
        if parents.contains(path) {
            require(prior.inode == latest.inode)?
        } else if path == &repo.join(CONFIG) {
            require(prior.digest.is_some() && prior.digest == latest.digest)?
        } else if path == &old_log || path == &head_log {
            let bytes = read_bounded(target, MAX_LOG)?;
            let tail = appended(&bytes, prior, latest)?;
            let note = format!("Branch: renamed refs/heads/{old} to refs/heads/{new}");
            let lines = tail
                .strip_suffix('\n')
                .ok_or(io::ErrorKind::InvalidData)?
                .split('\n')
                .collect::<Vec<_>>();
            if path == &old_log {
                require(lines.len() == 1)?;
                reflog_line(lines[0], hash, hash, &note)?;
            } else {
                require(lines.len() == 2)?;
                reflog_line(lines[0], hash, ZERO, &note)?;
                reflog_line(lines[1], ZERO, hash, &note)?;
            }
        } else {
            require(
                path == &old_ref
                    || path == &linked.join("HEAD")
                    || path == &repo.join(REF_DIR)
                    || path == &repo.join(LOG_DIR),
            )?;
        }
    }
    require(
        stamp(before, &old_log)?.size < stamp(after, &new_log)?.size
            && stamp(before, &head_log)?.size < stamp(after, &head_log)?.size,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::workspace::process::git;

    #[test]
    fn permits_only_git_rename_and_its_reverse() {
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
        let tree = File::open(root.join(TREE)).unwrap();
        let oid = fs::read(repo.join(".git/refs/heads/main")).unwrap();
        let observe = || snapshot(&root, device).unwrap();
        let original = observe();
        let next = "feature/renamed-1";
        validate(&root, &original, &original, BRANCH, BRANCH, &oid).unwrap();
        git(&tree, &["branch", "-m", BRANCH, next], &|| true).unwrap();
        let renamed = observe();
        validate(&root, &original, &renamed, BRANCH, next, &oid).unwrap();
        assert!(validate(&root, &original, &renamed, BRANCH, "feature/../main", &oid).is_err());
        assert!(validate(&root, &original, &renamed, BRANCH, next, b"untrusted").is_err());
        git(&tree, &["branch", "-m", next, BRANCH], &|| true).unwrap();
        let restored = observe();
        validate(&root, &renamed, &restored, next, BRANCH, &oid).unwrap();
        assert!(validate(&root, &original, &restored, BRANCH, BRANCH, &oid).is_err());
        let log = repo.join(HEAD_LOG);
        let mut data = fs::read(&log).unwrap();
        data[0] = b'1';
        fs::write(&log, &data).unwrap();
        assert!(validate(&root, &renamed, &observe(), next, BRANCH, &oid).is_err());
        data[0] = b'0';
        fs::write(&log, &data).unwrap();
        validate(&root, &renamed, &observe(), next, BRANCH, &oid).unwrap();
        fs::write(repo.join(CONFIG), b"[core]\n").unwrap();
        assert!(validate(&root, &renamed, &observe(), next, BRANCH, &oid).is_err());
    }
}
