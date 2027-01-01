use super::{identity, open_text, File, MetadataExt, Repo, MAX_TEXT, MOVED};
use rustix::fs::{
    accessat, openat, renameat_with, statat, unlinkat, Access, AtFlags, Mode, OFlags, RenameFlags,
};
use std::{
    io::Write,
    os::{fd::AsRawFd, unix::fs::PermissionsExt},
};

const CHANGED: &str = "The file changed on disk. Copy your edits before reopening it.";
const READ_ONLY: &str = "This file cannot be edited safely. Check file and folder permissions.";
const SAVE_FAILED: &str = "Could not save the file. Check permissions and free disk space.";

// Keep descriptors open so replacing a file or directory cannot reuse its inode.
pub struct Edit {
    repo: (u64, u64),
    path: String,
    directory: File,
    file: File,
    original: String,
}

fn writable(dir: &File, name: &str, file: &File) -> Result<(), String> {
    let mode = file.metadata().map_err(|_| CHANGED)?.mode();
    if mode & 0o222 == 0 || mode & 0o7000 != 0 {
        return Err(READ_ONLY.into());
    }
    for item in [name, "."] {
        accessat(dir, item, Access::WRITE_OK, AtFlags::SYMLINK_NOFOLLOW).map_err(|_| READ_ONLY)?;
    }
    Ok(())
}

impl Repo {
    pub fn begin_edit(&self, path: &str, expected: &str) -> Result<Edit, String> {
        let (directory, parent, name) = self.file_parent(path)?;
        let (original, file) = open_text(&directory, name, MAX_TEXT)?;
        if original != expected {
            return Err(CHANGED.into());
        }
        writable(&directory, name, &file)?;
        self.verify_directory(parent, &directory)?;
        Ok(Edit {
            repo: self.id,
            path: path.into(),
            directory,
            file,
            original,
        })
    }
}

fn matches_file(dir: &File, name: &str, file: &File, contents: &str) -> bool {
    let Ok((current, opened)) = open_text(dir, name, MAX_TEXT) else {
        return false;
    };
    current == contents && identity(&opened).is_ok_and(|id| identity(file) == Ok(id))
}

// Failed writes can leave partial UTF-8. Check the entry by identity, not by reading it.
fn remove_owned(dir: &File, name: &str, file: &File) -> Result<(), String> {
    let entry = statat(dir, name, AtFlags::SYMLINK_NOFOLLOW).map_err(|_| CHANGED)?;
    if (entry.st_dev as u64, entry.st_ino) != identity(file)? {
        return Err(CHANGED.into());
    }
    unlinkat(dir, name, AtFlags::empty()).map_err(|_| SAVE_FAILED.into())
}

fn prepare(file: &File, mut staged: &File, contents: &str) -> Result<std::fs::Metadata, String> {
    let source = file.metadata().map_err(|_| CHANGED)?;
    let target = staged.metadata().map_err(|_| SAVE_FAILED)?;
    if source.uid() != target.uid() || source.gid() != target.gid() {
        return Err(READ_ONLY.into());
    }
    staged
        .write_all(contents.as_bytes())
        .map_err(|_| SAVE_FAILED)?;
    // Preserve macOS ACLs and extended attributes without copying timestamps.
    // SAFETY: Both descriptors stay open for the call. NULL requests internal state.
    let result = unsafe {
        libc::fcopyfile(
            file.as_raw_fd(),
            staged.as_raw_fd(),
            std::ptr::null_mut(),
            libc::COPYFILE_ACL | libc::COPYFILE_XATTR,
        )
    };
    if result != 0 {
        return Err(SAVE_FAILED.into());
    }
    staged
        .set_permissions(std::fs::Permissions::from_mode(source.mode() & 0o777))
        .and_then(|_| staged.sync_all())
        .map_err(|_| SAVE_FAILED)?;
    Ok(source)
}

impl Edit {
    pub fn save(&mut self, repo: &Repo, contents: &str) -> Result<(), String> {
        if contents.len() as u64 > MAX_TEXT || contents.contains('\0') {
            return Err("Save requires UTF-8 text up to 1 MiB without NUL bytes.".into());
        }
        let (dir, parent, name) = repo.file_parent(&self.path)?;
        if self.repo != repo.id || identity(&dir)? != identity(&self.directory)? {
            return Err(MOVED.into());
        }
        if !matches_file(&dir, name, &self.file, &self.original) {
            return Err(CHANGED.into());
        }
        writable(&dir, name, &self.file)?;
        repo.verify_directory(parent, &dir)?;
        if contents == self.original {
            return Ok(());
        }

        let temp = format!(".harness-{:032x}.tmp", rand::random::<u128>());
        let tmp = temp.as_str();
        let flags =
            OFlags::CREATE | OFlags::EXCL | OFlags::RDWR | OFlags::NOFOLLOW | OFlags::CLOEXEC;
        let staged = File::from(
            openat(&dir, tmp, flags, Mode::from_raw_mode(0o600)).map_err(|_| SAVE_FAILED)?,
        );
        let commit = || -> Result<(), String> {
            let source = prepare(&self.file, &staged, contents)?;
            if !matches_file(&dir, tmp, &staged, contents)
                || !matches_file(&dir, name, &self.file, &self.original)
                || staged.metadata().map_err(|_| SAVE_FAILED)?.mode() != source.mode()
            {
                return Err(CHANGED.into());
            }
            writable(&dir, name, &self.file)?;
            repo.verify_directory(parent, &dir)?;
            // Include permission and ACL changes made while copying metadata.
            let current = self.file.metadata().map_err(|_| CHANGED)?;
            if (source.ctime(), source.ctime_nsec()) != (current.ctime(), current.ctime_nsec()) {
                return Err(CHANGED.into());
            }
            // Exchange requires both names to exist and retains a concurrent
            // replacement for inspection. Never fall back to truncation.
            renameat_with(&dir, tmp, &dir, name, RenameFlags::EXCHANGE)
                .map_err(|_| SAVE_FAILED.into())
        };
        if let Err(error) = commit() {
            remove_owned(&dir, tmp, &staged)
                .map_err(|_| format!("{error} Check {tmp} for an incomplete save."))?;
            return Err(error);
        }

        if !matches_file(&dir, name, &staged, contents)
            || !matches_file(&dir, tmp, &self.file, &self.original)
            || repo.verify_directory(parent, &dir).is_err()
        {
            if matches_file(&dir, name, &staged, contents)
                && renameat_with(&dir, tmp, &dir, name, RenameFlags::EXCHANGE).is_ok()
                && matches_file(&dir, tmp, &staged, contents)
            {
                remove_owned(&dir, tmp, &staged)?;
                return Err(CHANGED.into());
            }
            return Err(format!(
                "Concurrent change during save. Check the file and {tmp} before continuing."
            ));
        }
        let cleanup = remove_owned(&dir, tmp, &self.file);
        self.file = staged;
        self.original = contents.into();
        cleanup.map_err(|_| format!("Saved, but could not remove the previous version at {tmp}. Check it before continuing."))
    }
}
