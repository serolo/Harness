//! A separately renamed branch supplies a second swap from the first.
use super::*;

fn prepare(owner: &Storage) {
    run(owner, &["branch", "first"]);
    run(owner, &["branch", "second"]);
    run(owner, &["switch", "-c", "base"]);
    commit(owner, "README.md", b"base", "Base");
    run(owner, &["switch", "main"]);
    assert_ne!(tip(owner, "base"), tip(owner, "main"));
}

fn swap_parent(owner: &Storage) {
    run(owner, &["branch", "parent", "base"]);
    run(owner, &["branch", "-m", "parent", "holding"]);
    run(owner, &["branch", "-m", "first", "parent"]);
    run(owner, &["branch", "-m", "holding", "first"]);
}

fn bridge(owner: &Storage) {
    run(owner, &["branch", "bridge", "first"]);
    run(owner, &["branch", "-m", "bridge", "relay"]);
    run(owner, &["branch", "child", "relay"]);
}

fn swap_child(owner: &Storage) {
    run(owner, &["branch", "-m", "child", "waiting"]);
    run(owner, &["branch", "-m", "second", "child"]);
    run(owner, &["branch", "-m", "waiting", "second"]);
}

#[test]
fn inactive_swaps_connected_by_a_renamed_branch_retire_the_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let prior = fs::read(&head).unwrap();
    swap_parent(&owner);
    bridge(&owner);
    swap_child(&owner);
    assert_eq!(fs::read(head).unwrap(), prior);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    for name in ["first", "relay", "second"] {
        assert_eq!(tip(&owner, name), tip(&owner, "base"));
    }
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn restart_restores_a_child_committed_after_the_bridge_move() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    swap_parent(&owner);
    bridge(&owner);
    run(&owner, &["switch", "child"]);
    commit(&owner, "README.md", b"child", "Child");
    let child = tip(&owner, "child");
    swap_child(&owner);
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "second");
    assert_eq!(tip(&owner, "second"), child);
    for name in ["first", "relay"] {
        assert_eq!(tip(&owner, name), tip(&owner, "base"));
    }
    for name in ["parent", "child"] {
        assert_eq!(tip(&owner, name), tip(&owner, "main"));
    }
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"child"
    );
    drop(reopened);
    finish(owner);
}

fn forge_source(owner: &Storage, name: &str, old: &str, new: &str) {
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads")
        .join(name);
    let log = fs::read_to_string(&path).unwrap();
    let forged = log.replace(
        &format!("Created from {old}"),
        &format!("Created from {new}"),
    );
    assert_ne!(log, forged);
    fs::write(path, forged).unwrap();
}

#[test]
fn a_bridge_cannot_close_a_creation_cycle_or_supply_a_case_alias() {
    for cycle in [true, false] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        prepare(&owner);
        current(&mut store).unwrap();
        swap_parent(&owner);
        bridge(&owner);
        swap_child(&owner);
        if cycle {
            forge_source(&owner, "first", "base", "second");
        } else {
            forge_source(&owner, "second", "relay", "Relay");
        }
        assert_eq!(current(&mut store), Err(Error::Conflict));
        drop(store);
        assert!(owner.bootstrap(2).is_err());
        finish(owner);
    }
}

#[test]
fn a_later_attached_bridge_move_cannot_authorize_an_earlier_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    swap_parent(&owner);
    run(&owner, &["branch", "bridge", "first"]);
    run(&owner, &["branch", "child", "base"]);
    run(&owner, &["switch", "child"]);
    run(&owner, &["switch", "bridge"]);
    run(&owner, &["branch", "-m", "relay"]);
    swap_child(&owner);
    forge_source(&owner, "second", "base", "relay");
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn an_independent_bridge_can_reuse_only_the_swaps_exact_temporary_name() {
    for alias in ["holding", "holding/sub"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        prepare(&owner);
        current(&mut store).unwrap();
        swap_parent(&owner);
        run(&owner, &["branch", "bridge", "first"]);
        run(&owner, &["branch", "-m", "bridge", alias]);
        run(&owner, &["branch", "-m", alias, "relay"]);
        run(&owner, &["branch", "child", "relay"]);
        swap_child(&owner);
        if alias == "holding" {
            assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
            for name in ["first", "relay", "second"] {
                assert_eq!(tip(&owner, name), tip(&owner, "base"));
            }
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
fn two_renamed_branches_can_connect_a_temporary_source_to_a_later_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    run(&owner, &["branch", "parent", "base"]);
    run(&owner, &["branch", "-m", "parent", "holding"]);
    run(&owner, &["branch", "bridge", "holding"]);
    run(&owner, &["branch", "-m", "bridge", "relay"]);
    run(&owner, &["branch", "draft", "relay"]);
    run(&owner, &["branch", "-m", "relay", "published"]);
    run(&owner, &["branch", "-m", "draft", "ready"]);
    run(&owner, &["branch", "child", "ready"]);
    run(&owner, &["switch", "child"]);
    run(&owner, &["branch", "-m", "first", "parent"]);
    run(&owner, &["branch", "-m", "holding", "first"]);
    swap_child(&owner);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"second"})
    );
    for name in ["first", "published", "ready", "second"] {
        assert_eq!(tip(&owner, name), tip(&owner, "base"));
    }
    drop(store);
    finish(owner);
}

fn round_trip(owner: &Storage) {
    swap_parent(owner);
    bridge(owner);
    run(owner, &["branch", "-m", "relay", "bridge"]);
    swap_child(owner);
}

#[test]
fn an_inactive_round_trip_can_connect_swaps_without_changing_head() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let prior = fs::read(&head).unwrap();
    round_trip(&owner);
    assert_eq!(fs::read(head).unwrap(), prior);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    for name in ["first", "bridge", "second"] {
        assert_eq!(tip(&owner, name), tip(&owner, "base"));
    }
    drop(store);
    finish(owner);
}

#[test]
fn restart_restores_a_commit_after_the_bridge_returns_to_its_original_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    round_trip(&owner);
    run(&owner, &["switch", "bridge"]);
    commit(&owner, "README.md", b"returned", "Returned");
    let returned = tip(&owner, "bridge");
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "bridge");
    assert_eq!(tip(&owner, "bridge"), returned);
    assert_ne!(returned, tip(&owner, "base"));
    assert_eq!(tip(&owner, "second"), tip(&owner, "base"));
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"returned"
    );
    drop(reopened);
    finish(owner);
}

#[test]
fn checkout_of_a_repeated_intermediate_name_follows_the_attached_rename() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    swap_parent(&owner);
    bridge(&owner);
    run(&owner, &["branch", "-m", "relay", "pause"]);
    run(&owner, &["branch", "-m", "pause", "relay"]);
    run(&owner, &["switch", "relay"]);
    run(&owner, &["branch", "-m", "published"]);
    swap_child(&owner);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"published"})
    );
    assert_eq!(tip(&owner, "published"), tip(&owner, "base"));
    assert_eq!(tip(&owner, "second"), tip(&owner, "base"));
    drop(store);
    finish(owner);
}

#[test]
fn a_later_attached_round_trip_cannot_supply_a_child_already_checked_out() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    swap_parent(&owner);
    run(&owner, &["branch", "bridge", "first"]);
    run(&owner, &["branch", "child", "base"]);
    run(&owner, &["switch", "child"]);
    run(&owner, &["switch", "bridge"]);
    run(&owner, &["branch", "-m", "relay"]);
    run(&owner, &["branch", "-m", "bridge"]);
    swap_child(&owner);
    forge_source(&owner, "second", "base", "relay");
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_bridge_cannot_return_to_a_case_alias_of_an_intermediate_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    swap_parent(&owner);
    bridge(&owner);
    run(&owner, &["branch", "-m", "relay", "pause"]);
    run(&owner, &["branch", "-m", "pause", "Relay"]);
    run(&owner, &["branch", "-m", "Relay", "published"]);
    swap_child(&owner);
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_second_inactive_return_after_the_child_forks_must_also_finish() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    round_trip(&owner);
    run(&owner, &["branch", "-m", "bridge", "pause"]);
    run(&owner, &["branch", "-m", "pause", "bridge"]);
    run(&owner, &["switch", "second"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"second"})
    );
    assert_eq!(tip(&owner, "bridge"), tip(&owner, "base"));
    drop(store);
    finish(owner);
}
