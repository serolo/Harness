//! Replay primary checkouts, local branch changes and single-parent commits.
//! HEAD supplies the interleaving across branches. Each commit must also
//! appear verbatim in the log of the branch that was attached at that step.
mod creation;
mod recreation;
pub(super) mod rename;
use super::*;
use crate::runtime::workspace::managed::valid_branch;
use objects::Objects;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use transition::{read_bounded, reflog_line, ZERO};

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

fn oid(value: &str) -> bool {
    value.len() == 40
        && value
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

fn file<'a>(files: &'a Snapshot, path: &Path) -> io::Result<&'a Stamp> {
    files
        .get(path)
        .filter(|s| s.digest.is_some() && s.mode & 0o7111 == 0)
        .ok_or_else(invalid)
}

// Existing logs may grow in place only. Bind both the old prefix and the
// observed full contents to the snapshots before interpreting any record.
fn appended(path: &Path, before: &Snapshot, after: &Snapshot) -> io::Result<String> {
    appended_from(path, before.get(path), file(after, path)?)
}

fn appended_from(path: &Path, prior: Option<&Stamp>, latest: &Stamp) -> io::Result<String> {
    let bytes = read_bounded(path, 2 * 1024 * 1024)?;
    require(
        bytes.len() as u64 == latest.size && latest.digest == Some(Sha256::digest(&bytes).into()),
    )?;
    let start = if let Some(prior) = prior {
        require(
            prior.inode == latest.inode && prior.mode == latest.mode && prior.size < latest.size,
        )?;
        let len = prior.size as usize;
        require(prior.digest == Some(Sha256::digest(&bytes[..len]).into()))?;
        len
    } else {
        0
    };
    require(bytes.last() == Some(&b'\n'))?;
    String::from_utf8(bytes[start..].to_vec()).map_err(|_| invalid())
}

fn read_tip(path: &Path) -> io::Result<String> {
    let mut value = String::from_utf8(read_bounded(path, 41)?).map_err(|_| invalid())?;
    require(value.pop() == Some('\n') && oid(&value))?;
    Ok(value)
}

fn admissible(name: &str, protected: &[String]) -> io::Result<()> {
    require(
        name.len() <= 128
            && valid_branch(name)
            && !protected.iter().any(|b| b.eq_ignore_ascii_case(name)),
    )
}

struct Tip {
    oid: String,
    // Unconsumed suffix from the observed branch log.
    log: String,
    offset: usize,
}

// A paired ref and log removal can free a name during replay. The sealed
// tip must still be reachable from the final checkout after replay.
type Deletions = BTreeMap<String, [u8; 32]>;

struct History<'a> {
    git: &'a Path,
    before: &'a Snapshot,
    after: &'a Snapshot,
    tips: BTreeMap<String, Tip>,
    origins: BTreeMap<String, creation::Origin>,
    recreated: BTreeSet<String>,
    // Keep later creations separate until all temporary visits have finished.
    borrowed: BTreeMap<String, creation::Origin>,
    // Branch creation leaves no HEAD record. A later switch can refer to
    // any earlier attached tip, even after the source branch advances.
    attached: BTreeMap<String, BTreeSet<String>>,
    allowed: BTreeSet<PathBuf>,
}

impl<'a> History<'a> {
    fn new(
        git: &'a Path,
        before: &'a Snapshot,
        after: &'a Snapshot,
        renamed: &BTreeMap<&str, &str>,
    ) -> io::Result<Self> {
        let mut recreated = recreation::index(git, before, after, renamed)?;
        // Ordinary owners have a creation log at the original path.
        // Moved owners bring their own parsed logs to rename replay.
        let origins = creation::index(git, before, after, &recreated)?;
        recreated.extend(renamed.keys().map(|name| (*name).to_owned()));
        Ok(Self {
            git,
            before,
            after,
            tips: BTreeMap::new(),
            origins,
            recreated,
            borrowed: BTreeMap::new(),
            attached: BTreeMap::new(),
            allowed: BTreeSet::new(),
        })
    }

    // A later commit can also supply a branch. Only collapse a chain
    // when the requested tip is exactly the original creation tip.
    fn root_source<'b>(&'b self, base: &'b str, tip: &str) -> &'b str {
        match self.origins.get(base) {
            Some(origin) if origin.tip == tip => &origin.base,
            _ => base,
        }
    }

    fn check_tip(&self, name: &str, hash: &str) -> io::Result<()> {
        if let Some(tip) = self.tips.get(name) {
            return require(tip.oid == hash);
        }
        require(self.sealed_tip(name, hash)?)
    }

    fn sealed_tip(&self, name: &str, hash: &str) -> io::Result<bool> {
        let prior = file(self.before, &self.git.join("refs/heads").join(name))?;
        Ok(prior.digest == Some(Sha256::digest(format!("{hash}\n")).into()))
    }

    // Git creates or prunes namespace directories up to the first shared
    // parent. That parent's identity and mode must remain unchanged.
    fn allow_parent(&mut self, path: &Path) -> io::Result<()> {
        let (present, other) = if self.after.contains_key(path) {
            (self.after, self.before)
        } else {
            (self.before, self.after)
        };
        for dir in path.ancestors().skip(1) {
            let live = present.get(dir).ok_or_else(invalid)?;
            require(live.digest.is_none() && live.mode & 0o7000 == 0)?;
            self.allowed.insert(dir.to_owned());
            if let Some(prior) = other.get(dir) {
                require(prior.mode == live.mode)?;
                if prior.inode == live.inode {
                    return Ok(());
                }
                require(self.pruned(dir))?;
            }
        }
        Err(invalid())
    }

    fn attach(&mut self, name: &str, hash: &str) {
        self.attached
            .entry(name.to_owned())
            .or_default()
            .insert(hash.to_owned());
    }

    fn check_source(
        &self,
        base: &str,
        hash: &str,
        moved: impl FnOnce(&str) -> io::Result<()>,
    ) -> io::Result<()> {
        let base = self.root_source(base, hash);
        if base == "HEAD" {
            return require(self.attached.values().any(|tips| tips.contains(hash)));
        }
        require(valid_branch(base))?;
        if self
            .attached
            .get(base)
            .is_some_and(|tips| tips.contains(hash))
        {
            return Ok(());
        }
        // A reused name may refer to its original tip or to a verified
        // rename. Never trust a new ref solely because it exists on disk.
        let path = self.git.join("refs/heads").join(base);
        if self
            .before
            .get(&path)
            .is_some_and(|s| s.digest == Some(Sha256::digest(format!("{hash}\n")).into()))
        {
            file(self.before, &path)?;
            return Ok(());
        }
        moved(base)
    }

    fn visit(&mut self, name: &str, hash: &str) -> io::Result<()> {
        if self.recreated.contains(name) {
            return self.check_tip(name, hash);
        }
        self.visit_with_source(name, hash, |_| Err(invalid()))
    }

    fn visit_with_source(
        &mut self,
        name: &str,
        hash: &str,
        moved: impl FnOnce(&str) -> io::Result<()>,
    ) -> io::Result<()> {
        if self.tips.contains_key(name) {
            return self.check_tip(name, hash);
        }
        let reference = self.git.join("refs/heads").join(name);
        let path = self.git.join("logs/refs/heads").join(name);
        if !self.after.contains_key(&reference) {
            // A switch away can precede deletion between observations.
            // Check every visit against the sealed tip. Without the branch
            // log we cannot accept commits, so never install a mutable Tip.
            return self.check_tip(name, hash);
        }
        let mut tip = Tip {
            oid: hash.into(),
            log: String::new(),
            offset: 0,
        };
        let latest = file(self.after, &path)?;
        let replacement = self.recreated.contains(name);
        if replacement {
            tip.log = appended_from(&path, None, latest)?;
        } else if self.before.get(&path) != self.after.get(&path) {
            tip.log = appended(&path, self.before, self.after)?;
        }
        if self.before.contains_key(&reference) && !replacement {
            self.check_tip(name, hash)?;
            file(self.before, &path)?;
        } else {
            require(replacement || !self.before.contains_key(&path))?;
            let line = tip.log.split_once('\n').ok_or_else(invalid)?.0;
            let note = line.split_once('\t').ok_or_else(invalid)?.1;
            let base = note
                .strip_prefix("branch: Created from ")
                .ok_or_else(invalid)?;
            self.check_source(base, hash, moved)?;
            reflog_line(line, ZERO, hash, note)?;
            tip.offset = line.len() + 1;
            self.allow_parent(&path)?;
        }
        self.tips.insert(name.to_owned(), tip);
        Ok(())
    }

    fn commit(&mut self, current: &str, to: &str, line: &str) -> io::Result<()> {
        let tip = self.tips.get_mut(current).ok_or_else(invalid)?;
        require(
            tip.log[tip.offset..]
                .strip_prefix(line)
                .is_some_and(|rest| rest.starts_with('\n')),
        )?;
        tip.offset += line.len() + 1;
        tip.oid = to.to_owned();
        Ok(())
    }

    fn creations(
        &mut self,
        objects: &Objects,
        protected: &[String],
        moved: &BTreeMap<String, BTreeSet<String>>,
    ) -> io::Result<()> {
        let heads = self.git.join("refs/heads");
        for (path, stamp) in self.after {
            let Ok(relative) = path.strip_prefix(&heads) else {
                continue;
            };
            let name = relative.to_str().ok_or_else(invalid)?;
            if stamp.digest.is_none()
                || (self.before.contains_key(path) && !self.recreated.contains(name))
            {
                continue;
            }
            // Only final rename destinations have already been verified.
            // A temporary visit cannot stand in for a new branch's own log.
            if self.allowed.contains(path) {
                continue;
            }
            admissible(name, protected)?;
            if !self.tips.contains_key(name) {
                let hash = read_tip(path)?;
                objects.parent(&hash)?;
                // An inactive creation has no HEAD timestamp to order it.
                // After replay, even a temporary name can prove its own tip.
                self.visit_with_source(name, &hash, |base| {
                    require(moved.get(base).is_some_and(|tips| tips.contains(&hash)))
                })?;
            }
        }
        Ok(())
    }

    fn verify_deletions(
        &self,
        deleted: &Deletions,
        current: &str,
        last: &str,
        objects: &Objects,
        attached_move: bool,
    ) -> io::Result<()> {
        if deleted.is_empty() {
            return Ok(());
        }
        // The new owner must have a verified checkout or an attached
        // rename, even when the old and new tips match.
        require(
            !deleted.contains_key(current)
                || (self.recreated.contains(current)
                    && (self.tips.contains_key(current) || attached_move)),
        )?;
        // Object validation has already checked every parent chain to the seed.
        let mut ancestors = BTreeSet::<[u8; 32]>::new();
        let mut cursor = Some(last);
        while let Some(hash) = cursor {
            ancestors.insert(Sha256::digest(format!("{hash}\n")).into());
            cursor = objects.parent(hash)?;
        }
        require(deleted.values().all(|digest| ancestors.contains(digest)))
    }

    fn deletions(&mut self, protected: &[String], moved: &BTreeSet<&str>) -> io::Result<Deletions> {
        let (git, before, after) = (self.git, self.before, self.after);
        let heads = git.join("refs/heads");
        let mut deleted = Deletions::new();
        for (path, stamp) in before {
            let Ok(relative) = path.strip_prefix(&heads) else {
                continue;
            };
            let name = relative.to_str().ok_or_else(invalid)?;
            let replacement = self.recreated.contains(name);
            if stamp.digest.is_none() || (after.contains_key(path) && !replacement) {
                continue;
            }
            // A verified rename accounts for its own missing source.
            if moved.contains(name) {
                continue;
            }
            admissible(name, protected)?;
            require(!name.eq_ignore_ascii_case("main"))?;
            let branch_log = git.join("logs/refs/heads").join(name);
            file(before, &branch_log)?;
            require(replacement || !after.contains_key(&branch_log))?;
            deleted.insert(
                name.to_owned(),
                file(before, path)?.digest.ok_or_else(invalid)?,
            );
            // The replacement paths are admitted only after their new
            // creation record, every commit and the final tip are verified.
            if replacement {
                continue;
            }
            for removed in [path, &branch_log] {
                self.allow_parent(removed)?;
                self.allowed.insert(removed.clone());
            }
        }
        Ok(deleted)
    }

    fn finish(&mut self) -> io::Result<()> {
        for (name, tip) in std::mem::take(&mut self.tips) {
            require(tip.offset == tip.log.len())?;
            let path = self.git.join("refs/heads").join(&name);
            let latest = file(self.after, &path)?;
            require(latest.digest == Some(Sha256::digest(format!("{}\n", tip.oid)).into()))?;
            if !tip.log.is_empty() {
                self.allow_parent(&path)?;
                self.allowed.insert(path);
                self.allowed
                    .insert(self.git.join("logs/refs/heads").join(name));
            }
        }
        Ok(())
    }
}

pub(super) fn validate(
    git: &Path,
    before: &Snapshot,
    after: &Snapshot,
    old: &str,
    objects: &Objects,
    protected: &[String],
) -> io::Result<(String, BTreeSet<PathBuf>, bool, bool)> {
    let head = git.join("HEAD");
    let log = git.join("logs/HEAD");
    let mut current = old.to_owned();
    let mut committed = false;
    let mut switched = false;
    let mut history = History::new(git, before, after, &BTreeMap::new())?;
    history.origins = creation::roots(&history)?;
    admissible(old, protected)?;
    if before.get(&log) != after.get(&log) {
        file(before, &log)?;
        let suffix = appended(&log, before, after)?;
        let mut records = suffix.split_terminator('\n').peekable();
        while let Some(line) = records.next() {
            let (from, rest) = line.split_once(' ').ok_or_else(invalid)?;
            let (to, _) = rest.split_once(' ').ok_or_else(invalid)?;
            let (_, note) = line.split_once('\t').ok_or_else(invalid)?;
            require(oid(from) && oid(to) && !note.contains('\0'))?;
            reflog_line(line, from, to, note)?;
            history.visit(&current, from)?;
            history.attach(&current, from);
            let parent = objects.parent(to)?;
            if note.starts_with("commit: ") {
                require(parent == Some(from))?;
                history.commit(&current, to, line)?;
                committed = true;
            } else {
                let target = note
                    .strip_prefix(&format!("checkout: moving from {current} to "))
                    .ok_or_else(invalid)?;
                admissible(target, protected)?;
                if history.prior_checkout(target, to, records.peek().copied()) {
                    history.visit(target, to)?;
                } else {
                    // A self-checkout cannot free the attached branch for deletion.
                    require(
                        target != current
                            || !history.recreated.contains(target)
                            || history.tips.contains_key(target),
                    )?;
                    history.visit_with_source(target, to, |_| Err(invalid()))?;
                }
                current = target.to_owned();
                switched = true;
            }
        }
        history.allowed.insert(log);
    }
    let latest = file(after, &head)?;
    let prior = file(before, &head)?;
    require(latest.mode == prior.mode && switched == (prior != latest))?;
    check_contents(&head, format!("ref: refs/heads/{current}\n").as_bytes())?;
    if switched {
        history.allowed.insert(head);
    }
    // Include the last HEAD (also the only HEAD if there was no replay).
    // Its bytes must agree with the validated sequence or the prior seal.
    let heads = git.join("refs/heads");
    let last = read_tip(&heads.join(&current))?;
    history.check_tip(&current, &last)?;
    let deleted = history.deletions(protected, &BTreeSet::new())?;
    history.verify_deletions(&deleted, &current, &last, objects, false)?;
    history.attach(&current, &last);
    history.creations(objects, protected, &BTreeMap::new())?;
    history.finish()?;
    Ok((current, history.allowed, committed, !deleted.is_empty()))
}
