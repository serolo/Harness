//! Multiple branches may leave their original names before any reaches its destination.
use super::*;

#[test]
fn restart_restores_a_rotation_with_several_branches_in_transit() {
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

    run(&owner, &["branch", "-m", "hold/first"]);
    run(&owner, &["branch", "-m", "beta", "hold/second"]);
    commit(&owner, "README.md", b"first", "First");
    let first = tip(&owner, "hold/first");
    run(&owner, &["switch", "hold/second"]);
    run(&owner, &["branch", "-m", "gamma", "hold/third"]);
    run(&owner, &["branch", "-m", "review/second"]);
    commit(&owner, "README.md", b"second", "Second");
    let second = tip(&owner, "review/second");
    run(&owner, &["branch", "-m", "hold/first", "review/first"]);
    run(&owner, &["switch", "hold/third"]);
    run(&owner, &["branch", "-m", "beta"]);
    commit(&owner, "README.md", b"third", "Third");
    let third = tip(&owner, "beta");
    run(&owner, &["branch", "-m", "review/first", "gamma"]);
    run(&owner, &["switch", "review/second"]);
    run(&owner, &["branch", "-m", "alpha"]);

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "alpha");
    for (name, hash, contents) in [
        ("alpha", second, "second"),
        ("beta", third, "third"),
        ("gamma", first, "first"),
    ] {
        if name != "alpha" {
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
fn inactive_swap_through_several_names_expires_an_equal_tip_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["branch", "beta"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&head).unwrap();
    for (from, to) in [
        ("alpha", "first"),
        ("first", "second"),
        ("beta", "alpha"),
        ("second", "third"),
        ("third", "beta"),
    ] {
        run(&owner, &["branch", "-m", from, to]);
    }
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
fn attached_move_between_temporary_names_requires_its_original_head_records() {
    for missing in [true, false] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "beta"]);
        run(&owner, &["switch", "-c", "alpha"]);
        current(&mut store).unwrap();
        let path = owner.profile.repository().join(".git/logs/HEAD");
        run(&owner, &["branch", "-m", "draft"]);
        run(&owner, &["branch", "-m", "beta", "alpha"]);
        let prior = fs::read_to_string(&path).unwrap();
        run(&owner, &["branch", "-m", "review"]);
        let middle = fs::read_to_string(&path).unwrap();
        run(&owner, &["branch", "-m", "beta"]);
        let log = fs::read_to_string(&path).unwrap();
        let forged = if missing {
            log.replacen(&middle, &prior, 1)
        } else {
            log.replace("refs/heads/review", "refs/heads/other")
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
fn two_logs_in_a_swap_can_reuse_only_the_exact_temporary_name() {
    for (first, second, alias) in [
        ("alpha", "beta", "shared"),
        ("beta", "alpha", "shared"),
        ("alpha", "beta", "SHARED"),
        ("alpha", "beta", "shared/child"),
    ] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "alpha"]);
        run(&owner, &["branch", "beta"]);
        current(&mut store).unwrap();
        for (from, to) in [
            (first, "shared"),
            ("shared", "holding"),
            (second, alias),
            (alias, first),
            ("holding", second),
        ] {
            run(&owner, &["branch", "-m", from, to]);
        }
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
fn restart_restores_two_commits_made_by_different_owners_of_the_same_temporary_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "beta"]);
    run(&owner, &["switch", "-c", "alpha"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "-m", "shared"]);
    commit(&owner, "README.md", b"one", "One");
    let first = tip(&owner, "shared");
    run(&owner, &["switch", "beta"]);
    run(&owner, &["branch", "-m", "shared", "holding"]);
    run(&owner, &["branch", "-m", "shared"]);
    commit(&owner, "README.md", b"two", "Two");
    let second = tip(&owner, "shared");
    run(&owner, &["branch", "-m", "alpha"]);
    run(&owner, &["branch", "-m", "holding", "beta"]);

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "alpha");
    assert_eq!(tip(&owner, "alpha"), second);
    assert_eq!(tip(&owner, "beta"), first);
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"two"
    );
    drop(reopened);
    finish(owner);
}

#[test]
fn a_single_owner_can_return_to_a_temporary_name_before_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["branch", "beta"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "alpha", "shared"]);
    run(&owner, &["branch", "-m", "shared", "holding"]);
    run(&owner, &["branch", "-m", "holding", "shared"]);
    run(&owner, &["switch", "shared"]);
    commit(&owner, "README.md", b"returned", "Returned");
    let returned = tip(&owner, "shared");
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["branch", "-m", "beta"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"beta"}));
    assert_eq!(tip(&owner, "beta"), returned);
    assert_eq!(tip(&owner, "alpha"), tip(&owner, "main"));
    drop(store);
    finish(owner);
}

#[test]
fn two_owners_cannot_both_need_the_same_name_before_either_can_leave_it() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["branch", "beta"]);
    current(&mut store).unwrap();
    for (from, to) in [
        ("alpha", "shared"),
        ("shared", "holding"),
        ("beta", "shared"),
        ("shared", "alpha"),
        ("holding", "beta"),
    ] {
        run(&owner, &["branch", "-m", from, to]);
    }
    // Remove the only move that freed shared. Each log is individually
    // consistent, but neither owner can reach its destination first.
    let path = owner.profile.repository().join(".git/logs/refs/heads/beta");
    let log = fs::read_to_string(&path).unwrap();
    let forged = log
        .split_inclusive('\n')
        .filter(|line| !line.ends_with("refs/heads/shared to refs/heads/holding\n"))
        .collect::<String>()
        .replace(
            "refs/heads/holding to refs/heads/beta",
            "refs/heads/shared to refs/heads/beta",
        );
    assert_eq!(forged.lines().count() + 1, log.lines().count());
    assert!(!forged.contains("refs/heads/holding"));
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn three_owners_can_use_the_same_name_and_check_out_the_last_one() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "gamma"] {
        run(&owner, &["branch", name]);
    }
    current(&mut store).unwrap();
    for (from, to) in [
        ("alpha", "shared"),
        ("shared", "holding"),
        ("beta", "shared"),
        ("shared", "alpha"),
        ("gamma", "shared"),
    ] {
        run(&owner, &["branch", "-m", from, to]);
    }
    run(&owner, &["switch", "shared"]);
    commit(&owner, "README.md", b"gamma", "Gamma");
    let gamma = tip(&owner, "shared");
    run(&owner, &["branch", "-m", "beta"]);
    run(&owner, &["branch", "-m", "holding", "gamma"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"beta"}));
    assert_eq!(tip(&owner, "beta"), gamma);
    assert_eq!(tip(&owner, "gamma"), tip(&owner, "main"));
    drop(store);
    finish(owner);
}

#[test]
fn a_new_owner_can_inherit_the_name_it_later_reuses() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "alpha", "shared"]);
    run(&owner, &["branch", "beta", "shared"]);
    run(&owner, &["branch", "-m", "shared", "holding"]);
    run(&owner, &["branch", "-m", "beta", "shared"]);
    run(&owner, &["switch", "shared"]);
    run(&owner, &["branch", "-m", "alpha"]);
    run(&owner, &["branch", "-m", "holding", "beta"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"alpha"})
    );
    drop(store);
    finish(owner);
}

#[test]
fn a_commit_selects_the_new_owner_that_needs_an_independent_round_trip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "beta"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft", "main"]);
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["branch", "alpha", "review"]);
    run(&owner, &["branch", "-m", "review", "draft"]);
    run(&owner, &["branch", "-m", "alpha", "shared"]);
    run(&owner, &["switch", "shared"]);
    commit(&owner, "README.md", b"alpha", "Alpha");
    let alpha = tip(&owner, "shared");
    run(&owner, &["switch", "draft"]);
    run(&owner, &["branch", "-m", "shared", "holding"]);
    run(&owner, &["branch", "-m", "beta", "shared"]);
    run(&owner, &["branch", "-m", "shared", "alpha"]);
    run(&owner, &["branch", "-m", "holding", "beta"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"draft"})
    );
    assert_eq!(tip(&owner, "beta"), alpha);
    drop(store);
    finish(owner);
}
