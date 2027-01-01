use super::{entries, identity, scan, visible, Repo, MAX_DEPTH, MAX_ENTRIES};
use rustix::{
    fs::{mkdirat, openat, statat, AtFlags, Mode, OFlags},
    io::Errno,
};
use std::fs::File;

const MAX_NAME_BYTES: usize = 255;
const CHANGED: &str =
    "The item was created, but its location changed. Refresh the folder before continuing.";

fn creation_error(error: Errno) -> String {
    match error {
        Errno::EXIST => "An item with that name already exists. Choose another name.",
        Errno::NAMETOOLONG => "Choose a shorter name.",
        _ => "Could not create the item. Check folder permissions and available space.",
    }
    .into()
}

impl Repo {
    pub fn create_entry(&self, folder: &str, name: &str, directory: bool) -> Result<(), String> {
        if !visible(name) || name.trim() != name {
            return Err(
                "Choose a single permitted name without surrounding spaces or path separators."
                    .into(),
            );
        }
        if name.len() > MAX_NAME_BYTES {
            return Err("Choose a name up to 255 UTF-8 bytes.".into());
        }
        let parent = self.directory(folder)?;
        if self.path.join(folder).join(name).as_os_str().len() >= libc::PATH_MAX as usize {
            return Err("Choose a shorter name or a folder closer to the repository root.".into());
        }
        if directory && !folder.is_empty() && folder.split('/').count() >= MAX_DEPTH {
            return Err("This folder is already at the maximum depth.".into());
        }
        if scan(&parent)?.1 >= MAX_ENTRIES {
            return Err("This folder already contains 4,096 items.".into());
        }

        // Both syscalls fail if the name is occupied, including by a dangling
        // symlink or a case alias. Never open an existing item for writing.
        self.verify_directory(folder, &parent)?;
        if directory {
            mkdirat(&parent, name, Mode::from_raw_mode(0o700)).map_err(creation_error)?;
        } else {
            let flags =
                OFlags::CREATE | OFlags::EXCL | OFlags::WRONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
            let file = File::from(
                openat(&parent, name, flags, Mode::from_raw_mode(0o600)).map_err(creation_error)?,
            );
            let entry = statat(&parent, name, AtFlags::SYMLINK_NOFOLLOW).map_err(|_| CHANGED)?;
            if entry.st_nlink != 1
                || (entry.st_dev as u64, entry.st_ino) != identity(&file).map_err(|_| CHANGED)?
            {
                return Err(CHANGED.into());
            }
        }

        // A concurrent rename or filesystem normalization may leave an item
        // the explorer can't select. Never unlink a possible replacement.
        if !entries(&parent)
            .map_err(|_| CHANGED)?
            .iter()
            .any(|entry| entry.name == name && entry.directory == directory)
        {
            return Err(CHANGED.into());
        }
        self.verify_directory(folder, &parent)
            .map_err(|_| CHANGED.into())
    }
}
