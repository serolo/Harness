//! A new participant can supply a child before any checkout visits the swap.
use super::*;

fn distinct_tips(owner: &Storage) {
    run(owner, &["branch", "existing"]);
    run(owner, &["switch", "-c", "base"]);
    commit(owner, "README.md", b"source", "Source");
    run(owner, &["switch", "main"]);
    assert_ne!(tip(owner, "existing"), tip(owner, "base"));
}

fn complete_swap(owner: &Storage) {
    run(owner, &["branch", "-m", "existing", "fresh"]);
    run(owner, &["branch", "-m", "holding", "existing"]);
}

#[test]
fn restart_restores_a_committed_child_from_the_temporary_name_of_a_new_participant() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    distinct_tips(&owner);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "fresh", "base"]);
    run(&owner, &["branch", "-m", "fresh", "holding"]);
    run(&owner, &["branch", "child", "holding"]);
    complete_swap(&owner);
    run(&owner, &["switch", "child"]);
    assert_eq!(tip(&owner, "child"), tip(&owner, "base"));
    commit(&owner, "README.md", b"child", "Child");
    let child = tip(&owner, "child");

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "child");
    assert_eq!(tip(&owner, "child"), child);
    assert_eq!(tip(&owner, "existing"), tip(&owner, "base"));
    assert_eq!(tip(&owner, "fresh"), tip(&owner, "main"));
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"child"
    );
    drop(reopened);
    finish(owner);
}

#[test]
fn an_inactive_swap_can_supply_both_temporary_and_reused_names_and_expire_a_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    distinct_tips(&owner);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let prior = fs::read(&head).unwrap();

    run(&owner, &["branch", "fresh", "base"]);
    run(&owner, &["branch", "-m", "fresh", "holding"]);
    run(&owner, &["branch", "early", "holding"]);
    complete_swap(&owner);
    run(&owner, &["branch", "late", "existing"]);
    assert_eq!(fs::read(head).unwrap(), prior);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    for name in ["early", "late", "existing"] {
        assert_eq!(tip(&owner, name), tip(&owner, "base"));
    }
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn the_reused_name_can_supply_a_chain_of_independent_renames() {
    for checkout in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        distinct_tips(&owner);
        current(&mut store).unwrap();
        run(&owner, &["branch", "fresh", "base"]);
        run(&owner, &["branch", "-m", "fresh", "holding"]);
        complete_swap(&owner);
        run(&owner, &["branch", "draft", "existing"]);
        run(&owner, &["branch", "-m", "draft", "published"]);
        run(&owner, &["branch", "child", "published"]);
        run(&owner, &["branch", "-m", "child", "leaf"]);
        if checkout {
            run(&owner, &["switch", "leaf"]);
        }
        let expected = if checkout { "leaf" } else { "main" };
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":expected})
        );
        assert_eq!(tip(&owner, "leaf"), tip(&owner, "base"));
        drop(store);
        finish(owner);
    }
}

#[test]
fn a_swap_and_its_child_cannot_supply_each_others_origins() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    distinct_tips(&owner);
    current(&mut store).unwrap();
    run(&owner, &["branch", "fresh", "base"]);
    run(&owner, &["branch", "-m", "fresh", "holding"]);
    run(&owner, &["branch", "child", "holding"]);
    run(&owner, &["branch", "-m", "child", "leaf"]);
    complete_swap(&owner);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/existing");
    let original = fs::read_to_string(&path).unwrap();
    let forged = original.replace("Created from base", "Created from leaf");
    assert_ne!(forged, original);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_temporary_name_cannot_supply_a_wrong_tip_or_an_earlier_checkout() {
    for late in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        distinct_tips(&owner);
        current(&mut store).unwrap();
        run(&owner, &["branch", "fresh", "base"]);
        let base = if late { "base" } else { "main" };
        run(&owner, &["branch", "child", base]);
        if late {
            run(&owner, &["switch", "child"]);
            run(&owner, &["switch", "fresh"]);
        }
        run(&owner, &["branch", "-m", "fresh", "holding"]);
        complete_swap(&owner);
        if !late {
            run(&owner, &["switch", "child"]);
        }
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/child");
        let original = fs::read_to_string(&path).unwrap();
        let forged = original.replace(&format!("Created from {base}"), "Created from holding");
        assert_ne!(forged, original);
        fs::write(path, forged).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict), "late={late}");
        drop(store);
        assert!(owner.bootstrap(2).is_err());
        finish(owner);
    }
}

#[test]
fn a_renamed_child_cannot_vouch_for_its_own_swap_parent_during_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    distinct_tips(&owner);
    current(&mut store).unwrap();
    run(&owner, &["branch", "fresh", "base"]);
    run(&owner, &["branch", "-m", "fresh", "holding"]);
    run(&owner, &["branch", "child", "holding"]);
    run(&owner, &["branch", "-m", "child", "published"]);
    run(&owner, &["branch", "leaf", "published"]);
    complete_swap(&owner);
    run(&owner, &["switch", "leaf"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/existing");
    let log = fs::read_to_string(&path).unwrap();
    let forged = log.replace("Created from base", "Created from published");
    assert_ne!(log, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_later_child_can_use_a_temporary_name_already_vacated_by_its_parent() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    distinct_tips(&owner);
    current(&mut store).unwrap();
    run(&owner, &["branch", "fresh", "base"]);
    run(&owner, &["branch", "-m", "fresh", "holding"]);
    run(&owner, &["branch", "early", "holding"]);
    complete_swap(&owner);
    run(&owner, &["branch", "late", "existing"]);
    run(&owner, &["switch", "late"]);
    run(&owner, &["switch", "early"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"early"})
    );
    assert_eq!(tip(&owner, "early"), tip(&owner, "base"));
    drop(store);
    finish(owner);
}

#[test]
fn a_child_can_require_a_swap_origin_from_an_inactive_round_trip() {
    for indirect in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        distinct_tips(&owner);
        current(&mut store).unwrap();
        run(&owner, &["branch", "draft", "base"]);
        run(&owner, &["branch", "-m", "draft", "review"]);
        let source = if indirect {
            run(&owner, &["branch", "seed", "review"]);
            run(&owner, &["branch", "-m", "seed", "published"]);
            "published"
        } else {
            "review"
        };
        run(&owner, &["branch", "fresh", source]);
        run(&owner, &["branch", "-m", "review", "draft"]);
        run(&owner, &["branch", "-m", "fresh", "holding"]);
        run(&owner, &["branch", "child", "holding"]);
        complete_swap(&owner);
        run(&owner, &["switch", "child"]);
        run(&owner, &["switch", "draft"]);
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":"draft"})
        );
        assert_eq!(tip(&owner, "child"), tip(&owner, "base"));
        drop(store);
        finish(owner);
    }
}

#[test]
fn a_later_attached_round_trip_cannot_prove_the_swap_parents_origin() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    distinct_tips(&owner);
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft", "base"]);
    run(&owner, &["branch", "fresh", "base"]);
    run(&owner, &["branch", "-m", "fresh", "holding"]);
    run(&owner, &["branch", "child", "holding"]);
    complete_swap(&owner);
    run(&owner, &["switch", "child"]);
    run(&owner, &["switch", "draft"]);
    run(&owner, &["branch", "-m", "review"]);
    run(&owner, &["branch", "-m", "draft"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/existing");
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
fn two_new_participants_can_supply_children_before_either_is_visited() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    distinct_tips(&owner);
    current(&mut store).unwrap();
    run(&owner, &["branch", "left", "base"]);
    run(&owner, &["branch", "right", "main"]);
    run(&owner, &["branch", "-m", "left", "holding"]);
    run(&owner, &["branch", "-m", "right", "left"]);
    run(&owner, &["branch", "first", "left"]);
    run(&owner, &["branch", "-m", "holding", "right"]);
    run(&owner, &["branch", "second", "right"]);
    run(&owner, &["switch", "second"]);
    run(&owner, &["switch", "first"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"first"})
    );
    assert_eq!(tip(&owner, "first"), tip(&owner, "main"));
    assert_eq!(tip(&owner, "second"), tip(&owner, "base"));
    drop(store);
    finish(owner);
}

#[test]
fn a_child_can_require_a_round_trip_to_vacate_the_swapped_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    distinct_tips(&owner);
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft", "main"]);
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["branch", "right", "review"]);
    run(&owner, &["branch", "-m", "review", "draft"]);
    run(&owner, &["branch", "left", "base"]);
    run(&owner, &["branch", "-m", "left", "holding"]);
    run(&owner, &["branch", "-m", "right", "left"]);
    run(&owner, &["branch", "-m", "holding", "right"]);
    run(&owner, &["branch", "child", "right"]);
    run(&owner, &["switch", "child"]);
    run(&owner, &["switch", "draft"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"draft"})
    );
    assert_eq!(tip(&owner, "child"), tip(&owner, "base"));
    drop(store);
    finish(owner);
}
