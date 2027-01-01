//! Count changes in the pinned primary checkout without exposing filenames.
//! The caller verifies the checkout snapshot before and after this operation.
use super::*;
use std::path::Path;

const MAX_STATUS: usize = 64 * 1024;

pub(in crate::runtime) fn valid_path(path: &Path) -> bool {
    // Validate the original spelling, including empty or dot components.
    path.to_str().is_some_and(|s| diff::path(&Value::from(s)))
}

pub(in crate::runtime) fn changes(repo: &File, current: &dyn Fn() -> bool) -> io::Result<usize> {
    let bytes = process::git(
        repo,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--ignore-submodules=all",
            "--untracked-files=all",
        ],
        current,
    )?;
    count(&bytes)
}

fn count(bytes: &[u8]) -> io::Result<usize> {
    let invalid = io::ErrorKind::InvalidData;
    if bytes.len() > MAX_STATUS || (!bytes.is_empty() && !bytes.ends_with(&[0])) {
        return Err(invalid.into());
    }
    let output = std::str::from_utf8(bytes).map_err(|_| invalid)?;
    let mut records = output.split_terminator('\0');
    let mut changes = 0;
    while let Some(record) = records.next() {
        let (status, tail) = record.split_at_checked(2).ok_or(invalid)?;
        let path = tail.strip_prefix(' ').ok_or(invalid)?;
        if !valid_path(Path::new(path))
            || status == "  "
            || (status != "??" && !status.bytes().all(|b| b" MTADRCU".contains(&b)))
        {
            return Err(invalid.into());
        }
        // Porcelain v1 -z emits a second field for the source of a rename
        // or copy. A path changed in both index and worktree also counts once.
        if status.contains(['R', 'C']) && !records.next().is_some_and(|p| valid_path(Path::new(p)))
        {
            return Err(invalid.into());
        }
        changes += 1;
    }
    Ok(changes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::ffi::OsStrExt;

    #[test]
    fn primary_paths_match_diff_policy_without_normalization() {
        for name in [".gitignore", "nested/a b.txt", "café/notes", "dir/-file"] {
            assert!(valid_path(Path::new(name)));
        }
        for name in [
            "",
            "a//b",
            "a/",
            "a/./b",
            "../x",
            "/x",
            "-file",
            "a/.GiT. /x",
            "x\ny",
            "x:y",
            "a\\b",
            "a*",
            "x?",
            "x[1]",
        ] {
            assert!(!valid_path(Path::new(name)), "{name}");
        }
        assert!(valid_path(Path::new(&"é".repeat(256))));
        assert!(!valid_path(Path::new(&"é".repeat(257))));
        assert!(!valid_path(Path::new(std::ffi::OsStr::from_bytes(b"\xff"))));
    }

    #[test]
    fn mixed_changes_and_rename_sources_count_once() {
        assert_eq!(count(b"").unwrap(), 0);
        assert_eq!(count(b"MM README.md\0?? scratch.txt\0").unwrap(), 2);
        assert_eq!(
            count(b"R  new name\0old name\0 C copy\0source\0 D gone\0").unwrap(),
            3
        );
    }

    #[test]
    fn malformed_or_oversized_status_is_never_a_clean_preview() {
        for bytes in [
            b"?? a".as_slice(),
            b"\0",
            b"?? \0",
            b"??xfile\0",
            b"ZZ file\0",
            b"R  new\0",
            b"C  new\0\0",
            b"?? ../escape\0",
            b"R  new\0.git/index\0",
            b" M \xff\0",
        ] {
            assert!(count(bytes).is_err());
        }
        assert!(count(&b"?? a\0".repeat(MAX_STATUS / 5 + 1)).is_err());
    }
}
