//! A replaced branch needs independent evidence for both owners. Only
//! identities absent from the opposite snapshot can represent this case.
use super::*;

pub(super) fn index(
    git: &Path,
    before: &Snapshot,
    after: &Snapshot,
    renamed: &BTreeMap<&str, &str>,
) -> io::Result<BTreeSet<String>> {
    let heads = git.join("refs/heads");
    let logs = git.join("logs/refs/heads");
    let prior: BTreeSet<_> = before.values().map(|s| s.inode).collect();
    let live: BTreeSet<_> = after.values().map(|s| s.inode).collect();
    // For a replacement that moved again, the prior and final paths
    // differ. Neither original file may survive elsewhere, and both
    // destination files must be new to the snapshot.
    for (old, new) in renamed {
        for root in [&heads, &logs] {
            let previous = file(before, &root.join(old))?;
            let latest = file(after, &root.join(new))?;
            require(
                previous.mode == latest.mode
                    && !live.contains(&previous.inode)
                    && !prior.contains(&latest.inode),
            )?;
        }
    }
    let mut names = BTreeSet::new();
    for (path, old) in before {
        let Ok(relative) = path.strip_prefix(&heads) else {
            continue;
        };
        if renamed.contains_key(relative.to_str().ok_or_else(invalid)?) {
            continue;
        }
        let Some(new) = after.get(path) else {
            continue;
        };
        if old.digest.is_none() || live.contains(&old.inode) || prior.contains(&new.inode) {
            continue;
        }
        let log = logs.join(relative);
        let old_log = file(before, &log)?;
        let new_log = file(after, &log)?;
        if live.contains(&old_log.inode) || prior.contains(&new_log.inode) {
            // A commit can replace the ref alone. Rename replay accounts
            // for reflogs relocated to or from other branch paths.
            continue;
        }
        require(
            file(before, path)?.mode == file(after, path)?.mode && old_log.mode == new_log.mode,
        )?;
        names.insert(relative.to_str().ok_or_else(invalid)?.to_owned());
    }
    Ok(names)
}

impl History<'_> {
    // A switch-only visit at the sealed tip can precede deletion. Once
    // the replacement is needed, no later checkout may use the old owner.
    pub(super) fn prior_checkout(&self, name: &str, tip: &str, next: Option<&str>) -> bool {
        self.recreated.contains(name)
            && !self.tips.contains_key(name)
            && self.check_tip(name, tip).is_ok()
            && next.is_some_and(|line| {
                line.split_once('\t')
                    .is_some_and(|(_, note)| note.starts_with("checkout: "))
            })
    }

    // Git may prune the last nested component on deletion. Never permit
    // replacement of the namespace root or any surviving sibling's parent.
    pub(super) fn pruned(&self, dir: &Path) -> bool {
        ["refs/heads", "logs/refs/heads"].iter().any(|sub| {
            let root = self.git.join(sub);
            if dir == root || !dir.starts_with(&root) {
                return false;
            }
            let mut leaves = self
                .before
                .iter()
                .filter(|(path, stamp)| path.starts_with(dir) && stamp.digest.is_some())
                .peekable();
            leaves.peek().is_some()
                && leaves.all(|(path, _)| {
                    path.strip_prefix(&root)
                        .ok()
                        .and_then(Path::to_str)
                        .is_some_and(|name| self.recreated.contains(name))
                })
        })
    }
}
