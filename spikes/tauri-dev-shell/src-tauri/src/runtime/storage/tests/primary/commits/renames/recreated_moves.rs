//! A new reflog can move away from a name that previously belonged to a deleted branch.
use super::*;

#[test]
fn inactive_recreation_and_rename_expire_the_old_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "topic", "main"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&head).unwrap();
    run(&owner, &["branch", "-d", "topic"]);
    run(&owner, &["branch", "topic", "main"]);
    run(&owner, &["branch", "-m", "topic", "ready"]);
    assert_eq!(fs::read(head).unwrap(), before);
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
fn restart_follows_both_commits_on_a_recreated_and_renamed_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "topic"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "topic"]);
    run(&owner, &["switch", "-c", "topic", "main"]);
    commit(&owner, "README.md", b"recreated", "Recreated");
    run(&owner, &["branch", "snapshot", "topic"]);
    let recreated = tip(&owner, "topic");
    run(&owner, &["branch", "-m", "review"]);
    run(&owner, &["branch", "-m", "published"]);
    commit(&owner, "README.md", b"published", "Published");
    let published = tip(&owner, "published");

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "published");
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&readme).unwrap(), b"published");
    assert_eq!(tip(&owner, "published"), published);
    assert_eq!(tip(&owner, "snapshot"), recreated);
    run(&owner, &["switch", "snapshot"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"snapshot"})
    );
    assert_eq!(fs::read(readme).unwrap(), b"recreated");
    drop(reopened);
    finish(owner);
}

#[test]
fn a_moved_replacement_cannot_hide_unmerged_loss_or_an_invalid_creation() {
    for case in ["unmerged", "missing", "self"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["switch", "-c", "topic"]);
        if case == "unmerged" {
            commit(&owner, "README.md", b"lost", "Unmerged");
        }
        run(&owner, &["switch", "main"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-D", "topic"]);
        run(&owner, &["branch", "topic", "main"]);
        run(&owner, &["branch", "-m", "topic", "ready"]);
        if case != "unmerged" {
            let path = owner
                .profile
                .repository()
                .join(".git/logs/refs/heads/ready");
            let log = fs::read_to_string(&path).unwrap();
            let source = if case == "self" { "topic" } else { "missing" };
            let forged = log.replace("Created from main", &format!("Created from {source}"));
            assert_ne!(log, forged);
            fs::write(path, forged).unwrap();
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{case}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{case}");
        finish(owner);
    }
}

#[test]
fn the_sealed_owner_cannot_return_after_its_replacement_moves() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "topic"]);
    run(&owner, &["branch", "spare"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-d", "topic"]);
    run(&owner, &["switch", "-c", "topic", "main"]);
    run(&owner, &["branch", "-m", "ready"]);
    run(&owner, &["switch", "spare"]);
    run(&owner, &["switch", "main"]);

    // The attached rename has already vacated topic. Equal tips cannot
    // justify a later checkout of the deleted owner.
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
fn checkout_before_deletion_uses_the_original_tip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "topic"]);
    commit(&owner, "README.md", b"advanced", "Advance main");
    current(&mut store).unwrap();
    let advanced = tip(&owner, "main");
    assert_ne!(tip(&owner, "topic"), advanced);
    run(&owner, &["switch", "topic"]);
    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "topic"]);
    run(&owner, &["switch", "-c", "topic", "main"]);
    run(&owner, &["branch", "-m", "ready"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"ready"})
    );
    assert_eq!(tip(&owner, "ready"), advanced);
    drop(store);
    finish(owner);
}

#[test]
fn recreated_parent_can_move_after_creation_from_its_earlier_child() {
    for end in ["published", "topic", "other"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "topic"]);
        run(&owner, &["branch", "other"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "child", "topic"]);
        run(&owner, &["branch", "-d", "topic"]);
        run(&owner, &["switch", "-c", "topic", "child"]);
        commit(&owner, "README.md", b"new", "Replacement");
        let replacement = tip(&owner, "topic");
        run(&owner, &["branch", "-m", "holding"]);
        if end == "other" {
            run(&owner, &["branch", "-m", "other", "topic"]);
        }
        run(&owner, &["branch", "-m", end]);
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":end}),
            "{end}"
        );
        assert_eq!(tip(&owner, end), replacement);
        assert_ne!(tip(&owner, "child"), replacement);
        drop(store);
        finish(owner);
    }
}

#[test]
fn an_attached_original_cannot_be_replaced_without_switching_away() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "topic"]);
    current(&mut store).unwrap();
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let prefix = fs::read(&head).unwrap();
    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "topic"]);
    run(&owner, &["switch", "-c", "topic", "main"]);
    let offset = fs::read(&head).unwrap().len();
    run(&owner, &["branch", "-m", "published"]);
    let log = fs::read(&head).unwrap();
    fs::write(head, [prefix.as_slice(), &log[offset..]].concat()).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_new_tip_checkout_rules_out_the_original_even_before_rename() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "topic"]);
    run(&owner, &["branch", "spare"]);
    commit(&owner, "README.md", b"advanced", "Advance");
    current(&mut store).unwrap();
    run(&owner, &["branch", "-d", "topic"]);
    run(&owner, &["switch", "-c", "topic", "main"]);
    run(&owner, &["switch", "main"]);
    run(&owner, &["switch", "spare"]);
    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-m", "topic", "published"]);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let log = fs::read_to_string(&head).unwrap();
    assert!(log.contains("spare"));
    fs::write(head, log.replace("spare", "topic")).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_later_replacement_cannot_supply_the_checkout_that_frees_its_name() {
    for refill in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "topic"]);
        commit(&owner, "README.md", b"advanced", "Advance");
        run(&owner, &["switch", "topic"]);
        current(&mut store).unwrap();
        run(&owner, &["switch", "-c", "child", "main"]);
        run(&owner, &["branch", "-d", "topic"]);
        run(&owner, &["branch", "topic", "main"]);
        run(&owner, &["branch", "-m", "topic", "ready"]);
        if refill {
            run(&owner, &["branch", "-m", "topic"]);
        }
        let name = if refill { "topic" } else { "child" };
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads")
            .join(name);
        let log = fs::read_to_string(&path).unwrap();
        let forged = log.replace("Created from main", "Created from topic");
        assert_ne!(log, forged);
        fs::write(path, forged).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict));
        drop(store);
        assert!(owner.bootstrap(2).is_err());
        finish(owner);
    }
}

#[test]
fn a_recreated_source_keeps_its_starting_tip_after_moving() {
    for checkout in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "topic"]);
        commit(&owner, "README.md", b"advanced", "Advance");
        current(&mut store).unwrap();
        run(&owner, &["branch", "-d", "topic"]);
        run(&owner, &["branch", "topic", "main"]);
        run(&owner, &["branch", "child", "topic"]);
        run(&owner, &["branch", "-m", "topic", "published"]);
        run(&owner, &["switch", "published"]);
        if checkout {
            run(&owner, &["switch", "child"]);
        }
        let expected = if checkout { "child" } else { "published" };
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":expected})
        );
        drop(store);
        finish(owner);
    }
}
