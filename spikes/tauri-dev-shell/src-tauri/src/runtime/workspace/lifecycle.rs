//! Git branch changes are provisional until the SQLite transaction commits.
use super::*;
use rusqlite::{params, Transaction, TransactionBehavior};

pub(super) fn begin(db: &mut Connection) -> Result<Transaction<'_>> {
    db.transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| Error::Conflict)
}
pub(super) fn changed(result: rusqlite::Result<usize>) -> Result<()> {
    match result {
        Ok(1) => Ok(()),
        _ => Err(Error::Conflict),
    }
}

pub(super) fn update(
    db: &mut Connection,
    row: Value,
    p: &Value,
    owner: Owner<'_>,
) -> Result<Reply> {
    let fields = p.as_object().ok_or(Error::Invalid)?;
    if fields.keys().any(|k| {
        !matches!(
            k.as_str(),
            "id" | "name" | "status" | "renameBranch" | "isUnread" | "isPinned"
        )
    }) {
        return Err(Error::Invalid);
    }
    for key in ["renameBranch", "isUnread", "isPinned"] {
        if p.get(key).is_some_and(|v| !v.is_boolean()) {
            return Err(Error::Invalid);
        }
    }

    let name = p.get("name").map(text).transpose()?;
    let next = match name {
        Some(label) if p["renameBranch"] == true => {
            if row["status"] == "archived" {
                return Err(Error::Conflict);
            }
            Some(renamed(label)?)
        }
        _ => None,
    }
    .filter(|next| next != owner.branch);
    let status = p.get("status").map(text).transpose()?;
    if status.is_some() {
        if row["status"] == "archived" {
            return Err(Error::Conflict);
        }
        if !matches!(
            status,
            Some("idle" | "working" | "needs_attention" | "running")
        ) {
            return Err(Error::Invalid);
        }
    }
    let tx = begin(db)?;
    if let Some(target) = next.as_deref() {
        (owner.registration)(&tx, owner.branch, target)?;
    }
    changed(tx.execute("UPDATE workspaces SET branch=coalesce(?6,branch),name=coalesce(?1,name),status=coalesce(?2,status),is_unread=coalesce(?3,is_unread),is_pinned=coalesce(?4,is_pinned)
    WHERE id=?5 AND NOT EXISTS (SELECT 1 FROM workspaces WHERE project_id='dev-project' AND id!=?5 AND status!='archived' AND name=?1)",
    params![name,status,p["isUnread"].as_bool(),p["isPinned"].as_bool(),diff::WORKSPACE,next]))?;
    if let Some(target) = next.as_deref() {
        (owner.registration)(&tx, target, target)?;
        (owner.rename)(target)?;
    }
    finish(
        tx,
        owner,
        status.is_some() && row["status"] != p["status"],
        true,
        next.as_deref(),
    )
}

fn finish(
    tx: Transaction<'_>,
    owner: Owner<'_>,
    status: bool,
    update: bool,
    next: Option<&str>,
) -> Result<Reply> {
    let value = Reads::workspace(&tx)?;
    if !crate::supervisor::valid_workspace_response(
        if update {
            "workspace:update"
        } else {
            "workspace:restore"
        },
        Some(diff::WORKSPACE),
        &value,
    ) {
        return Err(Error::Conflict);
    }
    (owner.commit)(&tx)?;
    if let Some(target) = next {
        (owner.registration)(&tx, target, target)?;
    }
    tx.commit().map_err(|_| Error::Conflict)?;
    let mut events = vec![];
    if status {
        events.push(json!({"channel":"workspace:status","payload":{"workspaceId":diff::WORKSPACE,"status":value["status"]}}))
    }
    if update {
        events.push(json!({"channel":"workspace:updated","payload":{"workspace":value}}))
    }
    Ok(Reply { value, events })
}

// Match devShellWorkspace.branchSlug, including trimming before truncation.
// The only admitted managed worktree belongs to the feature namespace.
fn renamed(label: &str) -> Result<String> {
    use unicode_normalization::UnicodeNormalization;
    let ascii: String = label
        .nfkd()
        .filter(|c| !('\u{300}'..='\u{36f}').contains(c))
        .flat_map(char::to_lowercase)
        .collect();
    let mut slug = ascii
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    slug.truncate(63);
    if slug.is_empty() {
        return Err(Error::Invalid);
    }
    Ok(format!("feature/{slug}"))
}
