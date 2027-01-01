//! Validate the primary index and bound every new loose object and ref to
//! the verified history. All linked checkout metadata stays immutable.
use super::*;
use crate::runtime::workspace::primary::valid_path;
use std::collections::BTreeSet;
use transition::read_bounded;

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

// Validate the paths in the index even if a staged file has subsequently
// disappeared. Only the launcher's v2 format, normal files and cache-tree
// extension are needed here.
pub(super) fn index(
    path: &Path,
    objects: &objects::Objects,
) -> io::Result<BTreeMap<PathBuf, (u32, String)>> {
    let mut staged = BTreeMap::new();
    let data = read_bounded(path, MAX_BYTES)?;
    require(data.len() >= 32 && data.starts_with(b"DIRC\0\0\0\x02"))?;
    worktree_delta::check_sha1(&data)?;
    let count = u32::from_be_bytes(data[8..12].try_into().unwrap());
    require(count <= MAX_ENTRIES as u32)?;
    let mut rest = &data[12..data.len() - 20];
    let mut previous = "";
    for _ in 0..count {
        require(rest.len() >= 64)?;
        let mode = u32::from_be_bytes(rest[24..28].try_into().unwrap());
        let flags = u16::from_be_bytes(rest[60..62].try_into().unwrap());
        require(matches!(mode, 0o100644 | 0o100755) && flags < 0xfff)?;
        let end = 62 + usize::from(flags);
        let size = (end + 1).next_multiple_of(8);
        require(rest.len() >= size && rest[end..size].iter().all(|b| *b == 0))?;
        let name = std::str::from_utf8(&rest[62..end]).map_err(|_| invalid())?;
        require(previous < name && valid_path(Path::new(name)))?;
        let mut oid = String::with_capacity(40);
        for byte in &rest[40..60] {
            use std::fmt::Write;
            write!(&mut oid, "{byte:02x}").unwrap();
        }
        objects.blob(&oid)?;
        staged.insert(PathBuf::from(name), (mode, oid));
        previous = name;
        rest = &rest[size..];
    }
    if !rest.is_empty() {
        require(rest.len() >= 8 && rest.starts_with(b"TREE"))?;
        let size = u32::from_be_bytes(rest[4..8].try_into().unwrap());
        require(size as usize == rest.len() - 8)?;
    }
    Ok(staged)
}

pub(super) fn commit_path(git: &Path, path: &Path) -> bool {
    path == git.join("index")
        || path == git.join("COMMIT_EDITMSG")
        || path.starts_with(git.join("objects"))
}

// Apple Git materializes this header when deleting loose refs. Never
// allow packed branch data or a mode change alongside the removal.
pub(super) fn deletion_header(
    git: &Path,
    before: &Snapshot,
    after: &Snapshot,
) -> io::Result<PathBuf> {
    use sha2::{Digest, Sha256};
    let packed = git.join("packed-refs");
    let live = after.get(&packed).ok_or_else(invalid)?;
    require(
        live.digest == Some(Sha256::digest(worktree_delta::PACKED).into())
            && live.mode & 0o7111 == 0
            && before
                .get(&packed)
                .is_none_or(|prior| prior.mode == live.mode),
    )?;
    Ok(packed)
}

pub(super) fn validate(
    repo: &Path,
    before: &Snapshot,
    after: &Snapshot,
    old: &str,
    seed: &[u8],
    protected: &[String],
) -> io::Result<String> {
    let git = repo.join(".git");
    let origin = std::str::from_utf8(seed)
        .ok()
        .and_then(|s| s.strip_suffix('\n'))
        .ok_or_else(invalid)?;
    let objects = objects::load(&git, after)?;
    objects.validate_history(origin)?;
    let rename = history::rename::observe(&git, before, after, old, protected, &objects)?;
    let renamed = rename.is_some();
    let (current, mut allowed, committed, removed) = match rename {
        Some((branch, committed)) => (branch, BTreeSet::new(), committed, false),
        None => history::validate(&git, before, after, old, &objects, protected)?,
    };
    // A rename validates all other metadata, including namespace directories
    // Git can recreate during a move. Reuse ordinary commit checks below.
    let pending = |path: &Path| {
        if renamed {
            commit_path(&git, path)
        } else {
            path.starts_with(&git)
        }
    };
    // Apple Git replaces config and writes an empty packed-refs header
    // when deleting loose refs. Only admit these alongside verified removals.
    let heads = git.join("refs/heads");
    let logs = git.join("logs/refs/heads");
    if removed {
        let config = git.join("config");
        let prior = before.get(&config).ok_or_else(invalid)?;
        let live = after.get(&config).ok_or_else(invalid)?;
        require(
            prior.digest.is_some() && prior.digest == live.digest && prior.inode != live.inode,
        )?;
        allowed.extend([config, deletion_header(&git, before, after)?]);
    }
    let index_path = git.join("index");
    if before.get(&index_path) != after.get(&index_path) {
        index(&index_path, &objects)?;
        allowed.insert(index_path);
    }
    let message = git.join("COMMIT_EDITMSG");
    if committed {
        // Git writes this message in place. It never supplies a command.
        let prior = before.get(&message).ok_or_else(invalid)?;
        let live = after.get(&message).ok_or_else(invalid)?;
        require(prior.inode == live.inode && prior.mode == live.mode)?;
        allowed.insert(message);
    }
    let root = git.join("objects");
    let mut parents = BTreeSet::from([git.clone()]);
    for (path, file) in after {
        if path.starts_with(&root) && file.digest.is_some() && before.get(path) != Some(file) {
            if let Some(prior) = before.get(path) {
                // Adding existing content may refresh a loose object's mtime.
                require(
                    prior.mode == file.mode
                        && prior.inode == file.inode
                        && prior.digest == file.digest,
                )?;
            }
            let dir = path.parent().ok_or_else(invalid)?;
            parents.insert(dir.to_owned());
            if !before.contains_key(dir) {
                parents.insert(root.clone());
            }
            allowed.insert(path.clone());
        }
    }
    for (path, prior) in before.iter().filter(|(p, _)| pending(p)) {
        let Some(live) = after.get(path) else {
            require(
                removed
                    && allowed.contains(path)
                    && (path.starts_with(&heads) || path.starts_with(&logs)),
            )?;
            continue;
        };
        if prior == live {
            continue;
        }
        require(prior.mode == live.mode)?;
        if prior.digest.is_none() {
            require(
                (prior.inode == live.inode && parents.contains(path))
                    || (allowed.contains(path)
                        && (prior.inode == live.inode
                            || (removed && (path.starts_with(&heads) || path.starts_with(&logs))))),
            )?;
        } else {
            require(allowed.contains(path))?;
        }
    }
    for (path, file) in after
        .iter()
        .filter(|(p, _)| pending(p) && !before.contains_key(*p))
    {
        require(if file.digest.is_none() {
            parents.contains(path) || allowed.contains(path)
        } else {
            allowed.contains(path) && file.mode & 0o7111 == 0
        })?;
    }
    Ok(current)
}
