//! The session keeps original identities across worker restarts. A pinned,
//! synced intent must match the in-memory operation byte for byte. Never
//! interpret file contents as a path, Git argument or authorization.
use super::*;
use crate::runtime::workspace::process::git;
use std::{os::unix::fs::FileExt, sync::MutexGuard};

#[derive(Clone)]
pub(super) struct Intent {
    old: String,
    next: String,
}
impl Intent {
    fn bytes(&self) -> Vec<u8> {
        format!("v1 dev-workspace {TREE} {} {}\n", self.old, self.next).into_bytes()
    }
}

pub(super) struct Seal {
    pub(super) primary: String,
    pub(super) revision: u64,
    pub(super) files: Snapshot,
    branch: String,
    pub(super) pending: Option<Intent>,
    pub(super) managed: Option<managed::Intent>,
    pub(super) registrations: BTreeMap<String, (String, String)>,
    pub(super) changed: bool,
}
impl Seal {
    pub(super) fn new(files: Snapshot) -> Self {
        Self {
            primary: "main".into(),
            revision: 0,
            files,
            branch: BRANCH.into(),
            pending: None,
            managed: None,
            registrations: BTreeMap::new(),
            changed: false,
        }
    }
}

pub(super) fn read_oid(repository: &Path) -> io::Result<Vec<u8>> {
    let path = repository.join(".git/refs/heads/main");
    let mut oid = Vec::new();
    OpenOptions::new()
        .read(true)
        .custom_flags(NO_LINKS | libc::O_NONBLOCK)
        .open(&path)?
        .take(42)
        .read_to_end(&mut oid)?;
    require(oid.len() == 41 && oid[40] == b'\n' && oid[..40].iter().all(u8::is_ascii_hexdigit))?;
    check_contents(&path, &oid)?;
    Ok(oid)
}

impl Profile {
    pub(super) fn sealed(&self) -> io::Result<MutexGuard<'_, Seal>> {
        self.seal
            .lock()
            .map_err(|_| io::ErrorKind::InvalidData.into())
    }
    pub(super) fn observe(&self) -> io::Result<Snapshot> {
        snapshot(self.root.path(), self.root_pin.metadata()?.dev())
    }
    pub(in crate::runtime::storage) fn branch(&self) -> io::Result<String> {
        Ok(self.sealed()?.branch.clone())
    }
    pub(in crate::runtime::storage) fn changed(&self) -> io::Result<bool> {
        Ok(self.sealed()?.changed)
    }
    pub(in crate::runtime::storage) fn pending(&self) -> io::Result<bool> {
        Ok(self.sealed()?.pending.is_some())
    }
    fn verify_intent(&self, intent: &Intent, connected: bool) -> io::Result<()> {
        self.verify_base(connected)?;
        check_contents(&self.services.join("rename.intent"), &intent.bytes())
    }
    fn intent(&self) -> io::Result<Intent> {
        self.sealed()?
            .pending
            .clone()
            .ok_or(io::ErrorKind::InvalidData.into())
    }
    pub(in crate::runtime::storage) fn prepare(&self, next: &str) -> io::Result<()> {
        self.verify()?;
        self.reserve_git_growth()?;
        let slug = next
            .strip_prefix("feature/")
            .ok_or(io::ErrorKind::InvalidInput)?;
        require(
            (1..=63).contains(&slug.len())
                && slug
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                && !slug.starts_with('-'),
        )?;
        let mut seal = self.sealed()?;
        require(next != seal.branch && seal.pending.is_none())?;
        let intent = Intent {
            old: seal.branch.clone(),
            next: next.into(),
        };
        self.journal.write_all_at(&intent.bytes(), 0)?;
        self.journal.sync_all()?;
        seal.pending = Some(intent.clone());
        self.verify_intent(&intent, true)
    }

    // A crash can leave either complete Git state. Unknown intermediate
    // states (including lock files) retain the journal and deny startup.
    fn observe_move(&self, intent: &Intent, connected: bool) -> io::Result<String> {
        self.verify_intent(intent, connected)?;
        let mut seal = self.sealed()?;
        let after = self.observe()?;
        if seal.files != after {
            let target = if seal.branch == intent.old {
                &intent.next
            } else {
                &intent.old
            };
            transition::validate(
                self.root.path(),
                &seal.files,
                &after,
                &seal.branch,
                target,
                &self.oid,
            )?;
            self.verify_intent(intent, connected)?;
            require(self.observe()? == after)?;
            seal.files = after;
            seal.branch = target.clone();
            seal.changed = true;
        }
        Ok(seal.branch.clone())
    }

    pub(in crate::runtime::storage) fn move_branch(
        &self,
        next: &str,
        current: &dyn Fn() -> bool,
    ) -> io::Result<()> {
        require(current())?;
        self.prepare(next)?;
        let intent = self.intent()?;
        require(self.observe_move(&intent, true)? == intent.old)?;
        git(
            &self.live_seed()?,
            &["branch", "-m", &intent.old, next],
            current,
        )?;
        self.verify_moved()
    }

    pub(in crate::runtime::storage) fn verify_moved(&self) -> io::Result<()> {
        let intent = self.intent()?;
        require(self.observe_move(&intent, true)? == intent.next)
    }

    // SQLite determines the committed side. Never retry a forward Git move.
    pub(in crate::runtime::storage) fn settle(
        &self,
        db: &rusqlite::Connection,
        connected: bool,
    ) -> io::Result<()> {
        let intent = self.intent()?;
        self.verify_intent(&intent, connected)?;
        let saved: String = db
            .query_row(
                "SELECT branch FROM workspaces WHERE id='dev-workspace' AND status!='archived'",
                [],
                |r| r.get(0),
            )
            .map_err(|_| io::ErrorKind::InvalidData)?;
        require(saved == intent.old || saved == intent.next)?;
        super::super::check_rename(db, self, &saved, &intent.old, &intent.next)
            .map_err(|_| io::ErrorKind::InvalidData)?;
        let actual = self.observe_move(&intent, connected)?;
        if actual != saved {
            require(saved == intent.old && actual == intent.next)?;
            git(
                &self.live_seed()?,
                &["branch", "-m", &actual, &saved],
                &|| true,
            )?;
            require(self.observe_move(&intent, connected)? == saved)?;
        }
        self.verify_intent(&intent, connected)?;
        self.journal.set_len(0)?;
        self.journal.sync_all()?;
        self.sealed()?.pending = None;
        self.verify_files(connected)
    }

    pub(in crate::runtime::storage) fn recover_rename(&self) -> io::Result<()> {
        if self.pending()? {
            self.verify_base(false)?;
            let db =
                super::super::read_only(self.database()).map_err(|_| io::ErrorKind::InvalidData)?;
            self.settle(&db, false)?;
        }
        Ok(())
    }
}
