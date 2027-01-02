//! Registration and point-in-time verification of linked checkouts.
mod review;
pub use review::Change;
mod materialize;
mod process;
use super::{Library, Project, Repo, Workspace, MISSING, WORKSPACE_LIMIT};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs::{self, DirBuilder, File, OpenOptions},
    io::Read,
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    process::Command,
    sync::Arc,
    time::{Duration, Instant},
};

const UNSAFE: &str = "Cannot safely create a worktree in this location.";
const INCOMPLETE: &str = "Git could not finish. The worktree reservation was saved. Refresh and inspect the checkout before continuing.";

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Worktree {
    branch: String,
    base: String,
    commit: String,
    identity: (u64, u64),
}

// Preserve access to profiles saved before mixed-case lock names were
// blocked. Such entries remain visible but cannot report ready.
fn saved_branch_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 200
        && !s.starts_with('-')
        && s != "HEAD"
        && !s.contains("..")
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/._-".contains(&b))
        && s.split('/').all(|c| {
            !c.is_empty() && !c.starts_with('.') && !c.ends_with('.') && !c.ends_with(".lock")
        })
}

fn lock_target(component: &str) -> Option<&str> {
    let (target, extension) = component.rsplit_once('.')?;
    extension.eq_ignore_ascii_case("lock").then_some(target)
}

fn branch_name(s: &str) -> bool {
    saved_branch_name(s) && !s.split('/').any(|part| lock_target(part).is_some())
}

fn oid(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn pin(path: &Path) -> Result<File, String> {
    let f = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_DIRECTORY)
        .open(path)
        .map_err(|_| UNSAFE)?;
    Ok(f)
}

fn directory(path: &Path) -> Result<(u64, u64), String> {
    let f = pin(path)?;
    let m = f.metadata().map_err(|_| UNSAFE)?;
    Ok((m.dev(), m.ino()))
}

fn marker(path: &Path, expected: &str) -> bool {
    let Ok(f) = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(path)
    else {
        return false;
    };
    let mut text = String::new();
    f.metadata().is_ok_and(|m| m.is_file() && m.nlink() == 1)
        && f.take(4097).read_to_string(&mut text).is_ok()
        && text.len() <= 4096
        && text.trim_end_matches('\n') == expected
}

impl Worktree {
    pub(super) fn valid(&self) -> bool {
        saved_branch_name(&self.branch) && saved_branch_name(&self.base) && oid(&self.commit)
    }

    fn ready(
        &self,
        source: &Path,
        path: &Path,
        id: &str,
        refs: &str,
        heads: &[BranchClaim],
        deadline: Instant,
    ) -> Option<bool> {
        // The expected checkout must be the sole registered claimant.
        let mut claims = heads
            .iter()
            .filter(|claim| branch_conflicts(&claim.branch, &self.branch));
        let Some(owner) = claims.next() else {
            return Some(false);
        };
        if owner.checkout.as_deref() != Some(path)
            || owner.branch != self.branch
            || claims.next().is_some()
        {
            return Some(false);
        }
        let reference = format!("refs/heads/{}", self.branch);
        // An empty symref field distinguishes a direct branch from an alias
        // resolving to the very same commit.
        if !branch_name(&self.branch)
            || !refs
                .lines()
                .any(|line| line.strip_prefix("commit: ") == Some(reference.as_str()))
            || !self.matches(source, path, id, &format!("ref: {reference}"))
        {
            return Some(false);
        }
        index_ready(&source.join(".git/worktrees").join(id), deadline)
    }

    fn matches(&self, source: &Path, path: &Path, id: &str, expected_head: &str) -> bool {
        let admin = source.join(".git/worktrees").join(id);
        directory(path).ok() == Some(self.identity)
            && marker(&path.join(".git"), &format!("gitdir: {}", admin.display()))
            && marker(&admin.join("gitdir"), &path.join(".git").to_string_lossy())
            && marker(&admin.join("commondir"), "../..")
            && marker(&admin.join("HEAD"), expected_head)
    }
}

// Git treats a missing index as empty. Require a real, private file, then
// let Git parse it. A reserved pathspec keeps stdout bounded regardless of
// the number of tracked files. Staged additions and deletions are valid.
fn index_ready(admin: &Path, deadline: Instant) -> Option<bool> {
    use rustix::fs::{statat, AtFlags, FileType};
    let Ok(dir) = pin(admin) else {
        return Some(false);
    };
    let identity = || {
        let stat = statat(&dir, "index", AtFlags::SYMLINK_NOFOLLOW).ok()?;
        (FileType::from_raw_mode(stat.st_mode) == FileType::RegularFile
            && stat.st_nlink == 1
            && stat.st_size > 0)
            .then_some((
                stat.st_dev,
                stat.st_ino,
                stat.st_size,
                stat.st_ctime,
                stat.st_ctime_nsec,
            ))
    };
    let Some(before) = identity() else {
        return Some(false);
    };
    let parsed = git(
        &dir,
        &["--git-dir=.", "ls-files", "--cached", "--", ".git"],
        deadline,
    );
    if Instant::now() >= deadline || identity() != Some(before) {
        return None;
    }
    Some(parsed.is_ok())
}

// No shell, inherited Git overrides, prompts, hooks or implicit network fetches.
fn git(root: &File, args: &[&str], deadline: Instant) -> Result<String, String> {
    #[cfg(test)]
    let operation = args.strip_prefix(&["--git-dir=."]).unwrap_or(args).first();
    #[cfg(test)]
    if matches!(
        (tests::STALL.get(), operation.copied()),
        ("first-only", Some("for-each-ref")) | ("first-index", Some("ls-files"))
    ) {
        tests::STALL.set("");
        let mut cmd = Command::new("/bin/sleep");
        cmd.arg("5");
        return process::run(root, cmd, deadline);
    }
    #[cfg(test)]
    if tests::STALL.with(|op| Some(&op.get()) == operation) {
        let mut cmd = Command::new("/bin/sleep");
        cmd.arg("5");
        return process::run(root, cmd, Instant::now() + Duration::from_millis(80));
    }
    process::run(root, git_command(args), deadline)
}

fn git_command(args: &[&str]) -> Command {
    let mut command = Command::new("/usr/bin/git");
    command
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ALLOW_PROTOCOL", "")
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "submodule.recurse=false",
            "-c",
            "gc.auto=0",
        ])
        .args(args);
    command
}

// A symbolic HEAD can outlive the branch it names. Check exact local refs
// (including packed refs) without treating a later commit as a different workspace.
fn local_refs<'a>(
    repo: &Repo,
    trees: impl Iterator<Item = &'a Worktree>,
    deadline: Instant,
) -> Result<String, String> {
    // Literal for-each-ref patterns also match descendants of a missing
    // branch. A single-character glob forces exact pathname matching. The
    // validated branch names contain no glob metacharacters.
    let patterns: Vec<_> = trees
        .map(|tree| format!("refs/head[s]/{}", tree.branch))
        .collect();
    if patterns.is_empty() {
        return Ok(String::new());
    }
    let mut args = vec![
        "--git-dir=.",
        "for-each-ref",
        "--format=%(objecttype):%(symref) %(refname)",
    ];
    args.extend(patterns.iter().map(String::as_str));
    git(repo.git_directory()?, &args, deadline)
}

// Equal names and parent/child refs share a namespace. On case-insensitive
// volumes even sibling refs must agree on the spelling of common directories.
fn branch_conflicts(existing: &str, requested: &str) -> bool {
    for (left, right) in existing.split('/').zip(requested.split('/')) {
        if left != right {
            // An existing ref or directory can occupy the lock path Git
            // needs for this component on a case-insensitive volume.
            return left.eq_ignore_ascii_case(right)
                || lock_target(left).is_some_and(|target| target.eq_ignore_ascii_case(right));
        }
    }
    true
}

struct BranchClaim {
    // A detached operation blocks the branch but cannot own a ready checkout.
    checkout: Option<PathBuf>,
    branch: String,
}

// for-each-ref omits unborn branches. Porcelain -z includes symbolic
// HEADs for both the main checkout and registered linked worktrees.
fn registered_heads(repo: &Repo, deadline: Instant) -> Result<Vec<BranchClaim>, String> {
    let listing = git(
        repo.git_directory()?,
        &["--git-dir=.", "worktree", "list", "--porcelain", "-z"],
        deadline,
    )?;
    let mut heads = Vec::new();
    let mut detached = false;
    for record in listing.split("\0\0") {
        let mut fields = record.split('\0');
        let Some(path) = fields
            .next()
            .and_then(|field| field.strip_prefix("worktree "))
        else {
            if record.is_empty() {
                continue;
            }
            return Err(UNSAFE.into());
        };
        for field in fields {
            detached |= field == "detached";
            if let Some(head) = field.strip_prefix("branch refs/heads/") {
                heads.push(BranchClaim {
                    checkout: Some(path.into()),
                    branch: head.to_owned(),
                });
            }
        }
    }
    if detached {
        heads.extend(
            repo.operation_branches(deadline)?
                .into_iter()
                .map(|branch| BranchClaim {
                    checkout: None,
                    branch,
                }),
        );
    }
    Ok(heads)
}

fn check_heads(repo: &Repo, branch: &str, deadline: Instant) -> Result<(), String> {
    if registered_heads(repo, deadline)?
        .iter()
        .any(|claim| branch_conflicts(&claim.branch, branch))
    {
        return Err("That name conflicts with a checked-out branch. Choose another name.".into());
    }
    Ok(())
}

// Ref names cannot contain LF. A single byte past the longer input
// distinguishes a longer component from an exact match or a slash boundary.
// Keep only this prefix even when a ref spans multiple reads.
fn check_local_branches(
    repo: &Repo,
    branch: &str,
    base: &str,
    deadline: Instant,
) -> Result<(), String> {
    // Preserve the entire lock suffix plus one byte to distinguish .LOCKED.
    let limit = (branch.len() + ".lock".len()).max(base.len()) + 1;
    let mut name = Vec::with_capacity(limit);
    let mut found_base = false;
    let command = git_command(&[
        "--git-dir=.",
        "for-each-ref",
        "--format=%(refname:strip=2)",
        "refs/heads",
    ]);
    process::stream(repo.git_directory()?, command, deadline, |chunk| {
        for part in chunk.split_inclusive(|&b| b == b'\n') {
            let bytes = part.strip_suffix(b"\n").unwrap_or(part);
            let take = bytes.len().min(limit - name.len());
            name.extend_from_slice(&bytes[..take]);
            if part.ends_with(b"\n") {
                if branch_conflicts(&String::from_utf8_lossy(&name), branch) {
                    return Err("Choose a new, unused branch name.");
                }
                found_base |= name == base.as_bytes();
                name.clear();
            }
        }
        Ok(())
    })?;
    if !name.is_empty() {
        return Err(UNSAFE.into());
    }
    if !found_base {
        return Err("Choose an existing local base branch with a commit.".into());
    }
    Ok(())
}

// Creation and refresh both require a conventional common Git directory.
// Reject includes and worktree-specific configuration before trusting the
// linked markers: either can change Git's effective root without changing HEAD.
fn supported_checkout(repo: &Repo, deadline: Instant) -> Result<bool, String> {
    let root = repo.path();
    let git_dir = root.join(".git");
    if git_dir.join("commondir").symlink_metadata().is_ok()
        || root.to_string_lossy().chars().any(char::is_control)
    {
        return Ok(false);
    }
    let config = git(
        repo.git_directory()?,
        &[
            "--git-dir=.",
            "config",
            "--local",
            "--no-includes",
            "--name-only",
            "--list",
        ],
        deadline,
    )?;
    if config.lines().any(|k| {
        k.starts_with("filter.")
            || k.starts_with("include")
            || matches!(
                k,
                "core.worktree"
                    | "extensions.worktreeconfig"
                    | "core.sparsecheckout"
                    | "extensions.relativeworktrees"
                    | "worktree.userelativepaths"
            )
    }) {
        return Ok(false);
    }
    let paths = git(
        repo.agent_root()?,
        &["rev-parse", "--show-toplevel", "--absolute-git-dir"],
        deadline,
    )?;
    Ok(paths == format!("{}\n{}", root.display(), git_dir.display()))
}

fn scratch_command(index: &Path, args: &[&str]) -> Command {
    // GIT_INDEX_FILE alone leaves sharedindex.* in the source Git directory.
    let mut cmd = git_command(&["-c", "core.splitIndex=false"]);
    cmd.args(args).env("GIT_INDEX_FILE", index);
    cmd
}

// Git 2.39 cannot check attributes directly against a tree. Load the
// resolved base into a private index, and ask Git to apply nested rules
// and overrides there without consulting dirty files or invoking drivers.
fn check_checkout_filters(repo: &Repo, commit: &str, deadline: Instant) -> Result<(), String> {
    use std::io::{Seek, Write};
    const FAILED: &str = "Cannot verify checkout filters for this base branch.";
    const FILTERED: &str = "This base uses checkout filters such as Git LFS. Choose a branch without filters or use a shared workspace.";
    const LIMIT: usize = 64 * 1024 * 1024;
    let scratch = tempfile::tempdir().map_err(|_| FAILED)?;
    let index = scratch.path().join("index");
    let command = |args: &[&str]| scratch_command(&index, args);
    let git_dir = repo.git_directory()?;
    process::run(
        git_dir,
        command(&["--git-dir=.", "read-tree", commit]),
        deadline,
    )?;
    // NUL-delimited paths need no UTF-8 conversion or shell quoting. A
    // temporary file keeps input bounded without a second pipe to drain.
    let mut paths = tempfile::tempfile_in(scratch.path()).map_err(|_| FAILED)?;
    let mut bytes = 0;
    let mut count = 0;
    process::stream(
        git_dir,
        command(&["--git-dir=.", "ls-files", "-z"]),
        deadline,
        |chunk| {
            bytes += chunk.len();
            if bytes > LIMIT {
                return Err(FAILED);
            }
            count += chunk.iter().filter(|&&b| b == 0).count();
            paths.write_all(chunk).map_err(|_| FAILED)
        },
    )?;
    paths.rewind().map_err(|_| FAILED)?;
    // check-attr -z returns path, attribute, value triples. Retain only
    // the value and fail closed on missing, truncated or excessive output.
    let mut fields = 0;
    let mut value = Vec::new();
    let mut terminated = true;
    process::stream_with_input(
        git_dir,
        command(&[
            "--git-dir=.",
            "check-attr",
            "--cached",
            "-z",
            "--stdin",
            "filter",
        ]),
        paths.into(),
        deadline,
        |chunk| {
            for part in chunk.split_inclusive(|&b| b == 0) {
                terminated = part.ends_with(&[0]);
                if fields % 3 == 2 {
                    value.extend_from_slice(part);
                    if value.len() > 12
                        || (terminated
                            && !matches!(value.as_slice(), b"unspecified\0" | b"unset\0"))
                    {
                        return Err(FILTERED);
                    }
                }
                if terminated {
                    fields += 1;
                    value.clear();
                    if fields > count * 3 {
                        return Err(FAILED);
                    }
                }
            }
            Ok(())
        },
    )?;
    if !terminated || fields != count * 3 {
        return Err(FAILED.into());
    }
    Ok(())
}

fn preflight(repo: &Repo, branch: &str, base: &str, deadline: Instant) -> Result<String, String> {
    let root = repo.path();
    let pinned = repo.agent_root()?;
    let query = |args: &[&str]| git(pinned, args, deadline);
    if !branch_name(branch) || !branch_name(base) {
        return Err("Use a local branch name with letters, digits, /, _, - or dots.".into());
    }
    if !supported_checkout(repo, deadline)? {
        return Err(UNSAFE.into());
    }
    let git_dir = root.join(".git");
    for name in [
        "worktrees",
        "refs/heads",
        "logs",
        "logs/refs",
        "logs/refs/heads",
    ] {
        let p = git_dir.join(name);
        if p.symlink_metadata().is_ok() {
            directory(&p)?;
        }
    }
    for prefix in ["refs/heads", "logs/refs/heads"] {
        let mut p = git_dir.join(prefix);
        for part in branch.split('/') {
            p.push(part);
            if p.symlink_metadata().is_ok() {
                // Even an empty directory or an old reflog can preserve a
                // different spelling on a case-insensitive volume.
                if !fs::read_dir(p.parent().ok_or(UNSAFE)?)
                    .map_err(|_| UNSAFE)?
                    .flatten()
                    .any(|entry| entry.file_name() == part)
                {
                    return Err("Use the existing branch prefix spelling.".into());
                }
                directory(&p).map_err(|_| "Choose a new, unused branch name.")?;
            }
        }
    }
    check_heads(repo, branch, deadline)?;
    check_local_branches(repo, branch, base, deadline)?;
    let commit = query(&[
        "rev-parse",
        "--verify",
        &format!("refs/heads/{base}^{{commit}}"),
    ])?;
    if !oid(&commit) {
        return Err(UNSAFE.into());
    }
    check_checkout_filters(repo, &commit, deadline)?;
    Ok(commit)
}

// Borrow time from later indexes instead of repeatedly giving every Git
// process a slice too short to start. Resume at the first deferred index.
// The cursor carries no readiness information between snapshots.
fn visit_indexes(
    count: usize,
    cursor: &mut usize,
    deadline: Instant,
    now: impl Fn() -> Instant,
    mut visit: impl FnMut(usize, Instant),
) {
    let minimum = Duration::from_millis(250);
    for remaining in (1..=count).rev() {
        let start = now();
        let left = deadline.saturating_duration_since(start);
        if left.is_zero() || (remaining < count && left < minimum) {
            break;
        }
        let index = *cursor % count;
        let slice = (left / remaining as u32).max(minimum).min(left);
        visit(index, start + slice);
        *cursor = (index + 1) % count;
    }
}

impl Library {
    fn worktree_root(&self) -> Result<PathBuf, String> {
        let parent = self.file.parent().ok_or(UNSAFE)?;
        directory(parent)?;
        Ok(parent.join("worktrees"))
    }

    // Sidebar readiness is a snapshot, never authorization for a later operation.
    pub(super) fn resolve_checkout(
        &self,
        id: &str,
        workspace: &Workspace,
    ) -> Result<Arc<Repo>, String> {
        let source = self.active(id)?;
        let Some(tree) = &workspace.worktree else {
            return Ok(Arc::clone(source));
        };
        let check = || -> Result<Repo, String> {
            let path = self.worktree_root()?.join(&workspace.id);
            let deadline = Instant::now() + Duration::from_secs(3);
            if !supported_checkout(source, deadline)? {
                return Err(UNSAFE.into());
            }
            let heads = registered_heads(source, deadline)?;
            let refs = local_refs(source, std::iter::once(tree), deadline)?;
            if tree.ready(source.path(), &path, &workspace.id, &refs, &heads, deadline)
                != Some(true)
            {
                return Err(UNSAFE.into());
            }
            Repo::linked(source, path, tree.identity, &tree.branch)
        };
        check().map(Arc::new).map_err(|_| "Cannot verify this worktree. Check its location, branch and Git registration, then refresh.".into())
    }

    pub(super) fn workspace_state(
        &self,
        project: &Project,
        repo: Option<&Repo>,
        deadline: Instant,
        cursor: &mut usize,
    ) -> Vec<Value> {
        let mut values: Vec<_> = project.workspaces.iter().map(|w| json!(w)).collect();
        let mut trees = Vec::new();
        for (i, w) in project.workspaces.iter().enumerate() {
            let Some(t) = &w.worktree else { continue };
            let path = self.worktree_root().ok().map(|p| p.join(&w.id));
            let mut tree = json!({"path":path,"branch":t.branch,"base":t.base,"ready":null});
            let export = project
                .path
                .join(".git/worktrees")
                .join(&w.id)
                .join("harness-export");
            if repo.is_none() {
                // Derive a recovery hint from saved data only. Do not probe
                // a missing or replaced repository.
                tree["expectedExportPath"] = json!(export);
            } else if directory(&export).is_ok() {
                tree["exportPath"] = json!(export);
            }
            values[i]["worktree"] = tree;
            trees.push((i, t, path));
        }
        let Some(repo) = repo.filter(|_| !trees.is_empty() && Instant::now() < deadline) else {
            return values;
        };
        match supported_checkout(repo, deadline) {
            Err(_) => return values,
            Ok(false) => {
                for (i, _, _) in trees {
                    values[i]["worktree"]["ready"] = json!(false);
                }
                return values;
            }
            Ok(true) => {}
        }
        let Ok(heads) = registered_heads(repo, deadline) else {
            return values;
        };
        let refs = local_refs(repo, trees.iter().map(|(_, t, _)| *t), deadline).ok();
        visit_indexes(trees.len(), cursor, deadline, Instant::now, |index, end| {
            let (i, tree, path) = &trees[index];
            let Some(path) = path else { return };
            // A missing object can abort the batch. Retry just this branch
            // within the same index budget.
            let single;
            let listing = match &refs {
                Some(all) => all,
                None => {
                    let Ok(one) = local_refs(repo, std::iter::once(*tree), end) else {
                        return;
                    };
                    single = one;
                    &single
                }
            };
            let ready = tree.ready(
                &project.path,
                path,
                &project.workspaces[*i].id,
                listing,
                &heads,
                end,
            );
            values[*i]["worktree"]["ready"] = json!(ready);
        });
        values
    }

    pub fn create_worktree(
        &mut self,
        id: &str,
        name: &str,
        branch: &str,
        base: &str,
    ) -> Result<(), String> {
        let repo = self.active(id)?;
        repo.agent_root()?;
        let source = repo.path().to_owned();
        let mut next = self.saved.clone();
        let project = next
            .projects
            .iter_mut()
            .find(|p| p.id == id)
            .ok_or(MISSING)?;
        if project.workspaces.len() >= WORKSPACE_LIMIT {
            return Err("This repository already has 32 workspaces.".into());
        }
        let mut ws = Workspace::new(project.checked_name(name, None)?);
        if project
            .workspaces
            .iter()
            .filter_map(|w| w.worktree.as_ref())
            .any(|t| branch_conflicts(&t.branch, branch))
        {
            return Err("That name conflicts with a reserved workspace branch.".into());
        }
        let deadline = Instant::now() + Duration::from_secs(30);
        let commit = preflight(repo, branch, base, deadline)?;
        let root = self.worktree_root()?;
        if root.starts_with(&source) || source.starts_with(&root) {
            return Err(UNSAFE.into());
        }
        if !root.try_exists().map_err(|_| UNSAFE)? {
            DirBuilder::new()
                .mode(0o700)
                .create(&root)
                .map_err(|_| UNSAFE)?;
        }
        if directory(&root)?.0 != repo.identity().0 {
            return Err("Independent worktrees require the repository and Harness profile on the same volume.".into());
        }
        let path = root.join(&ws.id);
        let target = path.to_str().ok_or(UNSAFE)?;
        if target.chars().any(char::is_control)
            || source
                .join(".git/worktrees")
                .join(&ws.id)
                .try_exists()
                .map_err(|_| UNSAFE)?
        {
            return Err(UNSAFE.into());
        }
        DirBuilder::new()
            .mode(0o700)
            .create(&path)
            .map_err(|_| UNSAFE)?;
        let checkout = pin(&path)?;
        let metadata = checkout.metadata().map_err(|_| UNSAFE)?;
        let identity = (metadata.dev(), metadata.ino());
        let tree = Worktree {
            branch: branch.into(),
            base: base.into(),
            commit: commit.clone(),
            identity,
        };
        ws.worktree = Some(tree.clone());
        let key = ws.id.clone();
        project.workspaces.push(ws);
        // Commit the reservation before any Git mutation. No second save is
        // required: the reciprocal links and final symbolic HEAD prove completion.
        if let Err(e) = self.save(next) {
            if directory(&path).ok() == Some(identity) {
                let _ = fs::remove_dir(&path);
            }
            return Err(e);
        }
        let repo = self.active(id)?;
        if directory(&path)? != identity {
            return Err(INCOMPLETE.into());
        }
        #[cfg(test)]
        tests::replace_destination(&path, false);
        let admin = tree
            .materialize(repo, &checkout, &path, &key, deadline)
            .map_err(|_| INCOMPLETE)?;
        repo.agent_root()?;
        if !tree.matches(&source, &path, &key, &commit) {
            return Err(INCOMPLETE.into());
        }
        // No switch or reset: the pinned index and files already represent
        // this commit. Create without force and attach only the new HEAD.
        check_heads(repo, branch, deadline).map_err(|_| INCOMPLETE)?;
        git(
            repo.git_directory()?,
            &["--git-dir=.", "branch", "--no-track", branch, &commit],
            deadline,
        )
        .map_err(|_| INCOMPLETE)?;
        git(
            &admin,
            &[
                "--git-dir=.",
                "symbolic-ref",
                "HEAD",
                &format!("refs/heads/{branch}"),
            ],
            deadline,
        )
        .map_err(|_| INCOMPLETE)?;
        if !supported_checkout(repo, deadline).map_err(|_| INCOMPLETE)?
            || tree.ready(
                &source,
                &path,
                &key,
                &local_refs(repo, std::iter::once(&tree), deadline).map_err(|_| INCOMPLETE)?,
                &registered_heads(repo, deadline).map_err(|_| INCOMPLETE)?,
                deadline,
            ) != Some(true)
        {
            return Err(INCOMPLETE.into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    thread_local! {
        pub(super) static STALL: std::cell::Cell<&'static str> = const { std::cell::Cell::new("") };
    }

    fn git(root: &Path, args: &[&str]) -> Result<String, String> {
        super::git(&pin(root)?, args, Instant::now() + Duration::from_secs(5))
    }

    fn setup() -> (tempfile::TempDir, Library, PathBuf, String) {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().canonicalize().unwrap();
        let source = dir.join("dirty source");
        fs::create_dir(&source).unwrap();
        git(&source, &["init", "-b", "main"]).unwrap();
        fs::write(source.join("note"), "original").unwrap();
        git(&source, &["add", "note"]).unwrap();
        git(
            &source,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "commit",
                "-m",
                "seed",
            ],
        )
        .unwrap();
        git(&source, &["branch", "existing"]).unwrap();
        fs::write(source.join("note"), "dirty").unwrap();
        fs::write(source.join("extra"), "untracked").unwrap();
        let mut lib = Library::load(dir.join("projects.json")).unwrap();
        let id = lib.add(&source).unwrap();
        lib.create_workspace(&id, "Shared").unwrap();
        (temp, lib, source, id)
    }

    thread_local! {
        static SWAP: std::cell::Cell<Option<(bool, bool)>> = const { std::cell::Cell::new(None) };
    }

    pub(super) fn replace_destination(path: &Path, after_registration: bool) {
        if let Some((parent, late)) = SWAP.get() {
            if late != after_registration {
                return;
            }
            SWAP.set(None);
            let old = if parent { path.parent().unwrap() } else { path };
            fs::rename(old, old.with_file_name("original")).unwrap();
            fs::create_dir_all(path).unwrap();
        }
    }

    thread_local! {
        static REPLACE_GIT: std::cell::Cell<Option<bool>> = const { std::cell::Cell::new(None) };
    }

    pub(super) fn replace_source_git(root: &Path) {
        if let Some(replace) = REPLACE_GIT.take() {
            fs::rename(root.join(".git"), root.join("original.git")).unwrap();
            if replace {
                symlink(root.parent().unwrap().join(".git"), root.join(".git")).unwrap();
            }
        }
    }

    thread_local! {
        static SWAP_MARKER: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    }

    pub(super) fn swap_marker(path: &Path, source: &Path) {
        if SWAP_MARKER.take() {
            fs::write(
                path.join(".git"),
                format!("gitdir: {}/.git\n", source.display()),
            )
            .unwrap();
        }
    }

    #[test]
    fn review_keeps_source_and_two_worktree_indexes_independent() {
        let (_temp, mut lib, source, id) = setup();
        let original = fs::read(source.join(".git/index")).unwrap();
        let mut fixtures = Vec::new();
        for branch in ["alpha", "beta"] {
            lib.create_worktree(&id, branch, branch, "main").unwrap();
            let ws = lib.saved.projects[0].workspaces.last().unwrap().id.clone();
            lib.select_workspace(&id, &ws).unwrap();
            let path = lib.worktree_root().unwrap().join(&ws);
            assert!(lib.changes(&id, &ws).unwrap().is_empty());
            fs::write(path.join("note"), format!("index-{branch}")).unwrap();
            git(&path, &["add", "note"]).unwrap();
            fs::write(path.join("note"), format!("disk-{branch}")).unwrap();
            fs::write(path.join("-new [1]"), branch).unwrap();
            let index = source.join(".git/worktrees").join(&ws).join("index");
            let before = fs::read(&index).unwrap();
            fixtures.push((branch, ws, path, index, before));
        }
        for (branch, ws, path, index, before) in &fixtures {
            lib.select_workspace(&id, ws).unwrap();
            let changes = lib.changes(&id, ws).unwrap();
            assert_eq!(changes.len(), 3);
            for (change, expected) in changes.iter().zip([
                format!("+index-{branch}"),
                format!("+disk-{branch}"),
                format!("+{branch}"),
            ]) {
                let patch = lib.diff(&id, ws, change).unwrap();
                assert!(patch.contains(&expected), "{patch}");
            }
            assert_eq!(&fs::read(index).unwrap(), before);
            assert_eq!(
                fs::read_to_string(path.join("note")).unwrap(),
                format!("disk-{branch}")
            );
        }
        assert!(lib.changes(&id, &fixtures[0].1).is_err());
        assert_eq!(fs::read(source.join(".git/index")).unwrap(), original);
        assert_eq!(fs::read_to_string(source.join("note")).unwrap(), "dirty");
    }

    #[test]
    fn review_compares_only_the_selected_file_across_directory_replacements() {
        let (_temp, lib, source, id) = setup();
        let ws = &lib.saved.projects[0].active_workspace;
        let config = source.join("config");
        let reverse = source.join("reverse[1]");
        fs::write(&config, "original config\n").unwrap();
        fs::create_dir(&reverse).unwrap();
        fs::write(reverse.join(".env"), "private before\n").unwrap();
        git(&source, &["add", "config", "reverse[1]"]).unwrap();
        git(
            &source,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "commit",
                "-m",
                "seed transitions",
            ],
        )
        .unwrap();

        fs::remove_file(&config).unwrap();
        fs::create_dir(&config).unwrap();
        fs::write(config.join(".env"), "private after\n").unwrap();
        fs::remove_file(reverse.join(".env")).unwrap();
        fs::remove_dir(&reverse).unwrap();
        fs::write(&reverse, "new reverse\n").unwrap();

        let compare = |path: &str, status: char, expected: &str| {
            let changes = lib.changes(&id, ws).unwrap();
            let change = changes
                .iter()
                .find(|c| c.path == path && c.status == status)
                .unwrap();
            let patch = lib.diff(&id, ws, change).unwrap();
            assert!(patch.contains(expected));
            assert!(!patch.contains("private") && !patch.contains(".env"));
            assert_eq!(patch.matches("diff --git ").count(), 1);
        };
        compare("config", 'D', "-original config");
        git(&source, &["add", "-A"]).unwrap();
        let index = fs::read(source.join(".git/index")).unwrap();
        compare("config", 'D', "-original config");
        compare("reverse[1]", 'A', "+new reverse");
        fs::write(&reverse, "working reverse\n").unwrap();
        compare("reverse[1]", 'M', "+working reverse");
        compare("reverse[1]", 'A', "+new reverse");
        fs::remove_file(&reverse).unwrap();
        fs::create_dir(&reverse).unwrap();
        fs::write(reverse.join(".env"), "private working\n").unwrap();
        compare("reverse[1]", 'D', "-new reverse");
        compare("reverse[1]", 'A', "+new reverse");
        assert_eq!(fs::read(source.join(".git/index")).unwrap(), index);
    }

    #[test]
    fn review_bounds_files_rejects_stale_paths_and_disables_external_commands() {
        let (_temp, lib, source, id) = setup();
        let ws = &lib.saved.projects[0].active_workspace;
        git(&source, &["config", "diff.external", "touch executed"]).unwrap();
        fs::remove_file(source.join("note")).unwrap();
        fs::write(source.join("big"), vec![b'x'; 1024 * 1024 + 1]).unwrap();
        fs::write(source.join("binary"), b"a\0b").unwrap();
        fs::write(source.join(".env"), "private").unwrap();
        symlink(".env", source.join("link")).unwrap();
        git(&source, &["add", "binary"]).unwrap();
        let changes = lib.changes(&id, ws).unwrap();
        let diff = |path: &str| lib.diff(&id, ws, changes.iter().find(|c| c.path == path).unwrap());
        assert!(diff("note").unwrap().contains("-original"));
        assert!(diff("big").unwrap_err().contains("1 MiB"));
        assert!(diff("binary").unwrap_err().contains("Binary"));
        assert!(diff(".env").is_err());
        assert!(diff("link").is_err());
        fs::remove_file(source.join("extra")).unwrap();
        assert!(diff("extra").is_err());
        git(&source, &["config", "filter.test.clean", "touch executed"]).unwrap();
        assert!(lib.changes(&id, ws).is_err());
        assert!(!source.join("executed").exists());
    }

    #[test]
    fn redirected_marker_never_changes_the_source_index() {
        let (_tmp, mut lib, root, id) = setup();
        git(&root, &["add", "note"]).unwrap();
        let before = fs::read(root.join(".git/index")).unwrap();
        SWAP_MARKER.set(true);
        assert!(lib
            .create_worktree(&id, "Isolated", "isolated", "main")
            .is_err());
        assert!(!SWAP_MARKER.get());
        assert_eq!(fs::read(root.join(".git/index")).unwrap(), before);
        assert_eq!(git(&root, &["show", ":note"]).unwrap(), "dirty");
        assert!(!root.join(".git/refs/heads/isolated").exists());
    }

    #[test]
    fn unborn_main_and_linked_heads_block_reservation() {
        assert_unborn_protected("pending", "pending");
    }

    #[test]
    fn unborn_head_blocks_child_branch() {
        assert_unborn_protected("pending", "pending/task");
    }

    #[test]
    fn unborn_head_blocks_parent_branch() {
        assert_unborn_protected("pending/task", "pending");
    }

    #[test]
    fn unborn_head_protects_prefix_spelling() {
        assert_unborn_protected("Pending/one", "pending/two");
    }

    fn assert_unborn_protected(unborn: &str, requested: &str) {
        for linked in [false, true] {
            let (_tmp, mut lib, root, id) = setup();
            let target = if linked {
                let target = root.with_file_name("linked");
                git(
                    &root,
                    &[
                        "worktree",
                        "add",
                        "--detach",
                        target.to_str().unwrap(),
                        "main",
                    ],
                )
                .unwrap();
                target
            } else {
                root.clone()
            };
            fs::write(target.join("note"), "original").unwrap();
            git(&target, &["switch", "--orphan", unborn]).unwrap();
            fs::write(target.join("draft"), "draft").unwrap();
            git(&target, &["add", "draft"]).unwrap();
            let index = if linked {
                root.join(".git/worktrees/linked/index")
            } else {
                root.join(".git/index")
            };
            let staged = fs::read(&index).unwrap();
            let before = fs::read(&lib.file).unwrap();
            let result = lib.create_worktree(&id, "Pending", requested, "existing");
            assert!(git(&target, &["rev-parse", "--verify", "HEAD"]).is_err());
            assert_eq!(
                git(&target, &["symbolic-ref", "HEAD"]).unwrap(),
                format!("refs/heads/{unborn}")
            );
            assert_eq!(fs::read(&index).unwrap(), staged);
            assert_eq!(fs::read(target.join("draft")).unwrap(), b"draft");
            assert!(result.is_err());
            assert_eq!(fs::read(&lib.file).unwrap(), before);
            assert!(!lib.worktree_root().unwrap().exists());
            git(
                &target,
                &[
                    "-c",
                    "user.name=Test",
                    "-c",
                    "user.email=test@example.invalid",
                    "commit",
                    "-m",
                    "first",
                ],
            )
            .expect("unborn checkout must still accept its first commit");
            assert_eq!(git(&target, &["show", "HEAD:draft"]).unwrap(), "draft");
        }
    }

    #[test]
    fn registration_never_discovers_an_ancestor_or_replacement() {
        for replace in [false, true] {
            let (_tmp, mut lib, root, id) = setup();
            let parent = root.parent().unwrap();
            git(parent, &["init", "-b", "outer"]).unwrap();
            // The ancestor must have the requested commit for an erroneous
            // worktree add to succeed after the nested .git disappears.
            fs::write(
                parent.join(".git/objects/info/alternates"),
                format!("{}/original.git/objects\n", root.display()),
            )
            .unwrap();
            REPLACE_GIT.set(Some(replace));
            assert_eq!(
                lib.create_worktree(&id, "Nested", "nested", "main")
                    .unwrap_err(),
                INCOMPLETE
            );
            assert!(REPLACE_GIT.get().is_none());
            assert!(!parent.join(".git/worktrees").exists());
            assert!(!parent.join(".git/refs/heads/nested").exists());
            assert_eq!(fs::read_to_string(root.join("note")).unwrap(), "dirty");
        }
    }

    #[test]
    fn preflight_and_readiness_handle_long_packed_refs_over_one_mib() {
        use std::io::Write;
        let (_tmp, mut lib, root, id) = setup();
        let oid = git(&root, &["rev-parse", "HEAD"]).unwrap();
        let mut packed =
            std::io::BufWriter::new(File::create(root.join(".git/packed-refs")).unwrap());
        let mut short_bytes = 0;
        for i in 0..40000 {
            let name = format!("bulk/long-branch-name-for-preflight/{i:05}");
            short_bytes += name.len() + 1;
            writeln!(packed, "{oid} refs/heads/{name}").unwrap();
        }
        assert!(short_bytes > 1024 * 1024);
        writeln!(packed, "{oid} refs/heads/zLast/existing").unwrap();
        drop(packed);
        lib.create_worktree(&id, "Review", "review", "main")
            .unwrap();
        for conflict in [
            "zLast",
            "zLast/existing",
            "zLast/existing/child",
            "zlast/new",
        ] {
            assert_eq!(
                lib.create_worktree(&id, "Conflict", conflict, "main")
                    .unwrap_err(),
                "Choose a new, unused branch name."
            );
        }
        assert!(lib
            .create_worktree(&id, "Missing", "unused", "zlast/existing")
            .is_err());
        lib.create_worktree(&id, "Sibling", "zLast/new", "zLast/existing")
            .unwrap();
        let mut restored = Library::load(lib.file.clone()).unwrap();
        assert_eq!(
            restored.state()["projects"][0]["workspaces"][2]["worktree"]["ready"],
            true
        );
        let mut missing = restored.saved.projects[0].workspaces[2]
            .worktree
            .clone()
            .unwrap();
        missing.branch = "bulk".into();
        let refs = local_refs(
            restored.active(&id).unwrap(),
            std::iter::once(&missing),
            Instant::now() + Duration::from_secs(3),
        )
        .unwrap();
        assert!(refs.is_empty());
    }

    #[test]
    fn replacement_never_receives_checkout_files() {
        for scenario in [(false, false), (true, false), (false, true), (true, true)] {
            let (_tmp, mut lib, _source, id) = setup();
            SWAP.set(Some(scenario));
            assert!(lib.create_worktree(&id, "One", "topic", "main").is_err());
            assert!(SWAP.get().is_none());
            let state = lib.state();
            let tree = &state["projects"][0]["workspaces"][2]["worktree"];
            assert_eq!(tree["ready"], false);
            assert_eq!(
                fs::read_dir(tree["path"].as_str().unwrap())
                    .unwrap()
                    .count(),
                0
            );
        }
    }

    #[test]
    fn recovery_isolates_missing_branch_objects() {
        let (_tmp, mut lib, root, id) = setup();
        lib.create_worktree(&id, "Broken", "broken", "main")
            .unwrap();
        lib.create_worktree(&id, "Healthy", "healthy", "main")
            .unwrap();
        let branch = root.join(".git/refs/heads/broken");
        let original = fs::read(&branch).unwrap();
        fs::write(&branch, format!("{}\n", "1".repeat(40))).unwrap();
        let state = lib.state();
        let ws = &state["projects"][0]["workspaces"];
        assert_ne!(ws[2]["worktree"]["ready"], true);
        assert_eq!(ws[3]["worktree"]["ready"], true);
        fs::write(branch, original).unwrap();
        assert_eq!(
            lib.state()["projects"][0]["workspaces"][2]["worktree"]["ready"],
            true
        );
    }

    #[test]
    fn recovery_reports_interrupted_export_after_restart() {
        for timeout in [false, true] {
            let (_tmp, mut lib, root, id) = setup();
            if timeout {
                STALL.set("checkout-index");
            } else {
                SWAP.set(Some((false, true)));
            }
            assert!(lib.create_worktree(&id, "One", "topic", "main").is_err());
            STALL.set("");
            let key = &lib.saved.projects[0].workspaces[2].id;
            let export = root.join(".git/worktrees").join(key).join("harness-export");
            assert!(export.is_dir());
            if !timeout {
                assert_eq!(fs::read_to_string(export.join("note")).unwrap(), "original");
            }
            let mut restored = Library::load(lib.file).unwrap();
            let state = restored.state();
            let tree = &state["projects"][0]["workspaces"][2]["worktree"];
            assert_eq!(tree["exportPath"], export.to_str().unwrap());
            assert_eq!(tree["ready"], false);
            fs::write(root.join(".git/HEAD"), "invalid").unwrap();
            let state = restored.state();
            assert_eq!(state["projects"][0]["available"], false);
            let tree = &state["projects"][0]["workspaces"][2]["worktree"];
            assert_eq!(tree["expectedExportPath"], export.to_str().unwrap());
            assert!(tree["exportPath"].is_null());
            assert!(tree["ready"].is_null());
            assert!(export.is_dir());
        }
    }

    #[test]
    fn scaled_refresh_reaches_every_index_with_slow_queries_and_stalls() {
        use super::super::PROJECT_LIMIT;
        use std::cell::Cell;
        let (_tmp, mut lib, _, _) = setup();
        let mut project = lib.saved.projects[0].clone();
        project.workspaces.truncate(1);
        for j in 1..WORKSPACE_LIMIT {
            let mut w = Workspace::new(format!("topic-{j}"));
            w.worktree = Some(Worktree {
                branch: w.name.clone(),
                base: "main".into(),
                commit: "1".repeat(40),
                identity: (0, 0),
            });
            project.workspaces.push(w);
        }
        lib.saved.projects = (0..PROJECT_LIMIT)
            .map(|i| {
                let mut p = project.clone();
                p.id = i.to_string();
                p
            })
            .collect();
        lib.saved.selected = Some((PROJECT_LIMIT - 1).to_string());
        // Simulate 100ms per shared query and 120ms per index (the old
        // 43ms split never completed one), plus a stall on every first visit.
        let now = Cell::new(Instant::now());
        let mut seen = std::collections::HashSet::new();
        let mut stalled = std::collections::HashSet::new();
        for _ in 0..5 * (PROJECT_LIMIT - 1) {
            let end = now.get() + Duration::from_secs(3);
            let costs = lib.refresh_costs();
            let mut remaining: u32 = costs.iter().sum();
            for (i, cost) in costs.into_iter().enumerate().filter(|(_, c)| *c > 0) {
                let deadline = now.get() + (end - now.get()) * cost / remaining;
                remaining -= cost;
                now.set(now.get() + Duration::from_millis(400));
                visit_indexes(
                    WORKSPACE_LIMIT - 1,
                    &mut lib.index_cursors[i],
                    deadline,
                    || now.get(),
                    |j, until| {
                        assert!(until <= deadline);
                        if stalled.insert(i) {
                            now.set(until);
                        } else {
                            now.set(now.get() + Duration::from_millis(120));
                            assert!(now.get() < until);
                            seen.insert((i, j));
                        }
                    },
                );
            }
            assert!(now.get() <= end);
        }
        assert_eq!(stalled.len(), PROJECT_LIMIT);
        assert_eq!(seen.len(), PROJECT_LIMIT * (WORKSPACE_LIMIT - 1));
    }

    #[test]
    fn scaled_real_git_refresh_times_out_and_drops_previous_results() {
        use super::super::{new_id, PROJECT_LIMIT};
        let (_tmp, mut lib, seed, _) = setup();
        let oid = git(&seed, &["rev-parse", "HEAD"]).unwrap();
        let oid = oid.trim();
        let root = lib.worktree_root().unwrap();
        fs::create_dir(&root).unwrap();
        let mut saved = lib.saved.clone();
        saved.projects.clear();
        // Share the seed objects and construct linked metadata directly to
        // exercise real Git reads without running 992 checkout operations.
        for i in 0..PROJECT_LIMIT {
            let source = seed.with_file_name(format!("repo-{i}"));
            fs::create_dir(&source).unwrap();
            git(&source, &["init", "-b", "main"]).unwrap();
            let common = source.join(".git");
            fs::write(
                common.join("objects/info/alternates"),
                format!("{}/.git/objects\n", seed.display()),
            )
            .unwrap();
            let mut project = Project::new(new_id(), source.clone(), directory(&source).unwrap());
            for j in 1..WORKSPACE_LIMIT {
                let branch = format!("topic-{j}");
                fs::write(common.join("refs/heads").join(&branch), format!("{oid}\n")).unwrap();
                let mut w = Workspace::new(branch.clone());
                let path = root.join(&w.id);
                let admin = common.join("worktrees").join(&w.id);
                fs::create_dir(&path).unwrap();
                fs::create_dir_all(&admin).unwrap();
                fs::write(path.join(".git"), format!("gitdir: {}\n", admin.display())).unwrap();
                fs::write(admin.join("gitdir"), format!("{}/.git\n", path.display())).unwrap();
                fs::write(admin.join("commondir"), "../..\n").unwrap();
                fs::write(admin.join("HEAD"), format!("ref: refs/heads/{branch}\n")).unwrap();
                fs::copy(seed.join(".git/index"), admin.join("index")).unwrap();
                w.worktree = Some(Worktree {
                    branch,
                    base: "main".into(),
                    commit: oid.into(),
                    identity: directory(&path).unwrap(),
                });
                project.workspaces.push(w);
            }
            saved.projects.push(project);
        }
        saved.selected = Some(saved.projects[PROJECT_LIMIT - 1].id.clone());
        lib.save(saved).unwrap();
        let mut lib = Library::load(lib.file).unwrap();
        // Verify real snapshots at the supported limit. Process startup
        // latency is host-dependent, so coverage of every slot is tested
        // separately with a controlled clock.
        STALL.set("first-index");
        let start = Instant::now();
        let state = lib.state();
        assert!(start.elapsed() < Duration::from_secs(4));
        assert_eq!(STALL.take(), "");
        let projects = &state["projects"];
        assert!(projects[0]["workspaces"][1]["worktree"]["ready"].is_null());
        let any_ready = |project: &Value| {
            project["workspaces"]
                .as_array()
                .unwrap()
                .iter()
                .any(|w| w["worktree"]["ready"] == true)
        };
        assert!(any_ready(&projects[0]));
        assert!(any_ready(&projects[PROJECT_LIMIT - 1]));
        let start = Instant::now();
        let state = lib.state();
        assert!(start.elapsed() < Duration::from_secs(4));
        let projects = &state["projects"];
        assert!(projects[0]["workspaces"]
            .as_array()
            .unwrap()
            .iter()
            .all(|w| w["worktree"]["ready"].is_null()));
        assert!(any_ready(&projects[1]));
        assert!(any_ready(&projects[PROJECT_LIMIT - 1]));
    }

    #[test]
    fn slow_first_index_does_not_starve_second_in_same_project() {
        let (_tmp, mut lib, _, id) = setup();
        lib.create_worktree(&id, "First", "first", "main").unwrap();
        lib.create_worktree(&id, "Second", "second", "main")
            .unwrap();
        let mut restored = Library::load(lib.file.clone()).unwrap();
        let initial = restored.state();
        let workspaces = &initial["projects"][0]["workspaces"];
        assert_eq!(workspaces[2]["worktree"]["ready"], true);
        assert_eq!(workspaces[3]["worktree"]["ready"], true);

        STALL.set("first-index");
        let start = Instant::now();
        let state = restored.state();
        assert_eq!(STALL.take(), "");
        assert!(start.elapsed() < Duration::from_secs(4));
        let refreshed = &state["projects"][0]["workspaces"];
        assert!(refreshed[2]["worktree"]["ready"].is_null());
        assert_eq!(refreshed[3]["worktree"]["ready"], true);
        assert_eq!(restored.state(), initial);
    }

    #[test]
    fn slow_first_repo_does_not_starve_second() {
        let (_a, mut b, _, id) = setup();
        let (_b, _, second, _) = setup();
        b.create_worktree(&id, "First", "first", "main").unwrap();
        let other = b.add(&second).unwrap();
        b.create_worktree(&other, "Other", "other", "main").unwrap();
        b.saved.projects.reverse();
        assert_eq!(
            b.state()["projects"][0]["workspaces"][2]["worktree"]["ready"],
            true
        );
        STALL.set("first-only");
        let start = Instant::now();
        let state = b.state();
        STALL.set("");
        assert!(start.elapsed() < Duration::from_secs(4));
        assert_eq!(
            state["projects"][1]["workspaces"][1]["worktree"]["ready"],
            true
        );
        assert!(state["projects"][0]["workspaces"][2]["worktree"]["ready"].is_null());
    }

    #[test]
    fn existing_lock_refs_block_reservation_before_checkout() {
        for (existing, requested) in [
            ("topic.LOCK", "topic"),
            ("team/Topic.Lock", "team/topic"),
            ("team/topic.LoCk/child", "team/topic"),
            ("team.LOCK/child", "team/topic"),
        ] {
            let (_tmp, mut lib, root, id) = setup();
            git(&root, &["branch", existing]).unwrap();
            let path = root.join(".git/refs/heads").join(existing);
            let before = fs::read(&path).unwrap();
            assert!(lib.create_worktree(&id, "One", requested, "main").is_err());
            assert_eq!(lib.saved.projects[0].workspaces.len(), 2, "{existing}");
            assert!(!lib.worktree_root().unwrap().exists());
            assert_eq!(fs::read(path).unwrap(), before);
        }
        let (_tmp, mut lib, root, id) = setup();
        git(&root, &["branch", "topic.LOCKED"]).unwrap();
        lib.create_worktree(&id, "One", "topic", "main").unwrap();
    }

    #[test]
    fn paused_rebase_update_refs_claims_intermediate_branch() {
        let (_tmp, mut lib, root, id) = setup();
        git(&root, &["config", "user.name", "Test"]).unwrap();
        git(&root, &["config", "user.email", "test@example.invalid"]).unwrap();
        git(&root, &["commit", "-am", "main edit"]).unwrap();
        lib.create_worktree(&id, "One", "topic", "existing")
            .unwrap();
        let topic = lib
            .worktree_root()
            .unwrap()
            .join(&lib.saved.projects[0].workspaces[2].id);
        fs::write(topic.join("note"), "topic edit").unwrap();
        git(&topic, &["commit", "-am", "topic edit"]).unwrap();
        git(&topic, &["switch", "--detach"]).unwrap();
        git(&root, &["switch", "-c", "stack", "topic"]).unwrap();
        git(&root, &["commit", "--allow-empty", "-m", "stack tip"]).unwrap();
        assert!(git(&root, &["rebase", "--update-refs", "main"]).is_err());
        let pending = fs::read_to_string(root.join(".git/rebase-merge/update-refs")).unwrap();
        assert!(pending.lines().any(|line| line == "refs/heads/topic"));
        git(&topic, &["symbolic-ref", "HEAD", "refs/heads/topic"]).unwrap();
        let mut restored = Library::load(lib.file).unwrap();
        let ready = |lib: &mut Library| {
            lib.state()["projects"][0]["workspaces"][2]["worktree"]["ready"].clone()
        };
        assert_eq!(ready(&mut restored), false);
        git(&root, &["rebase", "--abort"]).unwrap();
        assert_eq!(ready(&mut restored), true);
    }

    #[test]
    fn branch_isolation_rejects_lock_components_before_reservation() {
        for branch in ["main.LOCK", "main.Lock/topic", "feature/task.lOcK"] {
            let (_tmp, mut lib, root, id) = setup();
            let before = git(&root, &["rev-parse", "main"]).unwrap();
            let result = lib.create_worktree(&id, "Unsafe", branch, "main");
            git(
                &root,
                &[
                    "-c",
                    "user.name=Test",
                    "-c",
                    "user.email=test@example.invalid",
                    "commit",
                    "--allow-empty",
                    "-m",
                    "advance main",
                ],
            )
            .expect("main must remain writable");
            assert_ne!(git(&root, &["rev-parse", "main"]).unwrap(), before);
            assert!(result.is_err(), "{branch}");
            assert_eq!(lib.saved.projects[0].workspaces.len(), 2);
            assert!(!lib.worktree_root().unwrap().exists());
        }
    }

    #[test]
    fn rejects_oversized_marker_with_valid_prefix() {
        let (_tmp, mut lib, root, id) = setup();
        lib.create_worktree(&id, "One", "topic", "main").unwrap();
        let key = &lib.saved.projects[0].workspaces[2].id;
        let marker = lib.worktree_root().unwrap().join(key).join(".git");
        let original = fs::read(&marker).unwrap();
        let mut forged = original.clone();
        forged.resize(4096, b'\n');
        forged.extend_from_slice(b"unexpected");
        fs::write(&marker, forged).unwrap();
        assert_eq!(
            lib.state()["projects"][0]["workspaces"][2]["worktree"]["ready"],
            false
        );
        fs::write(marker, original).unwrap();
        assert_eq!(
            lib.state()["projects"][0]["workspaces"][2]["worktree"]["ready"],
            true
        );
        assert_eq!(fs::read_to_string(root.join("note")).unwrap(), "dirty");
    }

    #[test]
    fn detached_rebase_preserves_branch_claim() {
        assert_detached_claim(false);
    }

    #[test]
    fn detached_bisect_preserves_branch_claim() {
        assert_detached_claim(true);
    }

    fn assert_detached_claim(bisect: bool) {
        let (_tmp, mut lib, root, id) = setup();
        git(&root, &["config", "user.name", "Test"]).unwrap();
        git(&root, &["config", "user.email", "test@example.invalid"]).unwrap();
        git(&root, &["commit", "-am", "main edit"]).unwrap();
        lib.create_worktree(&id, "One", "topic", "existing")
            .unwrap();
        let topic = lib
            .worktree_root()
            .unwrap()
            .join(&lib.saved.projects[0].workspaces[2].id);
        for edit in ["one", "two"] {
            fs::write(topic.join("note"), edit).unwrap();
            git(&topic, &["commit", "-am", edit]).unwrap();
        }
        let other = if bisect {
            lib.create_worktree(&id, "Other", "other", "main").unwrap();
            lib.worktree_root()
                .unwrap()
                .join(&lib.saved.projects[0].workspaces[3].id)
        } else {
            root.clone()
        };
        let ready = |lib: &mut Library| {
            lib.state()["projects"][0]["workspaces"][2]["worktree"]["ready"].clone()
        };
        assert_eq!(ready(&mut lib), true);
        git(&other, &["switch", "--ignore-other-worktrees", "topic"]).unwrap();
        if bisect {
            git(&other, &["bisect", "start", "HEAD", "existing"]).unwrap();
        } else {
            assert!(git(&other, &["rebase", "main"]).is_err());
            assert!(root.join(".git/rebase-merge/head-name").exists());
        }
        assert!(git(&other, &["symbolic-ref", "HEAD"]).is_err());
        assert_eq!(ready(&mut lib), false, "bisect={bisect}");
        if bisect {
            git(&other, &["bisect", "reset", "other"]).unwrap();
        } else {
            git(&other, &["rebase", "--abort"]).unwrap();
            git(&other, &["switch", "main"]).unwrap();
        }
        assert_eq!(ready(&mut lib), true);
    }

    #[test]
    fn branch_isolation_requires_exclusive_checkout_until_released() {
        let (_tmp, mut lib, root, id) = setup();
        lib.create_worktree(&id, "One", "topic", "main").unwrap();
        lib.create_worktree(&id, "Two", "other", "main").unwrap();
        let ready = |lib: &mut Library| {
            let state = lib.state();
            let ws = &state["projects"][0]["workspaces"];
            assert_eq!(ws[3]["worktree"]["ready"], true);
            ws[2]["worktree"]["ready"].clone()
        };
        assert_eq!(ready(&mut lib), true);
        git(&root, &["switch", "--ignore-other-worktrees", "topic"]).unwrap();
        assert_eq!(
            git(&root, &["symbolic-ref", "HEAD"]).unwrap(),
            "refs/heads/topic"
        );
        assert_eq!(ready(&mut lib), false);
        let mut restored = Library::load(lib.file).unwrap();
        assert_eq!(ready(&mut restored), false);
        git(&root, &["switch", "main"]).unwrap();
        assert_eq!(ready(&mut restored), true);
        assert_eq!(fs::read_to_string(root.join("note")).unwrap(), "dirty");
    }

    #[test]
    fn branch_isolation_requires_a_direct_ref_even_at_the_same_commit() {
        let (_tmp, mut lib, root, id) = setup();
        lib.create_worktree(&id, "One", "topic", "main").unwrap();
        let ready = || {
            Library::load(lib.file.clone()).unwrap().state()["projects"][0]["workspaces"][2]
                ["worktree"]["ready"]
                .clone()
        };
        assert_eq!(ready(), true);
        git(
            &root,
            &["symbolic-ref", "refs/heads/topic", "refs/heads/main"],
        )
        .unwrap();
        assert_eq!(
            git(&root, &["rev-parse", "topic"]).unwrap(),
            git(&root, &["rev-parse", "main"]).unwrap()
        );
        assert_eq!(ready(), false);
        git(
            &root,
            &["update-ref", "--no-deref", "refs/heads/topic", "main"],
        )
        .unwrap();
        assert_eq!(ready(), true);
    }

    #[test]
    fn rejects_case_conflicting_prefix_before_reservation() {
        let (_tmp, mut lib, root, id) = setup();
        git(&root, &["branch", "Feature/one"]).unwrap();
        assert!(lib
            .create_worktree(&id, "Two", "feature/two", "main")
            .is_err());
        assert_eq!(lib.saved.projects[0].workspaces.len(), 2);
        assert!(!lib.worktree_root().unwrap().exists());
    }

    #[test]
    fn pinned_git_command_cannot_mutate_replacement_checkout() {
        let (_tmp, lib, root, id) = setup();
        let pinned = lib.active(&id).unwrap().agent_root().unwrap();
        let moved = root.with_file_name("original");
        fs::rename(&root, &moved).unwrap();
        fs::create_dir(&root).unwrap();
        git(&root, &["init", "-b", "replacement"]).unwrap();
        super::git(
            pinned,
            &["branch", "only-original"],
            Instant::now() + Duration::from_secs(2),
        )
        .unwrap();
        assert!(moved.join(".git/refs/heads/only-original").exists());
        assert!(!root.join(".git/refs/heads/only-original").exists());
    }

    #[test]
    fn timeouts_leave_checkouts_unavailable_and_reservations_intact() {
        let (_tmp, mut lib, _root, id) = setup();
        lib.create_worktree(&id, "One", "topic", "main").unwrap();
        STALL.set("for-each-ref");
        let start = Instant::now();
        assert!(lib.state()["projects"][0]["workspaces"][2]["worktree"]["ready"].is_null());
        STALL.set("branch");
        assert_eq!(
            lib.create_worktree(&id, "Two", "second", "main")
                .unwrap_err(),
            INCOMPLETE
        );
        STALL.set("");
        assert!(start.elapsed() < Duration::from_secs(3));
        let mut restored = Library::load(lib.file.clone()).unwrap();
        let state = restored.state();
        let workspaces = &state["projects"][0]["workspaces"];
        assert_eq!(workspaces[2]["worktree"]["ready"], true);
        assert_eq!(workspaces[3]["worktree"]["ready"], false);
        assert_eq!(workspaces[3]["name"], "Two");
    }

    #[test]
    fn restart_after_removing_active_shared_skips_leading_worktree() {
        let (_tmp, mut lib, _root, id) = setup();
        let main = lib.saved.projects[0].workspaces[0].id.clone();
        let shared = lib.saved.projects[0].active_workspace.clone();
        lib.create_worktree(&id, "One", "topic", "main").unwrap();
        lib.create_workspace(&id, "Later").unwrap();
        let later = lib.saved.projects[0].active_workspace.clone();
        lib.remove_workspace(&id, &main).unwrap();
        assert_eq!(lib.saved.projects[0].active_workspace, later);
        lib.select_workspace(&id, &shared).unwrap();
        lib.remove_workspace(&id, &shared).unwrap();
        let mut restored = Library::load(lib.file.clone()).unwrap();
        assert_eq!(restored.saved.projects[0].active_workspace, later);
        assert!(restored.remove_workspace(&id, &later).is_err());
        assert_eq!(
            restored.state()["projects"][0]["workspaces"][0]["worktree"]["ready"],
            true
        );
    }

    #[test]
    fn restart_rejects_dangling_worktree_head() {
        let (_tmp, mut lib, root, id) = setup();
        lib.create_worktree(&id, "One", "topic", "main").unwrap();
        let before = lib.state();
        let tree = &before["projects"][0]["workspaces"][2]["worktree"];
        assert_eq!(tree["ready"], true);
        git(&root, &["update-ref", "-d", "refs/heads/topic"]).unwrap();
        let mut restored = Library::load(lib.file.clone()).unwrap();
        let after = restored.state();
        let unavailable = &after["projects"][0]["workspaces"][2]["worktree"];
        assert_eq!(unavailable["path"], tree["path"]);
        assert_eq!(unavailable["ready"], false);
    }

    #[test]
    fn two_independent_checkouts_restore_selections_and_edit_only_the_selected_tree() {
        let (_tmp, mut lib, root, id) = setup();
        let active = lib.saved.projects[0].active_workspace.clone();
        let head = git(&root, &["rev-parse", "HEAD"]).unwrap();
        lib.create_worktree(&id, "One", "topic/one", "main")
            .unwrap();
        lib.create_worktree(&id, "Two", "topic/two", "existing")
            .unwrap();
        let state = lib.state();
        let mut lib = Library::load(lib.file.clone()).unwrap();
        assert_eq!(state, lib.state());
        let project = &state["projects"][0];
        assert_eq!(project["activeWorkspace"], active);
        let ws = &project["workspaces"];
        for (index, branch) in [(2, "topic/one"), (3, "topic/two")] {
            let w = &ws[index];
            let key = w["id"].as_str().unwrap();
            let path = Path::new(w["worktree"]["path"].as_str().unwrap());
            assert_eq!(w["worktree"]["ready"], true);
            assert_eq!(git(path, &["branch", "--show-current"]).unwrap(), branch);
            assert_eq!(fs::read_to_string(path.join("note")).unwrap(), "original");
            assert!(!path.join("extra").exists());
            fs::write(path.join("note"), branch).unwrap();
            assert!(lib.create_entry(&id, key, "", "wrong", false).is_err());
            lib.select_workspace(&id, key).unwrap();
            assert!(lib.remove_workspace(&id, key).is_err());
            lib.navigate(&id, key, "", "note").unwrap();
            let token = lib.begin_edit(&id, key, "note", branch).unwrap();
            lib.save_edit(&token, "edited").unwrap();
            lib.end_edit(&token).unwrap();
            assert_eq!(fs::read_to_string(path.join("note")).unwrap(), "edited");
            lib.create_entry(&id, key, "", w["name"].as_str().unwrap(), true)
                .unwrap();
            lib.navigate(&id, key, w["name"].as_str().unwrap(), "")
                .unwrap();
            lib = Library::load(lib.file.clone()).unwrap();
            assert_eq!(lib.saved.projects[0].active_workspace, key);
        }
        for (index, other) in [(2, 3), (3, 2)] {
            let key = ws[index]["id"].as_str().unwrap();
            let folder = ws[index]["name"].as_str().unwrap();
            lib.select_workspace(&id, key).unwrap();
            assert_eq!(lib.active_workspace(&id, key).unwrap().folder, folder);
            assert!(lib
                .checkout(&id, ws[other]["id"].as_str().unwrap())
                .is_err());
            let repo = lib.checkout(&id, key).unwrap();
            assert_eq!(repo.read("note").unwrap(), "edited");
            let entries = repo.list("").unwrap();
            assert!(entries.iter().any(|e| e.name == folder));
            assert!(!entries.iter().any(|e| e.name == ws[other]["name"]));
        }
        lib.select_workspace(&id, &active).unwrap();
        assert_ne!(ws[2]["worktree"]["path"], ws[3]["worktree"]["path"]);
        assert!(!root.join("wrong").exists());
        assert_eq!(fs::read_to_string(root.join("note")).unwrap(), "dirty");
        assert_eq!(fs::read_to_string(root.join("extra")).unwrap(), "untracked");
        assert_eq!(git(&root, &["branch", "--show-current"]).unwrap(), "main");
        assert_eq!(git(&root, &["rev-parse", "existing"]).unwrap(), head);
        lib.remove_workspace(&id, &active).unwrap();
        assert!(lib
            .remove_workspace(&id, ws[0]["id"].as_str().unwrap())
            .is_err());
    }

    #[test]
    fn base_filters_are_rejected_without_running_global_lfs() {
        let (_tmp, mut lib, root, id) = setup();
        let global = root.with_file_name("fixture.gitconfig");
        let sentinel = root.with_file_name("smudge-ran");
        fs::write(
            &global,
            format!(
                "[filter \"lfs\"]\n required = true\n smudge = touch '{}'\n",
                sentinel.display()
            ),
        )
        .unwrap();
        let mut inspect = git_command(&["config", "--global", "--get", "filter.lfs.required"]);
        inspect.env("GIT_CONFIG_GLOBAL", &global);
        assert_eq!(
            process::run(
                &pin(&root).unwrap(),
                inspect,
                Instant::now() + Duration::from_secs(5)
            )
            .unwrap(),
            "true"
        );
        git(&root, &["switch", "-c", "filtered"]).unwrap();
        let nested = root.join("nested");
        fs::create_dir(&nested).unwrap();
        fs::write(nested.join(".gitattributes"), "*.bin filter=lfs\n").unwrap();
        fs::write(nested.join("payload.bin"), "version https://git-lfs.github.com/spec/v1\noid sha256:0000000000000000000000000000000000000000000000000000000000000000\nsize 10\n").unwrap();
        git(&root, &["add", "nested"]).unwrap();
        git(
            &root,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "commit",
                "-m",
                "pointer",
            ],
        )
        .unwrap();
        git(&root, &["switch", "main"]).unwrap();
        let before = fs::read(root.join(".git/index")).unwrap();
        let failure = lib
            .create_worktree(&id, "Filtered", "topic", "filtered")
            .unwrap_err();
        assert!(failure.contains("checkout filters"));
        assert!(!sentinel.exists());
        assert_eq!(fs::read(root.join(".git/index")).unwrap(), before);
        assert!(!lib.worktree_root().unwrap().exists());
        assert_eq!(lib.saved.projects[0].workspaces.len(), 2);
        assert!(!root.join(".git/refs/heads/topic").exists());
        git(&root, &["switch", "filtered"]).unwrap();
        lib.create_worktree(&id, "Plain", "topic", "main").unwrap();
        assert!(!sentinel.exists());
    }

    #[test]
    fn detached_head_has_no_default_base() {
        let (_tmp, mut lib, root, id) = setup();
        git(&root, &["switch", "--detach"]).unwrap();
        let head = git(&root, &["rev-parse", "HEAD"]).unwrap();
        let state = lib.state();
        let p = &state["projects"][0];
        assert!(p["branch"].is_null());
        assert_eq!(p["detachedCommit"], &head[..12]);
        lib.create_worktree(&id, "One", "topic", "main").unwrap();
        assert!(git(&root, &["symbolic-ref", "HEAD"]).is_err());
        assert_eq!(git(&root, &["rev-parse", "HEAD"]).unwrap(), head);
    }

    #[test]
    fn explicit_base_can_differ_from_head_and_hooks_are_not_run() {
        use std::os::unix::fs::PermissionsExt;
        let (_tmp, mut lib, root, id) = setup();
        let base = git(&root, &["rev-parse", "existing"]).unwrap();
        git(
            &root,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "commit",
                "--allow-empty",
                "-m",
                "advance main",
            ],
        )
        .unwrap();
        let hook = root.join(".git/hooks/post-checkout");
        fs::create_dir_all(hook.parent().unwrap()).unwrap();
        fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o700)).unwrap();
        lib.create_worktree(&id, "From existing", "fresh", "existing")
            .unwrap();
        assert_eq!(git(&root, &["rev-parse", "fresh"]).unwrap(), base);
        assert_ne!(git(&root, &["rev-parse", "HEAD"]).unwrap(), base);
    }

    #[test]
    fn rejects_duplicate_names_refs_and_redirected_roots_before_git_mutation() {
        let (_tmp, mut lib, root, id) = setup();
        for (name, branch, base) in [
            ("shared", "new", "main"),
            ("A", "existing", "main"),
            ("A", "-B", "main"),
            ("A", "../bad", "main"),
            ("A", "new", "HEAD~1"),
            ("A", "new", "missing"),
        ] {
            assert!(lib.create_worktree(&id, name, branch, base).is_err());
        }
        symlink(&root, lib.worktree_root().unwrap()).unwrap();
        assert!(lib.create_worktree(&id, "A", "new", "main").is_err());
        assert_eq!(lib.saved.projects[0].workspaces.len(), 2);
        assert_eq!(
            git(&root, &["worktree", "list", "--porcelain"])
                .unwrap()
                .matches("worktree ")
                .count(),
            1
        );
    }

    #[test]
    fn finder_metadata_does_not_interrupt_registration_or_detached_refresh() {
        let (_tmp, mut lib, root, id) = setup();
        let linked = root.join(".git/worktrees");
        fs::create_dir(&linked).unwrap();
        let finder = linked.join(".DS_Store");
        fs::write(&finder, b"finder metadata").unwrap();
        lib.create_worktree(&id, "One", "topic", "main").unwrap();
        git(&root, &["switch", "--detach"]).unwrap();
        let mut restored = Library::load(lib.file).unwrap();
        let ready = |lib: &mut Library| {
            lib.state()["projects"][0]["workspaces"][2]["worktree"]["ready"].clone()
        };
        assert_eq!(ready(&mut restored), true);
        let redirected = linked.join("redirected");
        symlink(root.join(".git"), &redirected).unwrap();
        assert!(ready(&mut restored).is_null());
        fs::remove_file(redirected).unwrap();
        assert_eq!(ready(&mut restored), true);
        assert_eq!(fs::read(finder).unwrap(), b"finder metadata");
    }

    #[test]
    fn split_index_preflight_leaves_git_metadata_unchanged() {
        let (_tmp, mut lib, root, id) = setup();
        git(&root, &["config", "core.splitIndex", "true"]).unwrap();
        let admin = root.join(".git");
        let attributes = admin.join("info/attributes");
        fs::write(&attributes, "note filter=lfs\n").unwrap();
        let snapshot = || {
            fs::read_dir(&admin)
                .unwrap()
                .map(|entry| {
                    let entry = entry.unwrap();
                    let meta = entry.metadata().unwrap();
                    (
                        entry.file_name(),
                        (meta.ino(), meta.len(), meta.modified().unwrap()),
                    )
                })
                .collect::<std::collections::BTreeMap<_, _>>()
        };
        let before = snapshot();
        // Some Git versions defer the shared-index write until a subsequent
        // index update. Force that write only in this disposable fixture.
        let scratch = root.with_file_name("scratch-index");
        for args in [
            ["--git-dir=.", "read-tree", "main"],
            ["--git-dir=.", "update-index", "--force-write-index"],
        ] {
            process::run(
                &pin(&admin).unwrap(),
                scratch_command(&scratch, &args),
                Instant::now() + Duration::from_secs(5),
            )
            .unwrap();
        }
        assert_eq!(snapshot(), before);
        let failure = lib
            .create_worktree(&id, "One", "topic", "main")
            .unwrap_err();
        assert!(failure.contains("checkout filters"));
        assert_eq!(snapshot(), before);
        assert!(!lib.worktree_root().unwrap().exists());
        fs::remove_file(attributes).unwrap();
        let file = lib.file.clone();
        lib.file.set_file_name("blocked");
        fs::create_dir(&lib.file).unwrap();
        let before = snapshot();
        assert!(lib.create_worktree(&id, "One", "topic", "main").is_err());
        assert_eq!(snapshot(), before);
        lib.file = file;
        lib.create_worktree(&id, "One", "topic", "main").unwrap();
        assert_eq!(git(&root, &["config", "core.splitIndex"]).unwrap(), "true");
        assert_eq!(
            Library::load(lib.file).unwrap().state()["projects"][0]["workspaces"][2]["worktree"]
                ["ready"],
            true
        );
    }

    #[test]
    fn failed_save_creates_no_branch_or_checkout() {
        let (_tmp, mut lib, root, id) = setup();
        lib.file.set_file_name("blocked");
        fs::create_dir(&lib.file).unwrap();
        assert!(lib.create_worktree(&id, "A", "new", "main").is_err());
        assert!(fs::read_dir(lib.worktree_root().unwrap())
            .unwrap()
            .next()
            .is_none());
        assert!(git(&root, &["rev-parse", "--verify", "refs/heads/new"]).is_err());
    }

    #[test]
    fn interrupted_reservations_protect_branch_prefixes_after_restart() {
        for (reserved, requested) in [
            ("topic", "topic/child"),
            ("topic/child", "topic"),
            ("Topic/one", "topic/two"),
        ] {
            let (_tmp, mut lib, root, id) = setup();
            STALL.set("branch");
            let result = lib.create_worktree(&id, "One", reserved, "main");
            STALL.set("");
            assert_eq!(result.unwrap_err(), INCOMPLETE);
            let before = fs::read(&lib.file).unwrap();
            let mut restored = Library::load(lib.file.clone()).unwrap();
            assert!(
                restored
                    .create_worktree(&id, "Two", requested, "main")
                    .is_err(),
                "{reserved} vs {requested}"
            );
            assert_eq!(fs::read(&lib.file).unwrap(), before);
            git(&root, &["branch", reserved, "main"]).unwrap();
        }
    }

    #[test]
    fn refresh_rejects_redirected_worktree_config_after_creation() {
        let (_tmp, mut lib, root, id) = setup();
        lib.create_worktree(&id, "One", "topic", "main").unwrap();
        let key = &lib.saved.projects[0].workspaces[2].id;
        let checkout = lib.worktree_root().unwrap().join(key);
        let ready = || {
            Library::load(lib.file.clone()).unwrap().state()["projects"][0]["workspaces"][2]
                ["worktree"]["ready"]
                .clone()
        };
        git(&root, &["config", "user.name", "Local Test"]).unwrap();
        assert_eq!(ready(), true);
        git(&root, &["config", "extensions.worktreeConfig", "true"]).unwrap();
        git(
            &checkout,
            &[
                "config",
                "--worktree",
                "core.worktree",
                root.to_str().unwrap(),
            ],
        )
        .unwrap();
        let top = || git(&checkout, &["rev-parse", "--show-toplevel"]).unwrap();
        assert_eq!(top(), root.to_string_lossy());
        assert_eq!(ready(), false);
        git(
            &checkout,
            &["config", "--worktree", "--unset", "core.worktree"],
        )
        .unwrap();
        git(&root, &["config", "--unset", "extensions.worktreeConfig"]).unwrap();
        assert_eq!(top(), checkout.to_string_lossy());
        assert_eq!(ready(), true);
        git(&root, &["config", "core.worktree", root.to_str().unwrap()]).unwrap();
        assert_eq!(ready(), false);
        assert!(lib.create_worktree(&id, "Two", "second", "main").is_err());
        assert_eq!(lib.saved.projects[0].workspaces.len(), 3);
    }

    #[test]
    fn restart_requires_usable_index_but_accepts_staged_edits() {
        let (_tmp, mut lib, root, id) = setup();
        lib.create_worktree(&id, "One", "topic", "main").unwrap();
        let key = &lib.saved.projects[0].workspaces[2].id;
        let checkout = lib.worktree_root().unwrap().join(key);
        let index = root.join(".git/worktrees").join(key).join("index");
        let ready = || {
            Library::load(lib.file.clone()).unwrap().state()["projects"][0]["workspaces"][2]
                ["worktree"]["ready"]
                .clone()
        };
        fs::write(checkout.join("note"), "staged").unwrap();
        git(&checkout, &["add", "note"]).unwrap();
        let staged = fs::read(&index).unwrap();
        assert_eq!(ready(), true);
        assert_eq!(fs::read(&index).unwrap(), staged);
        fs::remove_file(&index).unwrap();
        assert_eq!(ready(), false);
        assert!(!index.exists());
        fs::write(&index, b"broken index").unwrap();
        assert_eq!(ready(), false);
        fs::remove_file(&index).unwrap();
        symlink(root.join(".git/index"), &index).unwrap();
        assert_eq!(ready(), false);
        fs::remove_file(&index).unwrap();
        fs::write(&index, staged).unwrap();
        assert_eq!(ready(), true);
        git(&checkout, &["rm", "--cached", "note"]).unwrap();
        assert_eq!(ready(), true);
    }

    #[test]
    fn interrupted_branch_creation_keeps_a_visible_inactive_reservation() {
        let (_tmp, mut lib, root, id) = setup();
        fs::write(root.join(".git/refs/heads/new.lock"), "busy").unwrap();
        assert_eq!(
            lib.create_worktree(&id, "A", "new", "main").unwrap_err(),
            INCOMPLETE
        );
        let mut lib = Library::load(lib.file.clone()).unwrap();
        let state = lib.state();
        let ws = &state["projects"][0]["workspaces"][2];
        assert_eq!(ws["worktree"]["ready"], false);
        assert!(Path::new(ws["worktree"]["path"].as_str().unwrap())
            .join(".git")
            .exists());
        assert!(lib.create_worktree(&id, "B", "new", "main").is_err());
    }

    #[test]
    fn launches_both_providers_in_verified_worktrees_and_refuses_stale_paths() {
        // Isolate HOME in a child test process without changing concurrent tests.
        const FIXTURE: &str = "#!/bin/sh\n/bin/pwd -P\nread line && echo reply-$line\n";
        if std::env::var_os("HARNESS_FIXTURE_CHILD").is_none() {
            use std::os::unix::fs::PermissionsExt;
            let home = tempfile::tempdir().unwrap();
            let bin = home.path().join(".local/bin");
            fs::create_dir_all(&bin).unwrap();
            for name in ["claude", "codex"] {
                let file = bin.join(name);
                fs::write(&file, FIXTURE).unwrap();
                fs::set_permissions(file, fs::Permissions::from_mode(0o700)).unwrap();
            }
            assert!(Command::new(std::env::current_exe().unwrap())
                .env_clear()
                .env("HOME", home.path())
                .env("HARNESS_FIXTURE_CHILD", "1")
                .args(["--exact", std::thread::current().name().unwrap()])
                .status()
                .unwrap()
                .success());
            return;
        }
        use super::super::Provider;
        let bin = PathBuf::from(std::env::var_os("HOME").unwrap()).join(".local/bin");
        for name in ["claude", "codex"] {
            assert_eq!(fs::read_to_string(bin.join(name)).unwrap(), FIXTURE);
        }
        let (_tmp, mut lib, root, id) = setup();
        for (name, provider) in [("one", Provider::Claude), ("two", Provider::Codex)] {
            lib.create_worktree(&id, name, name, "main").unwrap();
            let key = lib.saved.projects[0].workspaces.last().unwrap().id.clone();
            lib.select_workspace(&id, &key).unwrap();
            let path = lib.worktree_root().unwrap().join(&key);
            let session = lib.start_agent(&id, &key, provider, 80, 24).unwrap();
            assert!(lib.start_agent(&id, &key, provider, 80, 24).is_err());

            // Same provider in a different workspace, with both terminals live.
            let other = lib.saved.projects[0].workspaces[0].id.clone();
            lib.select_workspace(&id, &other).unwrap();
            let sibling = lib.start_agent(&id, &other, provider, 80, 24).unwrap();
            let alternate = if provider == Provider::Claude {
                Provider::Codex
            } else {
                Provider::Claude
            };
            assert!(lib.start_agent(&id, &other, alternate, 80, 24).is_err());
            for (field, value) in [
                ("workspace", json!(other)),
                ("id", json!("missing")),
                ("provider", json!(alternate)),
                ("token", json!(sibling)["token"].clone()),
            ] {
                let mut wrong = json!(session);
                wrong[field] = value;
                let wrong = serde_json::from_value(wrong).unwrap();
                assert!(lib.read_agent(&wrong).is_err());
                assert!(lib.resize_agent(&wrong, 80, 24).is_err());
                assert!(lib.write_agent(&wrong, "wrong").is_err());
                assert!(lib.stop_agent(&wrong).is_err());
            }
            lib.select_workspace(&id, &key).unwrap();
            lib.stop_agent(&sibling).unwrap();
            assert!(lib.stop_agent(&sibling).is_err());
            lib.write_agent(&session, "hello\n").unwrap();
            lib.select_workspace(&id, &other).unwrap();
            let mut output = Vec::new();
            let deadline = Instant::now() + Duration::from_secs(5);
            loop {
                let (bytes, exit) = lib.read_agent(&session).unwrap();
                output.extend(bytes);
                if let Some(code) = exit {
                    assert_eq!(code, 0);
                    break;
                }
                assert!(Instant::now() < deadline);
                std::thread::sleep(Duration::from_millis(10));
            }
            let output = String::from_utf8(output).unwrap();
            assert!(output.lines().any(|line| line == path.to_str().unwrap()));
            assert!(output.contains("reply-hello"));
            assert!(!output.contains("wrong"));
            assert!(lib.read_agent(&session).is_err());
            lib.select_workspace(&id, &key).unwrap();
            let replacement = lib.start_agent(&id, &key, provider, 80, 24).unwrap();
            assert!(lib.stop_agent(&session).is_err());
            lib.navigate(&id, &key, "", "note").unwrap();
            let edit = lib.begin_edit(&id, &key, "note", "original").unwrap();
            if name == "one" {
                git(&path, &["switch", "--detach"]).unwrap();
            } else {
                fs::rename(&path, path.with_file_name("moved")).unwrap();
            }
            assert!(lib
                .start_agent(&id, &key, provider, 80, 24)
                .unwrap_err()
                .contains("verify this worktree"));
            assert!(lib.write_agent(&replacement, "unsafe").is_err());
            lib.stop_agent(&replacement).unwrap();
            assert!(!lib.has_agents());
            assert!(lib.save_edit(&edit, "wrong").is_err());
            lib.end_edit(&edit).unwrap();
            assert!(lib.checkout(&id, &key).is_err());
            assert_eq!(fs::read_to_string(root.join("note")).unwrap(), "dirty");
        }
    }

    #[test]
    fn replaced_directory_and_forged_active_id_fail_closed() {
        let (_tmp, mut lib, _root, id) = setup();
        lib.create_worktree(&id, "A", "new", "main").unwrap();
        let key = lib.saved.projects[0].workspaces[2].id.clone();
        let path = lib.worktree_root().unwrap().join(&key);
        let moved = path.with_file_name("moved");
        fs::rename(&path, &moved).unwrap();
        symlink(&moved, &path).unwrap();
        let mut lib = Library::load(lib.file.clone()).unwrap();
        assert_eq!(
            lib.state()["projects"][0]["workspaces"][2]["worktree"]["ready"],
            false
        );
        assert!(lib.select_workspace(&id, &key).is_err());
        lib.saved.projects[0].active_workspace = super::super::new_id();
        fs::write(&lib.file, serde_json::to_vec(&lib.saved).unwrap()).unwrap();
        assert!(Library::load(lib.file).is_err());
    }
}
