//! Read-only comparisons against the selected checkout. A path from the
//! renderer must still match a fresh, exact porcelain record.
use super::{git_command, process, supported_checkout, Library, Repo};
use crate::repo::{visible, MAX_DEPTH};
use serde::{Deserialize, Serialize};
use std::{
    sync::Arc,
    time::{Duration, Instant},
};

const LARGE: &str = "File too large to review (1 MiB limit).";
const STALE: &str = "This change is no longer available. Refresh changes.";

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Staged,
    Unstaged,
    Untracked,
    Conflict,
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Change {
    pub path: String,
    pub side: Side,
    pub status: char,
}

fn parse(output: &str) -> Result<Vec<Change>, String> {
    let mut changes = Vec::new();
    for record in output.split_terminator('\0') {
        let Some((&[x, y, b' '], path)) = record.as_bytes().split_at_checked(3) else {
            return Err("Invalid Git status record.".into());
        };
        let path = std::str::from_utf8(path).map_err(|_| "Invalid Git path.")?;
        let mut push = |side, code: u8| {
            if code != b' ' {
                changes.push(Change {
                    path: path.into(),
                    side,
                    status: code as char,
                });
            }
        };
        match (x, y) {
            (b'?', b'?') => push(Side::Untracked, x),
            (b'U', _) | (_, b'U') | (b'A', b'A') | (b'D', b'D') => push(Side::Conflict, b'U'),
            _ => {
                push(Side::Staged, x);
                push(Side::Unstaged, y);
            }
        }
        if changes.len() > 4096 {
            return Err("Git reported more than 4,096 changes.".into());
        }
    }
    Ok(changes)
}

struct Review {
    repo: Arc<Repo>,
    deadline: Instant,
}

impl Library {
    fn review(&self, id: &str, workspace: &str) -> Result<Review, String> {
        let repo = self.checkout(id, workspace)?;
        let deadline = Instant::now() + Duration::from_secs(4);
        // Linked checkout resolution already checks the common config,
        // including local filters which could execute during status.
        if self.active_workspace(id, workspace)?.worktree.is_none()
            && !supported_checkout(&repo, deadline)?
        {
            return Err("Git review unavailable for this checkout configuration. Check filters and worktree settings.".into());
        }
        Ok(Review { repo, deadline })
    }

    pub fn changes(&self, id: &str, workspace: &str) -> Result<Vec<Change>, String> {
        self.review(id, workspace)?.changes()
    }

    pub fn diff(&self, id: &str, workspace: &str, change: &Change) -> Result<String, String> {
        let review = self.review(id, workspace)?;
        let path = &change.path;
        if !path.split('/').all(visible)
            || path.split('/').count() > MAX_DEPTH
            || path.len() > libc::PATH_MAX as usize
        {
            return Err("Local cannot preview this protected or unsupported path.".into());
        }
        if !review.changes()?.contains(change) {
            return Err(STALE.into());
        }
        let patch = review.patch(change)?;
        review.repo.agent_root()?;
        Ok(patch)
    }
}

impl Review {
    fn run(&self, args: &[&str]) -> Result<String, String> {
        let mut cmd = git_command(&[
            "--no-optional-locks",
            "--git-dir=.git",
            "--work-tree=.",
            "-c",
            "diff.autoRefreshIndex=false",
            "-c",
            "core.untrackedCache=false",
            "-c",
            "core.bigFileThreshold=1m",
        ]);
        cmd.args(args);
        let result = process::run(self.repo.agent_root()?, cmd, self.deadline)?;
        self.repo.agent_root()?;
        Ok(result)
    }

    fn changes(&self) -> Result<Vec<Change>, String> {
        parse(&self.run(&[
            "status",
            "--porcelain=v1",
            "-z",
            "--no-renames",
            "--untracked-files=all",
            "--ignore-submodules=all",
        ])?)
    }

    fn check_blob(&self, revision: &str, path: &str) -> Result<(), String> {
        let size = self.run(&["cat-file", "-s", &format!("{revision}:{path}")])?;
        if size
            .parse::<usize>()
            .map_err(|_| "Invalid Git object size.")?
            > 1024 * 1024
        {
            return Err(LARGE.into());
        }
        Ok(())
    }

    fn patch(&self, change: &Change) -> Result<String, String> {
        let path = &change.path;
        let mut args = vec![
            "diff",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--ignore-submodules=all",
            "--raw",
            "-z",
            "--patch",
        ];
        match change.side {
            Side::Untracked => return addition(path, &self.repo.read(path)?),
            Side::Conflict => {
                return Err("Unresolved Git conflict. Separate comparisons are unavailable.".into())
            }
            Side::Staged => {
                args.push("--cached");
                if change.status != 'A' {
                    self.check_blob("HEAD", path)?;
                }
                if change.status != 'D' {
                    self.check_blob("", path)?;
                }
            }
            Side::Unstaged => {
                if change.status != 'A' {
                    self.check_blob("", path)?;
                }
                if change.status != 'D' {
                    self.repo.read(path)?;
                }
            }
        }
        // Literal pathspecs still recurse when a file becomes a directory
        // on either side. Exclude its subtree without interpreting the name.
        let file = format!(":(literal){path}");
        let descendants = format!(":(exclude,literal){path}/");
        args.extend(["--", &file, &descendants]);
        let output = self.run(&args)?;
        // With renames off, each raw record is metadata NUL path NUL.
        // Require one exact record from the same invocation as the patch.
        let (raw, patch) = output.split_once("\0\0").ok_or(STALE)?;
        let (_, compared) = raw.split_once('\0').ok_or(STALE)?;
        if compared != path || patch.is_empty() {
            return Err(STALE.into());
        }
        if patch.lines().any(|l| l.starts_with("Binary files ")) || patch.contains('\0') {
            return Err("Binary files cannot be previewed.".into());
        }
        Ok(patch.to_owned())
    }
}

// Use the explorer's bounded no-follow read. Git diff --no-index would
// reopen an untracked path and could traverse a replacement directory.
fn addition(path: &str, text: &str) -> Result<String, String> {
    if text.is_empty() {
        return Ok("New empty file".into());
    }
    let mut patch = format!(
        "--- /dev/null\n+++ b/{path}\n@@ -0,0 +1,{} @@\n",
        text.lines().count()
    );
    for line in text.split_inclusive('\n') {
        patch.push('+');
        patch.push_str(line);
        if patch.len() > 1024 * 1024 {
            return Err("Git output exceeded 1 MiB.".into());
        }
    }
    if !text.ends_with('\n') {
        patch.push_str("\n\\ No newline at end of file");
    }
    Ok(patch)
}
