//! Publication authority for one disposable staging session. Node owns all
//! index mutations. The winning revision lives only in supervisor memory.
use crate::diff::{self, exact, path, valid_preview, Scope, MAX_SAFE, WORKSPACE};
use crate::git_workbench::{valid_list, FILE, LIST};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs::{self, Metadata, OpenOptions},
    io::Read,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

pub const ENABLE: &str = "HARNESS_TAURI_DEV_SHELL_FIXTURE_GIT_STAGING";
pub const IDENTITY: &str = "HARNESS_TAURI_DEV_SHELL_GIT_STAGING_IDENTITY";
pub const SMOKE: &str = "HARNESS_TAURI_DEV_SHELL_GIT_STAGING_SMOKE";
pub const DISCOVER: &str = "__harness:fixtureGitStagingEnabled";
pub const STAGE: &str = "git:stage";
pub const UNSTAGE: &str = "git:unstage";
pub const MARKER: &str = ".fixture-git-staging";
pub const DIRECTORY: &str = "git-staging";
pub const EVENT: &str = "diff:changed";
pub const DENIED: &str = "staging unavailable";
const MAX_INDEX: u64 = 256 * 1024;
const MAX_ENTRIES: usize = 256;
const MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_FEEDS: usize = 4096;
#[cfg(target_os = "macos")]
const NO_LINKS: i32 = libc::O_NOFOLLOW_ANY;
#[cfg(not(target_os = "macos"))]
const NO_LINKS: i32 = libc::O_NOFOLLOW;

type Identity = (u64, u64);

fn private_dir(path: &Path) -> Option<Identity> {
    let stat = fs::symlink_metadata(path).ok()?;
    (stat.is_dir()
        && stat.mode() & 0o7777 == 0o700
        && stat.uid() == unsafe { libc::geteuid() }
        && path.canonicalize().ok()? == path)
        .then_some((stat.dev(), stat.ino()))
}

fn same(a: &Metadata, b: &Metadata) -> bool {
    a.dev() == b.dev()
        && a.ino() == b.ino()
        && a.len() == b.len()
        && a.mode() == b.mode()
        && a.nlink() == b.nlink()
        && a.uid() == b.uid()
        && a.ctime() == b.ctime()
        && a.ctime_nsec() == b.ctime_nsec()
}

fn read_file(path: &Path, stat: &Metadata, limit: u64) -> Option<Vec<u8>> {
    if !stat.is_file()
        || stat.nlink() != 1
        || stat.uid() != unsafe { libc::geteuid() }
        || stat.len() > limit
    {
        return None;
    }
    let mut file = OpenOptions::new()
        .read(true)
        .custom_flags(NO_LINKS | libc::O_NONBLOCK)
        .open(path)
        .ok()?;
    if !same(stat, &file.metadata().ok()?) {
        return None;
    }
    let mut bytes = Vec::new();
    file.by_ref()
        .take(stat.len() + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() as u64 == stat.len()
        && same(stat, &file.metadata().ok()?)
        && same(stat, &fs::symlink_metadata(path).ok()?))
    .then_some(bytes)
}

// An independent, local change detector closes the gap between Node's last
// check of the launcher digest and Rust accepting a prepared index. Never
// relearn this baseline on restart. Include nanoseconds for restored bytes.
#[derive(Default)]
struct Snapshot {
    count: usize,
    bytes: u64,
    hash: Sha256,
}

impl Snapshot {
    fn visit(&mut self, path: &Path, depth: usize) -> Option<()> {
        self.count += 1;
        let stat = fs::symlink_metadata(path).ok()?;
        if self.count > MAX_ENTRIES
            || depth > 12
            || stat.mode() & 0o022 != 0
            || stat.uid() != unsafe { libc::geteuid() }
        {
            return None;
        }
        self.hash.update(
            serde_json::to_vec(&(
                path,
                stat.dev(),
                stat.ino(),
                stat.mode(),
                stat.len(),
                stat.ctime(),
                stat.ctime_nsec(),
            ))
            .ok()?,
        );
        if stat.is_dir() {
            let fd = OpenOptions::new()
                .read(true)
                .custom_flags(NO_LINKS | libc::O_DIRECTORY)
                .open(path)
                .ok()?;
            if !same(&stat, &fd.metadata().ok()?) {
                return None;
            }
            let mut children = Vec::new();
            for entry in fs::read_dir(path).ok()? {
                if children.len() + self.count >= MAX_ENTRIES {
                    return None;
                }
                children.push(entry.ok()?.path());
            }
            children.sort();
            for child in children {
                self.visit(&child, depth + 1)?;
            }
            if !same(&stat, &fs::symlink_metadata(path).ok()?) {
                return None;
            }
        } else {
            let data = read_file(path, &stat, MAX_BYTES - self.bytes)?;
            self.bytes += stat.len();
            self.hash.update(data);
        }
        Some(())
    }
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Pin {
    slot: Slot,
    revision: u64,
    sha256: String,
    dev: String,
    ino: String,
    ctime_ns: String,
    size: u64,
}

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Slot {
    A,
    B,
}

impl Slot {
    fn name(self) -> &'static str {
        match self {
            Self::A => "a",
            Self::B => "b",
        }
    }
    fn other(self) -> Self {
        match self {
            Self::A => Self::B,
            Self::B => Self::A,
        }
    }
}

impl Pin {
    fn inspect(dir: &Path, slot: Slot, revision: u64) -> Option<Self> {
        let path = dir.join(slot.name());
        let stat = fs::symlink_metadata(&path).ok()?;
        if stat.mode() & 0o7777 != 0o600 || stat.len() == 0 || revision > MAX_SAFE {
            return None;
        }
        let data = read_file(&path, &stat, MAX_INDEX)?;
        Some(Self {
            slot,
            revision,
            sha256: format!("{:x}", Sha256::digest(data)),
            dev: stat.dev().to_string(),
            ino: stat.ino().to_string(),
            ctime_ns: format!("{}{:09}", stat.ctime(), stat.ctime_nsec()),
            size: stat.len(),
        })
    }
}

#[derive(PartialEq, Eq)]
pub struct Seal {
    dir: PathBuf,
    roots: [Identity; 4],
    snapshot: [u8; 32],
    initial: Pin,
    pub marker: Identity,
    pub changed: (i64, i64),
}

impl Seal {
    // Match the launcher's private descriptor identities before trusting
    // the initial marker. Neither the writable slots nor a copied directory
    // may establish a replacement baseline on the first spawn.
    pub fn launch_identity(&self) -> String {
        let [root, control, slots, _] = self.roots;
        let names = [root, control, slots, self.marker]
            .map(|(dev, ino)| format!("{dev}/{ino}"))
            .join(":");
        format!("{names}:{}{:09}", self.changed.0, self.changed.1)
    }

    pub fn inspect(root: &Path, digest: &str) -> Option<Self> {
        let control = root.join("control");
        let dir = control.join(DIRECTORY);
        let managed = root.join("managed-worktrees");
        let roots = [
            private_dir(root)?,
            private_dir(&control)?,
            private_dir(&dir)?,
            private_dir(&managed)?,
        ];
        let marker = control.join(MARKER);
        let stat = fs::symlink_metadata(&marker).ok()?;
        if stat.mode() & 0o7777 != 0o600 {
            return None;
        }
        let bytes = read_file(&marker, &stat, 1024)?;
        let prefix = format!("fixture-git-staging-v1\n{digest}\n");
        let raw = bytes.strip_prefix(prefix.as_bytes())?.strip_suffix(b"\n")?;
        let initial: Pin = serde_json::from_slice(raw).ok()?;
        // The original linked index stays immutable even after slot A is
        // reused. A self-consistent marker and altered copy are insufficient.
        let seed = root.join("repository/.git/worktrees/development/index");
        let bytes = read_file(&seed, &fs::symlink_metadata(&seed).ok()?, MAX_INDEX)?;
        if initial.size != bytes.len() as u64
            || initial.sha256 != format!("{:x}", Sha256::digest(bytes))
            || initial.slot != Slot::A
            || initial.revision != 0
            || serde_json::to_vec(&initial).ok()? != raw
        {
            return None;
        }
        let mut snapshot = Snapshot::default();
        for path in [
            root.join("repository"),
            managed.join("development"),
            root.join("runtime-profile"),
        ] {
            snapshot.visit(&path, 0)?;
        }
        Some(Self {
            dir,
            roots,
            snapshot: snapshot.hash.finalize().into(),
            initial,
            marker: (stat.dev(), stat.ino()),
            changed: (stat.ctime(), stat.ctime_nsec()),
        })
    }

    // The inactive slot is either absent or known by a previous authenticated
    // receipt. No foreign lock or unknown scratch is ever removed or promoted.
    fn verify_slots(&self, active: &Pin, inactive: Option<&Pin>) -> Option<()> {
        let stat = fs::symlink_metadata(&self.dir).ok()?;
        if private_dir(&self.dir)? != self.roots[2] {
            return None;
        }
        let mut remaining = HashSet::from([active.slot.name()]);
        if let Some(other) = inactive {
            if !remaining.insert(other.slot.name()) {
                return None;
            }
        }
        for item in fs::read_dir(&self.dir).ok()? {
            if !remaining.remove(item.ok()?.file_name().to_str()?) {
                return None;
            }
        }
        if !remaining.is_empty() {
            return None;
        }
        for pin in std::iter::once(active).chain(inactive) {
            if Pin::inspect(&self.dir, pin.slot, pin.revision)? != *pin {
                return None;
            }
        }
        same(&stat, &fs::symlink_metadata(&self.dir).ok()?).then_some(())
    }
}

struct Listing {
    scope: Scope,
    revision: u64,
    ticket: u64,
    value: Value,
}

impl Listing {
    fn contains(&self, area: &str, name: &Value) -> bool {
        path(name)
            && matches!(area, "staged" | "unstaged")
            && self.value[area]
                .as_array()
                .is_some_and(|rows| rows.iter().any(|row| row["path"] == *name))
    }

    fn allows(&self, route: &str, arg: &Value) -> bool {
        if arg["workspaceId"] != WORKSPACE {
            return false;
        }
        let area = match route {
            FILE => {
                return exact(arg, &["workspaceId", "area", "path"])
                    && arg["area"]
                        .as_str()
                        .is_some_and(|area| self.contains(area, &arg["path"]))
            }
            STAGE => "unstaged",
            UNSTAGE => "staged",
            _ => return false,
        };
        // Omitted means All (including rename sources). Explicit paths must
        // each be a displayed destination before Node deduplicates the batch.
        exact(arg, &["workspaceId"])
            || (exact(arg, &["workspaceId", "paths"])
                && arg["paths"].as_array().is_some_and(|paths| {
                    (1..=64).contains(&paths.len()) && paths.iter().all(|p| self.contains(area, p))
                }))
    }
}

#[derive(Clone, PartialEq, Eq)]
pub struct Request {
    pub scope: Scope,
    pub route: String,
    sequence: u64,
    list: u64,
    arg: Value,
    index: Pin,
}

impl Request {
    pub fn writing(&self) -> bool {
        matches!(self.route.as_str(), STAGE | UNSTAGE)
    }
    pub fn wire(&self) -> Value {
        json!({"feed": self.scope.0, "ticket":self.sequence, "arg":self.arg,
               "index":self.index, "list":self.list})
    }
    pub fn event(&self) -> Value {
        json!({"t":"event","event":EVENT,"payload":{"workspaceId":WORKSPACE},"list":self.list})
    }
}

// Consumed by publish. There is no way to publish an orphan left by
// another request, even if that orphan has exactly the expected revision.
pub struct Prepared {
    request: Request,
    index: Pin,
}

// Authenticated progress is private to a single pending write. Consecutive
// Git processes may already have replaced the last reported inode when a
// frame is read. Verify the latest pin against disk once the worker stops.
const SCRATCH_STEPS: u8 = 3;
struct Scratch {
    request_id: String,
    steps: u8,
    latest: Option<Pin>,
}

pub struct Ledger {
    active: Pin,
    inactive: Option<Pin>,
    sequence: u64,
    listing: Option<Listing>,
    pending: Option<Request>,
    scratch: Option<Scratch>,
    refused: bool,
    feeds: HashSet<String>,
    pub delivered: u64,
    pub interrupted: bool,
}

pub struct Session {
    // A write supersedes a previous read immediately at admission. It must
    // still wait for that reader's Git children to close before slot reuse.
    pub io: Mutex<()>,
    pub ledger: Arc<Mutex<Ledger>>,
}

pub struct Reservation {
    pub request: Request,
    ledger: Arc<Mutex<Ledger>>,
    _permit: diff::Permit,
}

impl Drop for Reservation {
    fn drop(&mut self) {
        if let Ok(mut ledger) = self.ledger.lock() {
            if ledger.pending.as_ref() == Some(&self.request) {
                ledger.pending = None;
                ledger.scratch = None;
            }
        }
    }
}

impl Session {
    pub fn new(seal: &Seal) -> Option<Self> {
        seal.verify_slots(&seal.initial, None)?;
        Some(Self {
            io: Mutex::new(()),
            ledger: Arc::new(Mutex::new(Ledger {
                active: seal.initial.clone(),
                inactive: None,
                sequence: 0,
                listing: None,
                pending: None,
                scratch: None,
                refused: false,
                feeds: HashSet::new(),
                delivered: 0,
                interrupted: false,
            })),
        })
    }

    pub fn reserve(&self, scope: Scope, route: &str, payload: &Value) -> Option<Reservation> {
        self.reserve_with_permit(scope, route, payload, diff::try_acquire)
    }

    fn reserve_with_permit(
        &self,
        scope: Scope,
        route: &str,
        payload: &Value,
        acquire: impl FnOnce() -> Option<diff::Permit>,
    ) -> Option<Reservation> {
        let mut ledger = self.ledger.lock().ok()?;
        if !(1..=MAX_SAFE).contains(&(scope.0 as u64))
            || !(1..=MAX_SAFE).contains(&scope.1)
            || ledger.refused
            || ledger.writing()
        {
            return None;
        }
        let (list, arg) = if route == LIST {
            ledger.listing = None;
            ledger.pending = None;
            if *payload != json!({"workspaceId":WORKSPACE}) {
                return None;
            }
            (0, payload)
        } else {
            let listing = ledger.listing.as_ref()?;
            if listing.scope != scope
                || listing.revision != ledger.active.revision
                || !exact(payload, &["arg", "list"])
                || payload["list"] != listing.ticket
                || !listing.allows(route, &payload["arg"])
            {
                return None;
            }
            (listing.ticket, &payload["arg"])
        };
        ledger.sequence = ledger.sequence.checked_add(1).filter(|n| *n <= MAX_SAFE)?;
        let request = Request {
            scope,
            route: route.into(),
            sequence: ledger.sequence,
            list,
            arg: arg.clone(),
            index: ledger.active.clone(),
        };
        // Pressure may deny this request. Never resurrect the old preview
        // (or authorize another move from the same list) in that case.
        ledger.pending = None;
        if request.writing() {
            ledger.listing = None;
        }
        let permit = acquire()?;
        ledger.pending = Some(request.clone());
        Some(Reservation {
            request,
            ledger: Arc::clone(&self.ledger),
            _permit: permit,
        })
    }
}

impl Ledger {
    pub fn register(&mut self, id: &str) -> bool {
        self.feeds.len() < MAX_FEEDS
            && crate::agent_sign_in::valid_stream_id(id)
            && self.feeds.insert(id.to_owned())
    }
    pub fn writing(&self) -> bool {
        self.pending.as_ref().is_some_and(Request::writing)
    }
    // Only bootstrap reads from a newly registered page may wait for an
    // old writer's I/O guard. List, preview and mutation admission stays
    // closed until the entire previous reservation has been released.
    pub fn bootstrap_allowed(&self, feed: Option<usize>) -> bool {
        !self.refused
            && self.pending.as_ref().is_none_or(|request| {
                !request.writing() || feed.is_some_and(|f| f > request.scope.0)
            })
    }
    pub fn current(&self, r: &Request) -> bool {
        !self.refused && self.pending.as_ref() == Some(r) && self.active == r.index
    }
    pub fn refuse(&mut self) -> String {
        self.refused = true;
        self.listing = None;
        DENIED.to_owned()
    }
    pub fn verify(&mut self, seal: &Seal) -> Result<(), String> {
        if self.refused
            || seal
                .verify_slots(&self.active, self.inactive.as_ref())
                .is_none()
        {
            return Err(self.refuse());
        }
        Ok(())
    }
    pub fn bootstrap(&mut self, seal: &Seal, target: &mut Value) -> Result<(), String> {
        self.verify(seal)?;
        target["stagingIndex"] = json!(self.active);
        if let Some(inactive) = &self.inactive {
            target["stagingInactive"] = json!(inactive);
        }
        Ok(())
    }
    pub fn accept_read(&mut self, r: &Request, value: Value) -> Result<Value, String> {
        if !self.current(r) {
            return Err(DENIED.into());
        }
        self.pending = None;
        match r.route.as_str() {
            LIST if valid_list(&value) => {
                self.listing = Some(Listing {
                    scope: r.scope,
                    revision: self.active.revision,
                    ticket: r.sequence,
                    value: value.clone(),
                });
                Ok(json!({"value":value, "list":r.sequence}))
            }
            FILE if valid_preview(&r.arg, &value) => Ok(value),
            _ => Err(self.refuse()),
        }
    }

    pub fn begin_write(&mut self, r: &Request, id: &str) -> Result<(), String> {
        if !self.current(r) || !r.writing() || self.scratch.is_some() {
            return Err(DENIED.into());
        }
        self.scratch = Some(Scratch {
            request_id: id.to_owned(),
            steps: 0,
            latest: None,
        });
        Ok(())
    }

    pub fn record_scratch(
        &mut self,
        generation: u64,
        id: &str,
        payload: &Value,
    ) -> Result<(), String> {
        let (Some(r), Some(progress), Ok(pin)) = (
            self.pending.as_ref(),
            self.scratch.as_ref(),
            serde_json::from_value::<Pin>(payload["index"].clone()),
        ) else {
            return Err(self.refuse());
        };
        if !self.current(r)
            || !r.writing()
            || r.scope.1 != generation
            || progress.request_id != id
            || progress.steps >= SCRATCH_STEPS
            || *payload != json!({"ticket":r.sequence,"feed":r.scope.0,"list":r.list,"index":pin})
            || pin.slot != self.active.slot.other()
            || pin.revision != self.active.revision + 1
            || pin.revision > MAX_SAFE
            || !(1..=MAX_INDEX).contains(&pin.size)
            || pin.dev != self.active.dev
            || pin.ino == self.active.ino
            || pin.ino.parse::<u64>().is_err()
            || pin.ctime_ns.parse::<u64>().is_err()
            || pin.sha256.len() != 64
            || !pin
                .sha256
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            || (progress.steps == 0
                && (pin.sha256 != self.active.sha256 || pin.size != self.active.size))
        {
            return Err(self.refuse());
        }
        let progress = self.scratch.as_mut().ok_or(DENIED)?;
        progress.steps += 1;
        progress.latest = Some(pin);
        Ok(())
    }

    pub fn copied(&self, seal: &Seal) -> bool {
        self.scratch.as_ref().is_some_and(|progress| {
            progress.steps == 1
                && progress
                    .latest
                    .as_ref()
                    .is_some_and(|pin| seal.verify_slots(&self.active, Some(pin)).is_some())
        })
    }

    pub fn finish_write(
        &mut self,
        seal: &Seal,
        r: &Request,
        result: &Result<Value, String>,
    ) -> Result<Option<Prepared>, String> {
        if !self.current(r) || !r.writing() {
            return Err(DENIED.into());
        }
        let Some(progress) = self.scratch.take() else {
            return Err(self.refuse());
        };
        if let Some(pin) = progress.latest {
            self.inactive = Some(pin);
        }
        // A worker error, interrupted generation or dropped owner can leave
        // scratch behind. Record only the exact authenticated inactive pin,
        // and reject any unreported replacement, extra file or foreign lock.
        self.verify(seal)?;
        let Ok(receipt) = result else {
            return Ok(None);
        };
        if progress.steps != SCRATCH_STEPS || receipt["index"] != json!(self.inactive) {
            return Err(self.refuse());
        }
        self.prepare(seal, r, receipt).map(Some)
    }

    // Authenticate the candidate even if its owner disappeared. That allows
    // safe reuse as scratch on Refresh without transferring publication rights.
    fn prepare(&mut self, seal: &Seal, r: &Request, receipt: &Value) -> Result<Prepared, String> {
        if !self.current(r) || !r.writing() {
            return Err(DENIED.into());
        }
        let Some(next) = Pin::inspect(
            &seal.dir,
            self.active.slot.other(),
            self.active.revision + 1,
        ) else {
            return Err(self.refuse());
        };
        if *receipt
            != json!({"event":EVENT,"workspaceId":WORKSPACE,"operation":r.route,"arg":r.arg,
            "ticket":r.sequence,"feed":r.scope.0,"list":r.list,
            "previous":self.active,"index":next})
            || seal.verify_slots(&self.active, Some(&next)).is_none()
        {
            return Err(self.refuse());
        }
        self.inactive = Some(next.clone());
        Ok(Prepared {
            request: r.clone(),
            index: next,
        })
    }

    pub fn publish(&mut self, prepared: Prepared) -> Result<(), String> {
        if !self.current(&prepared.request) || self.inactive.as_ref() != Some(&prepared.index) {
            return Err(DENIED.into());
        }
        self.inactive = Some(std::mem::replace(&mut self.active, prepared.index));
        Ok(())
    }

    pub fn evidence(&self) -> (u64, &'static str, u64) {
        (
            self.active.revision,
            self.active.slot.name(),
            self.delivered,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};
    use tempfile::{tempdir, TempDir};

    const OWNER: Scope = (5, 1);
    const REPLACEMENT: Scope = (6, 2);
    const ORIGINAL: &str = "repository/.git/worktrees/development/index";

    fn private_file(path: &Path, bytes: &[u8]) {
        fs::write(path, bytes).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o600)).unwrap();
    }

    // Node owns Git semantics. Exercise the supervisor against real identities
    // and bounded opaque index bytes, entirely under a private temporary root.
    fn fixture() -> (TempDir, Seal, Session) {
        let tmp = tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        for d in [
            "",
            "control",
            "control/git-staging",
            "repository",
            "repository/.git",
            "repository/.git/worktrees",
            "repository/.git/worktrees/development",
            "managed-worktrees",
            "managed-worktrees/development",
            "runtime-profile",
        ] {
            let dir = root.join(d);
            fs::create_dir_all(&dir).unwrap();
            fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).unwrap();
        }
        private_file(&root.join(ORIGINAL), b"seed");
        let dir = root.join("control/git-staging");
        private_file(&dir.join("a"), b"seed");
        let pin = Pin::inspect(&dir, Slot::A, 0).unwrap();
        let marker = format!(
            "fixture-git-staging-v1\n{}\n{}\n",
            "1".repeat(64),
            serde_json::to_string(&pin).unwrap()
        );
        private_file(
            &root.join("control/.fixture-git-staging"),
            marker.as_bytes(),
        );
        let seal = Seal::inspect(&root, &"1".repeat(64)).unwrap();
        let session = Session::new(&seal).unwrap();
        (tmp, seal, session)
    }

    fn query() -> Value {
        json!({"workspaceId":"dev-workspace"})
    }

    fn list(session: &Session, owner: Scope) -> Value {
        let partial = json!({"path":"partial.txt","oldPath":null,"change":"modified","additions":1,"deletions":1});
        let rename = json!({"path":"new.txt","oldPath":"old.txt","change":"renamed","additions":0,"deletions":0});
        let state = json!({"branch":"feature/tauri-dev-shell","upstream":"main","ahead":3,"behind":1,
            "publishRef":null,"publishAhead":3,"publishBehind":0,"baseRef":null,"baseBehind":0,
            "staged":[rename,partial],"unstaged":[partial]});
        let read = session.reserve(owner, LIST, &query()).unwrap();
        let result = session
            .ledger
            .lock()
            .unwrap()
            .accept_read(&read.request, state.clone())
            .unwrap();
        assert_eq!(
            result,
            json!({"value":state, "list":read.request.wire()["ticket"]})
        );
        result["list"].clone()
    }

    fn selected(ticket: &Value) -> Value {
        json!({"list":ticket,"arg":{"workspaceId":"dev-workspace","paths":["partial.txt"]}})
    }

    fn preview(ticket: &Value) -> Value {
        json!({"list":ticket,"arg":{"workspaceId":"dev-workspace","path":"partial.txt","area":"unstaged"}})
    }

    fn candidate(seal: &Seal, r: &Request) -> Value {
        let slot = r.index.slot.other();
        private_file(&seal.dir.join(slot.name()), b"candidate");
        let pin = Pin::inspect(&seal.dir, slot, r.index.revision + 1).unwrap();
        receipt(r, &json!(pin))
    }

    fn receipt(r: &Request, pin: &Value) -> Value {
        json!({"event":"diff:changed","workspaceId":"dev-workspace","operation":r.route,
            "arg":r.arg,"ticket":r.sequence,"feed":r.scope.0,"list":r.list,"previous":r.index,"index":pin})
    }

    fn scratch(seal: &Seal, r: &Request, bytes: &[u8]) -> Value {
        private_file(&seal.dir.join("b"), bytes);
        let pin = Pin::inspect(&seal.dir, Slot::B, 1).unwrap();
        json!({"ticket":r.sequence,"feed":r.scope.0,"list":r.list,"index":pin})
    }

    // Mirror the sidecar's copy, update-index and stat refresh notifications.
    fn report_steps(ledger: &mut Ledger, seal: &Seal, r: &Request, count: usize) -> Value {
        ledger.begin_write(r, "write-1").unwrap();
        assert!(ledger.begin_write(r, "write-2").is_err());
        let mut frame = Value::Null;
        for (i, bytes) in ["seed", "updated", "refreshed"]
            .iter()
            .take(count)
            .enumerate()
        {
            frame = scratch(seal, r, bytes.as_bytes());
            ledger.record_scratch(1, "write-1", &frame).unwrap();
            assert_eq!(ledger.copied(seal), i == 0);
            assert_eq!(ledger.evidence(), (0, "a", 0));
        }
        frame
    }

    #[test]
    fn three_progress_frames_and_matching_receipt_prepare_but_do_not_publish() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        let (_tmp, seal, s) = fixture();
        let write = s
            .reserve(OWNER, STAGE, &selected(&list(&s, OWNER)))
            .unwrap();
        let r = &write.request;
        let mut ledger = s.ledger.lock().unwrap();
        let frame = report_steps(&mut ledger, &seal, r, 3);
        let result = Ok(receipt(r, &frame["index"]));
        let prepared = ledger.finish_write(&seal, r, &result).unwrap().unwrap();
        assert_eq!(ledger.evidence(), (0, "a", 0));
        ledger.publish(prepared).unwrap();
        assert_eq!(ledger.evidence(), (1, "b", 0));
        assert!(ledger.finish_write(&seal, r, &result).is_err());
        assert!(ledger.record_scratch(1, "write-1", &frame).is_err());
        assert_eq!(ledger.evidence(), (1, "b", 0));
    }

    #[test]
    fn interruption_retains_only_the_last_reported_scratch_for_explicit_refresh() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        for count in 0..=3 {
            let (_tmp, seal, s) = fixture();
            let payload = selected(&list(&s, OWNER));
            let write = s.reserve(OWNER, STAGE, &payload).unwrap();
            {
                let r = &write.request;
                let mut ledger = s.ledger.lock().unwrap();
                let frame = report_steps(&mut ledger, &seal, r, count);
                let error = Err("interrupted".to_string());
                assert!(ledger.finish_write(&seal, r, &error).unwrap().is_none());
                let mut bootstrap = json!({});
                ledger.bootstrap(&seal, &mut bootstrap).unwrap();
                assert_eq!(bootstrap["stagingIndex"], r.wire()["index"]);
                assert_eq!(bootstrap.get("stagingInactive"), frame.get("index"));
                assert_eq!(ledger.evidence(), (0, "a", 0));
            }
            drop(write);
            assert!(s.reserve(OWNER, STAGE, &payload).is_none());
            let fresh = list(&s, REPLACEMENT);
            assert!(s.reserve(REPLACEMENT, STAGE, &selected(&fresh)).is_some());
        }
    }

    #[test]
    fn early_or_mismatched_receipt_and_unreported_replacement_fail_closed() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        for count in 1..=4 {
            let (_tmp, seal, s) = fixture();
            let write = s
                .reserve(OWNER, STAGE, &selected(&list(&s, OWNER)))
                .unwrap();
            let r = &write.request;
            let mut ledger = s.ledger.lock().unwrap();
            let frame = report_steps(&mut ledger, &seal, r, count.min(3));
            let mut result = Ok(receipt(r, &frame["index"]));
            if count == 3 {
                result = Ok(receipt(r, &r.wire()["index"]));
            } else if count == 4 {
                private_file(&seal.dir.join("b"), b"unreported");
                result = Err("interrupted".into());
            }
            assert!(ledger.finish_write(&seal, r, &result).is_err());
            assert!(ledger.verify(&seal).is_err());
            assert_eq!(ledger.evidence(), (0, "a", 0));
        }
    }

    #[test]
    fn progress_is_bound_to_request_generation_and_exact_copy_of_active_index() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        for field in [
            "generation",
            "id",
            "feed",
            "ticket",
            "list",
            "extra",
            "slot",
            "revision",
            "ino",
            "sha256",
            "size",
            "fourth",
        ] {
            let (_tmp, seal, s) = fixture();
            let write = s
                .reserve(OWNER, STAGE, &selected(&list(&s, OWNER)))
                .unwrap();
            let r = &write.request;
            let mut ledger = s.ledger.lock().unwrap();
            let mut frame = if field == "fourth" {
                report_steps(&mut ledger, &seal, r, 3)
            } else {
                ledger.begin_write(r, "write-1").unwrap();
                scratch(&seal, r, b"seed")
            };
            let mut generation = 1;
            let mut id = "write-1";
            match field {
                "generation" => generation = 2,
                "id" => id = "write-2",
                "slot" => frame["index"]["slot"] = json!("a"),
                "revision" => frame["index"]["revision"] = json!(2),
                "ino" => frame["index"]["ino"] = json!(r.index.ino),
                "sha256" => frame["index"]["sha256"] = json!("0".repeat(64)),
                "size" => frame["index"]["size"] = json!(0),
                "fourth" => (),
                _ => frame[field] = json!(99),
            }
            assert!(
                ledger.record_scratch(generation, id, &frame).is_err(),
                "{field}"
            );
            assert!(ledger.verify(&seal).is_err());
            assert_eq!(ledger.evidence(), (0, "a", 0));
        }
    }

    #[test]
    fn lost_owner_before_or_after_publication_cannot_transfer_or_replay_a_move() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        for published in [false, true] {
            let (_tmp, seal, s) = fixture();
            let ticket = list(&s, OWNER);
            let payload = selected(&ticket);
            let write = s.reserve(OWNER, STAGE, &payload).unwrap();
            let r = write.request.clone();
            let receipt = candidate(&seal, &r);
            let prepared = s
                .ledger
                .lock()
                .unwrap()
                .prepare(&seal, &r, &receipt)
                .unwrap();
            assert!(s.reserve(REPLACEMENT, LIST, &query()).is_none());
            if published {
                let mut ledger = s.ledger.lock().unwrap();
                ledger.publish(prepared).unwrap();
                assert!(ledger.prepare(&seal, &r, &receipt).is_err());
                assert_eq!(
                    r.event(),
                    json!({"t":"event","event":"diff:changed","payload":query(),"list":ticket})
                );
            } else {
                // A sidecar died with a valid but unpublished candidate.
                drop(prepared);
            }
            drop(write);
            let expected = if published {
                &receipt["index"]
            } else {
                &receipt["previous"]
            };
            {
                let mut ledger = s.ledger.lock().unwrap();
                assert_eq!(
                    ledger.evidence(),
                    if published { (1, "b", 0) } else { (0, "a", 0) }
                );
                let mut bootstrap = json!({});
                ledger.bootstrap(&seal, &mut bootstrap).unwrap();
                assert_eq!(bootstrap["stagingIndex"], *expected);
                assert!(ledger.prepare(&seal, &r, &receipt).is_err());
            }
            assert!(s.reserve(REPLACEMENT, STAGE, &payload).is_none());
            let fresh = list(&s, REPLACEMENT);
            assert!(fresh.as_u64().unwrap() > ticket.as_u64().unwrap());
            assert!(s.reserve(REPLACEMENT, STAGE, &payload).is_none());
            let next = s
                .reserve(REPLACEMENT, UNSTAGE, &json!({"arg":query(),"list":fresh}))
                .unwrap();
            assert_eq!(next.request.wire()["index"], *expected);
            let receipt = candidate(&seal, &next.request);
            let mut ledger = s.ledger.lock().unwrap();
            let p = ledger.prepare(&seal, &next.request, &receipt).unwrap();
            ledger.publish(p).unwrap();
            assert_eq!(
                ledger.evidence(),
                if published { (2, "a", 0) } else { (1, "b", 0) }
            );
        }
    }

    #[test]
    fn overlapping_preview_and_move_revoke_reads_and_exclude_a_second_writer_until_drop() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        let (_tmp, seal, s) = fixture();
        let ticket = list(&s, OWNER);
        let read = s.reserve(OWNER, FILE, &preview(&ticket)).unwrap();
        let payload = selected(&ticket);
        let write = s.reserve(OWNER, STAGE, &payload).unwrap();
        let reply = json!({"path":"partial.txt","oldContent":"old","newContent":"new","hunks":[]});
        assert!(s
            .ledger
            .lock()
            .unwrap()
            .accept_read(&read.request, reply)
            .is_err());
        drop(read);
        assert!(s.ledger.lock().unwrap().current(&write.request));
        for route in [STAGE, UNSTAGE] {
            assert!(s.reserve(OWNER, route, &payload).is_none());
        }
        assert!(s.reserve(OWNER, FILE, &preview(&ticket)).is_none());
        assert!(s.reserve(OWNER, LIST, &query()).is_none());
        let receipt = candidate(&seal, &write.request);
        let prepared = s
            .ledger
            .lock()
            .unwrap()
            .prepare(&seal, &write.request, &receipt)
            .unwrap();
        drop(write);
        let fresh = list(&s, REPLACEMENT);
        assert!(s.ledger.lock().unwrap().publish(prepared).is_err());
        assert_eq!(s.ledger.lock().unwrap().evidence(), (0, "a", 0));
        assert!(s.reserve(REPLACEMENT, STAGE, &selected(&fresh)).is_some());
    }

    #[test]
    fn pressure_denial_revokes_the_list_and_outstanding_preview_even_without_a_worker() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        let (_tmp, _seal, s) = fixture();
        for route in [STAGE, UNSTAGE, LIST] {
            let ticket = list(&s, OWNER);
            let read = s.reserve(OWNER, FILE, &preview(&ticket)).unwrap();
            let payload = if route == LIST {
                query()
            } else {
                selected(&ticket)
            };
            assert!(s
                .reserve_with_permit(OWNER, route, &payload, || None)
                .is_none());
            assert!(!s.ledger.lock().unwrap().current(&read.request));
            assert!(s.reserve(OWNER, FILE, &preview(&ticket)).is_none());
            assert!(s.reserve(OWNER, STAGE, &selected(&ticket)).is_none());
        }
    }

    #[test]
    fn grant_requires_the_exact_feed_generation_area_and_current_list_even_after_identical_refresh()
    {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        let (_tmp, _seal, s) = fixture();
        let id = "00000000-0000-4000-8000-000000000000";
        {
            let mut l = s.ledger.lock().unwrap();
            assert!(!l.register("invalid"));
            assert!(l.register(id));
            assert!(!l.register(id));
        }
        let old = list(&s, OWNER);
        let stale = s.reserve(OWNER, LIST, &query()).unwrap();
        let latest = list(&s, OWNER);
        assert!(s
            .ledger
            .lock()
            .unwrap()
            .accept_read(&stale.request, Value::Null)
            .is_err());
        assert!(s.reserve(OWNER, STAGE, &selected(&old)).is_none());
        for scope in [(6, 1), (5, 2), (0, 1), (5, 0)] {
            assert!(s.reserve(scope, STAGE, &selected(&latest)).is_none());
        }
        for paths in [
            Value::Null,
            json!([]),
            json!([null]),
            json!(["partial.txt", "new.txt"]),
            json!(["old.txt"]),
            json!(["../partial.txt"]),
            json!(vec!["partial.txt"; 65]),
        ] {
            let mut p = selected(&latest);
            p["arg"]["paths"] = paths;
            assert!(s.reserve(OWNER, STAGE, &p).is_none());
        }
        let mut p = selected(&latest);
        p["arg"]["paths"] = json!(["old.txt"]);
        assert!(s.reserve(OWNER, UNSTAGE, &p).is_none());
        p["arg"]["paths"] = json!(vec!["new.txt"; 64]);
        assert!(s.reserve(OWNER, UNSTAGE, &p).is_some());
        assert!(s.reserve(OWNER, UNSTAGE, &p).is_none());
    }

    #[test]
    fn malformed_or_mismatched_receipts_never_publish_or_allow_a_retry() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        for (key, value) in [
            ("workspaceId", json!("other")),
            ("event", json!("workspace:status")),
            ("extra", json!(true)),
            ("operation", json!("git:unstage")),
            ("arg", query()),
            ("ticket", json!(1)),
            ("feed", json!(6)),
            ("list", json!(0)),
            ("previous", Value::Null),
            ("index", Value::Null),
        ] {
            let (_tmp, seal, s) = fixture();
            let ticket = list(&s, OWNER);
            let write = s.reserve(OWNER, STAGE, &selected(&ticket)).unwrap();
            let mut receipt = candidate(&seal, &write.request);
            receipt[key] = value;
            {
                let mut ledger = s.ledger.lock().unwrap();
                assert!(
                    matches!(ledger.prepare(&seal,&write.request,&receipt),Err(e) if e == DENIED),
                    "{key}"
                );
                assert_eq!(ledger.evidence(), (0, "a", 0));
            }
            drop(write);
            assert!(s.reserve(OWNER, LIST, &query()).is_none());
        }
    }

    #[test]
    fn tampered_slots_or_foreign_locks_block_publication_and_survive_rejection() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        for name in ["a", "b", "a.lock", "b.lock", "orphan"] {
            let (_tmp, seal, s) = fixture();
            let ticket = list(&s, OWNER);
            let write = s.reserve(OWNER, STAGE, &selected(&ticket)).unwrap();
            let receipt = candidate(&seal, &write.request);
            let path = seal.dir.join(name);
            private_file(&path, b"foreign");
            let mut ledger = s.ledger.lock().unwrap();
            assert!(ledger.prepare(&seal, &write.request, &receipt).is_err());
            assert_eq!(ledger.evidence(), (0, "a", 0));
            assert!(ledger.bootstrap(&seal, &mut json!({})).is_err());
            assert_eq!(fs::read(path).unwrap(), b"foreign");
        }
    }

    #[test]
    fn original_index_marker_and_ancestor_identity_stay_pinned_across_bootstrap() {
        let digest = "1".repeat(64);
        for name in [
            ORIGINAL,
            "control/.fixture-git-staging",
            "runtime-profile",
            "managed-worktrees/development",
            "control/git-staging",
        ] {
            let (tmp, seal, _s) = fixture();
            let root = tmp.path().canonicalize().unwrap();
            assert!(Seal::inspect(&root, &"0".repeat(64)).is_none());
            let path = root.join(name);
            let moved = root.join("saved");
            fs::rename(&path, &moved).unwrap();
            if moved.is_file() {
                private_file(&path, &fs::read(moved).unwrap());
            } else {
                fs::create_dir(&path).unwrap();
                fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
            }
            assert!(
                Seal::inspect(&root, &digest).as_ref() != Some(&seal),
                "{name}"
            );
        }
    }

    #[test]
    fn bootstrap_rejects_linked_or_oversized_slots_and_a_changed_original() {
        let (tmp, seal, _s) = fixture();
        let root = tmp.path().canonicalize().unwrap();
        let slot = seal.dir.join("a");
        let original = root.join(ORIGINAL);
        fs::remove_file(&slot).unwrap();
        symlink(&original, &slot).unwrap();
        assert!(Session::new(&seal).is_none());
        fs::remove_file(&slot).unwrap();
        private_file(&slot, &vec![1; MAX_INDEX as usize]);
        assert!(Pin::inspect(&seal.dir, Slot::A, 0).is_some());
        private_file(&slot, &vec![1; MAX_INDEX as usize + 1]);
        assert!(Pin::inspect(&seal.dir, Slot::A, 0).is_none());
        private_file(&original, b"fake");
        assert!(Seal::inspect(&root, &"1".repeat(64)).is_none());
    }
}
