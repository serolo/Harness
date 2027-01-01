//! Project-folder operations observe the primary checkout without owning it.
mod commits;
use super::*;
use crate::runtime::{
    reads::{Error, Reply, Result},
    storage::{Storage, Store},
    workspace::process::git,
};
use serde_json::json;

fn call(store: &mut Store, channel: &str, payload: &Value) -> Result<Reply> {
    store.dispatch(channel, payload, &|| Ok(()), &|| true)
}
fn create(store: &mut Store) -> Value {
    let request = json!({"projectId":"dev-project","location":"project","sourceKind":"branch"});
    let row = call(store, "workspace:create", &request).unwrap().value;
    json!({"id":row["id"]})
}
fn preview(store: &mut Store, id: &Value, count: usize) {
    let reply = call(store, "workspace:archivePreview", id).unwrap();
    assert!(reply.events.is_empty());
    assert_eq!(
        reply.value,
        json!({
            "hasUncommittedChanges":count != 0, "changedFileCount":count, "willDeleteWorktree":false
        })
    );
}
fn run(owner: &Storage, args: &[&str]) {
    git(owner.profile.roots().0, args, &|| true).unwrap();
}
// Only the fixture owner may discard a retained disposable repository.
fn finish(owner: Storage) {
    let root = owner.profile.repository().parent().unwrap().to_owned();
    drop(owner);
    if root.exists() {
        fs::remove_dir_all(root).unwrap();
    }
}

#[test]
fn archive_and_restore_preserve_index_working_bytes_and_untracked_files() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    let repo = owner.profile.repository();
    fs::write(repo.join("README.md"), b"staged").unwrap();
    run(&owner, &["add", "--", "README.md"]);
    fs::write(repo.join("README.md"), b"unstaged").unwrap();
    fs::write(repo.join("scratch.txt"), b"untracked").unwrap();
    let bytes = || {
        [
            "README.md",
            "scratch.txt",
            ".git/index",
            ".git/HEAD",
            ".git/refs/heads/main",
        ]
        .map(|file| fs::read(repo.join(file)).unwrap())
    };
    let initial = bytes();
    preview(&mut store, &id, 2);
    let reply = call(&mut store, "workspace:archive", &id).unwrap();
    assert_eq!(
        reply.events[0]["payload"]["worktreePath"],
        format!(
            "synthetic://dev-shell/workspace/{}",
            id["id"].as_str().unwrap()
        )
    );
    assert_eq!(bytes(), initial);
    drop(store);
    let mut reopened = owner.bootstrap(2).unwrap();
    let restored = call(&mut reopened, "workspace:restore", &id).unwrap();
    assert_eq!(restored.value["branch"], "main");
    assert_eq!(bytes(), initial);
    preview(&mut reopened, &id, 2);
    drop(reopened);
    finish(owner);
}

#[test]
fn ignored_and_same_length_edits_revoke_a_single_use_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let repo = owner.profile.repository();
    fs::write(repo.join(".gitignore"), b"ignored.txt\n").unwrap();
    fs::write(repo.join("ignored.txt"), b"one").unwrap();
    fs::write(repo.join("README.md"), b"one").unwrap();
    let id = create(&mut store);
    for file in ["ignored.txt", "README.md"] {
        preview(&mut store, &id, 2);
        fs::write(repo.join(file), b"two").unwrap();
        assert_eq!(
            call(&mut store, "workspace:archive", &id),
            Err(Error::Conflict)
        );
        fs::write(repo.join(file), b"one").unwrap();
        assert_eq!(
            call(&mut store, "workspace:archive", &id),
            Err(Error::Conflict)
        );
        assert_eq!(
            call(&mut store, "workspace:get", &id).unwrap().value["status"],
            "idle"
        );
    }
    preview(&mut store, &id, 2);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn staged_rename_counts_once_and_reindexing_revokes_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    run(&owner, &["mv", "README.md", "notes.md"]);
    preview(&mut store, &id, 1);
    fs::write(owner.profile.repository().join("notes.md"), b"restaged").unwrap();
    preview(&mut store, &id, 1);
    run(&owner, &["add", "--", "notes.md"]);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    drop(store);
    finish(owner);
}

#[test]
fn restore_uses_attached_branch_across_restart_and_switch_back() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    run(&owner, &["switch", "-c", "other"]);
    let mut reopened = owner.bootstrap(2).unwrap();
    let project = json!({"projectId":"dev-project"});
    let list = call(&mut reopened, "project:listBranches", &project)
        .unwrap()
        .value;
    assert_eq!(list["defaultBranch"], "main");
    for branch in ["main", "feature/tauri-dev-shell", "other"] {
        assert!(list["branches"]
            .as_array()
            .unwrap()
            .contains(&json!(branch)));
    }
    for branch in ["other", "main"] {
        if branch == "main" {
            run(&owner, &["switch", "main"]);
        }
        assert_eq!(
            call(&mut reopened, "project:getCurrentBranch", &project)
                .unwrap()
                .value,
            json!({"branch":branch})
        );
        let head = owner.profile.repository().join(".git/HEAD");
        let before = fs::read(&head).unwrap();
        let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
        assert_eq!(row["branch"], branch);
        assert_eq!(row["baseBranch"], "main");
        preview(&mut reopened, &id, 0);
        call(&mut reopened, "workspace:archive", &id).unwrap();
        assert_eq!(fs::read(&head).unwrap(), before);
    }
    drop(reopened);
    finish(owner);
}

#[test]
fn switching_between_preview_and_archive_revokes_confirmation() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    run(&owner, &["switch", "-c", "other"]);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    assert_eq!(
        call(&mut store, "workspace:get", &id).unwrap().value["status"],
        "idle"
    );
    drop(store);
    finish(owner);
}

#[test]
fn detached_or_redirected_head_blocks_restore_and_recovery() {
    for attack in ["detached", "linked", "blob"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        let id = create(&mut store);
        preview(&mut store, &id, 0);
        call(&mut store, "workspace:archive", &id).unwrap();
        let repo = owner.profile.repository();
        let head = repo.join(".git/HEAD");
        match attack {
            "detached" => run(&owner, &["switch", "--detach"]),
            "linked" => fs::write(&head, b"ref: refs/heads/feature/tauri-dev-shell\n").unwrap(),
            _ => {
                let blob = git(
                    owner.profile.roots().0,
                    &["rev-parse", "HEAD:README.md"],
                    &|| true,
                )
                .unwrap();
                fs::write(repo.join(".git/refs/heads/main"), blob).unwrap();
            }
        }
        let observed = fs::read(&head).unwrap();
        assert_eq!(
            call(&mut store, "workspace:restore", &id),
            Err(Error::Conflict),
            "{attack}"
        );
        assert_eq!(
            scalar::<String>(
                &store.db,
                "SELECT status FROM workspaces WHERE location='project'"
            ),
            "archived"
        );
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        assert_eq!(fs::read(&head).unwrap(), observed);
        finish(owner);
    }
}

#[test]
fn hard_links_and_symbolic_links_never_authorize_status() {
    for symbolic in [true, false] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        let id = create(&mut store);
        let outside = tempfile::tempdir().unwrap();
        let file = outside.path().join("private");
        fs::write(&file, "outside").unwrap();
        let alias = owner.profile.repository().join("alias");
        if symbolic {
            symlink(&file, &alias).unwrap()
        } else {
            fs::hard_link(&file, &alias).unwrap()
        }
        assert_eq!(
            call(&mut store, "workspace:archivePreview", &id),
            Err(Error::Conflict)
        );
        drop(store);
        finish(owner);
        assert_eq!(fs::read(file).unwrap(), b"outside");
    }
}

#[test]
fn primary_refresh_cannot_reauthorize_uncollected_preview_or_branch_read() {
    use crate::runtime::session::{Fault, Operation, Session};
    let owner = Storage::create().unwrap();
    let repo = owner.profile.repository().to_owned();
    let mut session = Session::with_storage(owner);
    session.start().unwrap();
    let scope = session.scope();
    let request = |route, p| session.request(scope, route, p).unwrap().unwrap().value;
    let project = json!({"projectId":"dev-project"});
    let row = request(
        "workspace:create",
        json!({"projectId":"dev-project","location":"project","sourceKind":"branch"}),
    );
    let preview = session
        .submit(
            scope,
            Operation::Service("workspace:archivePreview", json!({"id":row["id"]})),
        )
        .unwrap();
    let branch = session
        .submit(
            scope,
            Operation::Service("project:getCurrentBranch", project.clone()),
        )
        .unwrap();
    // A serial request confirms the earlier two replies are both buffered.
    request("project:listBranches", project.clone());
    git(
        &fs::File::open(&repo).unwrap(),
        &["switch", "-c", "other"],
        &|| true,
    )
    .unwrap();
    assert_eq!(
        request("project:getCurrentBranch", project),
        json!({"branch":"other"})
    );
    let deadline = std::time::Duration::from_secs(5);
    for ticket in [preview, branch] {
        assert_eq!(session.take(ticket, deadline), Err(Fault::Stale));
    }
    session.shutdown(deadline).unwrap();
    drop(session);
    let root = repo.parent().unwrap();
    if root.exists() {
        fs::remove_dir_all(root).unwrap()
    }
}

#[test]
fn primary_near_limit_denies_git_growth_before_intent() {
    fn bytes(path: &Path) -> u64 {
        if path.is_file() {
            return path.metadata().unwrap().len();
        }
        fs::read_dir(path)
            .unwrap()
            .map(|entry| bytes(&entry.unwrap().path()))
            .sum()
    }
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let repo = owner.profile.repository();
    let size = 2 * 1024 * 1024 - bytes(repo) - 1;
    fs::File::create(repo.join("notes"))
        .unwrap()
        .set_len(size)
        .unwrap();
    let id = create(&mut store);
    preview(&mut store, &id, 1);
    let sibling = json!({"projectId":"dev-project","location":"worktree","sourceKind":"branch",
        "name":"Sibling","worktreeName":"sibling","branch":"sibling","baseBranch":"main"});
    assert_eq!(
        call(&mut store, "workspace:create", &sibling),
        Err(Error::Conflict)
    );
    assert!(!repo.join(".git/refs/heads/sibling").exists());
    assert!(fs::read(owner.profile.services().join("managed.intent"))
        .unwrap()
        .is_empty());
    store.ping().unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn dirty_branch_switch_preserves_staging_during_managed_create_and_recovery() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    let repo = owner.profile.repository();
    fs::write(repo.join("README.md"), b"staged").unwrap();
    run(&owner, &["add", "README.md"]);
    fs::write(repo.join("README.md"), b"unstaged").unwrap();
    preview(&mut store, &id, 1);
    run(&owner, &["switch", "-c", "topic/other"]);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    preview(&mut store, &id, 1);
    call(&mut store, "workspace:archive", &id).unwrap();
    let index = fs::read(repo.join(".git/index")).unwrap();
    let sibling = json!({"projectId":"dev-project","location":"worktree","sourceKind":"branch",
        "name":"Sibling","worktreeName":"sibling","branch":"sibling","baseBranch":"topic/other"});
    call(&mut store, "workspace:create", &sibling).unwrap();
    assert_eq!(fs::read(repo.join(".git/index")).unwrap(), index);
    drop(store);
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "topic/other");
    assert_eq!(row["baseBranch"], "main");
    assert_eq!(fs::read(repo.join("README.md")).unwrap(), b"unstaged");
    assert_eq!(fs::read(repo.join(".git/index")).unwrap(), index);
    drop(reopened);
    finish(owner);
}
