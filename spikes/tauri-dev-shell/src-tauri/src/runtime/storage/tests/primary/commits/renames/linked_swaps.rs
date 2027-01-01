//! Only the disposable fixture owner creates and swaps the branches.
use super::*;

fn prepare(owner: &Storage) {
    run(owner, &["branch", "first"]);
    run(owner, &["branch", "second"]);
    run(owner, &["switch", "-c", "base"]);
    commit(owner, "README.md", b"base", "Base");
    run(owner, &["switch", "main"]);
    assert_ne!(tip(owner, "main"), tip(owner, "base"));
}

fn complete_swaps(owner: &Storage) {
    run(owner, &["branch", "-m", "child", "child-temp"]);
    run(owner, &["branch", "-m", "first", "parent"]);
    run(owner, &["branch", "-m", "second", "child"]);
    run(owner, &["branch", "-m", "parent-temp", "first"]);
    run(owner, &["branch", "-m", "child-temp", "second"]);
}

#[test]
fn inactive_swaps_linked_by_a_temporary_name_retire_the_preview() {
    for sealed in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        prepare(&owner);
        if sealed {
            run(&owner, &["branch", "parent", "base"]);
        }
        let id = create(&mut store);
        preview(&mut store, &id, 0);
        let head = owner.profile.repository().join(".git/logs/HEAD");
        let prior = fs::read(&head).unwrap();
        if !sealed {
            run(&owner, &["branch", "parent", "base"]);
        }
        run(&owner, &["branch", "-m", "parent", "parent-temp"]);
        run(&owner, &["branch", "child", "parent-temp"]);
        complete_swaps(&owner);
        assert_eq!(fs::read(head).unwrap(), prior);
        assert_eq!(
            call(&mut store, "workspace:archive", &id),
            Err(Error::Conflict)
        );
        assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
        assert_eq!(tip(&owner, "first"), tip(&owner, "base"));
        assert_eq!(tip(&owner, "second"), tip(&owner, "base"));
        preview(&mut store, &id, 0);
        call(&mut store, "workspace:archive", &id).unwrap();
        drop(store);
        finish(owner);
    }
}

#[test]
fn restart_restores_a_child_committed_before_the_swaps_finish() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "parent", "base"]);
    run(&owner, &["branch", "-m", "parent", "parent-temp"]);
    run(&owner, &["branch", "child", "parent-temp"]);
    run(&owner, &["switch", "child"]);
    commit(&owner, "README.md", b"child", "Child");
    let child = tip(&owner, "child");
    complete_swaps(&owner);
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "second");
    assert_eq!(tip(&owner, "second"), child);
    assert_eq!(tip(&owner, "first"), tip(&owner, "base"));
    assert_eq!(tip(&owner, "parent"), tip(&owner, "main"));
    assert_eq!(tip(&owner, "child"), tip(&owner, "main"));
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"child"
    );
    drop(reopened);
    finish(owner);
}

#[test]
fn circular_or_mismatched_sources_block_both_swaps() {
    for attack in ["cycle", "final-cycle", "wrong-tip", "alias"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        prepare(&owner);
        current(&mut store).unwrap();
        run(&owner, &["branch", "parent", "base"]);
        run(&owner, &["branch", "-m", "parent", "parent-temp"]);
        let base = if attack == "wrong-tip" {
            "main"
        } else {
            "parent-temp"
        };
        run(&owner, &["branch", "child", base]);
        complete_swaps(&owner);
        let (name, old, new) = match attack {
            "cycle" => ("first", "base", "child-temp"),
            "final-cycle" => ("first", "base", "second"),
            "wrong-tip" => ("second", "main", "parent-temp"),
            _ => ("second", "parent-temp", "Parent-temp"),
        };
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
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        finish(owner);
    }
}

#[test]
fn a_later_attached_swap_cannot_supply_an_earlier_child_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    run(&owner, &["branch", "parent", "base"]);
    run(&owner, &["branch", "child", "base"]);
    run(&owner, &["switch", "child"]);
    run(&owner, &["switch", "parent"]);
    run(&owner, &["branch", "-m", "parent-temp"]);
    complete_swaps(&owner);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/second");
    let log = fs::read_to_string(&path).unwrap();
    let forged = log.replace("Created from base", "Created from parent-temp");
    assert_ne!(log, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn three_swaps_can_require_multiple_moves_before_the_first_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    run(&owner, &["branch", "third"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "parent", "base"]);
    run(&owner, &["branch", "-m", "parent", "early"]);
    run(&owner, &["branch", "-m", "early", "parent-temp"]);
    run(&owner, &["branch", "child", "parent-temp"]);
    run(&owner, &["branch", "-m", "child", "child-temp"]);
    run(&owner, &["branch", "leaf", "child-temp"]);
    run(&owner, &["switch", "leaf"]);
    run(&owner, &["branch", "-m", "leaf-temp"]);
    run(&owner, &["branch", "-m", "third", "leaf"]);
    run(&owner, &["branch", "-m", "third"]);
    run(&owner, &["branch", "-m", "second", "child"]);
    run(&owner, &["branch", "-m", "first", "parent"]);
    run(&owner, &["branch", "-m", "child-temp", "second"]);
    run(&owner, &["branch", "-m", "parent-temp", "first"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"third"})
    );
    for name in ["first", "second", "third"] {
        assert_eq!(tip(&owner, name), tip(&owner, "base"));
    }
    drop(store);
    finish(owner);
}

#[test]
fn a_blocking_child_can_require_another_swaps_temporary_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    run(&owner, &["branch", "parent", "base"]);
    run(&owner, &["branch", "-m", "parent", "parent-temp"]);
    run(&owner, &["branch", "child", "parent-temp"]);
    run(&owner, &["switch", "second"]);
    complete_swaps(&owner);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"child"})
    );
    assert_eq!(tip(&owner, "second"), tip(&owner, "base"));
    drop(store);
    finish(owner);
}

#[test]
fn a_required_temporary_source_can_itself_depend_on_a_round_trip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft", "base"]);
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["branch", "parent", "review"]);
    run(&owner, &["branch", "-m", "review", "draft"]);
    run(&owner, &["branch", "-m", "parent", "parent-temp"]);
    run(&owner, &["branch", "child", "parent-temp"]);
    run(&owner, &["switch", "child"]);
    complete_swaps(&owner);
    run(&owner, &["switch", "draft"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"draft"})
    );
    assert_eq!(tip(&owner, "second"), tip(&owner, "base"));
    drop(store);
    finish(owner);
}

#[test]
fn a_later_attached_round_trip_cannot_authorize_linked_swaps() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft", "base"]);
    run(&owner, &["branch", "parent", "base"]);
    run(&owner, &["branch", "-m", "parent", "parent-temp"]);
    run(&owner, &["branch", "child", "parent-temp"]);
    run(&owner, &["switch", "child"]);
    complete_swaps(&owner);
    run(&owner, &["switch", "draft"]);
    run(&owner, &["branch", "-m", "review"]);
    run(&owner, &["branch", "-m", "draft"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/first");
    let log = fs::read_to_string(&path).unwrap();
    let forged = log.replace("Created from base", "Created from review");
    assert_ne!(log, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_child_keeps_the_temporary_tip_after_its_source_moves_and_advances() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    run(&owner, &["branch", "parent", "base"]);
    run(&owner, &["branch", "-m", "parent", "parent-temp"]);
    run(&owner, &["branch", "child", "parent-temp"]);
    complete_swaps(&owner);
    run(&owner, &["switch", "first"]);
    commit(&owner, "README.md", b"advanced", "Advance");
    run(&owner, &["switch", "second"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"second"})
    );
    assert_eq!(tip(&owner, "second"), tip(&owner, "base"));
    assert_ne!(tip(&owner, "first"), tip(&owner, "second"));
    drop(store);
    finish(owner);
}

#[test]
fn a_commit_can_distinguish_the_new_owner_after_equal_tip_swaps() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft", "main"]);
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["branch", "parent", "review"]);
    run(&owner, &["branch", "-m", "review", "draft"]);
    run(&owner, &["branch", "-m", "parent", "parent-temp"]);
    run(&owner, &["branch", "child", "parent-temp"]);
    complete_swaps(&owner);
    run(&owner, &["switch", "second"]);
    commit(&owner, "README.md", b"second", "Second");
    run(&owner, &["switch", "draft"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"draft"})
    );
    assert_ne!(tip(&owner, "second"), tip(&owner, "main"));
    drop(store);
    finish(owner);
}

#[test]
fn child_checkout_uses_an_earlier_commit_on_the_temporary_name() {
    for sealed in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        prepare(&owner);
        if sealed {
            run(&owner, &["branch", "parent", "base"]);
        }
        current(&mut store).unwrap();
        if !sealed {
            run(&owner, &["branch", "parent", "base"]);
        }
        run(&owner, &["branch", "-m", "parent", "parent-temp"]);
        run(&owner, &["switch", "parent-temp"]);
        commit(&owner, "README.md", b"fork", "Fork");
        let fork = tip(&owner, "parent-temp");
        run(&owner, &["branch", "child", "parent-temp"]);
        commit(&owner, "README.md", b"advanced", "Advance");
        let advanced = tip(&owner, "parent-temp");
        assert_ne!(fork, advanced);
        run(&owner, &["switch", "child"]);
        complete_swaps(&owner);
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":"second"})
        );
        assert_eq!(tip(&owner, "second"), fork);
        assert_eq!(tip(&owner, "first"), advanced);
        drop(store);
        finish(owner);
    }
}

fn swap_parent_and_create_child(owner: &Storage) {
    run(owner, &["branch", "parent", "base"]);
    run(owner, &["branch", "-m", "parent", "parent-temp"]);
    run(owner, &["branch", "-m", "first", "parent"]);
    run(owner, &["branch", "-m", "parent-temp", "first"]);
    run(owner, &["branch", "child", "first"]);
}

fn swap_child(owner: &Storage) {
    run(owner, &["branch", "-m", "child", "child-temp"]);
    run(owner, &["branch", "-m", "second", "child"]);
    run(owner, &["branch", "-m", "child-temp", "second"]);
}

#[test]
fn an_inactive_swap_can_supply_another_swap_from_its_final_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let prior = fs::read(&head).unwrap();
    swap_parent_and_create_child(&owner);
    swap_child(&owner);
    assert_eq!(fs::read(head).unwrap(), prior);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    assert_eq!(tip(&owner, "first"), tip(&owner, "base"));
    assert_eq!(tip(&owner, "second"), tip(&owner, "base"));
    drop(store);
    finish(owner);
}

#[test]
fn restart_follows_a_child_created_from_the_new_owner_of_first() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    swap_parent_and_create_child(&owner);
    run(&owner, &["switch", "child"]);
    commit(&owner, "README.md", b"fork", "Fork");
    let fork = tip(&owner, "child");
    swap_child(&owner);
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "second");
    assert_eq!(tip(&owner, "second"), fork);
    assert_eq!(tip(&owner, "first"), tip(&owner, "base"));
    assert_eq!(tip(&owner, "parent"), tip(&owner, "main"));
    assert_eq!(tip(&owner, "child"), tip(&owner, "main"));
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"fork"
    );
    drop(reopened);
    finish(owner);
}

#[test]
fn first_cannot_supply_a_child_before_its_new_owner_arrives() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    current(&mut store).unwrap();
    run(&owner, &["branch", "parent", "base"]);
    run(&owner, &["branch", "child", "base"]);
    run(&owner, &["switch", "child"]);
    run(&owner, &["switch", "parent"]);
    run(&owner, &["branch", "-m", "parent-temp"]);
    run(&owner, &["branch", "-m", "first", "parent"]);
    run(&owner, &["branch", "-m", "first"]);
    swap_child(&owner);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/second");
    let log = fs::read_to_string(&path).unwrap();
    let forged = log.replace("Created from base", "Created from first");
    assert_ne!(log, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_final_name_can_require_the_previous_owners_round_trip_source() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "second"]);
    run(&owner, &["switch", "-c", "base"]);
    commit(&owner, "README.md", b"base", "Base");
    run(&owner, &["switch", "main"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft", "main"]);
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["branch", "first", "review"]);
    run(&owner, &["branch", "-m", "review", "draft"]);
    swap_parent_and_create_child(&owner);
    run(&owner, &["switch", "child"]);
    swap_child(&owner);
    run(&owner, &["switch", "draft"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"draft"})
    );
    assert_eq!(tip(&owner, "second"), tip(&owner, "base"));
    assert_eq!(tip(&owner, "parent"), tip(&owner, "draft"));
    drop(store);
    finish(owner);
}

#[test]
fn two_temporary_names_link_three_swaps_and_preserve_the_second_owners_tip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner);
    run(&owner, &["branch", "early"]);
    run(&owner, &["branch", "third"]);
    current(&mut store).unwrap();

    // The first swap uses hold at main. Only the second visit at base
    // can supply child, which later takes the middle swap's other name.
    run(&owner, &["branch", "-m", "early", "hold"]);
    run(&owner, &["branch", "-m", "first", "early"]);
    run(&owner, &["branch", "-m", "hold", "first"]);
    run(&owner, &["branch", "parent", "base"]);
    run(&owner, &["branch", "-m", "parent", "hold"]);
    run(&owner, &["branch", "child", "hold"]);
    run(&owner, &["branch", "-m", "hold", "pending"]);
    run(&owner, &["branch", "-m", "second", "parent"]);
    run(&owner, &["branch", "-m", "pending", "second"]);
    run(&owner, &["branch", "-m", "child", "pending"]);
    run(&owner, &["switch", "pending"]);
    commit(&owner, "README.md", b"child", "Child");
    let child = tip(&owner, "pending");
    run(&owner, &["branch", "-m", "third", "child"]);
    run(&owner, &["branch", "-m", "third"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"third"})
    );
    assert_eq!(tip(&owner, "first"), tip(&owner, "main"));
    assert_eq!(tip(&owner, "second"), tip(&owner, "base"));
    assert_eq!(tip(&owner, "third"), child);
    drop(store);
    finish(owner);
}
