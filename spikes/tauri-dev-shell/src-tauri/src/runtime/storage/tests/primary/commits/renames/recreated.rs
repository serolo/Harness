//! A deletion and later creation can leave the same name in both snapshots.
use super::*;

#[test]
fn inactive_recreation_at_the_same_tip_expires_the_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "topic", "main"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&head).unwrap();
    let original = tip(&owner, "topic");
    run(&owner, &["branch", "-d", "topic"]);
    run(&owner, &["branch", "topic", "main"]);
    assert_eq!(fs::read(head).unwrap(), before);
    assert_eq!(tip(&owner, "topic"), original);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn direct_recreation_can_change_the_tip_of_the_initial_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "topic"]);
    run(&owner, &["switch", "-c", "source"]);
    commit(&owner, "README.md", b"advanced", "Advance source");
    let advanced = tip(&owner, "source");
    run(&owner, &["switch", "topic"]);
    current(&mut store).unwrap();
    assert_ne!(tip(&owner, "topic"), advanced);

    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "topic"]);
    run(&owner, &["switch", "-c", "topic", "source"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"topic"})
    );
    assert_eq!(tip(&owner, "topic"), advanced);
    commit(&owner, "README.md", b"next", "Continue");
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"topic"})
    );
    drop(store);
    finish(owner);
}

#[test]
fn restart_separates_the_original_checkout_borrower_and_recreated_branch() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    run(&owner, &["switch", "-c", "topic"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "topic"]);
    run(&owner, &["branch", "-m", "draft", "topic"]);
    run(&owner, &["switch", "topic"]);
    commit(&owner, "README.md", b"borrower", "Borrower");
    let borrower = tip(&owner, "topic");
    run(&owner, &["branch", "-m", "published"]);
    run(&owner, &["switch", "-c", "topic", "main"]);
    commit(&owner, "README.md", b"recreated", "Recreated");
    let recreated = tip(&owner, "topic");

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "topic");
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&readme).unwrap(), b"recreated");
    assert_eq!(tip(&owner, "topic"), recreated);
    run(&owner, &["switch", "published"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"published"})
    );
    assert_eq!(fs::read(readme).unwrap(), b"borrower");
    assert_eq!(tip(&owner, "published"), borrower);
    drop(reopened);
    finish(owner);
}

#[test]
fn recreating_a_name_cannot_hide_unmerged_loss_or_an_unknown_source() {
    for unmerged in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["switch", "-c", "topic"]);
        if unmerged {
            commit(&owner, "README.md", b"lost", "Unmerged");
        }
        run(&owner, &["switch", "main"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-D", "topic"]);
        run(&owner, &["branch", "topic", "main"]);
        if !unmerged {
            let path = owner
                .profile
                .repository()
                .join(".git/logs/refs/heads/topic");
            let log = fs::read_to_string(&path).unwrap();
            let forged = log.replace("Created from main", "Created from missing");
            assert_ne!(log, forged);
            fs::write(path, forged).unwrap();
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{unmerged}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{unmerged}");
        finish(owner);
    }
}

#[test]
fn inactive_borrower_can_release_the_name_before_equal_tip_recreation() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "topic"]);
    run(&owner, &["branch", "draft"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-d", "topic"]);
    run(&owner, &["branch", "-m", "draft", "topic"]);
    run(&owner, &["branch", "-m", "topic", "ready"]);
    run(&owner, &["switch", "-c", "topic", "ready"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"topic"})
    );
    assert_eq!(tip(&owner, "ready"), tip(&owner, "topic"));
    drop(store);
    finish(owner);
}

#[test]
fn a_checkout_cannot_return_to_the_sealed_tip_after_a_recreated_owner_commits() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "topic"]);
    run(&owner, &["branch", "spare"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-d", "topic"]);
    run(&owner, &["switch", "-c", "topic", "main"]);
    commit(&owner, "README.md", b"recreated", "Recreated");
    run(&owner, &["switch", "main"]);
    run(&owner, &["switch", "spare"]);
    run(&owner, &["switch", "main"]);
    let path = owner.profile.repository().join(".git/logs/HEAD");
    let log = fs::read_to_string(&path).unwrap();
    assert!(log.contains("spare"));
    fs::write(path, log.replace("spare", "topic")).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn self_checkout_cannot_prove_departure_from_a_deleted_owner() {
    for rename in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "draft"]);
        run(&owner, &["switch", "-c", "topic"]);
        current(&mut store).unwrap();
        let path = owner.profile.repository().join(".git/logs/HEAD");
        let prefix = fs::read_to_string(&path).unwrap();
        run(&owner, &["switch", "main"]);
        run(&owner, &["branch", "-d", "topic"]);
        if rename {
            run(&owner, &["branch", "-m", "draft", "ready"]);
        }
        run(&owner, &["switch", "-c", "topic", "main"]);
        let log = fs::read_to_string(&path).unwrap();
        let last = log
            .lines()
            .last()
            .unwrap()
            .replace("from main to topic", "from topic to topic");
        assert!(last.contains("from topic to topic"));
        fs::write(path, format!("{prefix}{last}\n")).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict));
        drop(store);
        assert!(owner.bootstrap(2).is_err());
        finish(owner);
    }
}

#[test]
fn nested_recreation_requires_preserving_surviving_siblings_parent() {
    for substitute in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "topic/item"]);
        if substitute {
            run(&owner, &["branch", "topic/sibling"]);
        }
        current(&mut store).unwrap();
        run(&owner, &["branch", "-d", "topic/item"]);
        run(&owner, &["branch", "topic/item", "main"]);
        if substitute {
            let dir = owner.profile.repository().join(".git/refs/heads/topic");
            let saved = dir.with_file_name("saved");
            fs::rename(&dir, &saved).unwrap();
            fs::create_dir(&dir).unwrap();
            for name in ["item", "sibling"] {
                fs::rename(saved.join(name), dir.join(name)).unwrap();
            }
            fs::remove_dir(saved).unwrap();
            assert_eq!(current(&mut store), Err(Error::Conflict));
        } else {
            assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
        }
        drop(store);
        finish(owner);
    }
}

#[test]
fn recreated_branch_can_depend_on_a_child_renamed_after_creation() {
    for borrow in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "topic"]);
        run(&owner, &["branch", "draft"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "child", "topic"]);
        run(&owner, &["branch", "-d", "topic"]);
        if borrow {
            run(&owner, &["branch", "-m", "draft", "topic"]);
            run(&owner, &["branch", "-m", "topic", "ready"]);
        }
        run(&owner, &["branch", "topic", "child"]);
        run(&owner, &["branch", "-m", "child", "published"]);
        run(&owner, &["switch", "topic"]);
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":"topic"})
        );
        assert_eq!(tip(&owner, "published"), tip(&owner, "topic"));
        drop(store);
        finish(owner);
    }
}

#[test]
fn two_recreated_branches_can_form_a_chain_from_the_first_sealed_tip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    // Only the old first branch can supply the later creation tip.
    // The old second is merged but points at an earlier commit.
    run(&owner, &["branch", "second"]);
    commit(&owner, "README.md", b"advanced", "Advance");
    run(&owner, &["branch", "first"]);
    assert_ne!(tip(&owner, "first"), tip(&owner, "second"));
    current(&mut store).unwrap();
    run(&owner, &["branch", "child", "first"]);
    run(&owner, &["branch", "-d", "second"]);
    run(&owner, &["branch", "second", "child"]);
    run(&owner, &["branch", "-d", "first"]);
    run(&owner, &["switch", "-c", "first", "second"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"first"})
    );
    drop(store);
    finish(owner);
}
