//! The session retains checkout identities in its sealed snapshot. Intent
//! bytes are evidence only. No path or ref is parsed from disk for recovery.
use super::worktree_delta::Change;
use super::*;
use crate::runtime::workspace::{
    managed::{valid_branch, valid_relative, Kind, Plan},
    process::git,
};
use rusqlite::{params, Connection, OptionalExtension};
use std::os::unix::fs::FileExt;
const SEED: &str = "dev-workspace";

#[derive(Clone)]
pub(super) struct Intent {
    plan: Plan,
    oid: Vec<u8>,
}
impl std::ops::Deref for Intent {
    type Target = Plan;
    fn deref(&self) -> &Plan {
        &self.plan
    }
}

fn bytes(p: &Intent) -> Vec<u8> {
    serde_json::json!([
        2,
        p.oid,
        p.id,
        p.relative,
        p.branch,
        p.base,
        format!("{:?}", p.kind)
    ])
    .to_string()
    .into_bytes()
}

fn sql<T>(r: rusqlite::Result<T>) -> io::Result<T> {
    r.map_err(|_| io::ErrorKind::InvalidData.into())
}

impl Profile {
    pub(super) fn live_seed(&self) -> io::Result<File> {
        let dir = OpenOptions::new()
            .read(true)
            .custom_flags(NO_LINKS | libc::O_DIRECTORY)
            .open(&self.checkout)?;
        let meta = dir.metadata()?;
        require(
            meta.dev() == self.root_pin.metadata()?.dev()
                && self
                    .sealed()?
                    .files
                    .get(&self.checkout)
                    .is_some_and(|s| s.inode == meta.ino()),
        )?;
        Ok(dir)
    }

    pub(in crate::runtime::storage) fn relative(&self, id: &str) -> Option<String> {
        if id == SEED {
            return Some("development".into());
        }
        self.sealed()
            .ok()?
            .registrations
            .get(id)
            .map(|r| r.0.clone())
    }

    pub(in crate::runtime::storage) fn branches(&self) -> io::Result<Vec<String>> {
        let heads = self.repository.join(".git/refs/heads");
        let mut refs: Vec<_> = self
            .sealed()?
            .files
            .iter()
            .filter_map(|(path, stamp)| {
                stamp.digest?;
                Some(path.strip_prefix(&heads).ok()?.to_str()?.to_owned())
            })
            .collect();
        refs.sort();
        Ok(refs)
    }

    pub(in crate::runtime::storage) fn seed_present(&self) -> io::Result<bool> {
        Ok(self.sealed()?.files.contains_key(&self.checkout))
    }

    pub(in crate::runtime::storage) fn check_managed(&self, db: &Connection) -> io::Result<()> {
        let seal = self.sealed()?;
        for (id, (relative, branch)) in &seal.registrations {
            let path = self.root.path().join("managed-worktrees").join(relative);
            let present = seal.files.contains_key(&path);
            let expected = if present {
                Some(path.to_str().ok_or(io::ErrorKind::InvalidData)?)
            } else {
                None
            };
            let valid: bool = sql(db.query_row(
                "SELECT EXISTS(SELECT 1 FROM workspaces WHERE id=?1 AND project_id='dev-project'
                 AND location='worktree' AND branch=?2 AND worktree_path IS ?3
                 AND (status='archived')=(archived_at IS NOT NULL)
                 AND (worktree_path IS NOT NULL OR status='archived'))",
                params![id, branch, expected],
                |r| r.get(0),
            ))?;
            require(valid)?;
        }
        Ok(())
    }

    fn path(&self, p: &Plan) -> PathBuf {
        self.root.path().join("managed-worktrees").join(&p.relative)
    }

    // Require exclusive ownership even for rollback. A foreign SQL claim
    // prevents using a valid journal as authority to remove its checkout.
    fn saved(&self, db: &Connection, p: &Plan) -> io::Result<Option<bool>> {
        let path = self.path(p);
        let path = path.to_str().ok_or(io::ErrorKind::InvalidInput)?;
        let valid:bool=sql(db.query_row("SELECT EXISTS(SELECT 1 FROM projects WHERE id='dev-project' AND repo_path=?1 AND archived_at IS NULL AND default_branch='main' AND created_at=100)
            AND NOT EXISTS(SELECT 1 FROM workspaces WHERE id!=?2 AND
                (worktree_path=?3 COLLATE NOCASE OR (project_id='dev-project' AND branch=?4 COLLATE NOCASE)))",
            params![self.repository.to_str(),p.id,path,p.branch],|r|r.get(0)))?;
        require(valid)?;
        let row=sql(db.query_row("SELECT project_id='dev-project' AND location='worktree' AND branch=?2 AND base_branch=?3
            AND ((worktree_path=?4 AND status!='archived' AND archived_at IS NULL)
                OR (worktree_path IS NULL AND status='archived' AND archived_at IS NOT NULL)),
            worktree_path IS NOT NULL FROM workspaces WHERE id=?1",params![p.id,p.branch,p.base,path],
            |r|Ok((r.get::<_,bool>(0)?,r.get::<_,bool>(1)?))).optional())?;
        row.map(|(valid, live)| {
            require(valid)?;
            Ok(live)
        })
        .transpose()
    }

    pub(in crate::runtime::storage) fn apply_managed(
        &self,
        db: &Connection,
        p: &Plan,
    ) -> io::Result<()> {
        self.verify()?;
        require(valid_relative(&p.relative) && valid_branch(&p.branch))?;
        let refs = self.branches()?;
        let present = self.sealed()?.files.contains_key(&self.path(p));
        let registered = if p.id == SEED {
            self.branch()? == p.branch
        } else {
            self.sealed()?
                .registrations
                .get(&p.id)
                .is_some_and(|r| r.1 == p.branch)
        };
        if let Kind::Create { create_branch } = p.kind {
            require(
                create_branch
                    && !present
                    && self.relative(&p.id).is_none()
                    && refs.contains(&p.base)
                    && p.branch
                        .as_bytes()
                        .first()
                        .is_some_and(u8::is_ascii_alphanumeric)
                    && !p.branch.to_ascii_lowercase().starts_with("heads/")
                    && !p.branch.to_ascii_lowercase().starts_with("refs/")
                    && !(p.branch.len() == 40 && p.branch.bytes().all(|b| b.is_ascii_hexdigit()))
                    && p.branch.split('/').count() <= 6
                    && !refs.iter().any(|b| b.eq_ignore_ascii_case(&p.branch))
                    && p.relative != "development"
                    && !self
                        .sealed()?
                        .registrations
                        .values()
                        .any(|r| r.0 == p.relative)
                    && self.saved(db, p)?.is_none(),
            )?;
        } else {
            require(registered && self.relative(&p.id).as_ref() == Some(&p.relative))?;
            if matches!(p.kind, Kind::Keep | Kind::Unkeep) {
                return require(present);
            }
            require(present == (p.kind == Kind::Delete) && self.saved(db, p)? == Some(present))?;
        }
        self.reserve_git_growth()?;
        let source = if matches!(p.kind, Kind::Create { .. }) {
            &p.base
        } else {
            &p.branch
        };
        let oid = self.checkout_target(source, p.kind == Kind::Delete)?;
        let p = &Intent {
            plan: p.clone(),
            oid,
        };
        self.managed_journal.write_all_at(&bytes(p), 0)?;
        self.managed_journal.sync_all()?;
        self.sealed()?.managed = Some(p.clone());
        self.run_tree(p, p.kind != Kind::Delete)?;
        self.verify_managed()
    }

    // Freeze the verified source at intent creation. Restore and deletion
    // use the workspace ref even if its original base has advanced.
    fn checkout_target(&self, source: &str, removing: bool) -> io::Result<Vec<u8>> {
        use sha2::{Digest, Sha256};
        let git = self.repository.join(".git");
        let path = git.join("refs/heads").join(source);
        let bytes = transition::read_bounded(&path, 41)?;
        let hash = std::str::from_utf8(&bytes)
            .ok()
            .and_then(|s| s.strip_suffix('\n'))
            .ok_or(io::ErrorKind::InvalidData)?;
        let seal = self.sealed()?;
        require(
            seal.files.get(&path).and_then(|s| s.digest) == Some(Sha256::digest(&bytes).into()),
        )?;
        let objects = objects::load(&git, &seal.files)?;
        let tree = objects.files(hash)?;
        if !removing {
            // Reserve capacity for files, directories and index before Git runs.
            let managed = self.root.path().join("managed-worktrees");
            let mut size: u64 = seal
                .files
                .iter()
                .filter(|(p, s)| p.starts_with(&managed) && s.digest.is_some())
                .map(|(_, s)| s.size)
                .sum();
            let mut dirs = std::collections::BTreeSet::new();
            let mut index_size = 0;
            for (path, (_, blob)) in &tree {
                require(path.components().count() <= 11)?;
                size += objects.blob(blob)?.len() as u64;
                index_size += 80 + path.as_os_str().len();
                dirs.extend(path.ancestors().skip(1));
            }
            require(
                size + 4096 <= MAX_BYTES
                    && seal.files.len() + tree.len() + dirs.len() + 32 <= MAX_ENTRIES,
            )?;
            require(index_size + dirs.len() * 300 <= 60 * 1024)?;
        }
        Ok(bytes)
    }

    fn verify_record(&self, p: &Intent) -> io::Result<()> {
        self.verify_base(true)?;
        check_contents(&self.services.join("managed.intent"), &bytes(p))?;
        require(self.journal.metadata()?.len() == 0)
    }

    fn run_tree(&self, p: &Intent, add: bool) -> io::Result<()> {
        self.verify_record(p)?;
        let path = self.path(p);
        let path = path.to_str().ok_or(io::ErrorKind::InvalidInput)?;
        require(self.observe()? == self.sealed()?.files)?;
        let args: &[&str] = if !add {
            &["worktree", "remove", path]
        } else if matches!(
            p.kind,
            Kind::Create {
                create_branch: true
            }
        ) {
            &[
                "worktree",
                "add",
                "--no-track",
                "-b",
                &p.branch,
                path,
                // Short ref names can resolve to a different local branch.
                std::str::from_utf8(&p.oid)
                    .map_err(|_| io::ErrorKind::InvalidData)?
                    .trim_end(),
            ]
        } else {
            &["worktree", "add", path, &p.branch]
        };
        git(&self.repository_pin, args, &|| true)?;
        Ok(())
    }

    fn observe_tree(&self, p: &Intent) -> io::Result<(bool, bool)> {
        self.verify_record(p)?;
        let mut seal = self.sealed()?;
        let after = self.observe()?;
        let tree = self.path(p);
        let reference = self.repository.join(".git/refs/heads").join(&p.branch);
        let live = after.contains_key(&tree);
        let exists = after.contains_key(&reference);
        if seal.files != after {
            let created = matches!(
                p.kind,
                Kind::Create {
                    create_branch: true
                }
            );
            let change = match (seal.files.contains_key(&tree), live) {
                (true, false) => Change::Remove,
                (false, true) => Change::Add {
                    base: created.then_some(p.base.as_str()),
                },
                (false, false) if created && exists => Change::CreateBranch { base: &p.base },
                (false, false) if created => Change::DropBranch,
                _ => return Err(io::ErrorKind::InvalidData.into()),
            };

            worktree_delta::validate(
                self.root.path(),
                &seal.files,
                &after,
                &p.relative,
                &p.branch,
                &p.oid,
                change,
            )?;
            self.verify_record(p)?;
            require(self.observe()? == after)?;
            seal.files = after;
            seal.changed = true;
        }
        Ok((live, exists))
    }

    pub(in crate::runtime::storage) fn verify_managed(&self) -> io::Result<()> {
        let plan = self.sealed()?.managed.clone();
        if let Some(p) = plan {
            require(self.observe_tree(&p)? == (p.kind != Kind::Delete, true))
        } else {
            self.verify()
        }
    }

    pub(in crate::runtime::storage) fn settle_managed(
        &self,
        db: &Connection,
        restart: bool,
    ) -> io::Result<()> {
        let plan = self.sealed()?.managed.clone();
        let Some(p) = plan else { return Ok(()) };
        let saved = self.saved(db, &p)?;
        let (live, exists) = self.observe_tree(&p)?;
        match (p.kind, saved) {
            (Kind::Delete, Some(true)) if !live && exists => {
                if restart {
                    let tx = sql(db.unchecked_transaction())?;
                    require(self.saved(&tx, &p)? == Some(true))?;
                    require(sql(tx.execute("UPDATE workspaces SET status='archived', archived_at=unixepoch()*1000, worktree_path=NULL WHERE id=?",[&p.id]))?==1)?;
                    require(self.saved(&tx, &p)? == Some(false))?;
                    sql(super::super::check_folders(&tx, self))?;
                    self.verify_managed()?;
                    sql(tx.commit())?;
                } else {
                    self.run_tree(&p, true)?;
                    require(self.observe_tree(&p)? == (true, true))?;
                }
            }
            (Kind::Delete, Some(expected)) => require(live == expected && exists)?,

            (Kind::Create { .. } | Kind::Restore, Some(true)) => {
                require(live && exists)?;
                if matches!(p.kind, Kind::Create { .. }) {
                    self.sealed()?
                        .registrations
                        .insert(p.id.clone(), (p.relative.clone(), p.branch.clone()));
                }
            }
            (Kind::Create { .. }, None) | (Kind::Restore, Some(false)) => {
                if live {
                    self.run_tree(&p, false)?;
                    require(self.observe_tree(&p)? == (false, true))?;
                }
                if matches!(
                    p.kind,
                    Kind::Create {
                        create_branch: true
                    }
                ) && exists
                {
                    self.verify_record(&p)?;
                    require(self.observe()? == self.sealed()?.files)?;
                    git(&self.repository_pin, &["branch", "-D", &p.branch], &|| true)?;
                    require(self.observe_tree(&p)? == (false, false))?;
                } else if p.kind == Kind::Restore {
                    require(exists)?
                }
            }
            _ => return Err(io::ErrorKind::InvalidData.into()),
        }
        self.verify_record(&p)?;
        require(self.observe()? == self.sealed()?.files)?;
        self.managed_journal.set_len(0)?;
        self.managed_journal.sync_all()?;
        self.sealed()?.managed = None;
        self.verify()
    }

    pub(in crate::runtime::storage) fn recover_managed(&self) -> io::Result<()> {
        let plan = self.sealed()?.managed.clone();
        if let Some(p) = plan {
            self.verify_base(false)?;
            self.verify_record(&p)?;
            let db = sql(super::super::read_only(self.database()))?;
            self.saved(&db, &p)?;
            drop(db);
            let db = sql(super::super::open(self.database()))?;
            self.settle_managed(&db, true)?;
        }
        Ok(())
    }
}
