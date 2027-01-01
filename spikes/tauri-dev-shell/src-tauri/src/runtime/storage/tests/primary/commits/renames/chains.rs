//! The owner moves each branch into the vacancy left by the previous rename.
use super::*;

#[test]
fn restart_follows_commits_and_checkouts_along_an_open_chain() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["beta", "gamma"] {
        run(&owner, &["branch", name]);
    }
    run(&owner, &["switch", "-c", "alpha"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "-m", "new/topic"]);
    commit(&owner, "README.md", b"first", "First");
    let first = tip(&owner, "new/topic");
    run(&owner, &["switch", "beta"]);
    commit(&owner, "README.md", b"middle", "Middle");
    let middle = tip(&owner, "beta");
    run(&owner, &["branch", "-m", "alpha"]);
    run(&owner, &["branch", "-m", "gamma", "beta"]);
    run(&owner, &["switch", "beta"]);
    commit(&owner, "README.md", b"last", "Last");
    let last = tip(&owner, "beta");

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "beta");
    for (name, hash, contents) in [
        ("beta", last, "last"),
        ("alpha", middle, "middle"),
        ("new/topic", first, "first"),
    ] {
        if name != "beta" {
            run(&owner, &["switch", name]);
        }
        assert_eq!(
            current(&mut reopened).unwrap().value,
            json!({"branch":name})
        );
        assert_eq!(tip(&owner, name), hash);
        assert_eq!(
            fs::read(owner.profile.repository().join("README.md")).unwrap(),
            contents.as_bytes()
        );
    }
    drop(reopened);
    finish(owner);
}

#[test]
fn inactive_chains_and_an_independent_move_revoke_the_preview_together() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "gamma", "delta", "draft"] {
        run(&owner, &["branch", name]);
    }
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&head).unwrap();
    for (old, new) in [
        ("alpha", "first"),
        ("gamma", "second"),
        ("draft", "published"),
        ("beta", "alpha"),
        ("delta", "gamma"),
    ] {
        run(&owner, &["branch", "-m", old, new]);
    }
    assert_eq!(fs::read(head).unwrap(), before);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    let project = json!({"projectId":"dev-project"});
    let list = call(&mut store, "project:listBranches", &project).unwrap();
    assert_eq!(
        list.value["branches"],
        json!([
            "alpha",
            "feature/tauri-dev-shell",
            "first",
            "gamma",
            "main",
            "published",
            "second"
        ])
    );
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn forged_second_log_cannot_claim_a_vacated_name_at_the_same_tip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "gamma"] {
        run(&owner, &["branch", name]);
    }
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "alpha", "first"]);
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["branch", "-m", "gamma", "beta"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/alpha");
    let original = fs::read_to_string(&path).unwrap();
    let forged = original.replace("renamed refs/heads/beta to", "renamed refs/heads/gamma to");
    assert_ne!(original, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn missing_head_records_cannot_make_an_attached_move_silent() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["switch", "-c", "beta"]);
    current(&mut store).unwrap();
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&head).unwrap();
    run(&owner, &["branch", "-m", "alpha", "first"]);
    run(&owner, &["branch", "-m", "alpha"]);
    assert_ne!(fs::read(&head).unwrap(), before);
    fs::write(head, before).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}
