use super::{invalid, require, File, MAX_SIDE, README};
use rustix::fs::{openat, statat, AtFlags, Dir, Mode, OFlags, Stat};
use std::{
    collections::BTreeMap,
    io,
    os::unix::fs::{FileExt, MetadataExt},
};

pub(super) type Contents = BTreeMap<String, Vec<u8>>;

pub(super) struct Pins<'a> {
    cwd: &'a File,
    root: Stat,
    entries: BTreeMap<String, (File, Stat)>,
}

fn same(pin: &File, expected: &Stat, live: &Stat) -> io::Result<()> {
    let m = pin.metadata()?;
    for stamp in [expected, live] {
        require(
            stamp.st_dev as u64 == m.dev()
                && stamp.st_ino == m.ino()
                && stamp.st_ctime == m.ctime()
                && stamp.st_ctime_nsec == m.ctime_nsec()
                && stamp.st_mode as u32 == m.mode()
                && stamp.st_uid == m.uid()
                && stamp.st_size as u64 == m.len(),
        )?;
    }
    Ok(())
}

fn stat(dir: &File, path: &str) -> io::Result<Stat> {
    Ok(statat(dir, path, AtFlags::SYMLINK_NOFOLLOW)?)
}

impl<'a> Pins<'a> {
    pub(super) fn open(cwd: &'a File, ordinary: bool) -> io::Result<Self> {
        let root = stat(cwd, ".")?;
        let mut entries = BTreeMap::new();
        let mut git = false;
        for entry in Dir::read_from(cwd)? {
            let entry = entry?;
            let name = entry.file_name().to_str().map_err(|_| invalid())?;
            match name {
                "." | ".." => continue,
                ".git" => {
                    git = true;
                    continue;
                }
                README => (),
                "alpha.txt" | "bravo.txt" | "renamed.txt" | "binary.bin" | "new.txt"
                    if !ordinary => {}
                _ => return Err(invalid()),
            }
            let stamp = stat(cwd, name)?;
            require(
                stamp.st_mode & libc::S_IFMT == libc::S_IFREG
                    && stamp.st_uid == root.st_uid
                    && stamp.st_nlink == 1
                    && stamp.st_dev == root.st_dev
                    && stamp.st_size as u64 <= MAX_SIDE as u64,
            )?;
            let file = File::from(openat(
                cwd,
                name,
                OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW | OFlags::NONBLOCK,
                Mode::empty(),
            )?);
            same(&file, &stamp, &stat(cwd, name)?)?;
            require(entries.insert(name.to_owned(), (file, stamp)).is_none())?;
        }
        require(git && entries.contains_key(README))?;
        let pins = Self { cwd, root, entries };
        pins.verify()?;
        Ok(pins)
    }
    pub(super) fn verify(&self) -> io::Result<()> {
        same(self.cwd, &self.root, &stat(self.cwd, ".")?)?;
        for (name, (file, stamp)) in &self.entries {
            same(file, stamp, &stat(self.cwd, name)?)?;
        }
        Ok(())
    }
    pub(super) fn read(&self) -> io::Result<Contents> {
        let mut output = Contents::new();
        for (name, (file, stamp)) in &self.entries {
            self.verify()?;
            let mut bytes = vec![0; stamp.st_size as usize];
            file.read_exact_at(&mut bytes, 0)?;
            self.verify()?;
            output.insert(name.clone(), bytes);
        }
        Ok(output)
    }
}
