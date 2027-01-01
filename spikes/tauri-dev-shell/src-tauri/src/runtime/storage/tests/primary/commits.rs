//! Observe commits made by the fixture owner using the same trusted Git
//! process as the other primary tests. No command grants checkout authority.
mod creation_chain;
mod renames;
use super::*;

fn commit(owner: &Storage, file: &str, body: &[u8], subject: &str) {
    let path = owner.profile.repository().join(file);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, body).unwrap();
    run(owner, &["add", "--", file]);
    run(owner, &["commit", "-m", subject]);
}

fn tip(owner: &Storage, branch: &str) -> Vec<u8> {
    fs::read(
        owner
            .profile
            .repository()
            .join(".git/refs/heads")
            .join(branch),
    )
    .unwrap()
}

fn current(store: &mut Store) -> Result<Reply> {
    call(
        store,
        "project:getCurrentBranch",
        &json!({"projectId":"dev-project"}),
    )
}

#[test]
fn new_primary_commit_invalidates_a_clean_preview_even_when_status_is_still_clean() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    let seed = tip(&owner, "main");
    preview(&mut store, &id, 0);
    commit(&owner, "docs/guide.md", b"committed", "Document setup");
    let first = tip(&owner, "main");
    assert_ne!(first, seed);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    assert_eq!(
        call(&mut store, "workspace:get", &id).unwrap().value["status"],
        "idle"
    );
    preview(&mut store, &id, 0);
    // A commit can move HEAD without changing a single working file.
    run(
        &owner,
        &["commit", "--allow-empty", "-m", "Mark checkpoint"],
    );
    assert_ne!(tip(&owner, "main"), first);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    preview(&mut store, &id, 0);
    assert_eq!(tip(&owner, "feature/tauri-dev-shell"), seed);
    drop(store);
    finish(owner);
}

#[test]
fn multiple_switches_between_divergent_commits_are_recovered_without_replay() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    // The replacement worker sees all of the following as one observation.
    run(&owner, &["switch", "-c", "topic/notes"]);
    commit(&owner, "notes/todo.txt", b"topic only", "Begin notes");
    commit(&owner, "README.md", b"topic", "Edit notes");
    let topic = tip(&owner, "topic/notes");
    run(&owner, &["switch", "main"]);
    commit(&owner, "README.md", b"main", "Update main");
    let main = tip(&owner, "main");
    assert_ne!(main, topic);
    run(&owner, &["switch", "topic/notes"]);
    let mut store = owner.bootstrap(2).unwrap();
    let project = json!({"projectId":"dev-project"});
    let list = call(&mut store, "project:listBranches", &project).unwrap();
    assert!(list.events.is_empty());
    assert_eq!(
        list.value,
        json!({"defaultBranch":"main","branches":["feature/tauri-dev-shell","main","topic/notes"]})
    );
    let repo = owner.profile.repository();
    for (branch, body) in [("topic/notes", "topic"), ("main", "main")] {
        if branch == "main" {
            run(&owner, &["switch", "main"]);
        }
        assert_eq!(current(&mut store).unwrap().value, json!({"branch":branch}));
        let restored = call(&mut store, "workspace:restore", &id).unwrap();
        assert_eq!(restored.value["branch"], branch);
        assert_eq!(restored.value["baseBranch"], "main");
        assert_eq!(fs::read(repo.join("README.md")).unwrap(), body.as_bytes());
        assert_eq!(
            repo.join("notes/todo.txt").exists(),
            branch == "topic/notes"
        );
        preview(&mut store, &id, 0);
        call(&mut store, "workspace:archive", &id).unwrap();
        assert_eq!(tip(&owner, "topic/notes"), topic);
        assert_eq!(tip(&owner, "main"), main);
    }
    drop(store);
    finish(owner);
}

#[test]
fn linked_checkout_restores_its_own_commit_after_the_primary_base_advances() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    let repo = owner.profile.repository();
    let readme = repo.join("README.md");
    let staged = repo.join(".git/index");
    commit(&owner, "docs/guide.md", b"first guide", "Add guide");
    let base = tip(&owner, "main");
    let original = fs::read(&readme).unwrap();
    fs::write(&readme, b"staged").unwrap();
    run(&owner, &["add", "README.md"]);
    fs::write(&readme, b"working").unwrap();
    let index = fs::read(&staged).unwrap();
    preview(&mut store, &id, 1);
    let sibling = json!({"projectId":"dev-project","location":"worktree","sourceKind":"branch",
        "name":"Sibling","worktreeName":"sibling","branch":"sibling","baseBranch":"main"});
    let row = call(&mut store, "workspace:create", &sibling)
        .unwrap()
        .value;
    let selector = json!({"id":row["id"]});
    let linked = owner.profile.checkout().with_file_name("sibling");
    let check_linked = || {
        assert_eq!(tip(&owner, "sibling"), base);
        assert_eq!(
            fs::read(linked.join("docs/guide.md")).unwrap(),
            b"first guide"
        );
        assert_eq!(fs::read(linked.join("README.md")).unwrap(), original);
    };
    check_linked();
    assert_eq!(
        call(&mut store, "workspace:archivePreview", &selector)
            .unwrap()
            .value["willDeleteWorktree"],
        true
    );
    call(&mut store, "workspace:archive", &selector).unwrap();
    assert!(!linked.exists());
    assert_eq!(tip(&owner, "sibling"), base);
    assert_eq!(fs::read(&staged).unwrap(), index);
    assert_eq!(fs::read(&readme).unwrap(), b"working");
    commit(&owner, "docs/guide.md", b"second guide", "Publish updates");
    assert_ne!(tip(&owner, "main"), base);
    preview(&mut store, &id, 1);
    drop(store);
    let mut reopened = owner.bootstrap(2).unwrap();
    let restored = call(&mut reopened, "workspace:restore", &selector).unwrap();
    assert_eq!(restored.value, row);
    check_linked();
    assert_eq!(
        fs::read(repo.join("docs/guide.md")).unwrap(),
        b"second guide"
    );
    assert_eq!(fs::read(&readme).unwrap(), b"working");
    preview(&mut reopened, &id, 1);
    drop(reopened);
    finish(owner);
}

#[test]
fn an_unlogged_rewind_or_substituted_new_commit_denies_read_and_restart() {
    for attack in ["rewind", "object", "reflog"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        let id = create(&mut store);
        let seed = tip(&owner, "main");
        let git = owner.profile.repository().join(".git");
        commit(&owner, "README.md", b"first", "First change");
        preview(&mut store, &id, 0);
        commit(&owner, "README.md", b"second", "Second change");
        match attack {
            "rewind" => fs::write(git.join("refs/heads/main"), seed).unwrap(),
            "object" => {
                let last = String::from_utf8(tip(&owner, "main")).unwrap();
                let path = git.join("objects").join(&last[..2]).join(&last[2..40]);
                let first = String::from_utf8(seed).unwrap();
                let other = git.join("objects").join(&first[..2]).join(&first[2..40]);
                fs::remove_file(&path).unwrap();
                fs::copy(other, path).unwrap();
            }
            _ => {
                let log = git.join("logs/refs/heads/main");
                let mut data = fs::read(&log).unwrap();
                let end = data.len() - 2;
                data[end] = b'X';
                fs::write(log, data).unwrap();
            }
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        assert_eq!(
            scalar::<String>(
                &store.db,
                "SELECT status FROM workspaces WHERE location='project'"
            ),
            "idle"
        );
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        finish(owner);
    }
}

#[test]
fn interrupted_linked_create_at_a_new_tip_compensates_without_rewinding_main() {
    use crate::runtime::workspace::managed::{Kind, Plan};
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let seed = tip(&owner, "main");
    commit(&owner, "docs/guide.txt", b"next", "Guide");
    let next = tip(&owner, "main");
    current(&mut store).unwrap();
    let p = Plan {
        id: uuid::Uuid::now_v7().to_string(),
        relative: "trial".into(),
        branch: "topic/trial".into(),
        base: "main".into(),
        kind: Kind::Create {
            create_branch: true,
        },
    };
    owner.profile.apply_managed(&store.db, &p).unwrap();
    assert_eq!(tip(&owner, "topic/trial"), next);
    let tree = owner.profile.checkout().with_file_name("trial");
    assert_eq!(fs::read(tree.join("docs/guide.txt")).unwrap(), b"next");
    drop(store);
    let mut reopened = owner.bootstrap(2).unwrap();
    assert!(!tree.exists());
    assert!(!owner
        .profile
        .repository()
        .join(".git/refs/heads/topic/trial")
        .exists());
    assert_eq!(tip(&owner, "main"), next);
    let edit = json!({"id":"dev-workspace","name":"Fresh","renameBranch":true});
    call(&mut reopened, "workspace:update", &edit).unwrap();
    assert_eq!(tip(&owner, "feature/fresh"), seed);
    assert_eq!(tip(&owner, "main"), next);
    drop(reopened);
    finish(owner);
}

#[test]
fn linked_creation_resolves_the_exact_local_base() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "heads/main"]);
    run(&owner, &["switch", "main"]);
    commit(&owner, "README.md", b"advanced", "Advance main");
    current(&mut store).unwrap();
    let sibling = json!({"projectId":"dev-project","location":"worktree","sourceKind":"branch",
        "name":"Sibling","worktreeName":"sibling","branch":"sibling","baseBranch":"heads/main"});
    call(&mut store, "workspace:create", &sibling).unwrap();
    assert_eq!(tip(&owner, "sibling"), tip(&owner, "heads/main"));
    assert_ne!(tip(&owner, "sibling"), tip(&owner, "main"));
    drop(store);
    finish(owner);
}

#[test]
fn executable_checkout_survives_archive_and_restore() {
    use std::os::unix::fs::PermissionsExt;
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let tool = owner.profile.repository().join("tool");
    fs::write(&tool, b"fixture").unwrap();
    fs::set_permissions(&tool, fs::Permissions::from_mode(0o755)).unwrap();
    commit(&owner, "tool", b"fixture", "Add tool");
    let sibling = json!({"projectId":"dev-project","location":"worktree","sourceKind":"branch",
        "name":"Sibling","worktreeName":"sibling","branch":"sibling","baseBranch":"main"});
    let row = call(&mut store, "workspace:create", &sibling)
        .unwrap()
        .value;
    let selector = json!({"id":row["id"]});
    call(&mut store, "workspace:archivePreview", &selector).unwrap();
    call(&mut store, "workspace:archive", &selector).unwrap();
    call(&mut store, "workspace:restore", &selector).unwrap();
    let file = owner
        .profile
        .checkout()
        .with_file_name("sibling")
        .join("tool");
    assert_ne!(fs::metadata(file).unwrap().permissions().mode() & 0o100, 0);
    drop(store);
    finish(owner);
}

#[test]
fn standalone_branch_is_listed_before_switch_and_survives_restart() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let repo = owner.profile.repository();
    let original = fs::read(repo.join("README.md")).unwrap();
    let start = tip(&owner, "main");
    run(&owner, &["branch", "topic/notes"]);
    let project = json!({"projectId":"dev-project"});
    let list = call(&mut store, "project:listBranches", &project).unwrap();
    assert!(list.events.is_empty());
    assert_eq!(
        list.value,
        json!({"defaultBranch":"main","branches":["feature/tauri-dev-shell","main","topic/notes"]})
    );
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    assert_eq!(
        fs::read(repo.join(".git/HEAD")).unwrap(),
        b"ref: refs/heads/main\n"
    );
    assert_eq!(tip(&owner, "topic/notes"), start);
    commit(&owner, "README.md", b"new main", "Advance main");
    let main = tip(&owner, "main");
    assert_ne!(main, start);
    drop(store);
    run(&owner, &["switch", "topic/notes"]);
    let mut reopened = owner.bootstrap(2).unwrap();
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"topic/notes"})
    );
    assert_eq!(fs::read(repo.join("README.md")).unwrap(), original);
    assert_eq!(tip(&owner, "main"), main);
    assert_eq!(tip(&owner, "topic/notes"), start);
    drop(reopened);
    finish(owner);
}

#[test]
fn standalone_branch_keeps_intermediate_head_when_main_advances_before_first_read() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    commit(&owner, "README.md", b"shared", "Create shared revision");
    let shared = tip(&owner, "main");
    run(&owner, &["branch", "topic/notes"]);
    commit(&owner, "README.md", b"advanced", "Advance main");
    let main = tip(&owner, "main");
    assert_ne!(main, shared);
    run(&owner, &["switch", "topic/notes"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"topic/notes"})
    );
    assert_eq!(tip(&owner, "topic/notes"), shared);
    assert_eq!(tip(&owner, "main"), main);
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"shared"
    );
    drop(store);
    finish(owner);
}

#[test]
fn standalone_branch_rejects_tip_inconsistent_with_creation_log() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "topic/notes"]);
    commit(&owner, "README.md", b"advanced", "Advance main");
    let main = tip(&owner, "main");
    assert_ne!(tip(&owner, "topic/notes"), main);
    // The replacement is a real commit visited by HEAD, but not the logged branch origin.
    let git = owner.profile.repository().join(".git");
    fs::write(git.join("refs/heads/topic/notes"), &main).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    assert_eq!(tip(&owner, "main"), main);
    assert_eq!(
        fs::read(git.join("HEAD")).unwrap(),
        b"ref: refs/heads/main\n"
    );
    finish(owner);
}

#[test]
fn standalone_branch_from_another_tip_revokes_preview_and_can_seed_a_worktree() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    let repo = owner.profile.repository();
    let original = fs::read(repo.join("README.md")).unwrap();
    run(&owner, &["switch", "-c", "topic"]);
    commit(&owner, "README.md", b"topic", "Update topic");
    preview(&mut store, &id, 0);
    run(&owner, &["branch", "release/stable", "main"]);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    preview(&mut store, &id, 0);
    let sibling = json!({"projectId":"dev-project","location":"worktree","sourceKind":"branch",
        "name":"Sibling","worktreeName":"sibling","branch":"sibling","baseBranch":"release/stable"});
    let row = call(&mut store, "workspace:create", &sibling)
        .unwrap()
        .value;
    assert_eq!(row["baseBranch"], "release/stable");
    let linked = owner.profile.checkout().with_file_name("sibling");
    assert_eq!(fs::read(linked.join("README.md")).unwrap(), original);
    assert_eq!(fs::read(repo.join("README.md")).unwrap(), b"topic");
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"topic"})
    );
    drop(store);
    finish(owner);
}

#[test]
fn standalone_branch_requires_a_verified_source_and_one_creation_record() {
    for attack in ["unknown", "duplicate", "missing"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "candidate", "main"]);
        let log = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/candidate");
        let line = fs::read_to_string(&log).unwrap();
        assert!(line.ends_with("branch: Created from main\n"));
        match attack {
            "unknown" => fs::write(&log, line.replace("from main", "from missing")).unwrap(),
            "duplicate" => fs::write(&log, line.repeat(2)).unwrap(),
            _ => fs::remove_file(&log).unwrap(),
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        finish(owner);
    }
}

#[test]
fn standalone_deletion_after_switch_updates_list_and_survives_restart() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let main = tip(&owner, "main");
    run(&owner, &["switch", "-c", "topic"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"topic"})
    );
    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "topic"]);
    let project = json!({"projectId":"dev-project"});
    let list = call(&mut store, "project:listBranches", &project).unwrap();
    assert!(list.events.is_empty());
    assert_eq!(
        list.value,
        json!({"defaultBranch":"main","branches":["feature/tauri-dev-shell","main"]})
    );
    drop(store);
    let mut reopened = owner.bootstrap(2).unwrap();
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"main"})
    );
    assert_eq!(
        call(&mut reopened, "project:listBranches", &project)
            .unwrap()
            .value,
        list.value
    );
    assert_eq!(tip(&owner, "main"), main);
    drop(reopened);
    finish(owner);
}

#[test]
fn standalone_deletion_of_nested_ancestor_revokes_archive_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    run(&owner, &["branch", "topic/old"]);
    commit(&owner, "README.md", b"advanced", "Advance main");
    assert_ne!(tip(&owner, "main"), tip(&owner, "topic/old"));
    preview(&mut store, &id, 0);
    run(&owner, &["branch", "-d", "topic/old"]);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"advanced"
    );
    drop(store);
    finish(owner);
}

#[test]
fn standalone_deletion_rejects_partial_unmerged_or_default_branch_loss() {
    for attack in ["ref only", "log only", "unmerged", "default"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        let git = owner.profile.repository().join(".git");
        run(&owner, &["switch", "-c", "topic"]);
        if attack == "unmerged" {
            commit(&owner, "README.md", b"unmerged", "Topic only");
        }
        if attack != "default" {
            run(&owner, &["switch", "main"]);
        }
        current(&mut store).unwrap();
        let head = fs::read(git.join("HEAD")).unwrap();
        match attack {
            "ref only" => fs::remove_file(git.join("refs/heads/topic")).unwrap(),
            "log only" => fs::remove_file(git.join("logs/refs/heads/topic")).unwrap(),
            "unmerged" => run(&owner, &["branch", "-D", "topic"]),
            _ => run(&owner, &["branch", "-d", "main"]),
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        assert_eq!(fs::read(git.join("HEAD")).unwrap(), head);
        finish(owner);
    }
}

#[test]
fn standalone_deletion_project_restore_follows_the_surviving_branch() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "topic/done"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "topic/done"]);
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "main");
    assert!(!owner
        .profile
        .repository()
        .join(".git/refs/heads/topic/done")
        .exists());
    drop(reopened);
    finish(owner);
}

#[test]
fn standalone_deletion_protects_archived_worktree_branch_but_allows_old_base() {
    for removed in ["sibling", "topic/base"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "topic/base"]);
        let sibling = json!({"projectId":"dev-project","location":"worktree","sourceKind":"branch",
            "name":"Sibling","worktreeName":"sibling","branch":"sibling","baseBranch":"topic/base"});
        let row = call(&mut store, "workspace:create", &sibling)
            .unwrap()
            .value;
        let selector = json!({"id":row["id"]});
        call(&mut store, "workspace:archivePreview", &selector).unwrap();
        call(&mut store, "workspace:archive", &selector).unwrap();
        let tree = owner.profile.checkout().with_file_name("sibling");
        assert!(!tree.exists());
        run(&owner, &["branch", "-d", removed]);
        if removed == "sibling" {
            assert_eq!(
                call(&mut store, "workspace:restore", &selector),
                Err(Error::Conflict)
            );
            assert!(!tree.exists());
            drop(store);
            assert!(owner.bootstrap(2).is_err());
        } else {
            drop(store);
            let mut reopened = owner.bootstrap(2).unwrap();
            assert_eq!(
                call(&mut reopened, "workspace:restore", &selector)
                    .unwrap()
                    .value,
                row
            );
            assert_eq!(tip(&owner, "sibling"), tip(&owner, "main"));
            assert!(tree.join("README.md").is_file());
        }
        finish(owner);
    }
}

#[test]
fn standalone_deletion_rejects_changed_config_or_packed_refs() {
    for file in ["config", "packed-refs"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "old"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-d", "old"]);
        let path = owner.profile.repository().join(".git").join(file);
        let mut bytes = fs::read(&path).unwrap();
        bytes.extend_from_slice(b"# unexpected\n");
        fs::write(path, bytes).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict));
        drop(store);
        assert!(owner.bootstrap(2).is_err());
        finish(owner);
    }
}
