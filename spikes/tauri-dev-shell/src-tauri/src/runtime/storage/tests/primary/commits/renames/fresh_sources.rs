//! A branch created between reads can supply a named tip after an inactive move.
use super::*;

#[test]
fn restart_restores_a_committed_child_of_a_temporary_unvisited_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "draft", "main"]);
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["branch", "child", "review"]);
    run(&owner, &["branch", "-m", "review", "published"]);
    run(&owner, &["switch", "child"]);
    commit(&owner, "README.md", b"child", "Child");
    let child = tip(&owner, "child");
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "child");
    assert_eq!(tip(&owner, "child"), child);
    assert_eq!(tip(&owner, "published"), tip(&owner, "main"));
    assert_ne!(tip(&owner, "published"), child);
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"child"
    );
    drop(reopened);
    finish(owner);
}

#[test]
fn inactive_move_chain_retires_preview_in_reverse_discovery_order() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let prior = fs::read(&head).unwrap();
    for (draft, published, base) in [
        ("one", "zulu", "main"),
        ("two", "middle", "zulu"),
        ("three", "alpha", "middle"),
    ] {
        run(&owner, &["branch", draft, base]);
        run(&owner, &["branch", "-m", draft, published]);
    }
    run(&owner, &["branch", "backup", "alpha"]);
    assert_eq!(fs::read(head).unwrap(), prior);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    let list = call(
        &mut store,
        "project:listBranches",
        &json!({"projectId":"dev-project"}),
    )
    .unwrap();
    assert_eq!(
        list.value["branches"],
        json!([
            "alpha",
            "backup",
            "feature/tauri-dev-shell",
            "main",
            "middle",
            "zulu"
        ])
    );
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn first_checkout_can_follow_several_fresh_renamed_sources() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    current(&mut store).unwrap();
    run(&owner, &["branch", "one", "main"]);
    run(&owner, &["branch", "-m", "one", "parent"]);
    run(&owner, &["branch", "two", "parent"]);
    run(&owner, &["branch", "-m", "two", "middle"]);
    run(&owner, &["branch", "three", "middle"]);
    run(&owner, &["branch", "-m", "three", "leaf"]);
    run(&owner, &["switch", "leaf"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"leaf"}));
    drop(store);
    finish(owner);
}

#[test]
fn a_fresh_move_cannot_hide_a_cycle_or_tip_mismatch() {
    for source in ["leaf", "diverged"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["switch", "-c", "diverged"]);
        commit(&owner, "README.md", b"other", "Other");
        run(&owner, &["switch", "main"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "one", "main"]);
        run(&owner, &["branch", "-m", "one", "parent"]);
        run(&owner, &["branch", "two", "parent"]);
        run(&owner, &["branch", "-m", "two", "leaf"]);
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/parent");
        let original = fs::read_to_string(&path).unwrap();
        let forged = original.replace("Created from main", &format!("Created from {source}"));
        assert_ne!(original, forged);
        fs::write(path, forged).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict), "{source}");
        drop(store);
        assert!(owner.bootstrap(2).is_err());
        finish(owner);
    }
}

#[test]
fn later_attached_move_cannot_supply_a_childs_earlier_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft", "main"]);
    run(&owner, &["branch", "child", "main"]);
    run(&owner, &["switch", "child"]);
    run(&owner, &["switch", "draft"]);
    run(&owner, &["branch", "-m", "published"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/child");
    let original = fs::read_to_string(&path).unwrap();
    let forged = original.replace("Created from main", "Created from published");
    assert_ne!(original, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_fresh_move_can_supply_a_swap_before_either_participant_is_visited() {
    for checkout in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "existing"]);
        run(&owner, &["switch", "-c", "base"]);
        commit(&owner, "README.md", b"different", "Diverge");
        run(&owner, &["switch", "main"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "draft", "base"]);
        run(&owner, &["branch", "-m", "draft", "published"]);
        run(&owner, &["branch", "child", "published"]);
        if checkout {
            run(&owner, &["switch", "child"]);
        }
        run(&owner, &["branch", "-m", "child", "holding"]);
        run(&owner, &["branch", "-m", "existing", "child"]);
        run(&owner, &["branch", "-m", "holding", "existing"]);
        let expected = if checkout { "existing" } else { "main" };
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":expected})
        );
        assert_eq!(tip(&owner, "existing"), tip(&owner, "base"));
        assert_eq!(tip(&owner, "child"), tip(&owner, "main"));
        drop(store);
        finish(owner);
    }
}

#[test]
fn children_keep_their_initial_tip_when_the_source_advances_later() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft", "main"]);
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["branch", "early", "review"]);
    run(&owner, &["switch", "early"]);
    run(&owner, &["switch", "review"]);
    commit(&owner, "README.md", b"later", "Advance");
    run(&owner, &["branch", "-m", "published"]);
    run(&owner, &["branch", "late", "published"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"published"})
    );
    assert_eq!(tip(&owner, "early"), tip(&owner, "main"));
    assert_eq!(tip(&owner, "late"), tip(&owner, "published"));
    assert_ne!(tip(&owner, "early"), tip(&owner, "late"));
    drop(store);
    finish(owner);
}

#[test]
fn a_temporary_name_cannot_supply_a_different_tip_or_case_alias() {
    for source in ["review", "Review"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["switch", "-c", "base"]);
        commit(&owner, "README.md", b"other", "Other");
        run(&owner, &["switch", "main"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "draft", "base"]);
        run(&owner, &["branch", "-m", "draft", "review"]);
        let base = if source == "review" { "main" } else { "base" };
        run(&owner, &["branch", "child", base]);
        run(&owner, &["branch", "-m", "review", "published"]);
        run(&owner, &["switch", "child"]);
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/child");
        let log = fs::read_to_string(&path).unwrap();
        let forged = log.replace(&format!("from {base}"), &format!("from {source}"));
        assert_ne!(forged, log);
        fs::write(path, forged).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict), "{source}");
        drop(store);
        assert!(owner.bootstrap(2).is_err());
        finish(owner);
    }
}

#[test]
fn a_temporary_swap_name_can_start_an_unvisited_renamed_chain() {
    for checkout in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "right"]);
        run(&owner, &["switch", "-c", "left"]);
        commit(&owner, "README.md", b"source", "Source");
        run(&owner, &["switch", "main"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-m", "left", "holding"]);
        run(&owner, &["branch", "draft", "holding"]);
        run(&owner, &["branch", "-m", "draft", "review"]);
        run(&owner, &["branch", "second", "review"]);
        run(&owner, &["branch", "-m", "second", "published"]);
        run(&owner, &["branch", "child", "published"]);
        run(&owner, &["branch", "-m", "right", "left"]);
        run(&owner, &["branch", "-m", "holding", "right"]);
        if checkout {
            run(&owner, &["switch", "child"]);
        }
        let expected = if checkout { "child" } else { "main" };
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":expected})
        );
        assert_eq!(tip(&owner, "child"), tip(&owner, "right"));
        drop(store);
        finish(owner);
    }
}

#[test]
fn checkout_of_the_original_name_can_follow_a_required_inactive_round_trip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft", "main"]);
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["branch", "child", "review"]);
    run(&owner, &["branch", "-m", "review", "draft"]);
    run(&owner, &["switch", "child"]);
    run(&owner, &["switch", "draft"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"draft"})
    );
    drop(store);
    finish(owner);
}

#[test]
fn an_attached_round_trip_cannot_be_replayed_as_an_earlier_silent_move() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft", "main"]);
    run(&owner, &["branch", "child", "main"]);
    run(&owner, &["switch", "child"]);
    run(&owner, &["switch", "draft"]);
    run(&owner, &["branch", "-m", "review"]);
    run(&owner, &["branch", "-m", "draft"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/child");
    let log = fs::read_to_string(&path).unwrap();
    let forged = log.replace("Created from main", "Created from review");
    assert_ne!(log, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_new_standalone_branch_can_reuse_its_source_after_a_round_trip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft", "main"]);
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["branch", "child", "review"]);
    run(&owner, &["branch", "-m", "review", "draft"]);
    run(&owner, &["branch", "-m", "child", "review"]);
    run(&owner, &["switch", "review"]);
    commit(&owner, "README.md", b"child", "Child");
    let child = tip(&owner, "review");
    run(&owner, &["branch", "-m", "published"]);
    run(&owner, &["switch", "draft"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"draft"})
    );
    assert_eq!(tip(&owner, "published"), child);
    assert_ne!(child, tip(&owner, "draft"));
    drop(store);
    finish(owner);
}

#[test]
fn a_standalone_rename_can_share_a_temporary_name_with_an_open_chain() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "draft"] {
        run(&owner, &["branch", name]);
    }
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let prior = fs::read(&head).unwrap();
    for (from, to) in [
        ("alpha", "review"),
        ("review", "published"),
        ("draft", "review"),
        ("beta", "alpha"),
        ("review", "ready"),
    ] {
        run(&owner, &["branch", "-m", from, to]);
    }
    assert_eq!(fs::read(head).unwrap(), prior);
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
fn a_new_branch_can_pass_through_another_new_branchs_original_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft", "main"]);
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["branch", "-m", "review", "published"]);
    run(&owner, &["branch", "child", "main"]);
    run(&owner, &["branch", "-m", "child", "review"]);
    run(&owner, &["branch", "-m", "review", "draft"]);
    run(&owner, &["branch", "-m", "draft", "ready"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    assert_eq!(tip(&owner, "published"), tip(&owner, "main"));
    assert_eq!(tip(&owner, "ready"), tip(&owner, "main"));
    drop(store);
    finish(owner);
}

#[test]
fn standalone_moves_can_revisit_their_own_names_before_sharing_another() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta"] {
        run(&owner, &["branch", name]);
    }
    current(&mut store).unwrap();
    for (from, to) in [
        ("alpha", "away"),
        ("away", "alpha"),
        ("alpha", "shared"),
        ("shared", "first"),
        ("beta", "shared"),
        ("shared", "beta"),
    ] {
        run(&owner, &["branch", "-m", from, to]);
    }
    run(&owner, &["switch", "beta"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"beta"}));
    drop(store);
    finish(owner);
}
