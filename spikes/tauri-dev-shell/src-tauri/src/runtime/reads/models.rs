//! Never select a checkout path for serialization.
use super::{Error, Result};
use rusqlite::{Connection, OptionalExtension, Row};
use serde_json::{json, Value};

fn id(value: &Value) -> Result<&str> {
    // ECMAScript trim excludes NEXT LINE and includes BOM.
    let space = |c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}';
    value
        .as_str()
        .filter(|s| {
            !s.is_empty()
                && s.encode_utf16().count() <= 128
                && s.trim_matches(space) == *s
                && !s.bytes().any(|b| b < 32 || b == 127)
        })
        .ok_or(Error::Invalid)
}
fn registered(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok_and(|u| {
        u.get_version_num() == 7 && u.get_variant() == uuid::Variant::RFC4122 && u.to_string() == id
    })
}
fn project(r: &Row) -> rusqlite::Result<Value> {
    Ok(
        json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,
    "originUrl":r.get::<_,String>(2)?,"defaultBranch":r.get::<_,String>(3)?,
    "repoPath":"synthetic://dev-shell/project/dev-project","createdAt":r.get::<_,i64>(4)?}),
    )
}
const WORKSPACES:&str="SELECT id,project_id,name,branch,base_branch,worktree_path IS NOT NULL,status,source_kind,source_ref,harness,port,created_at,archived_at,pr_number,location,is_unread,is_pinned,jira_site,jira_issue_key,jira_issue_title,jira_issue_status,jira_attached_at,jira_refreshed_at FROM workspaces";

fn workspace(r: &Row) -> rusqlite::Result<Value> {
    let text = |i: usize| r.get::<_, String>(i);
    let optional = |i: usize| r.get::<_, Option<String>>(i);
    let number = |i: usize| r.get::<_, Option<i64>>(i);
    let id = text(0)?;
    let jira = match (
        optional(17)?,
        optional(18)?,
        optional(19)?,
        optional(20)?,
        number(21)?,
        number(22)?,
    ) {
        (Some(site), Some(key), Some(title), Some(status), Some(attached), Some(refreshed)) => {
            json!({"site":site,"key":key,"title":title,"status":status,"url":format!("{site}/browse/{key}"),"attachedAt":attached,"refreshedAt":refreshed})
        }
        _ => Value::Null,
    };
    Ok(
        json!({"id":id,"projectId":text(1)?,"name":text(2)?,"branch":text(3)?,"baseBranch":optional(4)?,
      "worktreePath":r.get::<_,bool>(5)?.then(||format!("synthetic://dev-shell/workspace/{id}")),
      "status":text(6)?,"sourceKind":optional(7)?,"sourceRef":optional(8)?,"harness":text(9)?,
      "port":number(10)?,"createdAt":r.get::<_,i64>(11)?,"archivedAt":number(12)?,"prNumber":number(13)?,
      "location":text(14)?,"isUnread":number(15)?==Some(1),"isPinned":number(16)?==Some(1),"jiraIssue":jira}),
    )
}
fn list(rows: impl Iterator<Item = rusqlite::Result<Value>>, projects: bool) -> Result<Value> {
    let mut remaining = crate::protocol::MAX_RESPONSE_FRAME_BYTES - 2;
    let mut out = Vec::new();
    for row in rows {
        let row = row.map_err(|_| Error::Internal)?;
        if projects && registered(row["id"].as_str().ok_or(Error::Internal)?) {
            continue;
        }
        check_project(&row)?;
        remaining = remaining
            .checked_sub(serde_json::to_vec(&row).map_err(|_| Error::Internal)?.len() + 1)
            .ok_or(Error::Internal)?;
        out.push(row);
    }
    Ok(Value::Array(out))
}
fn check_project(row: &Value) -> Result<()> {
    if row["projectId"].as_str().is_some_and(registered) {
        return Err(Error::Conflict);
    }
    Ok(())
}
pub(super) fn read(db: &Connection, channel: &str, p: &Value) -> Result<Value> {
    let result = match channel {
        "app:ping" if p.is_null() => return Ok(json!("ok")),
        "project:list" if p.is_null() => {
            let mut q=db.prepare("SELECT id,name,origin_url,default_branch,created_at FROM projects WHERE archived_at IS NULL ORDER BY created_at DESC,id DESC").map_err(|_|Error::Internal)?;
            let rows = q.query_map([], project).map_err(|_| Error::Internal)?;
            return list(rows, true);
        }
        "workspace:list" => {
            let o = p.as_object().ok_or(Error::Invalid)?;
            if o.keys()
                .any(|k| !matches!(k.as_str(), "projectId" | "includeArchived"))
            {
                return Err(Error::Invalid);
            }
            let project = id(&p["projectId"])?;
            let archived = match p.get("includeArchived") {
                None => false,
                Some(v) => v.as_bool().ok_or(Error::Invalid)?,
            };
            let mut q=db.prepare(&format!("{WORKSPACES} WHERE project_id=?1 AND (?2 OR status!='archived') ORDER BY created_at DESC,id DESC")).map_err(|_|Error::Internal)?;
            let rows = q
                .query_map((project, archived), workspace)
                .map_err(|_| Error::Internal)?;
            list(rows, false)?
        }
        "workspace:get" if p.as_object().is_some_and(|o| o.len() == 1) => {
            let key = id(&p["id"])?;
            let row = db
                .query_row(&format!("{WORKSPACES} WHERE id=?1"), [key], workspace)
                .optional()
                .map_err(|_| Error::Internal)?
                .unwrap_or_default();
            check_project(&row)?;
            row
        }
        _ => return Err(Error::Invalid),
    };
    crate::supervisor::valid_folder_response(channel, p, &result)
        .then_some(result)
        .ok_or(Error::Conflict)
}
