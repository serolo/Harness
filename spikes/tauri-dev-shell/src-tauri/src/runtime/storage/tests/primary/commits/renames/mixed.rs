//! Closed rotations and independent moves observed in one profile delta.
use super::*;

#[test]
fn restore_follows_checkouts_between_a_rotation_and_a_rename_chain() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["beta", "gamma", "draft"] {
        run(&owner, &["branch", name]);
    }
    run(&owner, &["switch", "-c", "alpha"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "-m", "holding"]);
    commit(&owner, "README.md", b"rotation", "Rotation");
    let rotation = tip(&owner, "holding");
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["switch", "review"]);
    commit(&owner, "README.md", b"review", "Review");
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["switch", "holding"]);
    run(&owner, &["branch", "-m", "gamma", "beta"]);
    run(&owner, &["branch", "-m", "gamma"]);
    run(&owner, &["switch", "review"]);
    run(&owner, &["branch", "-m", "published/topic"]);
    commit(&owner, "README.md", b"published", "Publish");
    let published = tip(&owner, "published/topic");

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "published/topic");
    assert_eq!(row["baseBranch"], "main");
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&readme).unwrap(), b"published");
    run(&owner, &["switch", "gamma"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"gamma"})
    );
    assert_eq!(fs::read(readme).unwrap(), b"rotation");
    assert_eq!(tip(&owner, "gamma"), rotation);
    assert_eq!(tip(&owner, "published/topic"), published);
    drop(reopened);
    finish(owner);
}

fn swap(owner: &Storage) {
    run(owner, &["branch", "-m", "alpha", "holding"]);
    run(owner, &["branch", "-m", "beta", "alpha"]);
    run(owner, &["branch", "-m", "holding", "beta"]);
}

#[test]
fn inactive_swap_move_and_round_trip_retire_the_preview_together() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "draft", "stable"] {
        run(&owner, &["branch", name]);
    }
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let log = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&log).unwrap();
    run(&owner, &["branch", "-m", "stable", "away"]);
    swap(&owner);
    run(&owner, &["branch", "-m", "draft", "published"]);
    run(&owner, &["branch", "-m", "away", "stable"]);
    assert_eq!(fs::read(log).unwrap(), before);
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
            "beta",
            "feature/tauri-dev-shell",
            "main",
            "published",
            "stable"
        ])
    );
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn forged_independent_move_blocks_a_valid_swap_and_restart() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "draft"] {
        run(&owner, &["branch", name]);
    }
    run(&owner, &["switch", "alpha"]);
    current(&mut store).unwrap();
    swap(&owner);
    run(&owner, &["branch", "-m", "draft", "published"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/published");
    let original = fs::read_to_string(&path).unwrap();
    let forged = original.replace("renamed refs/heads/draft to", "renamed refs/heads/alpha to");
    assert_ne!(original, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn swap_and_open_chain_can_share_an_observation() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "first", "second"] {
        run(&owner, &["branch", name]);
    }
    current(&mut store).unwrap();
    swap(&owner);
    run(&owner, &["branch", "-m", "first", "free"]);
    run(&owner, &["branch", "-m", "second", "first"]);
    run(&owner, &["switch", "free"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"free"}));
    drop(store);
    finish(owner);
}

#[test]
fn an_independent_move_can_reuse_an_exact_temporary_name_after_a_swap() {
    for alias in ["holding", "HOLDING", "holding/child"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        for name in ["alpha", "beta", "gamma"] {
            run(&owner, &["branch", name]);
        }
        current(&mut store).unwrap();
        swap(&owner);
        run(&owner, &["branch", "-m", "gamma", alias]);
        run(&owner, &["branch", "-m", alias, "delta"]);
        if alias == "holding" {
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
fn valid_swap_cannot_hide_an_overwritten_destination_or_recreated_source() {
    for overwrite in [true, false] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        for name in ["alpha", "beta", "first", "second"] {
            run(&owner, &["branch", name]);
        }
        if overwrite {
            run(&owner, &["branch", "target"]);
        }
        current(&mut store).unwrap();
        swap(&owner);
        run(&owner, &["branch", "-M", "first", "target"]);
        run(&owner, &["branch", "-m", "second", "first"]);
        if !overwrite {
            run(&owner, &["branch", "second"]);
        }
        assert_eq!(current(&mut store), Err(Error::Conflict));
        drop(store);
        assert!(owner.bootstrap(2).is_err());
        finish(owner);
    }
}

#[test]
fn an_open_chain_and_a_swap_can_take_turns_using_holding() {
    for swap_first in [true, false] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        for name in ["alpha", "beta", "first", "second"] {
            run(&owner, &["branch", name]);
        }
        let id = create(&mut store);
        preview(&mut store, &id, 0);
        let head = owner.profile.repository().join(".git/logs/HEAD");
        let before = fs::read(&head).unwrap();
        if swap_first {
            swap(&owner);
        }
        run(&owner, &["branch", "-m", "first", "holding"]);
        run(&owner, &["branch", "-m", "holding", "published"]);
        if !swap_first {
            swap(&owner);
        }
        run(&owner, &["branch", "-m", "second", "first"]);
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
}

#[test]
fn two_open_chains_can_pass_a_temporary_name_to_a_new_branch() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "first"] {
        run(&owner, &["branch", name]);
    }
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "alpha", "holding"]);
    run(&owner, &["branch", "second", "holding"]);
    run(&owner, &["branch", "-m", "holding", "published"]);
    run(&owner, &["branch", "-m", "second", "holding"]);
    run(&owner, &["switch", "holding"]);
    commit(&owner, "README.md", b"second", "Second");
    let second = tip(&owner, "holding");
    run(&owner, &["branch", "-m", "first", "released"]);
    run(&owner, &["branch", "-m", "first"]);
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"first"})
    );
    assert_eq!(tip(&owner, "first"), second);
    for name in ["alpha", "published", "released"] {
        assert_eq!(tip(&owner, name), tip(&owner, "main"));
    }
    drop(store);
    finish(owner);
}
