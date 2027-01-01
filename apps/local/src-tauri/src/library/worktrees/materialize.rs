//! Git canonicalizes the destination of worktree add. Never give that
//! command the user's reserved checkout path, even after verifying its inode.
use super::{git, marker, pin, Repo, Worktree, INCOMPLETE};
use rustix::fs::{
    mkdirat, openat, renameat_with, unlinkat, AtFlags, Dir, Mode, OFlags, RenameFlags,
};
use std::{
    fs::{self, DirBuilder, File},
    io::Read,
    os::unix::fs::{DirBuilderExt, FileExt, MetadataExt},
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
    ) -> Result<File, String> {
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
            let admin = repo.path().join(".git/worktrees").join(id);
            let pinned = repo.detached_admin(id, &self.commit)?;
            let staged = pin(&stage)?;
            if !marker(&stage.join(".git"), &format!("gitdir: {}", admin.display())) {
                return Err(INCOMPLETE.to_owned());
            }
            // Move only this new .git file, never replace an existing item.
            // Even a parent swap can't redirect the descriptor-relative move.
            renameat_with(&staged, ".git", checkout, ".git", RenameFlags::NOREPLACE)
                .map_err(|_| INCOMPLETE)?;
            relocate_link(&pinned, &stage, path)?;
            Ok(pinned)
        })();
        // Only empty staging directories can be removed. Never recursively
        // clean a path that could have been replaced.
        let _ = fs::remove_dir(&stage);
        let _ = fs::remove_dir(&scratch);
        let pinned = result?;
        repo.agent_root()?;
        if !self.matches(repo.path(), path, id, &self.commit) {
            return Err(INCOMPLETE.into());
        }
        // Never discover administration through checkout/.git. Both index
        // commands run inside the verified admin directory. Export under a
        // fresh relative prefix, then publish through the two open handles.
        let admin = repo.path().join(".git/worktrees").join(id);
        let meta = pinned.metadata().map_err(|_| INCOMPLETE)?;
        if super::directory(&admin)? != (meta.dev(), meta.ino()) {
            return Err(INCOMPLETE.into());
        }
        #[cfg(test)]
        super::tests::swap_marker(path, repo.path());
        git(
            &pinned,
            &["--git-dir=.", "read-tree", &self.commit],
            deadline,
        )?;
        #[cfg(test)]
        super::tests::replace_destination(path, true);
        mkdirat(&pinned, "harness-export", Mode::from_raw_mode(0o700)).map_err(|_| INCOMPLETE)?;
        let export = File::from(
            openat(
                &pinned,
                "harness-export",
                OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
                Mode::empty(),
            )
            .map_err(|_| INCOMPLETE)?,
        );
        git(
            &pinned,
            &[
                "--git-dir=.",
                "checkout-index",
                "--all",
                "--prefix=harness-export/",
            ],
            deadline,
        )?;
        if !self.matches(repo.path(), path, id, &self.commit)
            || super::directory(&admin)? != (meta.dev(), meta.ino())
        {
            return Err(INCOMPLETE.into());
        }
        publish(&export, checkout, deadline)?;
        unlinkat(&pinned, "harness-export", AtFlags::REMOVEDIR).map_err(|_| INCOMPLETE)?;
        Ok(pinned)
    }
}

fn publish(export: &File, checkout: &File, deadline: Instant) -> Result<(), String> {
    // Finish reading the directory before renaming entries from it.
    let mut names = Vec::new();
    for item in Dir::read_from(export).map_err(|_| INCOMPLETE)? {
        if Instant::now() >= deadline {
            return Err(INCOMPLETE.into());
        }
        let entry = item.map_err(|_| INCOMPLETE)?;
        let name = entry.file_name();
        if !matches!(name.to_bytes(), b"." | b"..") {
            names.push(name.to_owned());
        }
    }
    for name in names {
        if Instant::now() >= deadline {
            return Err(INCOMPLETE.into());
        }
        renameat_with(export, &*name, checkout, &*name, RenameFlags::NOREPLACE)
            .map_err(|_| INCOMPLETE)?;
    }
    Ok(())
}

// A manually moved worktree needs its administrative gitdir back-pointer
// updated. Repository-wide repair could rewrite unrelated worktrees. Only
// edit the single freshly created link, through the same verified file.
fn relocate_link(admin: &File, stage: &Path, path: &Path) -> Result<(), String> {
    let mut link = File::from(
        openat(
            admin,
            "gitdir",
            OFlags::RDWR | OFlags::CLOEXEC | OFlags::NOFOLLOW | OFlags::NONBLOCK,
            Mode::empty(),
        )
        .map_err(|_| INCOMPLETE)?,
    );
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
