//! Collect the entire set of moves before replaying HEAD. Equal tips do
//! not identify a branch. Follow sealed logs by inode and prefix, and
//! require a creation record for a branch first seen after a rename.
mod exchange;
mod moves;
mod replay;
use super::*;

pub(in crate::runtime::storage::profile) fn observe(
    git: &Path,
    before: &Snapshot,
    after: &Snapshot,
    current: &str,
    protected: &[String],
    objects: &Objects,
) -> io::Result<Option<(String, bool)>> {
    let logs = git.join("logs/refs/heads");
    let config = git.join("config");
    if before.get(&config) == after.get(&config) {
        return Ok(None);
    }
    let previous: BTreeMap<_, _> = before
        .iter()
        .filter(|(p, s)| p.starts_with(&logs) && s.digest.is_some())
        .map(|(p, s)| (s.inode, p))
        .collect();
    let name = |path: &Path| {
        path.strip_prefix(&logs)
            .ok()
            .and_then(Path::to_str)
            .map(str::to_owned)
            .ok_or_else(invalid)
    };
    let mut pairs = Vec::new();
    let mut created = BTreeMap::new();
    for (path, stamp) in after {
        if !path.starts_with(&logs) || stamp.digest.is_none() || before.get(path) == Some(stamp) {
            continue;
        }
        let Some(source) = previous.get(&stamp.inode) else {
            // A new log can land at a previously sealed path. Only
            // accept that replacement if the old log also moved away.
            let new = name(path)?;
            if let Some(branch) = moves::created(git, before, after, &new, protected, objects)? {
                let old = branch.steps.front().ok_or_else(invalid)?.branch.clone();
                require(created.insert(old.clone(), branch).is_none())?;
                pairs.push((old, new));
            }
            continue;
        };
        let old = name(source)?;
        let new = name(path)?;
        if old == new {
            // Ordinary commits can accompany deletion, which also replaces config.
            if !appended(path, before, after)?.lines().any(|line| {
                line.split_once('\t')
                    .is_some_and(|(_, note)| note.starts_with("Branch: renamed "))
            }) {
                continue;
            }
        } else {
            require(!old.eq_ignore_ascii_case(&new))?;
        }
        pairs.push((old, new));
    }
    if pairs.is_empty() {
        return Ok(None);
    }
    let result = replay::verify(
        git,
        before,
        after,
        Changes {
            pairs: &pairs,
            created,
        },
        current,
        protected,
        objects,
    )?;
    verify_delta(git, before, after, &pairs, &result)?;
    Ok(Some((result.current, result.committed)))
}

struct Changes<'a> {
    pairs: &'a [(String, String)],
    created: BTreeMap<String, moves::Created>,
}

type RenamePairs = Vec<(String, String)>;

fn partition(
    git: &Path,
    before: &Snapshot,
    after: &Snapshot,
    pairs: &[(String, String)],
) -> io::Result<(RenamePairs, RenamePairs)> {
    let sources: BTreeSet<_> = pairs.iter().map(|(old, _)| old).collect();
    let destinations: BTreeSet<_> = pairs.iter().map(|(_, new)| new).collect();
    require(sources.len() == pairs.len() && destinations.len() == pairs.len())?;

    let roots = [git.join("logs/refs/heads"), git.join("refs/heads")];
    let mut linked = Vec::new();
    let mut independent = Vec::new();
    for pair @ (old, new) in pairs {
        // Require an exact counterpart for every occupied destination
        // and every refilled source in both refs and reflogs.
        if old != new {
            for root in &roots {
                require(!before.contains_key(&root.join(new)) || sources.contains(new))?;
                require(!after.contains_key(&root.join(old)) || destinations.contains(old))?;
            }
            if sources.contains(new) || destinations.contains(old) {
                linked.push(pair.clone());
                continue;
            }
        }
        independent.push(pair.clone());
    }
    Ok((linked, independent))
}

fn verify_delta(
    git: &Path,
    before: &Snapshot,
    after: &Snapshot,
    pairs: &[(String, String)],
    result: &replay::Replay,
) -> io::Result<()> {
    let config = git.join("config");
    let prior = file(before, &config)?;
    let live = file(after, &config)?;
    require(prior.inode != live.inode && prior.digest == live.digest && prior.mode == live.mode)?;
    let mut files = BTreeSet::from([config, git.join("HEAD"), git.join("logs/HEAD")]);
    if result.deleted {
        files.insert(primary_delta::deletion_header(git, before, after)?);
    }
    let mut dirs = BTreeSet::from([git.to_owned(), git.join("logs/refs")]);
    let mut movable = BTreeSet::new();
    let mut endpoints = BTreeSet::new();
    for root in [git.join("refs/heads"), git.join("logs/refs/heads")] {
        for (old, new) in pairs {
            let source = root.join(old);
            let target = root.join(new);
            for path in [&source, &target] {
                endpoints.extend(
                    path.ancestors()
                        .skip(1)
                        .take_while(|p| *p != root)
                        .map(Path::to_owned),
                );
            }
            movable.insert(source.clone());
            files.extend([source, target]);
        }
        // An intermediate name can touch an existing directory even if
        // neither endpoint uses it. Its identity must remain pinned.
        dirs.insert(root.clone());
        for name in &result.names {
            let path = root.join(name);
            dirs.extend(
                path.ancestors()
                    .skip(1)
                    .take_while(|p| *p != root)
                    .filter(|p| before.contains_key(*p) && after.contains_key(*p))
                    .map(Path::to_owned),
            );
        }
    }
    dirs.extend(endpoints.iter().cloned());
    // Primary validation checks commit files separately against the object graph.
    for path in before
        .keys()
        .chain(after.keys())
        .filter(|p| p.starts_with(git))
    {
        let a = before.get(path);
        let b = after.get(path);
        if a == b
            || files.contains(path)
            || (result.committed && primary_delta::commit_path(git, path))
            || (result.switched && *path == git.join("index"))
        {
            continue;
        }
        // History pairs each new or removed ref with its log and checks
        // directory identities up to the first surviving parent.
        if result.allowed.contains(path) {
            match (a, b) {
                (Some(prior), Some(live)) => require(prior.mode == live.mode)?,
                (Some(_), None) => require(result.deleted)?,
                (None, Some(live)) => require(live.digest.is_none() || live.mode & 0o7111 == 0)?,
                (None, None) => return Err(invalid()),
            }
            continue;
        }
        require(dirs.contains(path))?;
        for s in a.into_iter().chain(b) {
            require(s.digest.is_none() && s.mode & 0o7000 == 0)?;
        }
        if let (Some(a), Some(b)) = (a, b) {
            require(a.mode == b.mode)?;
            if a.inode != b.inode {
                // Git can prune a shared namespace and later recreate
                // it only when every branch below it moved away.
                require(
                    endpoints.contains(path)
                        && before
                            .iter()
                            .filter(|(p, s)| p.starts_with(path) && s.digest.is_some())
                            .all(|(p, _)| movable.contains(p)),
                )?;
            }
        }
    }
    Ok(())
}
