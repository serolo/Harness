//! Ordinary creations have no HEAD entry until checkout. Index only
//! their starting tips. Replay still checks the full logs and final refs.
use super::*;

pub(super) struct Origin {
    pub(super) tip: String,
    pub(super) base: String,
}

pub(super) fn index(
    git: &Path,
    before: &Snapshot,
    after: &Snapshot,
    recreated: &BTreeSet<String>,
) -> io::Result<BTreeMap<String, Origin>> {
    let heads = git.join("refs/heads");
    let logs = git.join("logs/refs/heads");
    let mut direct = BTreeMap::new();
    for (path, stamp) in after {
        let Ok(relative) = path.strip_prefix(&heads) else {
            continue;
        };
        let name = relative.to_str().ok_or_else(invalid)?;
        let replacement = recreated.contains(name);
        if stamp.digest.is_none() || (before.contains_key(path) && !replacement) {
            continue;
        }
        let log = logs.join(relative);
        require(replacement || !before.contains_key(&log))?;
        let text = appended_from(&log, None, file(after, &log)?)?;
        // A moved log's creation record belongs to its original name.
        // Only rename replay can establish when its destination existed.
        if text.split_terminator('\n').any(|line| {
            line.split_once('\t')
                .is_some_and(|(_, note)| note.starts_with("Branch: renamed "))
        }) {
            require(!replacement)?;
            continue;
        }
        let line = text.split_once('\n').ok_or_else(invalid)?.0;
        let tip = line.split(' ').nth(1).ok_or_else(invalid)?;
        let note = line.split_once('\t').ok_or_else(invalid)?.1;
        let base = note
            .strip_prefix("branch: Created from ")
            .ok_or_else(invalid)?;
        // Even a replaced branch cannot be created directly from itself.
        require(
            name != base
                && valid_branch(name)
                && oid(tip)
                && (base == "HEAD" || valid_branch(base)),
        )?;
        reflog_line(line, ZERO, tip, note)?;
        direct.insert(
            name.to_owned(),
            Origin {
                tip: tip.into(),
                base: base.into(),
            },
        );
    }
    Ok(direct)
}

// Resolve a shared prefix once, independent of discovery order. A source
// with a different starting tip needs its own attached commit evidence.
pub(super) fn roots(history: &History) -> io::Result<BTreeMap<String, Origin>> {
    let direct = &history.origins;
    let mut resolved = BTreeMap::<String, Origin>::new();
    for (name, origin) in direct {
        let mut path = BTreeSet::new();
        let mut base = name;
        let root = loop {
            let Some(parent) = direct.get(base).filter(|p| p.tip == origin.tip) else {
                break base.clone();
            };
            if let Some(root) = resolved.get(base) {
                break root.base.clone();
            }
            require(path.insert(base))?;
            // A child can predate its parent's deletion and supply the
            // replacement. Stop at the old owner only for its sealed tip.
            // Replay still checks the replacement's own creation record.
            if history.recreated.contains(base) && history.sealed_tip(base, &origin.tip)? {
                break base.clone();
            }
            base = &parent.base;
        };
        for branch in path {
            resolved.insert(
                branch.clone(),
                Origin {
                    tip: origin.tip.clone(),
                    base: root.clone(),
                },
            );
        }
    }
    Ok(resolved)
}
