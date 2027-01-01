//! An earlier branch can still be in transit when its source is reused.
use super::*;

#[test]
fn restart_tracks_overlapping_intermediate_moves_and_commits() {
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

    run(&owner, &["branch", "-m", "beta", "review/middle"]);
    run(&owner, &["branch", "-m", "gamma", "review/last"]);
    run(&owner, &["branch", "-m", "review/last", "beta"]);
    run(&owner, &["branch", "-m", "review/first"]);
    commit(&owner, "README.md", b"first", "First");
    let first = tip(&owner, "review/first");
    run(&owner, &["switch", "review/middle"]);
    commit(&owner, "README.md", b"middle", "Middle");
    let middle = tip(&owner, "review/middle");
    run(&owner, &["branch", "-m", "ready"]);
    run(&owner, &["branch", "-m", "alpha"]);
    run(&owner, &["switch", "beta"]);
    commit(&owner, "README.md", b"last", "Last");
    let last = tip(&owner, "beta");
    run(&owner, &["switch", "review/first"]);
    run(&owner, &["branch", "-m", "published"]);

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "published");
    for (name, hash, content) in [
        ("published", first, "first"),
        ("alpha", middle, "middle"),
        ("beta", last, "last"),
    ] {
        if name != "published" {
            run(&owner, &["switch", name]);
        }
        assert_eq!(
            current(&mut reopened).unwrap().value,
            json!({"branch":name})
        );
        assert_eq!(tip(&owner, name), hash);
        assert_eq!(
            fs::read(owner.profile.repository().join("README.md")).unwrap(),
            content.as_bytes()
        );
    }
    drop(reopened);
    finish(owner);
}

#[test]
fn inactive_indirect_moves_revoke_a_preview_even_with_equal_tips() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "gamma"] {
        run(&owner, &["branch", name]);
    }
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&head).unwrap();
    for (from, to) in [
        ("beta", "pending"),
        ("gamma", "queue"),
        ("alpha", "draft"),
        ("pending", "alpha"),
        ("queue", "beta"),
        ("draft", "ready"),
        ("ready", "published"),
    ] {
        run(&owner, &["branch", "-m", from, to]);
    }
    assert_eq!(fs::read(head).unwrap(), before);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    let branches = call(
        &mut store,
        "project:listBranches",
        &json!({"projectId":"dev-project"}),
    )
    .unwrap();
    assert_eq!(
        branches.value["branches"],
        json!([
            "alpha",
            "beta",
            "feature/tauri-dev-shell",
            "main",
            "published"
        ])
    );
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn missing_or_forged_attached_intermediate_rename_blocks_restart() {
    for missing in [true, false] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "alpha"]);
        run(&owner, &["switch", "-c", "beta"]);
        current(&mut store).unwrap();
        let path = owner.profile.repository().join(".git/logs/HEAD");
        let prior = fs::read_to_string(&path).unwrap();
        run(&owner, &["branch", "-m", "review"]);
        let middle = fs::read_to_string(&path).unwrap();
        run(&owner, &["branch", "-m", "alpha", "published"]);
        run(&owner, &["branch", "-m", "alpha"]);
        let log = fs::read_to_string(&path).unwrap();
        let forged = if missing {
            log.replacen(&middle, &prior, 1)
        } else {
            log.replace("refs/heads/review", "refs/heads/substitute")
        };
        assert_ne!(log, forged);
        fs::write(path, forged).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict));
        drop(store);
        assert!(owner.bootstrap(2).is_err());
        finish(owner);
    }
}

#[test]
fn two_owners_in_one_open_chain_can_share_only_an_exact_intermediate_name() {
    for alias in ["shared", "SHARED", "shared/child"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "alpha"]);
        run(&owner, &["branch", "beta"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-m", "alpha", "shared"]);
        run(&owner, &["branch", "-m", "shared", "published"]);
        run(&owner, &["branch", "-m", "beta", alias]);
        run(&owner, &["branch", "-m", alias, "alpha"]);
        if alias == "shared" {
            assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
            drop(store);
        } else {
            assert_eq!(current(&mut store), Err(Error::Conflict), "{alias}");
            drop(store);
            assert!(owner.bootstrap(2).is_err(), "{alias}");
        }
        finish(owner);
    }
}

#[test]
fn checkout_cannot_revisit_the_previous_owner_after_a_name_is_filled() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["switch", "-c", "beta"]);
    commit(&owner, "README.md", b"replacement", "Diverge");
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "alpha", "review"]);
    run(&owner, &["branch", "-m", "ready"]);
    run(&owner, &["branch", "-m", "alpha"]);
    run(&owner, &["switch", "main"]);
    run(&owner, &["switch", "review"]);
    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-m", "review", "published"]);

    // Keep every hash and the final HEAD intact. The attached rename
    // proves alpha already belonged to the replacement at this checkout.
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let log = fs::read_to_string(&head).unwrap();
    let forged = log
        .replace("from main to review", "from main to alpha")
        .replace("from review to main", "from alpha to main");
    assert_ne!(log, forged);
    fs::write(head, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn next_checkout_disambiguates_equal_tips_while_original_owner_is_in_transit() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta"] {
        run(&owner, &["branch", name]);
    }
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "alpha", "review"]);
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    // Only the replacement can be checked out here. The original cannot
    // silently move to review while it is attached.
    run(&owner, &["switch", "alpha"]);
    run(&owner, &["switch", "review"]);
    run(&owner, &["branch", "-m", "published"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"published"})
    );
    drop(store);
    finish(owner);
}

#[test]
fn restart_follows_both_commits_made_under_one_open_chain_temporary_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "beta"]);
    run(&owner, &["switch", "-c", "alpha"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "-m", "shared"]);
    commit(&owner, "README.md", b"original", "Original");
    let original = tip(&owner, "shared");
    run(&owner, &["switch", "beta"]);
    run(&owner, &["branch", "-m", "shared", "waiting"]);
    run(&owner, &["branch", "-m", "shared"]);
    commit(&owner, "README.md", b"replacement", "Replacement");
    let replacement = tip(&owner, "shared");
    run(&owner, &["branch", "-m", "alpha"]);
    run(&owner, &["branch", "-m", "waiting", "published"]);

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "alpha");
    assert_eq!(tip(&owner, "alpha"), replacement);
    assert_eq!(tip(&owner, "published"), original);
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"replacement"
    );
    drop(reopened);
    finish(owner);
}

#[test]
fn the_original_owner_must_leave_before_the_next_branch_enters() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "beta"]);
    run(&owner, &["switch", "-c", "alpha"]);
    current(&mut store).unwrap();

    run(&owner, &["branch", "-m", "hold-one"]);
    commit(&owner, "README.md", b"first", "First");
    run(&owner, &["switch", "beta"]);
    run(&owner, &["branch", "-m", "hold-two"]);
    commit(&owner, "README.md", b"second", "Second");
    run(&owner, &["branch", "-m", "alpha"]);
    run(&owner, &["switch", "hold-one"]);
    run(&owner, &["branch", "-m", "published"]);

    // The original must still be on hold-one at the last checkout.
    // Reusing that name for the second commit would require two owners.
    let logs = owner.profile.repository().join(".git/logs");
    for path in [logs.join("HEAD"), logs.join("refs/heads/alpha")] {
        let log = fs::read_to_string(&path).unwrap();
        let forged = log.replace("hold-two", "hold-one");
        assert_ne!(log, forged);
        fs::write(path, forged).unwrap();
    }
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}
