//! Capture Git before terminal handoff. Verify the original seal at each use.
mod combined;
pub(in crate::runtime) mod folder;
mod lifecycle;
pub(in crate::runtime) mod managed;
pub(in crate::runtime) mod primary;
pub(in crate::runtime) mod process;
mod tests;
use super::reads::{Error, Reads, Reply, Result};
use crate::diff;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::{fs::File, io, time::Instant};

const PROJECT: &str = "dev-project";
const FEATURE: &str = "feature/tauri-dev-shell";
pub(super) fn accepts(name: &str) -> bool {
    matches!(
        name,
        "project:listBranches"
            | "project:getCurrentBranch"
            | "workspace:suggestNames"
            | "workspace:create"
            | "workspace:archivePreview"
            | "workspace:archive"
            | "workspace:restore"
            | "workspace:update"
            | diff::QUERY
            | diff::FILE
    )
}
type Registration<'a> = dyn Fn(&Connection, &str, &str) -> Result<()> + 'a;
pub(super) struct Owner<'a> {
    pub(super) primary: &'a str,
    pub(super) revision: u64,
    pub(super) changes: &'a dyn Fn() -> Result<usize>,
    pub(super) repository: &'a std::path::Path,
    pub(super) folder_commit: &'a dyn Fn(&Connection, &str) -> Result<()>,
    pub(super) ops: managed::Ops<'a>,
    pub(super) registration: &'a Registration<'a>,
    pub(super) branch: &'a str,
    pub(super) rename: &'a dyn Fn(&str) -> Result<()>,
    pub(super) current: &'a dyn Fn() -> bool,
    pub(super) commit: &'a dyn Fn(&Connection) -> Result<()>,
}
struct Preview {
    row: Value,
    checkout_revision: u64,
    revision: u64,
    delete: bool,
    issued: Instant,
}
#[derive(Clone)]
pub(super) struct Capture {
    combined: combined::Snapshot,
}
pub(super) struct Workspace {
    capture: Capture,
    preview: Option<Preview>,
}
impl Capture {
    pub(super) fn open((repo, tree): (&File, &File), valid: &dyn Fn() -> bool) -> io::Result<Self> {
        let denied = || io::Error::from(io::ErrorKind::PermissionDenied);
        let branch =
            |cwd: &File| process::git(cwd, &["symbolic-ref", "--quiet", "--short", "HEAD"], valid);
        let head = |cwd: &File| process::git(cwd, &["rev-parse", "--verify", "HEAD"], valid);
        let status = |cwd: &File| {
            process::git(
                cwd,
                &["status", "--porcelain=v1", "-z", "--untracked-files=all"],
                valid,
            )
        };
        let refs = process::git(
            repo,
            &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
            valid,
        )?;
        let branches: Vec<_> = std::str::from_utf8(&refs)
            .map_err(|_| denied())?
            .lines()
            .map(String::from)
            .collect();
        if branches != [FEATURE, "main"]
            || branch(repo)? != b"main\n"
            || branch(tree)? != format!("{FEATURE}\n").as_bytes()
            || head(repo)? != head(tree)?
            || !status(repo)?.is_empty()
            || !status(tree)?.is_empty()
        {
            return Err(denied());
        }
        let combined = combined::capture(tree, valid)?;
        if !valid() {
            return Err(denied());
        }
        Ok(Self { combined })
    }
}
impl Workspace {
    pub(super) fn new(capture: Capture) -> Self {
        Self {
            capture,
            preview: None,
        }
    }
    pub(super) fn retire(&mut self) {
        self.preview = None;
        self.capture.combined.retire();
    }
    pub(super) fn dispatch(
        &mut self,
        db: &mut Connection,
        reads: &Reads,
        name: &str,
        p: &Value,
        owner: Owner<'_>,
    ) -> Result<Reply> {
        if !(owner.current)() {
            return Err(Error::Conflict);
        }
        if matches!(
            name,
            "project:listBranches" | "project:getCurrentBranch" | "workspace:suggestNames"
        ) {
            if !diff::exact(p, &["projectId"]) {
                return Err(Error::Invalid);
            }
            if text(&p["projectId"])? != PROJECT {
                return Err(Error::NotFound);
            }
            return Ok(Reply::new(match name {
                "project:listBranches" => {
                    json!({"defaultBranch":"main","branches":owner.ops.branches})
                }
                "project:getCurrentBranch" => json!({"branch":owner.primary}),
                _ => suggest(db, &reads.git_settings()?.0)?,
            }));
        }
        if name == "workspace:create" {
            self.retire();
            if p["location"] == "project" {
                return folder::execute(
                    db,
                    reads,
                    name,
                    p,
                    owner.repository,
                    owner.primary,
                    owner.folder_commit,
                );
            }
            return managed::execute(db, reads, name, p, owner.ops);
        }
        let seed_only = matches!(name, diff::QUERY | diff::FILE | "workspace:update");
        let id = if seed_only {
            diff::WORKSPACE
        } else {
            if !diff::exact(p, &["id"]) {
                return Err(Error::Invalid);
            }
            text(&p["id"])?
        };
        let row = Reads::workspace_by_id(db, id)?;
        if row.is_null() {
            return Err(Error::NotFound);
        }
        let project = row["location"] == "project";
        if (!project && (row["location"] != "worktree" || (owner.ops.relative)(id).is_none()))
            || (project && seed_only)
            || (seed_only && row["branch"] != owner.branch)
            || row["projectId"] != PROJECT
        {
            return Err(Error::Conflict);
        }
        let archived = row["status"] == "archived";
        if matches!(name, diff::QUERY | diff::FILE) {
            if archived {
                return Err(Error::Conflict);
            }
            return self.capture.combined.dispatch(name, p).map(Reply::new);
        }
        match name {
            "workspace:archivePreview" if !archived => {
                let (git, revision) = reads.git_settings()?;
                let delete = git["deleteWorktreeOnArchive"]
                    .as_bool()
                    .ok_or(Error::Conflict)?;
                let count = if project { (owner.changes)()? } else { 0 };
                (owner.commit)(db)?;
                self.preview = Some(Preview {
                    row: row.clone(),
                    checkout_revision: owner.revision,
                    revision,
                    delete,
                    issued: Instant::now(),
                });
                Ok(Reply::new(
                    json!({"hasUncommittedChanges":count>0,"changedFileCount":count,"willDeleteWorktree":!project && delete}),
                ))
            }
            "workspace:archive" if !archived => {
                let preview = self.preview.take().ok_or(Error::Conflict)?;
                self.retire();
                let check = || {
                    let (settings, revision) = reads.git_settings()?;
                    if preview.row != row
                        || preview.checkout_revision != owner.revision
                        || preview.issued.elapsed() > std::time::Duration::from_secs(30)
                        || revision != preview.revision
                        || settings["deleteWorktreeOnArchive"] != preview.delete
                    {
                        return Err(Error::Conflict);
                    }
                    Ok(())
                };
                check()?;
                if project {
                    return folder::execute(
                        db,
                        reads,
                        name,
                        p,
                        owner.repository,
                        owner.primary,
                        &|tx, id| {
                            check()?;
                            (owner.folder_commit)(tx, id)
                        },
                    );
                }
                let ops = managed::Ops {
                    apply: &|db, plan| {
                        check()?;
                        (owner.ops.apply)(db, plan)
                    },
                    commit: &|db| {
                        check()?;
                        (owner.ops.commit)(db)
                    },
                    ..owner.ops
                };
                managed::execute(db, reads, name, p, ops)
            }
            "workspace:restore" if archived => {
                self.retire();
                if project {
                    return folder::execute(
                        db,
                        reads,
                        name,
                        p,
                        owner.repository,
                        owner.primary,
                        owner.folder_commit,
                    );
                }
                managed::execute(db, reads, name, p, owner.ops)
            }
            "workspace:update" => {
                if text(&p["id"])? != diff::WORKSPACE {
                    return Err(Error::NotFound);
                }
                if p["renameBranch"] == true && p.get("name").is_some() {
                    self.retire();
                }
                lifecycle::update(db, row, p, owner)
            }
            _ => Err(Error::Conflict),
        }
    }
}

fn text(v: &Value) -> Result<&str> {
    v.as_str()
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 128
                && !s.bytes().any(|c| c < 32 || c == 127)
                && s.trim_matches(|c: char| c == '\u{feff}' || c.is_whitespace() && c != '\u{85}')
                    == *s
        })
        .ok_or(Error::Invalid)
}

fn suggest(db: &Connection, git: &Value) -> Result<Value> {
    let mut q = db
        .prepare(
            "SELECT name,branch,status FROM workspaces WHERE project_id='dev-project' LIMIT 4097",
        )
        .map_err(|_| Error::Internal)?;
    let rows = q
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })
        .map_err(|_| Error::Internal)?;
    let mut branches = vec!["main".to_owned()];
    let mut taken = std::collections::HashSet::new();
    for row in rows {
        let (name, branch, status) = row.map_err(|_| Error::Internal)?;
        if branches.len() > 4096 {
            return Err(Error::Conflict);
        }
        branches.push(branch);
        if status != "archived" {
            taken.insert(name);
        }
    }
    let prefix = git["branchPrefix"].as_str().ok_or(Error::Conflict)?;
    let namespace = if branches.iter().any(|b| b == prefix) {
        String::new()
    } else {
        format!("{prefix}/")
    };
    for branch in branches {
        if let Some(s) = branch.strip_prefix(&namespace) {
            taken.insert(s.split('/').next().unwrap_or_default().to_owned());
        }
    }
    for n in 1..=taken.len() + 1 {
        for city in CITIES.split_whitespace() {
            let name = if n == 1 {
                city.to_owned()
            } else {
                format!("{city}-{n}")
            };
            if !taken.contains(&name) {
                return Ok(
                    json!({"workspaceName":name,"worktreeName":name,"branchName":format!("{namespace}{name}")}),
                );
            }
        }
    }
    Err(Error::Internal)
}
// Ordered as in src/main/workspace/naming.ts.
const CITIES:&str="paris tokyo cairo oslo lima quito dubai seoul rome athens vienna prague lisbon brussels budapest warsaw berlin nairobi lagos accra tunis algiers casablanca dakar kigali mumbai delhi bangkok jakarta manila hanoi taipei colombo dhaka kathmandu tashkent almaty baku yerevan tbilisi bogota santiago caracas asuncion montevideo havana kingston ottawa denver phoenix";
