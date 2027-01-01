//! One SQL transaction owns a project registration. The session remembers the
//! two possible outcomes until it observes the committed rows. Never replay a
//! write or use a database path for filesystem access during worker recovery.
use super::*;
use crate::runtime::workspace::folder::valid_name;
use std::collections::BTreeMap;

#[derive(PartialEq)]
struct Registration {
    name: String,
    branch: String,
    harness: String,
    port: u16,
    created: i64,
    archived: Option<i64>,
}

type Rows = BTreeMap<String, Registration>;

#[derive(Default)]
pub(super) struct Registry {
    committed: Rows,
    proposed: Option<Rows>,
}

fn rows(db: &Connection, profile: &Profile) -> Result<Rows> {
    let repo = text(profile.repository())?;
    // Check the unprojected path and fields which a display row would
    // collapse to null or false. No linked workspace can claim this root.
    let valid: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM projects p JOIN workspaces w ON w.project_id=p.id
           WHERE p.id='dev-project' AND p.repo_path=?1 AND p.default_branch='main'
           AND p.origin_url='https://invalid.example/dev-shell.git' AND p.created_at=100
           AND p.archived_at IS NULL AND w.id='dev-workspace'
           AND w.location='worktree' AND w.created_at=200)
         AND NOT EXISTS(SELECT 1 FROM workspaces WHERE location!='project'
           AND worktree_path=?1 COLLATE NOCASE)",
        [repo],
        |r| r.get(0),
    )?;
    require(valid)?;
    let mut q=db.prepare(
        "SELECT id,name,harness,port,created_at,archived_at,branch,
         project_id='dev-project' AND worktree_path=?1
         AND base_branch='main' AND source_kind='branch' AND source_ref IS NULL
         AND pr_number IS NULL AND is_unread=0 AND is_pinned=0
         AND jira_site IS NULL AND jira_issue_key IS NULL AND jira_issue_title IS NULL
         AND jira_issue_status IS NULL AND jira_attached_at IS NULL AND jira_refreshed_at IS NULL
         AND harness IN ('claude_code','codex','cursor') AND port BETWEEN 3000 AND 3999
         AND ((status='archived' AND archived_at BETWEEN 0 AND 9007199254740991)
           OR (status='idle' AND archived_at IS NULL AND NOT EXISTS(
              SELECT 1 FROM workspaces b WHERE b.id!=a.id AND b.project_id=a.project_id
              AND b.status!='archived' AND (b.location='project' OR b.name=a.name OR b.port=a.port))))
         FROM workspaces a WHERE location='project' LIMIT 4097")?;
    let mut result = Rows::new();
    let mut cursor = q.query([repo])?;
    while let Some(r) = cursor.next()? {
        require(result.len() < 4096 && r.get::<_, bool>(7)?)?;
        let id: String = r.get(0)?;
        let name: String = r.get(1)?;
        require(crate::chat::uuid(&id) && valid_name(&name))?;
        result.insert(
            id,
            Registration {
                name,
                branch: r.get(6)?,
                harness: r.get(2)?,
                port: r.get(3)?,
                created: r.get(4)?,
                archived: r.get(5)?,
            },
        );
    }
    Ok(result)
}

impl Registry {
    pub(super) fn prepare(&mut self, db: &Connection, profile: &Profile, id: &str) -> Result<()> {
        require(self.proposed.is_none())?;
        let next = rows(db, profile)?;
        let new = next.get(id).ok_or(Error::InvalidQuery)?;
        let old = self.committed.get(id);
        if new.archived.is_none() {
            require(new.branch == profile.primary().map_err(|_| Error::InvalidQuery)?.0)?;
        }
        require(
            next.len() == self.committed.len() + usize::from(old.is_none())
                && self
                    .committed
                    .iter()
                    .all(|(key, value)| key == id || next.get(key) == Some(value)),
        )?;
        if let Some(old) = old {
            require(
                old.name == new.name
                    && old.harness == new.harness
                    && old.created == new.created
                    && old.archived.is_some() != new.archived.is_some()
                    && (new.archived.is_none()
                        || (old.port == new.port && old.branch == new.branch)),
            )?;
        } else {
            require(new.archived.is_none())?
        }
        self.proposed = Some(next);
        Ok(())
    }

    pub(super) fn reconcile(&mut self, db: &Connection, profile: &Profile) -> Result<()> {
        let actual = rows(db, profile)?;
        if actual != self.committed {
            require(self.proposed.as_ref() == Some(&actual))?;
            self.committed = actual;
        }
        self.proposed = None;
        Ok(())
    }
}
