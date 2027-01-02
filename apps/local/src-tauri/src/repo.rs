//! File access relative to a folder granted by the native picker.
mod create;
mod edit;
pub use edit::Edit;

use rustix::fs::{openat, statat, AtFlags, Dir, FileType, Mode, OFlags};
use serde::Serialize;
use std::{
    fs::{File, OpenOptions},
    io::Read,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::Arc,
};

const MAX_TEXT: u64 = 1024 * 1024;
const MAX_ENTRIES: usize = 4096;
pub(crate) const MAX_DEPTH: usize = 64;
const UNAVAILABLE: &str = "This item is unavailable. Refresh the folder and try again.";
const MOVED: &str = "The repository moved or changed. Please select it again.";
const INVALID: &str = "Choose the root of a Git repository with a .git directory.";

#[derive(Debug, Serialize)]
pub struct Entry {
    pub name: String,
    pub directory: bool,
}

#[derive(Debug, PartialEq)]
pub(super) enum Head {
    Branch(String),
    Detached(String),
}

pub struct Repo {
    path: PathBuf,
    root: File,
    git: File,
    linked: Option<Linked>,
    id: (u64, u64),
}

struct Linked {
    source: Arc<Repo>,
    admin: PathBuf,
    head: String,
}

fn identity(file: &File) -> Result<(u64, u64), String> {
    let m = file.metadata().map_err(|_| MOVED)?;
    Ok((m.dev(), m.ino()))
}

fn root_dir(path: &Path) -> Result<File, String> {
    OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW_ANY)
        .open(path)
        .map_err(|_| MOVED.into())
}

// Only single components reach openat. Pin each intermediate directory before
// looking up the next component, even when the workspace is changing.
fn subdir(parent: &File, name: &str) -> Result<File, String> {
    let flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    let child = File::from(openat(parent, name, flags, Mode::empty()).map_err(|_| UNAVAILABLE)?);
    if identity(&child)?.0 != identity(parent)?.0 {
        return Err(UNAVAILABLE.into());
    }
    Ok(child)
}

fn text(parent: &File, name: &str, limit: u64) -> Result<String, String> {
    open_text(parent, name, limit).map(|(contents, _)| contents)
}

fn open_text(parent: &File, name: &str, limit: u64) -> Result<(String, File), String> {
    let before = statat(parent, name, AtFlags::SYMLINK_NOFOLLOW).map_err(|_| UNAVAILABLE)?;
    if FileType::from_raw_mode(before.st_mode) != FileType::RegularFile
        || before.st_nlink != 1
        || before.st_dev as u64 != identity(parent)?.0
    {
        return Err(UNAVAILABLE.into());
    }
    let flags = OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::NONBLOCK;
    let file = File::from(openat(parent, name, flags, Mode::empty()).map_err(|_| UNAVAILABLE)?);
    let meta = file.metadata().map_err(|_| UNAVAILABLE)?;
    if !meta.is_file()
        || meta.nlink() != 1
        || (meta.dev(), meta.ino()) != (before.st_dev as u64, before.st_ino)
    {
        return Err(UNAVAILABLE.into());
    }
    let mut data = Vec::new();
    if meta.len() > limit
        || (&file)
            .take(limit + 1)
            .read_to_end(&mut data)
            .map_err(|_| UNAVAILABLE)? as u64
            > limit
    {
        return Err("Preview is limited to files up to 1 MiB.".into());
    }
    let after = statat(parent, name, AtFlags::SYMLINK_NOFOLLOW).map_err(|_| UNAVAILABLE)?;
    if after.st_nlink != 1
        || after.st_dev != before.st_dev
        || after.st_ino != before.st_ino
        || after.st_ctime != before.st_ctime
        || after.st_ctime_nsec != before.st_ctime_nsec
    {
        return Err(UNAVAILABLE.into());
    }
    if data.contains(&0) {
        return Err("Binary files cannot be previewed.".into());
    }
    Ok((
        String::from_utf8(data).map_err(|_| "Preview requires UTF-8 text.")?,
        file,
    ))
}

pub(crate) fn visible(name: &str) -> bool {
    if name.is_empty() || name.contains(['/', '\\']) || name.chars().any(char::is_control) {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    if lower.starts_with('.')
        && !matches!(
            lower.as_str(),
            ".gitignore" | ".gitattributes" | ".editorconfig" | ".github"
        )
    {
        return false;
    }
    !matches!(
        lower.as_str(),
        "credentials" | "credentials.json" | "secrets" | "secrets.json" | "auth.json"
    ) && !lower.starts_with("id_")
        && ![".key", ".pem", ".p12", ".pfx", ".keystore"]
            .iter()
            .any(|ext| lower.ends_with(ext))
}

// Require the exact on-disk spelling. Case-insensitive and Unicode-normalizing
// volumes otherwise allow aliases of excluded names in direct requests.
fn entries(parent: &File) -> Result<Vec<Entry>, String> {
    scan(parent).map(|(entries, _)| entries)
}

// Hidden and unsupported items still count toward the directory limit.
fn scan(parent: &File) -> Result<(Vec<Entry>, usize), String> {
    let mut entries = Vec::new();
    let mut count = 0;
    for item in Dir::read_from(parent).map_err(|_| UNAVAILABLE)? {
        let item = item.map_err(|_| UNAVAILABLE)?;
        let bytes = item.file_name().to_bytes();
        if matches!(bytes, b"." | b"..") {
            continue;
        }
        count += 1;
        if count > MAX_ENTRIES {
            return Err("This folder contains more than 4,096 items.".into());
        }
        let Ok(name) = std::str::from_utf8(bytes) else {
            continue;
        };
        if !visible(name) {
            continue;
        }
        let directory = match item.file_type() {
            FileType::Directory => true,
            FileType::RegularFile => false,
            _ => continue,
        };
        entries.push(Entry {
            name: name.to_owned(),
            directory,
        });
    }
    Ok((entries, count))
}

impl Repo {
    pub fn open(path: &Path) -> Result<Self, String> {
        if !path.is_absolute() || path.canonicalize().map_err(|_| MOVED)? != path {
            return Err(MOVED.into());
        }
        let root = root_dir(path)?;
        let id = identity(&root)?;
        let marker = statat(&root, ".git", AtFlags::SYMLINK_NOFOLLOW).map_err(|_| INVALID)?;
        if FileType::from_raw_mode(marker.st_mode) == FileType::RegularFile {
            return Err("Linked worktrees and submodule roots are not supported yet. Choose the main checkout.".into());
        }
        let git = subdir(&root, ".git").map_err(|_| INVALID)?;
        for dir in ["objects", "refs"] {
            subdir(&git, dir).map_err(|_| INVALID)?;
        }
        let repo = Self {
            path: path.to_owned(),
            root,
            git,
            linked: None,
            id,
        };
        repo.head().ok_or(INVALID)?;
        Ok(repo)
    }

    // Only for a verified registration. Never resolve a path from a .git file.
    pub(super) fn linked(
        source: &Arc<Self>,
        path: PathBuf,
        id: (u64, u64),
        branch: &str,
    ) -> Result<Self, String> {
        let admin = source
            .path
            .join(".git/worktrees")
            .join(path.file_name().ok_or(MOVED)?);
        let repo = Self {
            root: root_dir(&path)?,
            git: root_dir(&admin)?,
            linked: Some(Linked {
                source: Arc::clone(source),
                admin,
                head: format!("ref: refs/heads/{branch}"),
            }),
            path,
            id,
        };
        repo.verify()?;
        Ok(repo)
    }

    pub(super) fn path(&self) -> &Path {
        &self.path
    }

    pub(super) fn agent_root(&self) -> Result<&File, String> {
        self.verify()?;
        Ok(&self.root)
    }

    pub(super) fn git_directory(&self) -> Result<&File, String> {
        self.verify()?;
        Ok(&self.git)
    }

    // Detached porcelain records omit the branch being rebased or bisected.
    // Read only Git's own administrative files, never paths from the listing.
    pub(super) fn operation_branches(
        &self,
        deadline: std::time::Instant,
    ) -> Result<Vec<String>, String> {
        fn exists(dir: &File, name: &str) -> Result<bool, String> {
            match statat(dir, name, AtFlags::SYMLINK_NOFOLLOW) {
                Ok(_) => Ok(true),
                Err(rustix::io::Errno::NOENT) => Ok(false),
                Err(_) => Err(UNAVAILABLE.into()),
            }
        }
        let mut branches = Vec::new();
        let mut inspect = |admin: &File| -> Result<(), String> {
            if exists(admin, "BISECT_START")? {
                let start = text(admin, "BISECT_START", 4096)?;
                branches.push(start.trim_end().to_owned());
            }
            for backend in ["rebase-merge", "rebase-apply"] {
                if exists(admin, backend)? {
                    let state = subdir(admin, backend)?;
                    if backend == "rebase-merge" && exists(&state, "update-refs")? {
                        // Git's merge sequencer records each pending update as
                        // three lines: full ref, original OID, replacement OID.
                        let updates = text(&state, "update-refs", MAX_TEXT)?;
                        let mut lines = updates.lines();
                        while let Some(reference) = lines.next() {
                            for _ in 0..2 {
                                let oid = lines.next().ok_or(UNAVAILABLE)?;
                                if !matches!(oid.len(), 40 | 64)
                                    || !oid.bytes().all(|b| b.is_ascii_hexdigit())
                                {
                                    return Err(UNAVAILABLE.into());
                                }
                            }
                            if let Some(branch) = reference.strip_prefix("refs/heads/") {
                                branches.push(branch.to_owned());
                            }
                        }
                    }
                    if exists(&state, "head-name")? {
                        let head = text(&state, "head-name", 4096)?;
                        if let Some(branch) = head.trim_end().strip_prefix("refs/heads/") {
                            branches.push(branch.to_owned());
                        }
                    }
                }
            }
            Ok(())
        };
        let git = self.git_directory()?;
        inspect(git)?;
        if exists(git, "worktrees")? {
            let linked = subdir(git, "worktrees")?;
            for (i, item) in Dir::read_from(&linked)
                .map_err(|_| UNAVAILABLE)?
                .enumerate()
            {
                if i >= MAX_ENTRIES + 2 || std::time::Instant::now() >= deadline {
                    return Err(UNAVAILABLE.into());
                }
                let item = item.map_err(|_| UNAVAILABLE)?;
                let name = item.file_name();
                if matches!(name.to_bytes(), b"." | b"..") {
                    continue;
                }
                // Finder metadata is not a registration. Never follow links
                // or ignore a directory that fails the pinned open below.
                let entry =
                    statat(&linked, name, AtFlags::SYMLINK_NOFOLLOW).map_err(|_| UNAVAILABLE)?;
                if FileType::from_raw_mode(entry.st_mode) == FileType::RegularFile {
                    continue;
                }
                let admin = subdir(&linked, name.to_str().map_err(|_| UNAVAILABLE)?)?;
                if identity(&admin)? != (entry.st_dev as u64, entry.st_ino) {
                    return Err(UNAVAILABLE.into());
                }
                inspect(&admin)?;
            }
        }
        Ok(branches)
    }

    // Open only the newly registered worktree under the pinned common
    // directory. Verify the detached HEAD through the same handle Git uses.
    pub(super) fn detached_admin(&self, id: &str, commit: &str) -> Result<File, String> {
        if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(INVALID.into());
        }
        let worktrees = subdir(self.git_directory()?, "worktrees")?;
        let admin = subdir(&worktrees, id)?;
        if text(&admin, "commondir", 4096)?.trim_end_matches('\n') != "../.."
            || text(&admin, "HEAD", 4096)?.trim_end_matches('\n') != commit
        {
            return Err(MOVED.into());
        }
        Ok(admin)
    }

    pub fn identity(&self) -> (u64, u64) {
        self.id
    }

    fn verify(&self) -> Result<(), String> {
        if identity(&root_dir(&self.path)?)? != self.id || identity(&self.root)? != self.id {
            return Err(MOVED.into());
        }
        if let Some(link) = &self.linked {
            link.source.verify()?;
            if identity(&root_dir(&link.admin)?)? != identity(&self.git)?
                || text(&self.root, ".git", 4096)?.trim_end_matches('\n')
                    != format!("gitdir: {}", link.admin.display())
                || text(&self.git, "gitdir", 4096)?.trim_end_matches('\n')
                    != self.path.join(".git").to_string_lossy()
                || text(&self.git, "commondir", 4096)?.trim_end_matches('\n') != "../.."
                || text(&self.git, "HEAD", 4096)?.trim_end_matches('\n') != link.head
            {
                return Err(MOVED.into());
            }
        } else if identity(&subdir(&self.root, ".git")?)? != identity(&self.git)? {
            return Err(MOVED.into());
        }
        Ok(())
    }

    pub(super) fn head(&self) -> Option<Head> {
        self.verify().ok()?;
        let head = text(&self.git, "HEAD", 4096).ok()?;
        let head = head.trim_end();
        if let Some(name) = head.strip_prefix("ref: refs/heads/") {
            return (!name.is_empty()
                && !name.chars().any(|c| c.is_control() || c.is_whitespace()))
            .then(|| Head::Branch(name.to_owned()));
        }
        (matches!(head.len(), 40 | 64) && head.bytes().all(|b| b.is_ascii_hexdigit()))
            .then(|| Head::Detached(head[..12].to_owned()))
    }

    fn directory(&self, path: &str) -> Result<File, String> {
        if path.len() > libc::PATH_MAX as usize || path.split('/').count() > MAX_DEPTH {
            return Err(UNAVAILABLE.into());
        }
        self.verify()?;
        let mut dir = self.root.try_clone().map_err(|_| UNAVAILABLE)?;
        if !path.is_empty() {
            for name in path.split('/') {
                if !visible(name) || !entries(&dir)?.iter().any(|e| e.directory && e.name == name) {
                    return Err(UNAVAILABLE.into());
                }
                dir = subdir(&dir, name)?;
            }
        }
        Ok(dir)
    }

    // Discard the response if the directory was moved outside the selected
    // checkout during the operation. Reopen without following any component.
    fn verify_directory(&self, path: &str, dir: &File) -> Result<(), String> {
        self.verify()?;
        if identity(dir)? != identity(&root_dir(&self.path.join(path))?)? {
            return Err(UNAVAILABLE.into());
        }
        Ok(())
    }

    pub fn list(&self, path: &str) -> Result<Vec<Entry>, String> {
        let dir = self.directory(path)?;
        let mut items = entries(&dir)?;
        items.sort_by_cached_key(|e| (!e.directory, e.name.to_lowercase()));
        self.verify_directory(path, &dir)?;
        Ok(items)
    }

    fn file_parent<'a>(&self, path: &'a str) -> Result<(File, &'a str, &'a str), String> {
        let (parent, name) = path.rsplit_once('/').unwrap_or(("", path));
        if path.starts_with('/') || parent.ends_with('/') || !visible(name) {
            return Err(UNAVAILABLE.into());
        }
        let dir = self.directory(parent)?;
        if !entries(&dir)?
            .iter()
            .any(|e| !e.directory && e.name == name)
        {
            return Err(UNAVAILABLE.into());
        }
        Ok((dir, parent, name))
    }

    pub fn read(&self, path: &str) -> Result<String, String> {
        let (dir, parent, name) = self.file_parent(path)?;
        let value = text(&dir, name, MAX_TEXT)?;
        self.verify_directory(parent, &dir)?;
        Ok(value)
    }
}
