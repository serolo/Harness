//! A branch can be created from another new branch without visiting its parent.
use super::*;

fn chain(owner: &Storage) {
    run(owner, &["branch", "zulu", "main"]);
    run(owner, &["branch", "middle", "zulu"]);
    run(owner, &["branch", "alpha", "middle"]);
}

#[test]
fn inactive_chain_retires_a_preview_even_in_reverse_discovery_order() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let prior = fs::read(&head).unwrap();
    chain(&owner);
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
        json!(["alpha", "feature/tauri-dev-shell", "main", "middle", "zulu"])
    );
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn restart_restores_a_committed_leaf_without_visiting_either_parent() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    chain(&owner);
    run(&owner, &["switch", "alpha"]);
    commit(&owner, "README.md", b"leaf", "Leaf");
    let leaf = tip(&owner, "alpha");
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "alpha");
    assert_eq!(tip(&owner, "alpha"), leaf);
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"leaf"
    );
    for branch in ["middle", "zulu"] {
        assert_eq!(tip(&owner, branch), tip(&owner, "main"));
        assert_ne!(tip(&owner, branch), leaf);
    }
    drop(reopened);
    finish(owner);
}

#[test]
fn a_chain_can_supply_a_new_swap_participant_before_its_first_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "existing"]);
    current(&mut store).unwrap();
    chain(&owner);
    run(&owner, &["switch", "alpha"]);
    commit(&owner, "README.md", b"alpha", "Alpha");
    let leaf = tip(&owner, "alpha");
    run(&owner, &["branch", "-m", "holding"]);
    run(&owner, &["branch", "-m", "existing", "alpha"]);
    run(&owner, &["branch", "-m", "existing"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"existing"})
    );
    assert_eq!(tip(&owner, "existing"), leaf);
    assert_eq!(tip(&owner, "alpha"), tip(&owner, "main"));
    drop(store);
    finish(owner);
}

#[test]
fn a_cycle_wrong_tip_or_future_name_cannot_supply_a_chain() {
    for source in ["alpha", "diverged", "published"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["switch", "-c", "diverged"]);
        commit(&owner, "README.md", b"different", "Diverge");
        run(&owner, &["switch", "-c", "existing", "main"]);
        current(&mut store).unwrap();
        chain(&owner);
        run(&owner, &["switch", "alpha"]);
        run(&owner, &["switch", "existing"]);
        run(&owner, &["branch", "-m", "published"]);
        let path = owner.profile.repository().join(".git/logs/refs/heads/zulu");
        let log = fs::read_to_string(&path).unwrap();
        let forged = log.replace("Created from main", &format!("Created from {source}"));
        assert_ne!(log, forged);
        fs::write(path, forged).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict), "{source}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{source}");
        finish(owner);
    }
}

#[test]
fn ordinary_parent_can_link_an_inactive_move_to_a_new_exchange_participant() {
    for checkout in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "existing"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-m", "existing", "published"]);
        run(&owner, &["branch", "parent", "published"]);
        run(&owner, &["branch", "child", "parent"]);
        if checkout {
            run(&owner, &["switch", "child"]);
        }
        run(&owner, &["branch", "-m", "child", "existing"]);
        let expected = if checkout { "existing" } else { "main" };
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":expected})
        );
        assert_eq!(tip(&owner, "parent"), tip(&owner, "published"));
        drop(store);
        finish(owner);
    }
}

#[test]
fn children_can_start_before_or_after_a_new_parent_advances() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    current(&mut store).unwrap();
    chain(&owner);
    run(&owner, &["switch", "middle"]);
    commit(&owner, "README.md", b"advanced", "Advance");
    run(&owner, &["branch", "later", "middle"]);
    run(&owner, &["branch", "latest", "later"]);
    run(&owner, &["switch", "alpha"]);
    run(&owner, &["switch", "latest"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"latest"})
    );
    assert_eq!(tip(&owner, "alpha"), tip(&owner, "main"));
    assert_eq!(tip(&owner, "latest"), tip(&owner, "middle"));
    assert_ne!(tip(&owner, "alpha"), tip(&owner, "latest"));
    drop(store);
    finish(owner);
}

#[test]
fn a_chain_cannot_hide_a_damaged_intermediate_creation() {
    for attack in ["duplicate", "missing", "case", "unknown"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        current(&mut store).unwrap();
        chain(&owner);
        run(&owner, &["switch", "alpha"]);
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/middle");
        let log = fs::read_to_string(&path).unwrap();
        let changed = match attack {
            "duplicate" => log.repeat(2),
            "missing" => String::new(),
            "case" => log.replace("from zulu", "from Zulu"),
            _ => log.replace("from zulu", "from absent"),
        };
        assert_ne!(changed, log);
        fs::write(path, changed).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        finish(owner);
    }
}

#[test]
fn an_ordinary_parent_can_connect_two_new_branches_in_a_swap() {
    for checkout in ["main", "middle", "alpha", "cycle"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        current(&mut store).unwrap();
        chain(&owner);
        if matches!(checkout, "middle" | "alpha") {
            run(&owner, &["switch", checkout]);
        }
        run(&owner, &["branch", "-m", "alpha", "holding"]);
        run(&owner, &["branch", "-m", "zulu", "alpha"]);
        run(&owner, &["branch", "-m", "holding", "zulu"]);
        if checkout == "cycle" {
            let path = owner
                .profile
                .repository()
                .join(".git/logs/refs/heads/alpha");
            let log = fs::read_to_string(&path).unwrap();
            let forged = log.replace("Created from main", "Created from alpha");
            assert_ne!(log, forged);
            fs::write(path, forged).unwrap();
            assert_eq!(current(&mut store), Err(Error::Conflict));
            drop(store);
            assert!(owner.bootstrap(2).is_err());
        } else {
            let expected = if checkout == "alpha" {
                "zulu"
            } else {
                checkout
            };
            assert_eq!(
                current(&mut store).unwrap().value,
                json!({"branch":expected})
            );
            drop(store);
        }
        finish(owner);
    }
}

#[test]
fn inactive_recreated_parent_can_use_a_child_of_its_original_tip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "topic", "main"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&head).unwrap();
    run(&owner, &["branch", "child", "topic"]);
    run(&owner, &["branch", "-d", "topic"]);
    run(&owner, &["branch", "topic", "child"]);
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
fn restart_keeps_commits_on_the_recreated_parent_and_its_earlier_child() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "zulu"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "middle", "zulu"]);
    run(&owner, &["branch", "alpha", "middle"]);
    run(&owner, &["switch", "middle"]);
    run(&owner, &["branch", "-d", "zulu"]);
    run(&owner, &["branch", "zulu", "alpha"]);
    commit(&owner, "README.md", b"middle", "Middle");
    let middle = tip(&owner, "middle");
    run(&owner, &["switch", "zulu"]);
    commit(&owner, "README.md", b"recreated", "Recreated");
    let recreated = tip(&owner, "zulu");

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "zulu");
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&readme).unwrap(), b"recreated");
    assert_eq!(tip(&owner, "zulu"), recreated);
    assert_eq!(tip(&owner, "alpha"), tip(&owner, "main"));
    run(&owner, &["switch", "middle"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"middle"})
    );
    assert_eq!(fs::read(readme).unwrap(), b"middle");
    assert_eq!(tip(&owner, "middle"), middle);
    drop(reopened);
    finish(owner);
}

#[test]
fn a_creation_cycle_needs_a_distinct_child_of_the_exact_sealed_tip() {
    for case in ["wrong tip", "unrelated", "self"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "topic", "main"]);
        if case == "wrong tip" {
            // The old topic remains merged, but it never held the later tip.
            commit(&owner, "README.md", b"later", "Later");
            assert_ne!(tip(&owner, "main"), tip(&owner, "topic"));
        }
        current(&mut store).unwrap();
        run(&owner, &["branch", "child", "main"]);
        run(&owner, &["branch", "-d", "topic"]);
        run(&owner, &["branch", "topic", "child"]);
        let (name, source, forged_source) = match case {
            "wrong tip" => ("child", "main", "topic"),
            "unrelated" => {
                run(&owner, &["branch", "leaf", "child"]);
                ("child", "main", "leaf")
            }
            _ => ("topic", "child", "topic"),
        };
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads")
            .join(name);
        let log = fs::read_to_string(&path).unwrap();
        let forged = log.replace(
            &format!("Created from {source}"),
            &format!("Created from {forged_source}"),
        );
        assert_ne!(log, forged);
        fs::write(path, forged).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict), "{case}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{case}");
        finish(owner);
    }
}
