//! The fixture owner creates a branch while other local refs move or disappear.
use super::*;

#[test]
fn restart_restores_a_new_branch_created_on_a_renamed_tip_after_merged_deletion() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "done"]);
    run(&owner, &["switch", "-c", "draft"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "-m", "published"]);
    commit(&owner, "README.md", b"published", "Publish");
    let published = tip(&owner, "published");
    run(&owner, &["switch", "-c", "next/topic"]);
    run(&owner, &["branch", "-d", "done"]);
    commit(&owner, "README.md", b"next", "Continue");
    let next = tip(&owner, "next/topic");

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "next/topic");
    assert_eq!(row["baseBranch"], "main");
    assert_eq!(tip(&owner, "next/topic"), next);
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"next"
    );
    run(&owner, &["switch", "published"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"published"})
    );
    assert_eq!(tip(&owner, "published"), published);
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"published"
    );
    drop(reopened);
    finish(owner);
}

#[test]
fn inactive_creations_from_head_and_a_swapped_branch_retire_the_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "done"]);
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["switch", "-c", "beta"]);
    commit(&owner, "README.md", b"topic", "Topic");
    let topic = tip(&owner, "beta");
    run(&owner, &["switch", "main"]);
    let main = tip(&owner, "main");
    assert_ne!(main, topic);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let log = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&log).unwrap();

    run(&owner, &["branch", "-m", "alpha", "holding"]);
    run(&owner, &["branch", "new/base"]);
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["branch", "-d", "done"]);
    run(&owner, &["branch", "-m", "holding", "beta"]);
    run(&owner, &["branch", "new/topic", "alpha"]);
    assert_eq!(fs::read(log).unwrap(), before);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    let list = call(
        &mut store,
        "project:listBranches",
        &json!({"projectId":"dev-project"}),
    )
    .unwrap();
    assert_eq!(
        list.value["branches"],
        json!([
            "alpha",
            "beta",
            "feature/tauri-dev-shell",
            "main",
            "new/base",
            "new/topic"
        ])
    );
    assert_eq!(tip(&owner, "new/base"), main);
    assert_eq!(tip(&owner, "new/topic"), topic);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn rename_and_deletion_cannot_authorize_unverified_creation_records() {
    for attack in ["missing", "duplicate", "unknown", "circular"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        for name in ["draft", "done"] {
            run(&owner, &["branch", name]);
        }
        current(&mut store).unwrap();
        run(&owner, &["branch", "-m", "draft", "published"]);
        run(&owner, &["branch", "first", "main"]);
        run(&owner, &["branch", "-d", "done"]);
        if attack == "circular" {
            run(&owner, &["branch", "second", "first"]);
        }
        let log = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/first");
        let line = fs::read_to_string(&log).unwrap();
        assert!(line.ends_with("branch: Created from main\n"));
        match attack {
            "missing" => fs::remove_file(&log).unwrap(),
            "duplicate" => fs::write(&log, line.repeat(2)).unwrap(),
            "unknown" => fs::write(&log, line.replace("from main", "from missing")).unwrap(),
            _ => fs::write(&log, line.replace("from main", "from second")).unwrap(),
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        finish(owner);
    }
}

#[test]
fn a_renamed_inactive_tip_cannot_impersonate_head_as_the_creation_source() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "done"]);
    run(&owner, &["switch", "-c", "draft"]);
    commit(&owner, "README.md", b"draft", "Draft only");
    run(&owner, &["switch", "main"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "draft", "published"]);
    run(&owner, &["branch", "-d", "done"]);
    run(&owner, &["branch", "new", "published"]);
    let log = owner.profile.repository().join(".git/logs/refs/heads/new");
    let line = fs::read_to_string(&log).unwrap();
    assert!(line.ends_with("branch: Created from published\n"));
    fs::write(&log, line.replace("from published", "from HEAD")).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn inactive_creation_can_use_a_temporary_name_that_later_disappears() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "retired"]);
    run(&owner, &["switch", "-c", "draft"]);
    commit(&owner, "README.md", b"work", "Work");
    let expected = tip(&owner, "draft");
    run(&owner, &["switch", "main"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["branch", "snapshot", "review"]);
    run(&owner, &["branch", "-d", "retired"]);
    run(&owner, &["branch", "-m", "review", "published"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    assert_eq!(tip(&owner, "snapshot"), expected);
    drop(store);
    finish(owner);
}

#[test]
fn checkout_can_start_from_a_verified_inactive_move_before_later_commits() {
    for swap in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "retired"]);
        if swap {
            run(&owner, &["branch", "published"]);
        }
        run(&owner, &["switch", "-c", "draft"]);
        commit(&owner, "README.md", b"base", "Base");
        let base = tip(&owner, "draft");
        run(&owner, &["switch", "main"]);
        current(&mut store).unwrap();
        if swap {
            run(&owner, &["branch", "-m", "published", "holding"]);
        }
        run(&owner, &["branch", "-m", "draft", "published"]);
        run(&owner, &["switch", "-c", "follow-up", "published"]);
        if swap {
            run(&owner, &["branch", "-m", "holding", "draft"]);
        }
        run(&owner, &["branch", "-d", "retired"]);
        run(&owner, &["switch", "published"]);
        commit(&owner, "README.md", b"later", "Later");
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":"published"})
        );
        assert_eq!(tip(&owner, "follow-up"), base);
        drop(store);
        finish(owner);
    }
}

#[test]
fn later_attached_rename_cannot_supply_an_earlier_checkout_source() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "retired"]);
    run(&owner, &["switch", "-c", "draft"]);
    current(&mut store).unwrap();
    run(&owner, &["switch", "-c", "new"]);
    run(&owner, &["switch", "draft"]);
    run(&owner, &["branch", "-m", "published"]);
    run(&owner, &["branch", "-d", "retired"]);
    let path = owner.profile.repository().join(".git/logs/refs/heads/new");
    let original = fs::read_to_string(&path).unwrap();
    let forged = original.replace("Created from HEAD", "Created from published");
    assert_ne!(original, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn checkout_accepts_a_source_that_disappeared_before_an_intervening_switch() {
    for swap in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "retired"]);
        if swap {
            run(&owner, &["branch", "published"]);
        }
        run(&owner, &["switch", "-c", "draft"]);
        commit(&owner, "README.md", b"base", "Base");
        let base = tip(&owner, "draft");
        run(&owner, &["switch", "main"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-m", "draft", "review"]);
        run(&owner, &["branch", "snapshot", "review"]);
        if swap {
            run(&owner, &["branch", "-m", "published", "draft"]);
        }
        run(&owner, &["branch", "-m", "review", "published"]);
        run(&owner, &["branch", "-d", "retired"]);
        run(&owner, &["switch", "published"]);
        commit(&owner, "README.md", b"advanced", "Advance");
        run(&owner, &["switch", "snapshot"]);
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":"snapshot"})
        );
        assert_eq!(tip(&owner, "snapshot"), base);
        drop(store);
        finish(owner);
    }
}

#[test]
fn a_new_branch_can_take_a_name_after_a_swap_and_a_second_borrower() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "draft"] {
        run(&owner, &["branch", name]);
    }
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "alpha", "review"]);
    run(&owner, &["switch", "review"]);
    commit(&owner, "README.md", b"swap", "Swap");
    let swapped = tip(&owner, "review");
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["branch", "-m", "beta"]);
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["switch", "review"]);
    commit(&owner, "README.md", b"draft", "Draft");
    let draft = tip(&owner, "review");
    run(&owner, &["branch", "-m", "published"]);
    run(&owner, &["switch", "-c", "review", "beta"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"review"})
    );
    assert_eq!(tip(&owner, "review"), swapped);
    assert_eq!(tip(&owner, "published"), draft);
    drop(store);
    finish(owner);
}

#[test]
fn a_temporary_visit_cannot_validate_an_inactive_creation_from_a_missing_source() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["branch", "-m", "review", "ready"]);
    run(&owner, &["branch", "review", "main"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/review");
    let log = fs::read_to_string(&path).unwrap();
    let forged = log.replace("Created from main", "Created from missing");
    assert_ne!(log, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn new_owner_can_switch_directly_to_an_equal_tip_former_borrower() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "draft", "future"]);
    run(&owner, &["branch", "-m", "future", "ready"]);
    run(&owner, &["switch", "-c", "future", "ready"]);
    run(&owner, &["switch", "ready"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"ready"})
    );
    drop(store);
    finish(owner);
}

#[test]
fn new_owner_cannot_supply_its_own_borrower() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "future", "main"]);
    run(&owner, &["branch", "draft", "future"]);
    run(&owner, &["branch", "-m", "draft", "spare"]);
    run(&owner, &["branch", "-m", "spare", "ready"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/ready");
    let log = fs::read_to_string(&path).unwrap();
    assert!(log.contains("spare"));
    fs::write(path, log.replace("spare", "future")).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn child_checkout_cannot_use_a_later_creation_before_the_first_visit() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "draft"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "future", "main"]);
    run(&owner, &["switch", "-c", "child", "future"]);
    run(&owner, &["switch", "draft"]);
    run(&owner, &["branch", "-m", "spare"]);
    run(&owner, &["branch", "-m", "ready"]);
    let logs = owner.profile.repository().join(".git/logs");
    for path in [logs.join("HEAD"), logs.join("refs/heads/ready")] {
        let log = fs::read_to_string(&path).unwrap();
        assert!(log.contains("spare"));
        fs::write(path, log.replace("spare", "future")).unwrap();
    }
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}
