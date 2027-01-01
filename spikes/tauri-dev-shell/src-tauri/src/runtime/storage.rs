//! SQLite policy for the private Rust helper. The only path source for a
//! session is Profile. Tests also open isolated copies for compatibility checks.
mod folders;
mod migrations;
mod profile;
mod tests;

use super::{recovery, session::Fault};
use profile::Profile;
use rusqlite::{params, Connection, Error, OpenFlags, Result, TransactionBehavior};
use std::{
    fs,
    os::unix::{ffi::OsStrExt, fs::MetadataExt},
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const VERSION: i64 = 28;

fn require(condition: bool) -> Result<()> {
    if condition {
        Ok(())
    } else {
        Err(Error::InvalidQuery)
    }
}

fn regular(path: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(path).map_err(|_| Error::InvalidQuery)?;
    require(
        path.is_absolute()
            && meta.is_file()
            && meta.nlink() == 1
            && path
                .canonicalize()
                .is_ok_and(|p| p.as_os_str() == path.as_os_str()),
    )
}

fn version(db: &Connection) -> Result<i64> {
    db.query_row("PRAGMA user_version", [], |row| row.get(0))
}

// Only closed synthetic snapshots qualify. Immutable mode prevents SQLite
// from creating WAL side files even when the directory is writable.
fn snapshot(path: &Path) -> Result<Connection> {
    regular(path)?;
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut sibling = path.as_os_str().to_owned();
        sibling.push(suffix);
        require(
            fs::symlink_metadata(sibling).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound),
        )?;
    }
    // Encode every non-separator byte to keep '?' and '#' in the filename.
    let mut uri = String::from("file:");
    for &b in path.as_os_str().as_bytes() {
        if b == b'/' {
            uri.push('/')
        } else {
            use std::fmt::Write;
            write!(uri, "%{b:02X}").unwrap();
        }
    }
    uri.push_str("?immutable=1");
    Connection::open_with_flags(
        uri,
        OpenFlags::SQLITE_OPEN_READ_ONLY
            | OpenFlags::SQLITE_OPEN_URI
            | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
}

fn validate_read_model(db: &Connection) -> Result<()> {
    require(version(db)? == VERSION)?;
    // Compile the same column set required by src/main/db/openAtPath.ts.
    db.prepare("SELECT id,name,origin_url,default_branch,repo_path,created_at,directory_name,archived_at FROM projects LIMIT 0")?;
    db.prepare("SELECT id,project_id,name,branch,base_branch,worktree_path,status,source_kind,source_ref,harness,port,created_at,archived_at,pr_number,location,is_unread,is_pinned,jira_site,jira_issue_key,jira_issue_title,jira_issue_status,jira_attached_at,jira_refreshed_at FROM workspaces LIMIT 0")?;
    Ok(())
}

fn read_only(path: &Path) -> Result<Connection> {
    let db = snapshot(path)?;
    validate_read_model(&db)?;
    Ok(db)
}

pub(super) fn open(path: &Path) -> Result<Connection> {
    // Require a cleanly closed copy. Even opening a future database with a
    // residual WAL in writable mode could checkpoint it before rejection.
    require((0..=VERSION).contains(&version(&snapshot(path)?)?))?;
    let mut db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )?;
    db.busy_timeout(Duration::from_millis(250))?;
    require((0..=VERSION).contains(&version(&db)?))?;
    let mode: String = db.query_row("PRAGMA journal_mode=WAL", [], |row| row.get(0))?;
    require(mode.eq_ignore_ascii_case("wal"))?;
    db.pragma_update(None, "foreign_keys", true)?;
    require(db.query_row("PRAGMA foreign_keys", [], |r| r.get::<_, bool>(0))?)?;
    migrations::migrate(&mut db)?;
    validate_read_model(&db)?;
    Ok(db)
}

fn text(path: &Path) -> Result<&str> {
    path.to_str().ok_or(Error::InvalidQuery)
}

pub(super) fn seed(db: &mut Connection, repository: &Path, checkout: &Path) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute("INSERT INTO projects(id,name,origin_url,default_branch,repo_path,created_at,directory_name)
        VALUES ('dev-project','Tauri Development','https://invalid.example/dev-shell.git','main',?1,100,'tauri-development')", [text(repository)?])?;
    tx.execute("INSERT INTO workspaces(id,project_id,name,branch,base_branch,worktree_path,status,source_kind,source_ref,harness,created_at,location,is_unread,is_pinned)
        VALUES ('dev-workspace','dev-project','Development','feature/tauri-dev-shell','main',?1,'idle','branch','feature/tauri-dev-shell','codex',200,'worktree',0,1)",[text(checkout)?])?;
    tx.commit()
}

fn check_folders(db: &Connection, profile: &Profile) -> Result<()> {
    profile
        .folders
        .lock()
        .map_err(|_| Error::InvalidQuery)?
        .reconcile(db, profile)
}

fn check_seed(db: &Connection, profile: &Profile) -> Result<()> {
    profile.check_managed(db).map_err(|_| Error::InvalidQuery)?;
    check_registration(
        db,
        profile,
        &profile.branch().map_err(|_| Error::InvalidQuery)?,
    )
}
fn check_registration(db: &Connection, profile: &Profile, branch: &str) -> Result<()> {
    let matches: bool=db.query_row("SELECT EXISTS(SELECT 1 FROM projects p JOIN workspaces w ON w.project_id=p.id
        WHERE p.id='dev-project' AND w.id='dev-workspace' AND p.repo_path=?1 AND ((?4 AND w.worktree_path=?2) OR (NOT ?4 AND w.worktree_path IS NULL AND w.archived_at IS NOT NULL AND w.status='archived')) AND w.branch=?3
        AND p.created_at=100 AND w.created_at=200 AND p.archived_at IS NULL
        AND p.default_branch='main' AND w.base_branch='main' AND w.location='worktree')",
        params![text(profile.repository())?, text(profile.checkout())?,branch,profile.seed_present().map_err(|_|Error::InvalidQuery)?],|row|row.get(0))?;
    require(matches)
}

// Never move a protected checkout or a case alias of its ref. Apply the
// same check in the write transaction and before compensating a Git move.
fn check_rename(
    db: &Connection,
    profile: &Profile,
    saved: &str,
    old: &str,
    next: &str,
) -> Result<()> {
    check_registration(db, profile, saved)?;
    let conflict: bool = db.query_row(
        "SELECT EXISTS(
        SELECT 1 FROM workspaces WHERE project_id='dev-project' AND worktree_path IS NOT NULL
        AND (location='project' OR status='archived') AND
        (id='dev-workspace' OR worktree_path=?1 COLLATE NOCASE
        OR branch=?2 COLLATE NOCASE OR branch=?3 COLLATE NOCASE))",
        params![text(profile.checkout())?, old, next],
        |r| r.get(0),
    )?;
    require(!conflict)
}

// The session owns the profile across worker generations. The store holds
// a second reference so a timed-out worker can never outlive its directory.
pub(super) struct Storage {
    profile: Arc<Profile>,
    generation: Mutex<u64>,
    witness: Arc<super::reads::Witness>,
    capture: std::sync::OnceLock<super::workspace::Capture>,
}

pub(super) struct Store {
    // Close the only connection before releasing the final profile reference.
    db: Connection,
    reads: super::reads::Reads,
    workspace: super::workspace::Workspace,
    profile: Arc<Profile>,
}

impl Storage {
    pub(super) fn intact(&self, revision: Option<u64>) -> bool {
        self.profile.verify().is_ok()
            && self
                .profile
                .primary()
                .is_ok_and(|(_, current)| Some(current) == revision)
    }

    pub(super) fn create() -> Result<Self, Fault> {
        Profile::create()
            .map(|p| Self {
                profile: Arc::new(p),
                generation: Mutex::new(0),
                witness: Default::default(),
                capture: Default::default(),
            })
            .map_err(|_| Fault::Failed)
    }

    pub(super) fn bootstrap(&self, generation: u64) -> Result<Store, Fault> {
        // No overlapping writer or second reconciliation for the same owner.
        let mut last = self.generation.try_lock().map_err(|_| Fault::Failed)?;
        if last.checked_add(1) != Some(generation) || Arc::strong_count(&self.profile) != 1 {
            return Err(Fault::Failed);
        }
        let store = self.initialize(generation).map_err(|_| Fault::Failed)?;
        *last = generation;
        Ok(store)
    }

    fn initialize(&self, generation: u64) -> Result<Store> {
        let profile = &self.profile;
        // A managed journal can change Git. Determine ownership of the
        // primary checkout from a closed snapshot before either recovery.
        if generation > 1 {
            profile
                .verify_base(false)
                .map_err(|_| Error::InvalidQuery)?;
            check_folders(&read_only(profile.database())?, profile)?;
            profile
                .observe_primary(false)
                .map_err(|_| Error::InvalidQuery)?;
        }
        profile.recover_managed().map_err(|_| Error::InvalidQuery)?;
        profile.recover_rename().map_err(|_| Error::InvalidQuery)?;
        profile.verify_closed().map_err(|_| Error::InvalidQuery)?;
        let size = fs::metadata(profile.database())
            .map_err(|_| Error::InvalidQuery)?
            .len();
        require(generation > 0 && (generation == 1) == (size == 0))?;
        let mut db = open(profile.database())?;
        profile.verify().map_err(|_| Error::InvalidQuery)?;
        if generation == 1 {
            seed(&mut db, profile.repository(), profile.checkout())?;
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| Error::InvalidQuery)?
            .as_millis();
        recovery::reconcile(
            &mut db,
            i64::try_from(now).map_err(|_| Error::InvalidQuery)?,
            |tx| {
                profile.verify().map_err(|_| Error::InvalidQuery)?;
                check_folders(tx, profile)?;
                check_seed(tx, profile)
            },
        )?;
        if generation == 1 {
            let capture =
                super::workspace::Capture::open(profile.roots(), &|| profile.verify().is_ok())
                    .map_err(|_| Error::InvalidQuery)?;
            self.capture.set(capture).map_err(|_| Error::InvalidQuery)?;
        }
        let workspace = super::workspace::Workspace::new(
            self.capture.get().ok_or(Error::InvalidQuery)?.clone(),
        );
        Ok(Store {
            workspace,
            reads: super::reads::Reads::with_witness(profile.services(), self.witness.clone())
                .map_err(|_| Error::InvalidQuery)?,
            db,
            profile: Arc::clone(profile),
        })
    }
}

impl Store {
    pub(super) fn checkout_revision(&self) -> Option<u64> {
        self.profile.primary().ok().map(|(_, revision)| revision)
    }

    pub(super) fn retire(&mut self) {
        self.workspace.retire();
        self.reads.retire()
    }
    pub(super) fn dispatch(
        &mut self,
        channel: &str,
        payload: &serde_json::Value,
        authorize: &dyn Fn() -> super::reads::Result<()>,
        current: &dyn Fn() -> bool,
    ) -> super::reads::Result<super::reads::Reply> {
        use super::reads::Error::Conflict;
        self.profile.observe_primary(true).map_err(|_| Conflict)?;
        self.ping().map_err(|_| Conflict)?;
        if super::workspace::accepts(channel) {
            // Never reauthorize launch evidence after changing Git metadata.
            if matches!(channel, crate::diff::QUERY | crate::diff::FILE)
                && self.profile.changed().map_err(|_| Conflict)?
            {
                return Err(Conflict);
            }
            let branch = self.profile.branch().map_err(|_| Conflict)?;
            let branches = self.profile.branches().map_err(|_| Conflict)?;
            let (primary, revision) = self.profile.primary().map_err(|_| Conflict)?;
            let owner = super::workspace::Owner {
                primary: &primary,
                revision,
                changes: &|| {
                    self.profile.verify().map_err(|_| Conflict)?;
                    super::workspace::primary::changes(self.profile.roots().0, current)
                        .map_err(|_| Conflict)
                },
                repository: self.profile.repository(),
                folder_commit: &|db, id| {
                    authorize()?;
                    self.profile.verify().map_err(|_| Conflict)?;
                    check_seed(db, &self.profile).map_err(|_| Conflict)?;
                    self.profile
                        .folders
                        .lock()
                        .map_err(|_| Conflict)?
                        .prepare(db, &self.profile, id)
                        .map_err(|_| Conflict)
                },
                ops: super::workspace::managed::Ops {
                    root: self.profile.checkout().parent().ok_or(Conflict)?,
                    relative: &|id| self.profile.relative(id),
                    branches: &branches,
                    apply: &|db, p| {
                        if p.kind == super::workspace::managed::Kind::Delete {
                            authorize()?
                        } else if !current() {
                            return Err(Conflict);
                        }
                        check_seed(db, &self.profile).map_err(|_| Conflict)?;
                        self.profile.apply_managed(db, p).map_err(|_| Conflict)
                    },
                    commit: &|db| {
                        check_folders(db, &self.profile).map_err(|_| Conflict)?;
                        check_seed(db, &self.profile).map_err(|_| Conflict)?;
                        authorize()?;
                        self.profile.verify_managed().map_err(|_| Conflict)
                    },
                },
                branch: &branch,
                registration: &|db, saved, next| {
                    check_folders(db, &self.profile).map_err(|_| Conflict)?;
                    check_rename(db, &self.profile, saved, &branch, next).map_err(|_| Conflict)
                },
                rename: &|next| {
                    self.profile
                        .move_branch(next, current)
                        .map_err(|_| Conflict)
                },
                current: &|| current() && self.profile.verify().is_ok(),
                commit: &|db| {
                    check_folders(db, &self.profile).map_err(|_| Conflict)?;
                    authorize()?;
                    if self.profile.pending().map_err(|_| Conflict)? {
                        self.profile.verify_moved().map_err(|_| Conflict)
                    } else {
                        self.profile.verify().map_err(|_| Conflict)
                    }
                },
            };
            let reply = self
                .workspace
                .dispatch(&mut self.db, &self.reads, channel, payload, owner);
            if self.profile.pending().map_err(|_| Conflict)? {
                self.profile.settle(&self.db, true).map_err(|_| Conflict)?;
            }
            self.profile
                .settle_managed(&self.db, false)
                .map_err(|_| Conflict)?;
            self.ping().map_err(|_| Conflict)?;
            return reply;
        }
        let reply = self
            .reads
            .dispatch(&mut self.db, channel, payload, authorize)?;
        self.ping().map_err(|_| Conflict)?;
        Ok(reply)
    }

    pub(super) fn ping(&self) -> Result<(), Fault> {
        self.profile.verify().map_err(|_| Fault::Failed)?;
        check_folders(&self.db, &self.profile).map_err(|_| Fault::Failed)?;
        check_seed(&self.db, &self.profile).map_err(|_| Fault::Failed)
    }
}

pub(super) fn fixture_schema(db: &mut Connection) -> Result<()> {
    migrations::migrate(db)
}
