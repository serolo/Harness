//! A temporary owner must depart before the new branch takes its name.
use super::*;

#[test]
fn inactive_rename_through_a_later_creation_name_expires_the_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&head).unwrap();
    run(&owner, &["branch", "-m", "draft", "future"]);
    run(&owner, &["branch", "-m", "future", "ready"]);
    run(&owner, &["branch", "future", "ready"]);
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
fn restart_keeps_commits_with_the_temporary_owner_and_the_new_branch() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "-m", "draft", "future"]);
    run(&owner, &["switch", "future"]);
    commit(&owner, "README.md", b"temporary", "Temporary");
    let temporary = tip(&owner, "future");
    run(&owner, &["branch", "-m", "ready"]);
    run(&owner, &["switch", "-c", "future", "main"]);
    commit(&owner, "README.md", b"permanent", "Permanent");
    let permanent = tip(&owner, "future");

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "future");
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&readme).unwrap(), b"permanent");
    assert_eq!(tip(&owner, "future"), permanent);
    run(&owner, &["switch", "ready"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"ready"})
    );
    assert_eq!(fs::read(readme).unwrap(), b"temporary");
    assert_eq!(tip(&owner, "ready"), temporary);
    drop(reopened);
    finish(owner);
}

#[test]
fn a_temporary_owner_cannot_take_a_name_after_the_new_branch_is_checked_out() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    current(&mut store).unwrap();
    run(&owner, &["switch", "-c", "future", "main"]);
    run(&owner, &["switch", "draft"]);
    run(&owner, &["branch", "-m", "spare"]);
    run(&owner, &["branch", "-m", "ready"]);

    // Both owners have the same tip. The attached renames force draft's
    // first visit to future to follow the checkout of the permanent owner.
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

#[test]
fn a_temporary_name_cannot_alias_a_later_creation() {
    for alias in ["Future", "future/sub"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "draft"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-m", "draft", alias]);
        run(&owner, &["branch", "-m", alias, "ready"]);
        run(&owner, &["branch", "future", "main"]);
        assert_eq!(current(&mut store), Err(Error::Conflict), "{alias}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{alias}");
        finish(owner);
    }
}

#[test]
fn equal_tips_allow_checkout_of_each_owner_in_order() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "draft", "future"]);
    run(&owner, &["switch", "future"]);
    run(&owner, &["branch", "-m", "ready"]);
    run(&owner, &["switch", "-c", "future", "main"]);
    assert_eq!(tip(&owner, "ready"), tip(&owner, "future"));
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"future"})
    );
    drop(store);
    finish(owner);
}
