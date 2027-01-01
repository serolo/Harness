//! Git canonicalizes the destination of worktree add. Never give that
//! command the user's reserved checkout path, even after verifying its inode.
use super::{git, marker, pin, Repo, Worktree, INCOMPLETE};
use rustix::fs::{renameat_with, RenameFlags};
use std::{
    fs::{self, DirBuilder, File, OpenOptions},
    io::Read,
    os::unix::fs::{DirBuilderExt, FileExt, MetadataExt, OpenOptionsExt},
    path::Path,
    time::Instant,
};

impl Worktree {
    pub(super) fn materialize(
        &self,
        repo: &Repo,
        checkout: &File,
        path: &Path,
        id: &str,
        deadline: Instant,
    ) -> Result<(), String> {
        // Stage only the Git registration, outside the replaceable worktrees
        // directory. The basename fixes the administrative entry to our ID.
        let profile = path.parent().and_then(Path::parent).ok_or(INCOMPLETE)?;
        let scratch = profile.join(format!(".register-{id}"));
        DirBuilder::new()
            .mode(0o700)
            .create(&scratch)
            .map_err(|_| INCOMPLETE)?;
        let stage = scratch.join(id);
        let result = (|| {
            // fchdir into the original Git directory. Explicit --git-dir=.
            // disables ancestor discovery without resolving .git again.
            let registration = repo.git_directory()?;
            #[cfg(test)]
            super::tests::replace_source_git(repo.path());
            git(
                registration,
                &[
                    "--git-dir=.",
                    "worktree",
                    "add",
                    "--no-checkout",
                    "--detach",
                    stage.to_str().ok_or(INCOMPLETE)?,
                    &self.commit,
                ],
                deadline,
            )?;
            repo.agent_root()?;
            let admin = repo.path().join(".git/worktrees").join(id);
            let staged = pin(&stage)?;
            if !marker(&stage.join(".git"), &format!("gitdir: {}", admin.display()))
                || !marker(&admin.join("commondir"), "../..")
                || !marker(&admin.join("HEAD"), &self.commit)
            {
                return Err(INCOMPLETE.to_owned());
            }
            // Move only this new .git file, never replace an existing item.
            // Even a parent swap can't redirect the descriptor-relative move.
            renameat_with(&staged, ".git", checkout, ".git", RenameFlags::NOREPLACE)
                .map_err(|_| INCOMPLETE)?;
            relocate_link(&admin, &stage, path)
        })();
        // Only empty staging directories can be removed. Never recursively
        // clean a path that could have been replaced.
        let _ = fs::remove_dir(&stage);
        let _ = fs::remove_dir(&scratch);
        result?;
        repo.agent_root()?;
        if !self.matches(repo.path(), path, id, &self.commit) {
            return Err(INCOMPLETE.into());
        }
        // Populate relative to fchdir(checkout). No reset, force, or absolute
        // work tree argument. checkout-index refuses to overwrite files.
        git(checkout, &["read-tree", &self.commit], deadline)?;
        #[cfg(test)]
        super::tests::replace_destination(path, true);
        git(checkout, &["checkout-index", "--all"], deadline)?;
        Ok(())
    }
}

// A manually moved worktree needs its administrative gitdir back-pointer
// updated. Repository-wide repair could rewrite unrelated worktrees. Only
// edit the single freshly created link, through the same verified file.
fn relocate_link(admin: &Path, stage: &Path, path: &Path) -> Result<(), String> {
    let mut link = OpenOptions::new()
        .read(true)
        .write(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(admin.join("gitdir"))
        .map_err(|_| INCOMPLETE)?;
    let meta = link.metadata().map_err(|_| INCOMPLETE)?;
    let expected = format!("{}/.git\n", stage.display());
    if !meta.is_file() || meta.nlink() != 1 || meta.len() != expected.len() as u64 {
        return Err(INCOMPLETE.into());
    }
    let mut bytes = vec![0; expected.len()];
    link.read_exact(&mut bytes).map_err(|_| INCOMPLETE)?;
    if bytes != expected.as_bytes() {
        return Err(INCOMPLETE.into());
    }
    let new = format!("{}/.git\n", path.display());
    link.write_all_at(new.as_bytes(), 0)
        .and_then(|_| link.set_len(new.len() as u64))
        .and_then(|_| link.sync_all())
        .map_err(|_| INCOMPLETE.into())
}
