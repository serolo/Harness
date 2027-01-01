//! Read only the sealed loose-object store. Resolve no replacements, alternates,
//! packs, symbolic links, submodules, or checkout filters.
use super::*;
use crate::runtime::{reads::format_control, workspace::primary::valid_path};
use flate2::{Decompress, FlushDecompress, Status};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use unicode_normalization::UnicodeNormalization;

struct Entry {
    mode: u32,
    name: String,
    oid: String,
}

enum Object {
    Blob(Vec<u8>),
    Tree(Vec<Entry>),
    Commit {
        tree: String,
        parent: Option<String>,
    },
}

pub(super) struct Objects(BTreeMap<String, Object>);

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

fn hex(s: &str) -> bool {
    s.bytes()
        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn object_id(s: &str) -> io::Result<String> {
    require(s.len() == 40 && hex(s))?;
    Ok(s.into())
}

fn decode(oid: &str, compressed: &[u8], remaining: &mut usize) -> io::Result<Object> {
    // Leave a single byte of headroom to detect output over the shared cap.
    let mut bytes = Vec::with_capacity(*remaining + 1);
    let mut z = Decompress::new(true);
    let status = z
        .decompress_vec(compressed, &mut bytes, FlushDecompress::Finish)
        .map_err(|_| invalid())?;
    require(
        status == Status::StreamEnd
            && z.total_in() == compressed.len() as u64
            && bytes.len() <= *remaining,
    )?;
    *remaining -= bytes.len();

    let length = bytes.len();
    for i in (0..40).step_by(2) {
        bytes.push(u8::from_str_radix(&oid[i..i + 2], 16).map_err(|_| invalid())?);
    }
    worktree_delta::check_sha1(&bytes)?;
    bytes.truncate(length);

    let sep = bytes.iter().position(|b| *b == 0).ok_or_else(invalid)?;
    let data = &bytes[sep + 1..];
    let header = std::str::from_utf8(&bytes[..sep]).map_err(|_| invalid())?;
    let (kind, size) = header.split_once(' ').ok_or_else(invalid)?;
    require(size == data.len().to_string())?;
    match kind {
        "blob" => Ok(Object::Blob(data.to_vec())),
        "tree" => tree(data),
        "commit" => commit(data),
        _ => Err(invalid()),
    }
}

fn identity(line: Option<&str>, key: &str) -> io::Result<()> {
    let text = line.and_then(|s| s.strip_prefix(key)).ok_or_else(invalid)?;
    let (user, date) = text.split_once("> ").ok_or_else(invalid)?;
    let (name, email) = user.split_once(" <").ok_or_else(invalid)?;
    let (time, zone) = date.split_once(' ').ok_or_else(invalid)?;
    require(
        !name.is_empty()
            && !email.is_empty()
            && !name.contains(['<', '>'])
            && !email.contains(['<', '>'])
            && !user.chars().any(char::is_control)
            && !time.is_empty()
            && time.bytes().all(|b| b.is_ascii_digit())
            && time.parse::<u64>().is_ok()
            && zone.len() == 5
            && zone.starts_with(['+', '-'])
            && zone[1..].bytes().all(|b| b.is_ascii_digit()),
    )
}

fn commit(data: &[u8]) -> io::Result<Object> {
    require(!data.contains(&0))?;
    let text = std::str::from_utf8(data).map_err(|_| invalid())?;
    let (header, _) = text.split_once("\n\n").ok_or_else(invalid)?;
    let mut lines = header.split('\n').peekable();
    let tree = object_id(
        lines
            .next()
            .and_then(|s| s.strip_prefix("tree "))
            .ok_or_else(invalid)?,
    )?;
    let parent = if let Some(line) = lines.next_if(|s| s.starts_with("parent ")) {
        Some(object_id(&line[7..])?)
    } else {
        None
    };

    identity(lines.next(), "author ")?;
    identity(lines.next(), "committer ")?;
    require(lines.next().is_none())?;
    Ok(Object::Commit { tree, parent })
}

fn tree(mut data: &[u8]) -> io::Result<Object> {
    let mut entries = Vec::new();
    let mut names = BTreeSet::new();
    let mut previous = String::new();
    while !data.is_empty() {
        let sep = data.iter().position(|b| *b == 0).ok_or_else(invalid)?;
        require(entries.len() < MAX_ENTRIES && sep <= 262 && data.len() >= sep + 21)?;
        let header = std::str::from_utf8(&data[..sep]).map_err(|_| invalid())?;
        let (raw, name) = header.split_once(' ').ok_or_else(invalid)?;
        let mode = match raw {
            "40000" => 0o40000,
            "100644" => 0o100644,
            "100755" => 0o100755,
            _ => return Err(invalid()),
        };
        // A directory sorts as if followed by '/'. Detect aliases separately
        // because checkout on the default macOS volume is case insensitive.
        let sort_key = if mode == 0o40000 {
            format!("{name}/")
        } else {
            name.to_owned()
        };
        require(previous < sort_key)?;
        previous = sort_key;
        let alias = name.nfkd().flat_map(char::to_lowercase).collect::<String>();
        require(
            !name.contains('/')
                && !name.ends_with([' ', '.'])
                && !name.chars().any(format_control)
                && valid_path(Path::new(name))
                && !matches!(alias.as_str(), ".git" | ".gitmodules" | ".gitattributes")
                && names.insert(alias),
        )?;
        let mut oid = String::with_capacity(40);
        for byte in &data[sep + 1..sep + 21] {
            use std::fmt::Write;
            write!(&mut oid, "{byte:02x}").unwrap();
        }
        entries.push(Entry {
            mode,
            name: name.into(),
            oid,
        });
        data = &data[sep + 21..];
    }
    Ok(Object::Tree(entries))
}

pub(super) fn load(git: &Path, files: &Snapshot) -> io::Result<Objects> {
    let root = git.join("objects");
    let mut result = BTreeMap::new();
    let mut remaining = MAX_BYTES as usize;
    for (path, stamp) in files {
        let Ok(relative) = path.strip_prefix(&root) else {
            continue;
        };
        let name = relative.to_str().ok_or_else(invalid)?;
        let Some(digest) = stamp.digest else {
            require(matches!(name, "" | "pack" | "info") || (name.len() == 2 && hex(name)))?;
            continue;
        };
        let (first, rest) = name.split_once('/').ok_or_else(invalid)?;
        require(first.len() == 2 && rest.len() == 38 && stamp.mode & 0o7111 == 0)?;
        let oid = object_id(&format!("{first}{rest}"))?;
        let compressed = transition::read_bounded(path, MAX_BYTES)?;
        require(<[u8; 32]>::from(Sha256::digest(&compressed)) == digest)?;
        let object = decode(&oid, &compressed, &mut remaining)?;
        require(result.insert(oid, object).is_none())?;
    }
    Ok(Objects(result))
}

impl Objects {
    pub(super) fn blob(&self, oid: &str) -> io::Result<&[u8]> {
        match self.0.get(oid) {
            Some(Object::Blob(data)) => Ok(data),
            _ => Err(invalid()),
        }
    }

    pub(super) fn parent(&self, oid: &str) -> io::Result<Option<&str>> {
        match self.0.get(oid) {
            Some(Object::Commit { parent, .. }) => Ok(parent.as_deref()),
            _ => Err(invalid()),
        }
    }

    pub(super) fn files(&self, oid: &str) -> io::Result<BTreeMap<PathBuf, (u32, String)>> {
        let Some(Object::Commit { tree, .. }) = self.0.get(oid) else {
            return Err(invalid());
        };
        self.flatten(tree)
    }

    fn flatten(&self, root: &str) -> io::Result<BTreeMap<PathBuf, (u32, String)>> {
        let mut files = BTreeMap::new();
        let mut stack = vec![(PathBuf::new(), root, 0)];
        // Shared subtrees and blobs are charged on every occurrence.
        let mut remaining = MAX_BYTES as usize;
        let mut count = 0;
        while let Some((base, oid, depth)) = stack.pop() {
            let Some(Object::Tree(entries)) = self.0.get(oid) else {
                return Err(invalid());
            };
            count += entries.len();
            require(count <= MAX_ENTRIES && depth < 12 && (depth == 0 || !entries.is_empty()))?;
            for item in entries {
                let path = base.join(&item.name);
                require(valid_path(&path))?;
                if item.mode == 0o40000 {
                    stack.push((path, &item.oid, depth + 1));
                } else {
                    remaining = remaining
                        .checked_sub(self.blob(&item.oid)?.len())
                        .ok_or_else(invalid)?;
                    require(files.insert(path, (item.mode, item.oid.clone())).is_none())?;
                }
            }
        }
        Ok(files)
    }

    pub(super) fn validate_history(&self, seed: &str) -> io::Result<()> {
        require(self.parent(seed)?.is_none())?;
        for (id, object) in &self.0 {
            match object {
                Object::Blob(_) => (),
                Object::Tree(_) => {
                    self.flatten(id)?;
                }
                Object::Commit { tree, .. } => {
                    require(matches!(self.0.get(tree), Some(Object::Tree(_))))?;
                    let mut cursor = id.as_str();
                    let mut steps = 0;
                    while cursor != seed {
                        steps += 1;
                        require(steps < self.0.len())?;
                        cursor = self.parent(cursor)?.ok_or_else(invalid)?;
                    }
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(mode: &str, name: &str) -> Vec<u8> {
        let mut bytes = format!("{mode} {name}\0").into_bytes();
        bytes.extend([1; 20]);
        bytes
    }

    #[test]
    fn trees_reject_checkout_controls_aliases_and_nonregular_files() {
        for name in [".GIT", ".gitmodules", ".gitattributes", "a/b", "../out"] {
            assert!(tree(&entry("100644", name)).is_err(), "{name}");
        }
        for mode in ["120000", "160000", "0100644"] {
            assert!(tree(&entry(mode, "link")).is_err());
        }
        let alias = [entry("100644", "Readme"), entry("100644", "readme")].concat();
        assert!(tree(&alias).is_err());
        assert!(tree(&entry("100644", ".gitignore")).is_ok());
    }

    #[test]
    fn expansion_counts_each_copy_of_a_shared_blob() {
        let entries = [entry("100644", "a"), entry("100644", "b")].concat();
        let graph = Objects(BTreeMap::from([
            ("root".into(), tree(&entries).unwrap()),
            (
                "01".repeat(20),
                Object::Blob(vec![0; MAX_BYTES as usize / 2 + 1]),
            ),
        ]));
        assert!(graph.flatten("root").is_err());
    }
}
