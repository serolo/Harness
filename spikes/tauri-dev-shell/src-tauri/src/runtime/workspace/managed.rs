//! The private session supplies checkout ownership. SQLite decides whether a
//! provisional Git change survives recovery. Publish only projected rows.
use super::lifecycle::{begin, changed};
use super::*;
use rusqlite::params;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

struct Create<'a> {
    name: &'a str,
    relative: &'a str,
    branch: &'a str,
    base: &'a str,
    harness: Option<&'a str>,
}

fn branch(value: &Value) -> Result<&str> {
    value
        .as_str()
        .filter(|name| valid_branch(name))
        .ok_or(Error::Invalid)
}

// Intersect devShellWorkspace.validBranch with the broker's 255-byte limit.
// HEAD is Git's symbolic ref and can never name a managed branch.
pub(in crate::runtime) fn valid_branch(name: &str) -> bool {
    !name.eq_ignore_ascii_case("HEAD")
        && name.len() <= 255
        && name
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        && !name.ends_with('.')
        && !name.contains("..")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._/-".contains(&b))
        && name
            .split('/')
            .all(|part| !part.is_empty() && !part.starts_with('.') && !part.ends_with(".lock"))
}

pub(in crate::runtime) fn valid_relative(relative: &str) -> bool {
    !relative.is_empty()
        && relative.len() <= 63
        && !relative.starts_with('-')
        && !relative.ends_with('-')
        && relative
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn parse_create(p: &Value) -> Result<Create<'_>> {
    let fields = p.as_object().ok_or(Error::Invalid)?;
    if fields.keys().any(|k| {
        !matches!(
            k.as_str(),
            "projectId"
                | "name"
                | "worktreeName"
                | "branch"
                | "baseBranch"
                | "harness"
                | "sourceKind"
                | "location"
        )
    }) || p["location"] != "worktree"
        || p["sourceKind"] != "branch"
    {
        return Err(Error::Invalid);
    }
    if text(&p["projectId"])? != PROJECT {
        return Err(Error::NotFound);
    }
    let relative = text(&p["worktreeName"])?;
    if !valid_relative(relative) {
        return Err(Error::Invalid);
    }
    let harness = p.get("harness").map(text).transpose()?;
    if harness.is_some_and(|h| !matches!(h, "codex" | "claude_code" | "cursor")) {
        return Err(Error::Invalid);
    }
    Ok(Create {
        name: text(&p["name"])?,
        relative,
        branch: branch(&p["branch"])?,
        base: branch(&p["baseBranch"])?,
        harness,
    })
}

fn now() -> Result<i64> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| Error::Internal)?
        .as_millis()
        .try_into()
        .map_err(|_| Error::Internal)
}

#[derive(Clone, Debug)]
pub(in crate::runtime) struct Plan {
    pub(in crate::runtime) id: String,
    pub(in crate::runtime) relative: String,
    pub(in crate::runtime) branch: String,
    pub(in crate::runtime) base: String,
    pub(in crate::runtime) kind: Kind,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(in crate::runtime) enum Kind {
    Create { create_branch: bool },
    Delete,
    Restore,
    Keep,
    Unkeep,
}

pub(in crate::runtime) struct Ops<'a> {
    pub(in crate::runtime) root: &'a Path,
    pub(in crate::runtime) relative: &'a dyn Fn(&str) -> Option<String>,
    pub(in crate::runtime) branches: &'a [String],
    pub(in crate::runtime) apply: &'a dyn Fn(&Connection, &Plan) -> Result<()>,
    pub(in crate::runtime) commit: &'a dyn Fn(&Connection) -> Result<()>,
}

// The private helper never opens a socket. Choose an advisory port in the
// Node allocator's range, excluding all saved claims under the write lock.
fn advisory_port(db: &Connection) -> Result<u16> {
    const FIRST: u16 = 3000;
    const LAST: u16 = 3999;
    let mut query = db
        .prepare(
            "SELECT DISTINCT port FROM workspaces
        WHERE project_id=?1 AND port BETWEEN ?2 AND ?3",
        )
        .map_err(|_| Error::Internal)?;
    let taken = query
        .query_map(params![PROJECT, FIRST, LAST], |r| r.get::<_, u16>(0))
        .and_then(|rows| rows.collect::<rusqlite::Result<std::collections::HashSet<_>>>())
        .map_err(|_| Error::Internal)?;
    (FIRST..=LAST)
        .find(|p| !taken.contains(p))
        .ok_or(Error::Conflict)
}

fn create_plan(db: &Connection, request: &Create<'_>, ops: &Ops<'_>) -> Result<Plan> {
    const MAX_MANAGED: usize = 16;
    // A deleted checkout still needs a registry slot to resolve a later restore.
    let count: usize = db
        .query_row(
            "SELECT count(*) FROM workspaces WHERE project_id=?1 AND id!=?2 AND location='worktree'",
            params![PROJECT, diff::WORKSPACE],
            |row| row.get(0),
        )
        .map_err(|_| Error::Internal)?;
    if count >= MAX_MANAGED {
        return Err(Error::Conflict);
    }
    if !ops.branches.iter().any(|b| b == request.base) {
        return Err(Error::Invalid);
    }
    let create_branch = request.branch != request.base;
    let proposed = request.branch.to_ascii_lowercase();
    if create_branch
        && ops.branches.iter().any(|b| {
            // A differently cased parent can cause Git to register a
            // different spelling on a case-insensitive volume.
            for (left, right) in b.split('/').zip(request.branch.split('/')) {
                if left != right {
                    if left.eq_ignore_ascii_case(right) {
                        return true;
                    }
                    break;
                }
            }
            let existing = b.to_ascii_lowercase();
            existing == proposed
                || existing.starts_with(&format!("{proposed}/"))
                || proposed.starts_with(&format!("{existing}/"))
        })
    {
        return Err(Error::Conflict);
    }
    Ok(Plan {
        id: uuid::Uuid::now_v7().to_string(),
        relative: request.relative.to_owned(),
        branch: request.branch.to_owned(),
        base: request.base.to_owned(),
        kind: Kind::Create { create_branch },
    })
}

fn lifecycle_plan(reads: &Reads, route: &str, row: &Value, ops: &Ops<'_>) -> Result<Plan> {
    let id = text(&row["id"])?;
    let relative = (ops.relative)(id).ok_or(Error::Conflict)?;
    let branch_name = branch(&row["branch"])?;
    let base = branch(&row["baseBranch"])?;
    if row["projectId"] != PROJECT
        || row["location"] != "worktree"
        || !ops.branches.iter().any(|b| b == branch_name)
        || !valid_relative(&relative)
    {
        return Err(Error::Conflict);
    }
    let archived = row["status"] == "archived";
    let removed = row["worktreePath"].is_null();
    if archived == row["archivedAt"].is_null() {
        return Err(Error::Conflict);
    }
    let kind = match route {
        "workspace:archive" | "workspace:archiveStream" if !archived && !removed => {
            match reads.git_settings()?.0["deleteWorktreeOnArchive"].as_bool() {
                Some(true) => Kind::Delete,
                Some(false) => Kind::Keep,
                None => return Err(Error::Conflict),
            }
        }
        "workspace:restore" if archived && removed => Kind::Restore,
        "workspace:restore" if archived => Kind::Unkeep,
        _ => return Err(Error::Conflict),
    };
    Ok(Plan {
        id: id.to_owned(),
        relative,
        branch: branch_name.to_owned(),
        base: base.to_owned(),
        kind,
    })
}

fn check_claims(db: &Connection, plan: &Plan, path: &str, name: &str) -> Result<()> {
    // Reject case aliases even on case-sensitive hosts. A retained archive
    // still owns both the checkout and the checked-out branch.
    let collision: bool = db
        .query_row(
            "SELECT EXISTS(
        SELECT 1 FROM workspaces WHERE id!=?1 AND (
          worktree_path=?2 COLLATE NOCASE OR (project_id=?3 AND (
            branch=?4 COLLATE NOCASE
            OR (name=?5 AND status!='archived')))))",
            params![plan.id, path, PROJECT, plan.branch, name],
            |row| row.get(0),
        )
        .map_err(|_| Error::Internal)?;
    if collision || plan.branch.eq_ignore_ascii_case("main") {
        return Err(Error::Conflict);
    }
    Ok(())
}

fn check_ownership(db: &Connection, plan: &Plan, path: &str, name: &str) -> Result<()> {
    check_claims(db, plan, path, name)?;
    if !matches!(plan.kind, Kind::Create { .. }) {
        let expected = (plan.kind != Kind::Restore).then_some(path);
        let matches: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM workspaces
            WHERE id=?1 AND project_id=?2 AND worktree_path IS ?3 AND branch=?4 AND location='worktree')",
            params![plan.id, PROJECT, expected,plan.branch], |row| row.get(0)).map_err(|_| Error::Internal)?;
        if !matches {
            return Err(Error::Conflict);
        }
    }
    Ok(())
}

fn insert(db: &Connection, plan: &Plan, path: &str, name: &str, harness: &str) -> Result<()> {
    changed(db.execute(
        "INSERT INTO workspaces(id,project_id,name,branch,base_branch,worktree_path,
        status,source_kind,source_ref,harness,port,created_at,location,is_unread,is_pinned)
        VALUES (?1,?2,?3,?4,?5,?6,'idle','branch',?5,?7,?8,?9,'worktree',0,0)",
        params![
            plan.id,
            PROJECT,
            name,
            plan.branch,
            plan.base,
            path,
            harness,
            advisory_port(db)?,
            now()?
        ],
    ))
}

fn update(db: &Connection, plan: &Plan, path: &str) -> Result<()> {
    match plan.kind {
        Kind::Delete | Kind::Keep => changed(db.execute(
            "UPDATE workspaces SET status='archived',archived_at=?1,worktree_path=?2
             WHERE id=?3 AND status!='archived' AND worktree_path=?4",
            params![
                now()?,
                (plan.kind == Kind::Keep).then_some(path),
                plan.id,
                path
            ],
        )),
        Kind::Restore | Kind::Unkeep => {
            // A primary workspace may have reused this port while the
            // linked checkout was archived. Preserve unclaimed ports.
            let taken:bool=db.query_row(
                "SELECT EXISTS(SELECT 1 FROM workspaces WHERE project_id=?1 AND status!='archived'
                 AND port=(SELECT port FROM workspaces WHERE id=?2))",
                params![PROJECT,plan.id],|r|r.get(0)).map_err(|_|Error::Conflict)?;
            let replacement = if taken {
                Some(advisory_port(db)?)
            } else {
                None
            };
            changed(db.execute(
                "UPDATE workspaces SET status='idle',archived_at=NULL,worktree_path=?1,port=coalesce(?4,port)
                 WHERE id=?2 AND status='archived' AND worktree_path IS ?3",
                params![path,plan.id,(plan.kind==Kind::Unkeep).then_some(path),replacement],
            ))
        }
        Kind::Create { .. } => Err(Error::Internal),
    }
}

fn projected_reply(db: &Connection, plan: &Plan) -> Result<Reply> {
    let row = Reads::workspace_by_id(db, &plan.id)?;
    // Restore has the strict full Workspace validator, unlike the get/list
    // checks that validate only selector and path projection.
    let archived = matches!(plan.kind, Kind::Keep | Kind::Delete);
    if !crate::supervisor::valid_workspace_response("workspace:restore", Some(&plan.id), &row)
        || row["status"] != if archived { "archived" } else { "idle" }
        || archived == row["archivedAt"].is_null()
        || row["branch"] != plan.branch
        || row["baseBranch"] != plan.base
        || row["worktreePath"].is_null() != (plan.kind == Kind::Delete)
    {
        return Err(Error::Conflict);
    }
    let (value, event) = match plan.kind {
        Kind::Keep | Kind::Delete => (
            Value::Null,
            json!({"channel":"workspace:archived","payload":{"workspaceId":plan.id,"worktreePath":row["worktreePath"]}}),
        ),
        Kind::Unkeep | Kind::Restore => (
            row,
            json!({"channel":"workspace:status","payload":{"workspaceId":plan.id,"status":"idle"}}),
        ),
        Kind::Create { .. } => {
            let event = json!({"channel":"workspace:created","payload":{"workspace":row}});
            (row, event)
        }
    };
    Ok(Reply {
        value,
        events: vec![event],
    })
}

pub(super) fn execute(
    db: &mut Connection,
    reads: &Reads,
    name: &str,
    p: &Value,
    ops: Ops<'_>,
) -> Result<Reply> {
    let tx = begin(db)?;
    let (plan, label, harness) = if name == "workspace:create" {
        let request = parse_create(p)?;
        let plan = create_plan(&tx, &request, &ops)?;
        let harness = match request.harness {
            Some(h) => h.to_owned(),
            None => text(&reads.default_harness()?)?.to_owned(),
        };
        (plan, request.name.to_owned(), Some(harness))
    } else {
        if !diff::exact(p, &["id"]) {
            return Err(Error::Invalid);
        }
        let id = text(&p["id"])?;
        let row = Reads::workspace_by_id(&tx, id)?;
        if row.is_null() {
            return Err(Error::NotFound);
        }
        let plan = lifecycle_plan(reads, name, &row, &ops)?;
        (plan, text(&row["name"])?.to_owned(), None)
    };
    let path = ops.root.join(&plan.relative);
    let path = path.to_str().ok_or(Error::Conflict)?;
    check_ownership(&tx, &plan, path, &label)?;
    (ops.apply)(&tx, &plan)?;
    if let Some(harness) = harness {
        insert(&tx, &plan, path, &label, &harness)?;
    } else {
        update(&tx, &plan, path)?;
    }
    let reply = projected_reply(&tx, &plan)?;
    // The projected row deliberately hides native paths. Recheck the
    // actual registration after all triggers, before publishing the event.
    let archived = matches!(plan.kind, Kind::Delete | Kind::Keep);
    let expected = (plan.kind != Kind::Delete).then_some(path);
    let valid: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM workspaces
        WHERE id=?1 AND project_id=?2 AND location='worktree' AND worktree_path IS ?3
        AND branch=?4 AND base_branch=?5 AND name=?6 AND status=?7
        AND (archived_at IS NOT NULL)=?8)",
            params![
                plan.id,
                PROJECT,
                expected,
                plan.branch,
                plan.base,
                label,
                if archived { "archived" } else { "idle" },
                archived
            ],
            |r| r.get(0),
        )
        .map_err(|_| Error::Conflict)?;
    if !valid {
        return Err(Error::Conflict);
    }
    check_claims(&tx, &plan, path, &label)?;
    (ops.commit)(&tx)?;
    tx.commit().map_err(|_| Error::Conflict)?;
    Ok(reply)
}
