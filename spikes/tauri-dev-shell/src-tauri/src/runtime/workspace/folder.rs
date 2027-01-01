//! Project-folder workspaces share the launcher's pinned primary repository.
//! Creating, archiving and restoring one changes SQLite metadata only.
use super::lifecycle::{begin, changed};
use super::*;
use crate::runtime::reads::format_control;
use rusqlite::params;
use std::{
    collections::HashSet,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use unicode_normalization::UnicodeNormalization;

fn trim(name: &str) -> &str {
    // ECMAScript trim includes BOM and excludes NEXT LINE.
    name.trim_matches(|c: char| c == '\u{feff}' || c.is_whitespace() && c != '\u{85}')
}

pub(in crate::runtime) fn valid_name(name: &str) -> bool {
    name.len() <= 128
        && trim(name) == name
        && !name.chars().any(|c| c.is_control() || format_control(c))
        && name
            .nfkd()
            .flat_map(char::to_lowercase)
            .any(|c| c.is_ascii_alphanumeric())
}

fn create_name(p: &Value) -> Result<Option<&str>> {
    if !(diff::exact(p, &["projectId", "sourceKind", "location"])
        || diff::exact(p, &["projectId", "sourceKind", "location", "name"]))
        || p["projectId"] != PROJECT
        || p["sourceKind"] != "branch"
        || p["location"] != "project"
    {
        return Err(Error::Invalid);
    }
    p.get("name")
        .map(|value| {
            value
                .as_str()
                .filter(|n| n.len() <= 128)
                .map(trim)
                .filter(|name| valid_name(name))
                .ok_or(Error::Invalid)
        })
        .transpose()
}

// One live owner of the primary checkout. Archived folders may share the
// same path and their previous ports may have since been taken.
#[derive(Default)]
struct Live {
    names: HashSet<String>,
    ports: HashSet<i64>,
}
impl Live {
    fn read(db: &Connection, id: &str) -> Result<Self> {
        let mut query = db
            .prepare(
                "SELECT location,name,port FROM workspaces
             WHERE project_id=?1 AND id!=?2 AND status!='archived' LIMIT 4097",
            )
            .map_err(|_| Error::Internal)?;
        let mut rows = query
            .query(params![PROJECT, id])
            .map_err(|_| Error::Internal)?;
        let mut result = Self::default();
        while let Some(row) = rows.next().map_err(|_| Error::Internal)? {
            if row.get::<_, String>(0).map_err(|_| Error::Conflict)? != "worktree"
                || result.names.len() >= 4096
            {
                return Err(Error::Conflict);
            }
            result
                .names
                .insert(row.get(1).map_err(|_| Error::Conflict)?);
            result
                .ports
                .extend(row.get::<_, Option<i64>>(2).map_err(|_| Error::Conflict)?);
        }
        Ok(result)
    }

    fn default_name(&self) -> Result<String> {
        if !self.names.contains("current") {
            return Ok("current".into());
        }
        for n in 1..=self.names.len() + 1 {
            for city in CITIES.split_whitespace() {
                let candidate = if n == 1 {
                    city.to_owned()
                } else {
                    format!("{city}-{n}")
                };
                if !self.names.contains(&candidate) {
                    return Ok(candidate);
                }
            }
        }
        Err(Error::Conflict)
    }

    fn port(&self, prior: Option<i64>) -> Result<i64> {
        prior
            .filter(|p| !self.ports.contains(p))
            .or_else(|| (3000..=3999).find(|p| !self.ports.contains(p)))
            .ok_or(Error::Conflict)
    }
}

pub(super) fn execute(
    db: &mut Connection,
    reads: &Reads,
    name: &str,
    p: &Value,
    repository: &Path,
    primary: &str,
    commit: &dyn Fn(&Connection, &str) -> Result<()>,
) -> Result<Reply> {
    let create = name == "workspace:create";
    let archive = name == "workspace:archive";
    let (id, requested) = if create {
        (uuid::Uuid::now_v7().to_string(), create_name(p)?)
    } else {
        if !(archive || name == "workspace:restore") || !diff::exact(p, &["id"]) {
            return Err(Error::Invalid);
        }
        (text(&p["id"])?.to_owned(), None)
    };
    let path = repository.to_str().ok_or(Error::Conflict)?;
    let tx = begin(db)?;
    let before = tx.total_changes();
    let now: i64 = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| Error::Internal)?
        .as_millis()
        .try_into()
        .map_err(|_| Error::Internal)?;
    let live = Live::read(&tx, &id)?;
    let (label, port, harness) = if create {
        let label = match requested {
            Some(value) => value.to_owned(),
            None => live.default_name()?,
        };
        (label, live.port(None)?, reads.default_harness()?)
    } else {
        let row = Reads::workspace_by_id(&tx, &id)?;
        if row["projectId"] != PROJECT
            || row["location"] != "project"
            || row["status"] != if archive { "idle" } else { "archived" }
        {
            return Err(Error::Conflict);
        }
        let port = row["port"].as_i64().ok_or(Error::Conflict)?;
        (
            text(&row["name"])?.to_owned(),
            if archive {
                port
            } else {
                live.port(Some(port))?
            },
            row["harness"].clone(),
        )
    };
    let harness = text(&harness)?;
    if live.names.contains(&label) || !matches!(harness, "codex" | "claude_code" | "cursor") {
        return Err(Error::Conflict);
    }
    if create {
        changed(tx.execute(
            "INSERT INTO workspaces(id,project_id,name,branch,base_branch,worktree_path,status,
                source_kind,source_ref,harness,port,created_at,location,is_unread,is_pinned)
             VALUES (?1,?2,?3,?8,'main',?4,'idle','branch',NULL,?5,?6,?7,'project',0,0)",
            params![id, PROJECT, label, path, harness, port, now, primary],
        ))?;
    } else if archive {
        changed(tx.execute(
            "UPDATE workspaces SET status='archived',archived_at=?1 WHERE id=?2
             AND location='project' AND worktree_path=?3 AND status='idle'",
            params![now, id, path],
        ))?;
    } else {
        changed(tx.execute(
            "UPDATE workspaces SET status='idle',archived_at=NULL,branch=?4,port=?1
             WHERE id=?2 AND location='project' AND worktree_path=?3 AND status='archived'",
            params![port, id, path, primary],
        ))?;
    }
    // Reject side effects from triggers even if the projected row looks valid.
    if tx.total_changes().checked_sub(before) != Some(1) {
        return Err(Error::Conflict);
    }
    let row = Reads::workspace_by_id(&tx, &id)?;
    if row["location"] != "project"
        || row["projectId"] != PROJECT
        || row["name"] != label
        || row["port"] != port
        || row["harness"] != harness
        || (!archive && row["branch"] != primary)
        || row["status"] != if archive { "archived" } else { "idle" }
        || row["archivedAt"] != json!(archive.then_some(now))
    {
        return Err(Error::Conflict);
    }
    commit(&tx, &id)?;
    tx.commit().map_err(|_| Error::Conflict)?;
    if Reads::workspace_by_id(db, &id)? != row {
        return Err(Error::Conflict);
    }
    let (value, event) = if create {
        let event = json!({"channel":"workspace:created","payload":{"workspace":row}});
        (row, event)
    } else if archive {
        (
            Value::Null,
            json!({"channel":"workspace:archived","payload":{"workspaceId":id,"worktreePath":row["worktreePath"]}}),
        )
    } else {
        (
            row,
            json!({"channel":"workspace:status","payload":{"workspaceId":id,"status":"idle"}}),
        )
    };
    Ok(Reply {
        value,
        events: vec![event],
    })
}
