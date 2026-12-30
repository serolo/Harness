//! Read authority for the ordinary synthetic checkout. This deliberately has
//! no access to the exclusive diff, workbench or staging fixture ledgers.
use std::{
    collections::BTreeSet,
    fs,
    io::Read as _,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

use crate::{
    combined_diff,
    diff::{self, Scope, WORKSPACE},
    git_workbench,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub const ENABLE: &str = "HARNESS_TAURI_DEV_SHELL_WORKSPACE_REVIEW";
pub const DISCOVER: &str = "__harness:workspaceReviewEnabled";
pub const MARKER: &str = "control/workspace-review.json";
pub const DENIED: &str = "Workspace review unavailable. Refresh or relaunch the development shell.";
const MAX_MARKER: u64 = 16 * 1024;
const MAX_FILE: usize = 64 * 1024;
const MAX_ENTRIES: usize = 128;
const MAX_SNAPSHOT_BYTES: u64 = 1024 * 1024;
#[cfg(target_os = "macos")]
pub(crate) const NO_LINKS: i32 = libc::O_NOFOLLOW_ANY;
#[cfg(not(target_os = "macos"))]
pub(crate) const NO_LINKS: i32 = libc::O_NOFOLLOW;
const README: &str = "README.md";

pub fn allowed_key(key: &str) -> bool {
    !key.starts_with("HARNESS_TAURI")
        || matches!(
            key,
            ENABLE | "HARNESS_TAURI_DEV_SHELL_ROOT" | crate::project_registration::ORDINARY_ENV
        )
}

fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn owned(m: &fs::Metadata) -> bool {
    // SAFETY: geteuid has no preconditions and takes no pointers.
    m.uid() == unsafe { libc::geteuid() }
}

type Identity = (u64, u64);
fn private_directory(path: &Path) -> Option<Identity> {
    let m = path.symlink_metadata().ok()?;
    (m.is_dir() && owned(&m) && m.mode() & 0o7777 == 0o700).then_some((m.dev(), m.ino()))
}

#[derive(PartialEq, Eq)]
struct Marker {
    root: Identity,
    control: Identity,
    file: Identity,
    changed: (i64, i64),
    length: u64,
}

impl Marker {
    fn inspect(root: &Path, m: &fs::Metadata) -> Option<Self> {
        if !m.is_file()
            || !owned(m)
            || m.mode() & 0o7777 != 0o600
            || m.nlink() != 1
            || !(1..=MAX_MARKER).contains(&m.len())
        {
            return None;
        }
        Some(Self {
            root: private_directory(root)?,
            control: private_directory(&root.join("control"))?,
            file: (m.dev(), m.ino()),
            changed: (m.ctime(), m.ctime_nsec()),
            length: m.len(),
        })
    }
}

enum Proof {
    Members(BTreeSet<String>),
    Digest(String),
}

struct EntrySeal {
    relative: String,
    identity: Identity,
    mode: u64,
    size: u64,
    changed: f64,
    proof: Proof,
}

fn component(name: &str) -> bool {
    (1..=255).contains(&name.len())
        && !matches!(name, "." | "..")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
}

fn entry_seals(root: &Path, manifest: &Value) -> Option<Vec<EntrySeal>> {
    let entries = manifest.as_array()?;
    if entries.len() > MAX_ENTRIES {
        return None;
    }
    let mut seals = Vec::new();
    let mut total = 0u64;
    // Every named child in this preorder manifest must itself be sealed.
    let mut required = BTreeSet::from(["repository".to_owned(), "managed-worktrees".to_owned()]);
    let mut seen = BTreeSet::new();
    for entry in entries {
        let [path, stamp, proof] = entry.as_array()?.as_slice() else {
            return None;
        };
        let path = path.as_str()?;
        let stamp = stamp.as_array()?;
        if !seen.insert(path) {
            return None;
        }
        if matches!(path, "" | "control") {
            // Mutable parent identities are checked by Marker::inspect.
            if stamp.len() != 3 || !proof.is_null() {
                return None;
            }
            continue;
        }
        if stamp.len() != 5
            || !matches!(path.split('/').next()?, "repository" | "managed-worktrees")
            || path.split('/').count() > 13
            || !path.split('/').all(component)
        {
            return None;
        }
        if !required.remove(path) {
            return None;
        }
        let size = stamp[3].as_u64()?;
        let proof = if let Some(digest) = proof.as_str() {
            total = total.checked_add(size)?;
            if size > MAX_FILE as u64 || total > MAX_SNAPSHOT_BYTES || digest.len() != 64 {
                return None;
            }
            Proof::Digest(digest.to_owned())
        } else {
            let children = proof.as_array()?;
            if children.len() > MAX_ENTRIES {
                return None;
            }
            let mut names = BTreeSet::new();
            for child in children {
                let name = child.as_str()?;
                if !component(name) || !names.insert(name.to_owned()) {
                    return None;
                }
                required.insert(format!("{path}/{name}"));
            }
            Proof::Members(names)
        };
        let seal = EntrySeal {
            relative: path.to_owned(),
            identity: (stamp[0].as_u64()?, stamp[1].as_u64()?),
            mode: stamp[2].as_u64()?,
            size,
            changed: stamp[4].as_f64()?,
            proof,
        };
        if !seal.matches(root) {
            return None;
        }
        seals.push(seal);
    }
    if !required.is_empty()
        || !seen.contains("repository/.git/config")
        || !seen.contains("managed-worktrees/development/README.md")
    {
        return None;
    }
    Some(seals)
}

fn changed_ms(m: &fs::Metadata) -> f64 {
    m.ctime() as f64 * 1000.0 + m.ctime_nsec() as f64 / 1_000_000.0
}

impl EntrySeal {
    fn matches(&self, root: &Path) -> bool {
        let path = root.join(&self.relative);
        let directory = matches!(self.proof, Proof::Members(_));
        let flags = if directory { libc::O_DIRECTORY } else { 0 };
        let open = || {
            fs::OpenOptions::new()
                .read(true)
                .custom_flags(NO_LINKS | flags | libc::O_NONBLOCK)
                .open(&path)
        };
        let Ok(before) = path.symlink_metadata() else {
            return false;
        };
        let same = |m: &fs::Metadata| {
            (if directory {
                m.is_dir()
            } else {
                m.is_file() && m.nlink() == 1
            }) && owned(m)
                && (m.dev(), m.ino()) == self.identity
                && u64::from(m.mode()) == self.mode
                && m.mode() & 0o022 == 0
                && m.size() == self.size
                && (m.ctime(), m.ctime_nsec()) == (before.ctime(), before.ctime_nsec())
        };
        // Node timestamps are floating-point milliseconds. Preserve exact
        // nanosecond precision between the path and descriptor checks.
        if !same(&before) || (changed_ms(&before) - self.changed).abs() >= 0.001 {
            return false;
        }
        let Ok(file) = open() else { return false };
        let unchanged = || file.metadata().is_ok_and(|m| same(&m));
        if !unchanged() {
            return false;
        }
        let valid = match &self.proof {
            Proof::Members(names) => members_match(&file, names),
            Proof::Digest(expected) => {
                // The manifest parser caps both this allocation and the
                // aggregate bytes read, including on a sidecar restart.
                let mut bytes = vec![0; self.size as usize];
                (&file).read_exact(&mut bytes).is_ok() && hash(&bytes) == *expected
            }
        };
        valid && unchanged() && open().and_then(|f| f.metadata()).is_ok_and(|m| same(&m))
    }
}

fn members_match(file: &fs::File, names: &BTreeSet<String>) -> bool {
    directory_names(file, names.len()).is_some_and(|actual| &actual == names)
}

pub(crate) fn directory_names(file: &fs::File, limit: usize) -> Option<BTreeSet<String>> {
    use std::{
        ffi::CStr,
        os::fd::{AsRawFd, IntoRawFd},
    };
    let Ok(copy) = file.try_clone() else {
        return None;
    };
    // SAFETY: fdopendir receives a live duplicate of a verified directory.
    // On success only closedir may close that duplicate; retain the original
    // descriptor independently for the final metadata comparison.
    let stream = unsafe { libc::fdopendir(copy.as_raw_fd()) };
    if stream.is_null() {
        return None;
    }
    let _ = copy.into_raw_fd();
    let mut names = BTreeSet::new();
    let mut complete = false;
    // Two optional dot entries and one final EOF read. Never enumerate an
    // attacker-controlled directory without a bound, even on duplicate names.
    for _ in 0..limit + 3 {
        // SAFETY: this stream is private, open, and read by one thread.
        // Consume d_name before the next readdir invalidates its storage.
        unsafe {
            #[cfg(target_os = "macos")]
            let errno = libc::__error();
            #[cfg(not(target_os = "macos"))]
            let errno = libc::__errno_location();
            *errno = 0;
            let item = libc::readdir(stream);
            if item.is_null() {
                complete = *errno == 0;
                break;
            }
            let name = CStr::from_ptr(std::ptr::addr_of!((*item).d_name).cast());
            let Ok(name) = name.to_str() else { break };
            if !matches!(name, "." | "..")
                && (names.len() == limit || !component(name) || !names.insert(name.to_owned()))
            {
                break;
            }
        }
    }
    // SAFETY: the stream owns precisely the duplicate acquired above.
    unsafe { (libc::closedir(stream) == 0 && complete).then_some(names) }
}

pub struct Grant {
    pub root: PathBuf,
    pub digest: String,
    marker: Marker,
    seals: Vec<EntrySeal>,
    readme_hash: String,
    index: String,
    patch: String,
    pub(crate) combined: Option<combined_diff::Proof>,
}

fn read_marker(root: &Path, expected: Option<&Marker>, digest: &str) -> Option<(Marker, Vec<u8>)> {
    let path = root.join(MARKER);
    let before = Marker::inspect(root, &path.symlink_metadata().ok()?)?;
    if expected.is_some_and(|pin| pin != &before) {
        return None;
    }
    let mut file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NONBLOCK | NO_LINKS)
        .open(&path)
        .ok()?;
    if Marker::inspect(root, &file.metadata().ok()?)? != before {
        return None;
    }
    let mut bytes = Vec::new();
    file.by_ref()
        .take(MAX_MARKER + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 != before.length
        || hash(&bytes) != digest
        || Marker::inspect(root, &file.metadata().ok()?)? != before
        || Marker::inspect(root, &path.symlink_metadata().ok()?)? != before
    {
        return None;
    }
    Some((before, bytes))
}

impl Grant {
    pub fn pin(root: &Path, digest: &str) -> Option<Self> {
        let (marker, bytes) = read_marker(root, None, digest)?;
        // Check the authenticated checkout before a list can start Node.
        // The index and patch also constrain what can reach the WebView.
        let v: Value = serde_json::from_slice(&bytes).ok()?;
        let readme_hash = v["readmeSha256"].as_str()?;
        let index = v["index"].as_str()?;
        let patch = v["patch"].as_str()?;
        if v["dev"] != marker.file.0
            || v["ino"] != marker.file.1
            || readme_hash.len() != 64
            || !readme_hash
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            || index.contains('\0')
            || patch.contains('\0')
            || patch.is_empty() != (hash(index.as_bytes()) == readme_hash)
        {
            return None;
        }
        let combined = match v.get("combined") {
            Some(_) => Some(combined_diff::Proof::parse(&v)?),
            None if combined_diff::legacy_shape(&v) => None,
            None => return None,
        };
        Some(Self {
            combined,
            root: root.to_owned(),
            digest: digest.to_owned(),
            marker,
            seals: entry_seals(root, &v["manifest"])?,
            readme_hash: readme_hash.to_owned(),
            index: index.to_owned(),
            patch: patch.to_owned(),
        })
    }
    // Registration shares the launch and control directory identities, but
    // has a separate checkout seal. Never use this alone for Development.
    pub(crate) fn marker_valid(&self) -> bool {
        read_marker(&self.root, Some(&self.marker), &self.digest).is_some()
    }
    // User-only simulations need the launch pins even after checkout edits.
    pub(crate) fn marker_document(&self) -> Option<Value> {
        let (_, bytes) = read_marker(&self.root, Some(&self.marker), &self.digest)?;
        serde_json::from_slice(&bytes).ok()
    }
    pub(crate) fn combined_only(&self) -> bool {
        self.combined.as_ref().is_some_and(|proof| proof.isolated)
    }

    // A pinned combined-only checkout can bootstrap the read-only view.
    // It never satisfies any existing Files, Git area or chat check.
    pub fn valid(&self) -> bool {
        !self.combined_only() && self.checkout_intact()
    }

    pub(crate) fn checkout_intact(&self) -> bool {
        self.marker_valid() && self.seals.iter().all(|d| d.matches(&self.root))
    }
    fn text_matches(&self, v: &Value) -> bool {
        v.as_str().is_some_and(|s| {
            s.len() <= MAX_FILE && !s.contains('\0') && hash(s.as_bytes()) == self.readme_hash
        })
    }
    fn changes_match(&self, v: &Value) -> bool {
        git_workbench::valid_list(v)
            && v.get("comparisonWarning").is_none()
            && v["upstream"].is_null()
            && v["ahead"] == 0
            && v["behind"] == 0
            && v["publishAhead"] == 0
            && v["staged"] == json!([])
            && if self.patch.is_empty() {
                v["unstaged"] == json!([])
            } else {
                v["unstaged"]
                    == json!([{"path":README,"oldPath":null,"change":"modified","additions":2,"deletions":0}])
            }
    }
    fn patch_matches(&self, v: &Value) -> bool {
        // Only one tracked append is admitted. Check the exact hunk body,
        // matching the sidecar’s removal of Git’s final line terminator.
        let Some((_, body)) = self.patch.split_once("\n@@ -1 +1,3 @@\n") else {
            return false;
        };
        diff::valid_preview(&Read::Patch.arg(), v)
            && v["oldContent"] == self.index
            && self.text_matches(&v["newContent"])
            && v["hunks"]
                == json!([{"oldStart":1,"oldLines":1,"newStart":1,"newLines":3,"lines":body.lines().collect::<Vec<_>>()}])
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Read {
    Directory,
    Text,
    Changes,
    Patch,
}
impl Read {
    pub fn parse(channel: &str) -> Option<Self> {
        Some(match channel {
            "workspace:listDirectory" => Self::Directory,
            "workspace:readFile" => Self::Text,
            git_workbench::LIST => Self::Changes,
            git_workbench::FILE => Self::Patch,
            _ => return None,
        })
    }
    pub fn channel(self) -> &'static str {
        match self {
            Self::Directory => "workspace:listDirectory",
            Self::Text => "workspace:readFile",
            Self::Changes => git_workbench::LIST,
            Self::Patch => git_workbench::FILE,
        }
    }
    pub fn arg(self) -> Value {
        match self {
            Self::Directory => json!({"workspaceId":WORKSPACE,"path":""}),
            Self::Text => json!({"workspaceId":WORKSPACE,"path":README}),
            Self::Changes => json!({"workspaceId":WORKSPACE}),
            Self::Patch => json!({"workspaceId":WORKSPACE,"path":README,"area":"unstaged"}),
        }
    }
    pub fn listing(self) -> bool {
        matches!(self, Self::Directory | Self::Changes)
    }
}

fn directory() -> Value {
    json!([{"name":README,"path":README,"kind":"file"}])
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Ticket {
    pub scope: Scope,
    pub sequence: u64,
    pub read: Read,
}

#[derive(Default)]
struct Domain {
    sequence: u64,
    listed: Option<Scope>,
    pending: Option<Ticket>,
}

#[derive(Default)]
pub struct Ledger {
    files: Domain,
    git: Domain,
}
impl Ledger {
    fn domain(&mut self, read: Read) -> &mut Domain {
        match read {
            Read::Directory | Read::Text => &mut self.files,
            Read::Changes | Read::Patch => &mut self.git,
        }
    }
    pub fn retire(&mut self, scope: impl Fn(Scope) -> bool) {
        for domain in [&mut self.files, &mut self.git] {
            if domain.listed.is_some_and(&scope) {
                domain.listed = None;
            }
            if domain.pending.is_some_and(|t| scope(t.scope)) {
                domain.pending = None;
            }
        }
    }
    fn reserve(&mut self, scope: Option<Scope>, read: Read, arg: &Value) -> Option<Ticket> {
        let domain = self.domain(read);
        // Retire the old list before validation, capacity or worker dispatch.
        if read.listing() {
            domain.listed = None;
            domain.pending = None;
        }
        let scope = scope?;
        if *arg != read.arg() || (!read.listing() && domain.listed != Some(scope)) {
            return None;
        }
        domain.pending = None;
        domain.sequence = domain
            .sequence
            .checked_add(1)
            .filter(|s| *s <= diff::MAX_SAFE)?;
        let t = Ticket {
            scope,
            sequence: domain.sequence,
            read,
        };
        domain.pending = Some(t);
        Some(t)
    }
    pub fn admit(
        &mut self,
        scope: Option<Scope>,
        read: Read,
        arg: &Value,
    ) -> Option<(Ticket, diff::Permit)> {
        let t = self.reserve(scope, read, arg)?;
        let Some(permit) = diff::try_acquire() else {
            self.fail(t);
            return None;
        };
        Some((t, permit))
    }
    pub fn current(&mut self, t: Ticket) -> bool {
        self.domain(t.read).pending == Some(t)
    }
    pub fn fail(&mut self, t: Ticket) {
        if self.current(t) {
            let domain = self.domain(t.read);
            domain.listed = None;
            domain.pending = None;
        }
    }
    pub fn accept(&mut self, t: Ticket, grant: &Grant, v: &Value) -> bool {
        if !self.current(t) {
            return false;
        }
        self.fail(t);
        let valid = match t.read {
            Read::Directory => *v == directory(),
            Read::Text => {
                diff::exact(v, &["path", "content"])
                    && v["path"] == README
                    && grant.text_matches(&v["content"])
            }
            Read::Changes => grant.changes_match(v),
            Read::Patch => grant.patch_matches(v),
        };
        if valid && !(t.read == Read::Changes && grant.patch.is_empty()) {
            self.domain(t.read).listed = Some(t.scope)
        }
        valid
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, DirBuilderExt, PermissionsExt};
    use tempfile::TempDir;

    const SCOPE: Scope = (3, 1);
    const OLD: &str = "hello\n";
    const NEW: &str = "hello\n\nworld\n";

    pub(crate) fn marker(content: &str) -> (TempDir, Grant) {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).unwrap();
        fs::DirBuilder::new()
            .mode(0o700)
            .create(root.join("control"))
            .unwrap();
        fs::create_dir_all(root.join("repository/.git")).unwrap();
        fs::write(root.join("repository/.git/config"), b"trusted").unwrap();
        fs::create_dir_all(root.join("managed-worktrees/development")).unwrap();
        fs::write(
            root.join("managed-worktrees/development/README.md"),
            content,
        )
        .unwrap();
        let entry = |relative: &str, names: Value| {
            let m = root.join(relative).metadata().unwrap();
            json!([
                relative,
                [m.dev(), m.ino(), m.mode(), m.size(), changed_ms(&m)],
                names
            ])
        };
        let path = root.join(MARKER);
        let metadata = fs::File::create(&path).unwrap().metadata().unwrap();
        let patch = if content == OLD {
            ""
        } else {
            "index ...\n@@ -1 +1,3 @@\n hello\n+\n+world\n"
        };
        let bytes = json!({
            "dev":metadata.dev(), "ino":metadata.ino(),
            "manifest":[
                entry("repository",json!([".git"])),
                entry("repository/.git",json!(["config"])),
                entry("repository/.git/config",json!(hash(b"trusted"))),
                entry("managed-worktrees",json!(["development"])),
                entry("managed-worktrees/development",json!(["README.md"])),
                entry("managed-worktrees/development/README.md",json!(hash(content.as_bytes())))
            ],
            "readmeSha256":hash(content.as_bytes()),"index":OLD,"patch":patch
        })
        .to_string();
        fs::write(&path, &bytes).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        let grant = Grant::pin(&root, &hash(bytes.as_bytes())).unwrap();
        (temp, grant)
    }

    #[test]
    fn registration_marker_survives_development_edits_without_authorizing_workspace_reads() {
        let (_temp, grant) = marker(NEW);
        assert!(grant.valid());
        fs::write(
            grant.root.join("managed-worktrees/development/README.md"),
            OLD,
        )
        .unwrap();
        assert!(grant.marker_valid());
        assert!(!grant.valid());
    }

    #[test]
    fn registration_marker_rejects_a_replaced_control_with_the_original_checkout_and_marker() {
        let (_temp, grant) = marker(NEW);
        let control = grant.root.join("control");
        let original = grant.root.join("previous-control");
        fs::create_dir(control.join("onboarding-repository")).unwrap();
        assert!(grant.marker_valid());
        fs::rename(&control, &original).unwrap();
        fs::DirBuilder::new().mode(0o700).create(&control).unwrap();
        for child in ["onboarding-repository", "workspace-review.json"] {
            fs::rename(original.join(child), control.join(child)).unwrap();
        }
        assert!(!grant.marker_valid());
        assert!(!grant.valid());
    }

    fn changes() -> Value {
        json!({"branch":"feature/tauri-dev-shell","upstream":null,"ahead":0,"behind":0,"publishRef":null,"publishAhead":0,"publishBehind":0,"baseRef":null,"baseBehind":0,"staged":[],"unstaged":[{"path":"README.md","oldPath":null,"change":"modified","additions":2,"deletions":0}]})
    }

    fn patch() -> Value {
        json!({"path":"README.md","oldContent":OLD,"newContent":NEW,"hunks":[{"oldStart":1,"oldLines":1,"newStart":1,"newLines":3,"lines":[" hello","+","+world"]}]})
    }

    fn reserve(ledger: &mut Ledger, read: Read) -> Ticket {
        ledger.reserve(Some(SCOPE), read, &read.arg()).unwrap()
    }

    #[test]
    fn combined_diff_query_routes_as_an_ordinary_listing() {
        let read = combined_diff::Read::parse("diff:query").expect("ordinary combined listing");
        assert!(read.listing());
        assert_eq!(read.channel(), "diff:query");
    }

    #[test]
    fn combined_diff_file_query_routes_only_as_a_selection() {
        let read =
            combined_diff::Read::parse("diff:fileQuery").expect("ordinary combined selection");
        assert!(!read.listing());
        assert_eq!(read.channel(), "diff:fileQuery");
    }

    #[test]
    fn combined_diff_keeps_the_menu_revisions_and_mutations_out_of_ordinary_review() {
        for route in [
            "diff:menu",
            "diff:get",
            "diff:file",
            "diff:commits",
            "git:stage",
            "git:unstage",
        ] {
            assert!(combined_diff::Read::parse(route).is_none(), "{route}");
        }
    }

    #[test]
    fn independent_lists_latest_selection_once_and_no_stale_scope() {
        let (_temp, grant) = marker(NEW);
        let mut l = Ledger::default();
        let list = reserve(&mut l, Read::Directory);
        let git = reserve(&mut l, Read::Changes);
        assert!(l.accept(list, &grant, &directory()));
        assert!(l.accept(git, &grant, &changes()));
        assert!(l
            .reserve(
                Some(SCOPE),
                Read::Patch,
                &json!({"workspaceId":WORKSPACE,"path":"README.md","area":"staged"})
            )
            .is_none());
        let file = reserve(&mut l, Read::Text);
        let first = reserve(&mut l, Read::Patch);
        let second = reserve(&mut l, Read::Patch);
        assert!(!l.accept(first, &grant, &patch()));
        assert!(l.accept(second, &grant, &patch()));
        assert!(!l.accept(second, &grant, &patch()));
        assert!(l.accept(file, &grant, &json!({"path":"README.md","content":NEW})));
        for stale in [None, Some((3, 2)), Some((4, 1))] {
            assert!(l.reserve(stale, Read::Text, &Read::Text.arg()).is_none());
        }
    }

    #[test]
    fn refresh_admission_retires_old_authority_even_if_rejected_or_saturated() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        let (_temp, grant) = marker(NEW);
        let mut l = Ledger::default();
        let old = reserve(&mut l, Read::Directory);
        let list = reserve(&mut l, Read::Directory);
        assert!(!l.accept(old, &grant, &directory()));
        assert!(l.accept(list, &grant, &directory()));
        let pending = reserve(&mut l, Read::Text);
        let _permits: Vec<_> = (0..diff::MAX_IN_FLIGHT)
            .map(|_| diff::try_acquire().unwrap())
            .collect();
        assert!(l
            .admit(Some(SCOPE), Read::Directory, &Read::Directory.arg())
            .is_none());
        assert!(!l.current(pending));
        assert!(l
            .reserve(Some(SCOPE), Read::Text, &Read::Text.arg())
            .is_none());
        let git = reserve(&mut l, Read::Changes);
        assert!(l.accept(git, &grant, &changes()));
        assert!(l
            .reserve(
                Some(SCOPE),
                Read::Changes,
                &json!({"workspaceId":WORKSPACE,"extra":true})
            )
            .is_none());
        assert!(l
            .reserve(Some(SCOPE), Read::Patch, &Read::Patch.arg())
            .is_none());
    }

    #[test]
    fn wrong_bytes_status_or_paths_never_escape() {
        let (_temp, grant) = marker(OLD);
        let mut l = Ledger::default();
        let git = reserve(&mut l, Read::Changes);
        assert!(!l.accept(git, &grant, &changes()));
        let git = reserve(&mut l, Read::Changes);
        let mut clean = changes();
        clean["unstaged"] = json!([]);
        assert!(l.accept(git, &grant, &clean));
        assert!(l
            .reserve(Some(SCOPE), Read::Patch, &Read::Patch.arg())
            .is_none());
        let dir = reserve(&mut l, Read::Directory);
        assert!(l.accept(dir, &grant, &directory()));
        for path in ["../README.md", "readme.md", "/.git", "README.md\0"] {
            assert!(l
                .reserve(
                    Some(SCOPE),
                    Read::Text,
                    &json!({"workspaceId":WORKSPACE,"path":path})
                )
                .is_none());
        }
        let file = reserve(&mut l, Read::Text);
        assert!(!l.accept(file, &grant, &json!({"path":"README.md","content":NEW})));
        assert!(l
            .reserve(Some(SCOPE), Read::Text, &Read::Text.arg())
            .is_none());
    }

    #[test]
    fn descriptor_membership_rejects_extras_missing_names_duplicates_and_parent_links() {
        let (_temp, grant) = marker(OLD);
        let tree = grant.root.join("managed-worktrees/development");
        let file = fs::File::open(&tree).unwrap();
        // Directly exercise enumeration even when the directory stamp
        // would independently detect the change.
        assert!(!members_match(&file, &BTreeSet::new()));
        let names = BTreeSet::from([README.to_owned(), "missing".to_owned()]);
        assert!(!members_match(&fs::File::open(&tree).unwrap(), &names));
        let stamp = tree.metadata().unwrap();
        let malformed = |name: &str| {
            json!([[
                "managed-worktrees/development",
                [
                    stamp.dev(),
                    stamp.ino(),
                    stamp.mode(),
                    stamp.size(),
                    changed_ms(&stamp)
                ],
                [README, name]
            ]])
        };
        for bad in [README, "..", "../x", "/etc"] {
            assert!(entry_seals(&grant.root, &malformed(bad)).is_none());
        }
        let root = grant.root.join("managed-worktrees");
        let other = grant.root.join("other");
        fs::rename(&root, &other).unwrap();
        symlink(&other, &root).unwrap();
        assert!(!grant.valid());
        #[cfg(target_os = "macos")]
        assert!(!grant.seals.last().unwrap().matches(&grant.root));
        let (_temp, grant) = marker(OLD);
        fs::write(grant.root.join("repository/extra"), "").unwrap();
        assert!(!grant.valid());
        assert!(Grant::pin(&grant.root, &grant.digest).is_none());
    }

    #[test]
    fn in_place_config_edit_disables_review_before_sidecar_restart() {
        let (_temp, mut grant) = marker(OLD);
        let config = grant.root.join("repository/.git/config");
        let before = config.metadata().unwrap();
        assert!(grant.valid());
        fs::write(&config, b"changed").unwrap();
        let after = config.metadata().unwrap();
        assert_eq!((before.ino(), before.len()), (after.ino(), after.len()));
        assert!(!grant.valid());
        // Even a coarse clock or identical timestamps cannot bypass the digest.
        let seal = grant
            .seals
            .iter_mut()
            .find(|s| s.relative == "repository/.git/config")
            .unwrap();
        seal.changed = changed_ms(&after);
        assert!(!grant.valid());
        assert!(Grant::pin(&grant.root, &grant.digest).is_none());
    }

    #[test]
    fn pinned_marker_cannot_be_replaced_after_a_restart() {
        let (_temp, grant) = marker(OLD);
        assert!(grant.valid());
        assert!(Grant::pin(&grant.root, &"0".repeat(64)).is_none());
        let path = grant.root.join(MARKER);
        let copy = grant.root.join("old");
        fs::rename(&path, &copy).unwrap();
        fs::copy(&copy, &path).unwrap();
        assert!(!grant.valid());
        fs::remove_file(&path).unwrap();
        symlink(&copy, &path).unwrap();
        assert!(Grant::pin(&grant.root, &grant.digest).is_none());
        fs::remove_file(&path).unwrap();
        fs::hard_link(&copy, &path).unwrap();
        assert!(Grant::pin(&grant.root, &grant.digest).is_none());
    }

    #[test]
    fn no_other_fixture_modes_or_smoke_overrides() {
        assert!(allowed_key(ENABLE));
        assert!(allowed_key("HARNESS_TAURI_DEV_SHELL_ROOT"));
        for name in [
            diff::ENABLE,
            git_workbench::ENABLE,
            "HARNESS_TAURI_IMPORTED_PROFILE_ROOT",
            "HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT",
        ] {
            assert!(!allowed_key(name));
        }
    }
}
