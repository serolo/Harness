//! Only admit primary edits between requests. During a command or a pending
//! Git intent the full observation must remain exact. The launch snapshot
//! used for Combined is never refreshed from mutable files.
use super::*;
use crate::runtime::workspace::primary::valid_path;

impl Profile {
    pub(in crate::runtime::storage) fn primary(&self) -> io::Result<(String, u64)> {
        let seal = self.sealed()?;
        Ok((seal.primary.clone(), seal.revision))
    }

    pub(in crate::runtime::storage) fn observe_primary(&self, connected: bool) -> io::Result<()> {
        self.verify_base(connected)?;
        let managed_branch = self.branch()?;
        let mut seal = self.sealed()?;
        if seal.pending.is_some() || seal.managed.is_some() {
            // Only the corresponding recovery validator can accept this delta.
            return require(!connected);
        }
        require(
            self.journal.metadata()?.len() == 0 && self.managed_journal.metadata()?.len() == 0,
        )?;
        let after = self.observe()?;
        if after == seal.files {
            return Ok(());
        }
        let repo = &self.repository;
        let git = repo.join(".git");
        // Managed checkouts, including the parent directory, are immutable.
        for (path, stamp) in &seal.files {
            if !path.starts_with(repo) {
                require(after.get(path) == Some(stamp))?;
            }
        }
        let mut entries = 0;
        for (path, stamp) in &after {
            if !path.starts_with(repo) {
                require(seal.files.get(path) == Some(stamp))?;
                continue;
            }
            if !path.starts_with(git.join("worktrees")) {
                entries += 1;
                require(entries <= 256)?;
            }
            if path == repo {
                require(
                    stamp.mode == seal.files[repo].mode && stamp.inode == seal.files[repo].inode,
                )?;
            } else if !path.starts_with(&git) {
                require(valid_path(
                    path.strip_prefix(repo)
                        .map_err(|_| io::ErrorKind::InvalidData)?,
                ))?;
            }
        }

        let protected: Vec<_> = std::iter::once(managed_branch)
            .chain(seal.registrations.values().map(|(_, b)| b.clone()))
            .collect();
        let branch = primary_delta::validate(
            repo,
            &seal.files,
            &after,
            &seal.primary,
            &self.oid,
            &protected,
        )?;
        self.verify_base(connected)?;
        require(self.observe()? == after)?;
        seal.revision = seal
            .revision
            .checked_add(1)
            .ok_or(io::ErrorKind::InvalidData)?;
        seal.files = after;
        seal.primary = branch;
        seal.changed = true;
        Ok(())
    }
}
