//! Observe all Git operations between two requests as one checkout revision.
use super::*;

#[test]
fn restart_follows_commits_on_both_sides_of_an_inactive_move() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "topic/draft"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "-m", "topic/review"]);
    run(&owner, &["switch", "main"]);
    commit(&owner, "README.md", b"published", "Publish");
    let main = tip(&owner, "main");
    run(&owner, &["branch", "-m", "topic/review", "release/ready"]);
    run(&owner, &["switch", "release/ready"]);
    commit(&owner, "README.md", b"revised", "Revise");
    let ready = tip(&owner, "release/ready");
    assert_ne!(main, ready);

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "release/ready");
    assert_eq!(row["baseBranch"], "main");
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&readme).unwrap(), b"revised");
    assert_eq!(tip(&owner, "main"), main);
    assert_eq!(tip(&owner, "release/ready"), ready);
    run(&owner, &["switch", "main"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"main"})
    );
    assert_eq!(fs::read(readme).unwrap(), b"published");
    drop(reopened);
    finish(owner);
}

#[test]
fn inactive_rename_then_switch_updates_index_and_retires_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    let draft = tip(&owner, "draft");
    commit(&owner, "main.txt", b"main only", "Main only");
    let main = tip(&owner, "main");
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    run(&owner, &["branch", "-m", "draft", "ready"]);
    run(&owner, &["switch", "ready"]);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"ready"})
    );
    assert!(!owner.profile.repository().join("main.txt").exists());
    assert_eq!(tip(&owner, "ready"), draft);
    assert_eq!(tip(&owner, "main"), main);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn attached_rename_then_switch_ends_on_main() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "draft"]);
    commit(&owner, "notes.md", b"topic only", "Notes");
    let draft = tip(&owner, "draft");
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "ready"]);
    run(&owner, &["switch", "main"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    let list = call(
        &mut store,
        "project:listBranches",
        &json!({"projectId":"dev-project"}),
    )
    .unwrap();
    assert_eq!(
        list.value["branches"],
        json!(["feature/tauri-dev-shell", "main", "ready"])
    );
    assert_eq!(tip(&owner, "ready"), draft);
    assert!(!owner.profile.repository().join("notes.md").exists());
    drop(store);
    finish(owner);
}

#[test]
fn switch_cannot_claim_a_renamed_branch_by_its_old_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "draft"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "ready"]);
    run(&owner, &["switch", "main"]);
    // All tips match, so only the branch-name sequence distinguishes this forgery.
    let path = owner.profile.repository().join(".git/logs/HEAD");
    let original = fs::read_to_string(&path).unwrap();
    let forged = original.replace("moving from ready to main", "moving from draft to main");
    assert_ne!(original, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn switch_back_after_inactive_round_trip_then_commit() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "draft"]);
    current(&mut store).unwrap();
    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["branch", "-m", "review", "draft"]);
    run(&owner, &["switch", "draft"]);
    commit(&owner, "changes.txt", b"updated", "Resume draft");
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"draft"})
    );
    assert_ne!(tip(&owner, "draft"), tip(&owner, "main"));
    drop(store);
    finish(owner);
}

#[test]
fn switch_sequence_rejects_unmatched_other_branch_commit_or_bad_index() {
    for attack in ["branch log", "index"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["switch", "-c", "draft"]);
        commit(&owner, "draft.txt", b"draft", "Draft");
        current(&mut store).unwrap();
        run(&owner, &["branch", "-m", "ready"]);
        run(&owner, &["switch", "main"]);
        let git = owner.profile.repository().join(".git");
        if attack == "branch log" {
            commit(&owner, "notes.txt", b"main", "Publish");
            let path = git.join("logs/refs/heads/main");
            let text = fs::read_to_string(&path).unwrap();
            let forged = text.replace("commit: Publish", "commit: Forged");
            assert_ne!(forged, text);
            fs::write(path, forged).unwrap();
        } else {
            fs::write(git.join("index"), b"invalid").unwrap();
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        finish(owner);
    }
}

#[test]
fn repeated_move_after_inactive_round_trip_uses_the_attached_sequence() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["branch", "-m", "review", "draft"]);
    run(&owner, &["switch", "draft"]);
    run(&owner, &["branch", "-m", "review"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"review"})
    );
    drop(store);
    finish(owner);
}
