//! Only the disposable repository owner renames local branches.
mod bridged_swaps;
mod chains;
mod created_names;
mod creation;
mod cycles;
mod deleted_names;
mod deletion;
mod disjoint;
mod endpoints;
mod fresh_sources;
mod indirect;
mod indirect_cycles;
mod indirect_mixed;
mod linked_swaps;
mod mixed;
mod mixed_recreated;
mod multi_exchange;
mod multi_mixed;
mod multiple;
mod multiple_cycles;
mod multiple_recreated;
mod multiple_shared;
mod new_branch;
mod new_exchange;
mod recreated;
mod recreated_moves;
mod shared_cycles;
mod shared_intermediates;
mod swap_sources;
mod swaps;
mod switches;
use super::*;

#[test]
fn attached_rename_retires_preview_and_project_restore_follows_new_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "topic/draft"]);
    commit(&owner, "README.md", b"draft", "Draft");
    let id = create(&mut store);
    let original = tip(&owner, "topic/draft");
    let file = owner.profile.repository().join("README.md");
    fs::write(&file, b"unsaved").unwrap();
    preview(&mut store, &id, 1);
    run(&owner, &["branch", "-m", "review/ready"]);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"review/ready"})
    );
    preview(&mut store, &id, 1);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    let mut reopened = owner.bootstrap(2).unwrap();
    let restored = call(&mut reopened, "workspace:restore", &id).unwrap();
    assert_eq!(restored.value["branch"], "review/ready");
    assert_eq!(restored.value["baseBranch"], "main");
    assert_eq!(tip(&owner, "review/ready"), original);
    assert_eq!(fs::read(file).unwrap(), b"unsaved");
    drop(reopened);
    finish(owner);
}

#[test]
fn inactive_divergent_rename_preserves_both_tips_and_allows_later_switch() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "topic/draft"]);
    commit(&owner, "README.md", b"draft", "Draft");
    let draft = tip(&owner, "topic/draft");
    run(&owner, &["switch", "main"]);
    commit(&owner, "README.md", b"published", "Publish");
    let main = tip(&owner, "main");
    assert_ne!(draft, main);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "topic/draft", "topic/ready"]);
    let project = json!({"projectId":"dev-project"});
    let list = call(&mut store, "project:listBranches", &project).unwrap();
    assert!(list.events.is_empty());
    assert_eq!(
        list.value,
        json!({"defaultBranch":"main","branches":["feature/tauri-dev-shell","main","topic/ready"]})
    );
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    assert_eq!(tip(&owner, "main"), main);
    assert_eq!(tip(&owner, "topic/ready"), draft);
    run(&owner, &["switch", "topic/ready"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"topic/ready"})
    );
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"draft"
    );
    drop(store);
    finish(owner);
}

#[test]
fn default_branch_rename_or_changed_rename_evidence_denies_read_and_restart() {
    for attack in ["default", "prefix", "branch", "head"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        if attack != "default" {
            run(&owner, &["switch", "-c", "topic/draft"]);
            current(&mut store).unwrap();
        }
        run(&owner, &["branch", "-m", "review/ready"]);
        let git = owner.profile.repository().join(".git");
        if attack != "default" {
            let log = git.join(if attack == "head" {
                "logs/HEAD"
            } else {
                "logs/refs/heads/review/ready"
            });
            let text = fs::read_to_string(&log).unwrap();
            let altered = if attack == "prefix" {
                text.replace("Created from HEAD", "Created from main")
            } else {
                text.replace(
                    "renamed refs/heads/topic/draft",
                    "renamed refs/heads/topic/other",
                )
            };
            assert_ne!(text, altered);
            fs::write(log, altered).unwrap();
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        assert_eq!(
            fs::read(git.join("HEAD")).unwrap(),
            b"ref: refs/heads/review/ready\n"
        );
        finish(owner);
    }
}

#[test]
fn renamed_branch_recovers_directly_and_can_be_renamed_back() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "topic/draft"]);
    run(&owner, &["branch", "topic/other"]);
    current(&mut store).unwrap();
    drop(store);
    run(&owner, &["branch", "-m", "topic/ready"]);
    let mut reopened = owner.bootstrap(2).unwrap();
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"topic/ready"})
    );
    run(&owner, &["branch", "-m", "topic/draft"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"topic/draft"})
    );
    assert_eq!(tip(&owner, "topic/other"), tip(&owner, "main"));
    drop(reopened);
    finish(owner);
}

#[test]
fn archived_managed_branch_rename_cannot_reassign_restore() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let request = json!({"projectId":"dev-project","location":"worktree","sourceKind":"branch",
        "name":"Sibling","worktreeName":"sibling","branch":"sibling","baseBranch":"main"});
    let row = call(&mut store, "workspace:create", &request)
        .unwrap()
        .value;
    let id = json!({"id":row["id"]});
    call(&mut store, "workspace:archivePreview", &id).unwrap();
    call(&mut store, "workspace:archive", &id).unwrap();
    run(&owner, &["branch", "-m", "sibling", "renamed"]);
    assert_eq!(
        call(&mut store, "workspace:restore", &id),
        Err(Error::Conflict)
    );
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    assert!(!owner.profile.checkout().with_file_name("sibling").exists());
    finish(owner);
}

#[test]
fn rename_does_not_authorize_unrelated_metadata_or_replacement() {
    for attack in ["config", "ref", "log", "overwrite"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "other"]);
        run(&owner, &["switch", "-c", "start"]);
        current(&mut store).unwrap();
        let git = owner.profile.repository().join(".git");
        if attack == "overwrite" {
            run(&owner, &["branch", "-M", "other"]);
        } else {
            run(&owner, &["branch", "-m", "end"]);
            match attack {
                "config" => {
                    let p = git.join("config");
                    let mut data = fs::read(&p).unwrap();
                    data.extend_from_slice(b"# changed\n");
                    fs::write(p, data).unwrap();
                }
                "ref" => fs::remove_file(git.join("refs/heads/other")).unwrap(),
                _ => {
                    let p = git.join("logs/refs/heads/end");
                    let tmp = git.join("replacement");
                    fs::copy(&p, &tmp).unwrap();
                    fs::rename(tmp, p).unwrap();
                }
            }
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        finish(owner);
    }
}

#[test]
fn rename_chain_with_interleaved_commits_restores_the_final_tip_after_restart() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "topic/draft"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    let main = tip(&owner, "main");
    drop(store);

    commit(&owner, "README.md", b"draft", "Draft");
    run(&owner, &["branch", "-m", "topic/review"]);
    commit(&owner, "notes.md", b"review", "Review");
    run(&owner, &["branch", "-m", "release/ready"]);
    commit(&owner, "README.md", b"ready", "Ready");
    let final_tip = tip(&owner, "release/ready");
    assert_ne!(final_tip, main);

    let mut reopened = owner.bootstrap(2).unwrap();
    let restored = call(&mut reopened, "workspace:restore", &id).unwrap();
    assert_eq!(restored.value["branch"], "release/ready");
    assert_eq!(restored.value["baseBranch"], "main");
    assert_eq!(tip(&owner, "release/ready"), final_tip);
    assert_eq!(tip(&owner, "main"), main);
    let repo = owner.profile.repository();
    assert_eq!(fs::read(repo.join("README.md")).unwrap(), b"ready");
    assert_eq!(fs::read(repo.join("notes.md")).unwrap(), b"review");
    preview(&mut reopened, &id, 0);
    drop(reopened);
    finish(owner);
}

#[test]
fn rename_chain_return_to_same_branch_and_tip_revokes_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "draft"]);
    let id = create(&mut store);
    let original = tip(&owner, "draft");
    preview(&mut store, &id, 0);
    run(&owner, &["branch", "-m", "review"]);
    run(&owner, &["branch", "-m", "draft"]);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"draft"})
    );
    assert_eq!(tip(&owner, "draft"), original);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn inactive_rename_chain_preserves_attached_head_and_log() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    commit(&owner, "README.md", b"main", "Advance main");
    current(&mut store).unwrap();
    let draft = tip(&owner, "draft");
    let git = owner.profile.repository().join(".git");
    let snapshot =
        || ["HEAD", "logs/HEAD", "refs/heads/main"].map(|name| fs::read(git.join(name)).unwrap());
    let before = snapshot();
    run(&owner, &["branch", "-m", "draft", "topic/review"]);
    run(&owner, &["branch", "-m", "topic/review", "ready"]);
    let project = json!({"projectId":"dev-project"});
    let list = call(&mut store, "project:listBranches", &project).unwrap();
    assert_eq!(
        list.value["branches"],
        json!(["feature/tauri-dev-shell", "main", "ready"])
    );
    assert_eq!(snapshot(), before);
    assert_eq!(tip(&owner, "ready"), draft);
    drop(store);
    finish(owner);
}

#[test]
fn rename_chain_rejects_protected_intermediate_even_when_both_logs_agree() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "draft"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "review"]);
    run(&owner, &["branch", "-m", "ready"]);
    let git = owner.profile.repository().join(".git");
    for relative in ["logs/HEAD", "logs/refs/heads/ready"] {
        let path = git.join(relative);
        let original = fs::read_to_string(&path).unwrap();
        let forged = original.replace("refs/heads/review", "refs/heads/feature/tauri-dev-shell");
        assert_ne!(forged, original);
        fs::write(path, forged).unwrap();
    }
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn rename_chain_rechecks_commits_index_and_unrelated_refs() {
    for attack in ["head log", "index", "other ref", "commit parent"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["switch", "-c", "draft"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-m", "review"]);
        commit(&owner, "README.md", b"intermediate", "Intermediate");
        let intermediate = String::from_utf8(tip(&owner, "review")).unwrap();
        commit(&owner, "README.md", b"final", "Final");
        run(&owner, &["branch", "-m", "ready"]);
        let git = owner.profile.repository().join(".git");
        match attack {
            "head log" => {
                let path = git.join("logs/HEAD");
                let log = fs::read_to_string(&path).unwrap();
                fs::write(
                    path,
                    log.replace("commit: Intermediate", "commit: Different"),
                )
                .unwrap();
            }
            "index" => fs::write(git.join("index"), b"invalid").unwrap(),
            "other ref" => fs::write(git.join("refs/heads/main"), tip(&owner, "ready")).unwrap(),
            _ => {
                // Matching logs alone cannot authorize skipping a real parent.
                let main = String::from_utf8(tip(&owner, "main")).unwrap();
                for name in ["logs/HEAD", "logs/refs/heads/ready"] {
                    let path = git.join(name);
                    let log = fs::read_to_string(&path).unwrap();
                    let mut lines = log
                        .split_inclusive('\n')
                        .filter(|line| !line.contains("commit: Intermediate"))
                        .collect::<String>();
                    lines = lines.replace(intermediate.trim(), main.trim());
                    fs::write(path, lines).unwrap();
                }
            }
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        finish(owner);
    }
}
