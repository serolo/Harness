//! A merged branch can release its name for later temporary visits.
use super::*;

#[test]
fn inactive_rename_through_a_deleted_name_expires_the_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    run(&owner, &["branch", "retired"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&head).unwrap();
    run(&owner, &["branch", "-d", "retired"]);
    run(&owner, &["branch", "-m", "draft", "retired"]);
    run(&owner, &["branch", "-m", "retired", "ready"]);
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
fn restart_distinguishes_the_deleted_checkout_from_its_temporary_successor() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    run(&owner, &["switch", "-c", "retired"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "retired"]);
    run(&owner, &["branch", "-m", "draft", "retired"]);
    run(&owner, &["switch", "retired"]);
    commit(&owner, "README.md", b"survivor", "Survivor");
    let survivor = tip(&owner, "retired");
    run(&owner, &["branch", "-m", "published"]);

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "published");
    assert_eq!(tip(&owner, "published"), survivor);
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"survivor"
    );
    let list = call(
        &mut reopened,
        "project:listBranches",
        &json!({"projectId":"dev-project"}),
    )
    .unwrap();
    assert_eq!(
        list.value["branches"],
        json!(["feature/tauri-dev-shell", "main", "published"])
    );
    drop(reopened);
    finish(owner);
}

#[test]
fn temporary_visits_do_not_authorize_unmerged_loss_or_aliases() {
    for name in ["retired", "Retired", "retired/sub"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "draft"]);
        run(&owner, &["switch", "-c", "retired"]);
        if name == "retired" {
            commit(&owner, "README.md", b"lost", "Unmerged");
        }
        run(&owner, &["switch", "main"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-D", "retired"]);
        run(&owner, &["branch", "-m", "draft", name]);
        run(&owner, &["branch", "-m", name, "ready"]);
        assert_eq!(current(&mut store), Err(Error::Conflict), "{name}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{name}");
        finish(owner);
    }
}

#[test]
fn the_deleted_owner_cannot_return_after_a_temporary_visit() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "retired"]);
    run(&owner, &["switch", "-c", "draft"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "spare"]);
    run(&owner, &["branch", "-m", "ready"]);
    run(&owner, &["switch", "retired"]);
    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "retired"]);

    // HEAD forces both attached renames before the visit to the old
    // owner. Equal tips cannot justify bringing it back after release.
    let logs = owner.profile.repository().join(".git/logs");
    for path in [logs.join("HEAD"), logs.join("refs/heads/ready")] {
        let log = fs::read_to_string(&path).unwrap();
        assert!(log.contains("spare"));
        fs::write(path, log.replace("spare", "retired")).unwrap();
    }
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_swap_can_borrow_a_name_between_two_equal_tip_checkouts() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "topic"] {
        run(&owner, &["branch", name]);
    }
    current(&mut store).unwrap();
    run(&owner, &["switch", "topic"]);
    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "topic"]);
    run(&owner, &["branch", "-m", "alpha", "topic"]);
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["branch", "-m", "topic", "beta"]);
    run(&owner, &["switch", "-c", "topic", "beta"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"topic"})
    );
    drop(store);
    finish(owner);
}

#[test]
fn a_real_deletion_cannot_license_one_sided_replacement_of_another_branch() {
    for root in ["refs/heads", "logs/refs/heads"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "topic", "main"]);
        run(&owner, &["branch", "gone"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-d", "gone"]);
        let path = owner
            .profile
            .repository()
            .join(".git")
            .join(root)
            .join("topic");
        let replacement = path.with_file_name("replacement");
        fs::copy(&path, &replacement).unwrap();
        fs::rename(replacement, path).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict), "{root}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{root}");
        finish(owner);
    }
}
