//! Multiple branches may be born and trade names between observations.
use super::*;

fn swap_new_branches(owner: &Storage) {
    run(owner, &["branch", "zulu", "main"]);
    run(owner, &["branch", "alpha", "zulu"]);
    run(owner, &["branch", "-m", "alpha", "holding"]);
    run(owner, &["branch", "-m", "zulu", "alpha"]);
    run(owner, &["branch", "-m", "holding", "zulu"]);
}

#[test]
fn a_new_branch_can_supply_its_original_name_before_an_inactive_swap() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    current(&mut store).unwrap();
    swap_new_branches(&owner);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    for branch in ["alpha", "zulu"] {
        run(&owner, &["switch", branch]);
        assert_eq!(current(&mut store).unwrap().value, json!({"branch":branch}));
    }
    drop(store);
    finish(owner);
}

#[test]
fn restart_replays_both_new_histories_after_a_swap() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "first", "main"]);
    run(&owner, &["branch", "second", "first"]);
    run(&owner, &["switch", "second"]);
    commit(&owner, "README.md", b"second", "Second");
    let second = tip(&owner, "second");
    run(&owner, &["branch", "-m", "holding"]);
    run(&owner, &["switch", "first"]);
    commit(&owner, "README.md", b"first", "First");
    let first = tip(&owner, "first");
    run(&owner, &["branch", "-m", "second"]);
    run(&owner, &["branch", "-m", "holding", "first"]);

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "second");
    assert_eq!(tip(&owner, "second"), first);
    assert_eq!(tip(&owner, "first"), second);
    let file = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&file).unwrap(), b"first");
    run(&owner, &["switch", "first"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"first"})
    );
    assert_eq!(fs::read(&file).unwrap(), b"second");
    drop(reopened);
    finish(owner);
}

#[test]
fn inactive_chain_and_swap_with_new_participants_invalidate_the_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "existing"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let prior = fs::read(&head).unwrap();

    run(&owner, &["branch", "middle", "main"]);
    run(&owner, &["branch", "tail", "middle"]);
    run(&owner, &["branch", "-m", "existing", "ready"]);
    swap_new_branches(&owner);
    run(&owner, &["branch", "-m", "middle", "existing"]);
    run(&owner, &["branch", "-m", "tail", "middle"]);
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
            "existing",
            "feature/tauri-dev-shell",
            "main",
            "middle",
            "ready",
            "zulu"
        ])
    );
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn a_swap_cannot_conceal_circular_or_missing_creation_evidence() {
    for attack in ["circular", "missing", "duplicate"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        current(&mut store).unwrap();
        swap_new_branches(&owner);
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/alpha");
        let log = fs::read_to_string(&path).unwrap();
        let (creation, moves) = log.split_once('\n').unwrap();
        assert!(creation.ends_with("branch: Created from main"));
        let altered = match attack {
            "circular" => log.replace("Created from main", "Created from alpha"),
            "missing" => moves.to_owned(),
            _ => format!("{creation}\n{log}"),
        };
        fs::write(path, altered).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        finish(owner);
    }
}

fn linked_creations(owner: &Storage, checkout: bool) {
    run(owner, &["branch", "zulu", "main"]);
    run(owner, &["branch", "middle", "zulu"]);
    run(owner, &["branch", "alpha", "middle"]);
    if checkout {
        run(owner, &["switch", "alpha"]);
        commit(owner, "README.md", b"alpha", "Alpha");
    }
    run(owner, &["branch", "-m", "alpha", "holding"]);
    run(owner, &["branch", "-m", "zulu", "published"]);
    run(owner, &["branch", "-m", "existing", "alpha"]);
    run(owner, &["branch", "-m", "middle", "zulu"]);
    run(owner, &["branch", "-m", "holding", "existing"]);
}

#[test]
fn new_branches_can_share_a_creation_chain_across_separate_exchanges() {
    for checkout in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "existing"]);
        current(&mut store).unwrap();
        linked_creations(&owner, checkout);
        let branch = if checkout { "existing" } else { "main" };
        assert_eq!(current(&mut store).unwrap().value, json!({"branch":branch}));
        for name in ["alpha", "published", "zulu"] {
            assert_eq!(tip(&owner, name), tip(&owner, "main"));
        }
        if checkout {
            assert_ne!(tip(&owner, "existing"), tip(&owner, "main"));
        }
        drop(store);
        finish(owner);
    }
}

#[test]
fn separate_exchanges_cannot_validate_a_cycle_of_new_branches() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "existing"]);
    current(&mut store).unwrap();
    linked_creations(&owner, false);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/published");
    let log = fs::read_to_string(&path).unwrap();
    let altered = log.replace("Created from main", "Created from alpha");
    assert_ne!(log, altered);
    fs::write(path, altered).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn the_named_source_of_a_new_swap_participant_must_match_its_creation_tip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "diverged"]);
    commit(&owner, "README.md", b"different", "Diverge");
    run(&owner, &["switch", "main"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "first", "main"]);
    run(&owner, &["branch", "second", "diverged"]);
    run(&owner, &["branch", "-m", "first", "holding"]);
    run(&owner, &["branch", "-m", "second", "first"]);
    run(&owner, &["branch", "-m", "holding", "second"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/first");
    let log = fs::read_to_string(&path).unwrap();
    let altered = log.replace("Created from diverged", "Created from first");
    assert_ne!(log, altered);
    fs::write(path, altered).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_chain_of_new_branches_can_start_at_a_verified_inactive_move() {
    for target in ["tail", "middle"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "existing"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-m", "existing", "published"]);
        run(&owner, &["branch", "middle", "published"]);
        run(&owner, &["branch", "tail", "middle"]);
        if target == "tail" {
            run(&owner, &["switch", "tail"]);
        }
        run(&owner, &["branch", "-m", "middle", "existing"]);
        run(&owner, &["branch", "-m", "tail", "middle"]);
        if target == "middle" {
            run(&owner, &["switch", "middle"]);
        }
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":"middle"})
        );
        drop(store);
        finish(owner);
    }
}

#[test]
fn a_future_source_cannot_authorize_an_earlier_dependent_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "existing"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "middle", "main"]);
    run(&owner, &["branch", "tail", "middle"]);
    run(&owner, &["switch", "tail"]);
    run(&owner, &["switch", "existing"]);
    run(&owner, &["branch", "-m", "published"]);
    run(&owner, &["branch", "-m", "middle", "existing"]);
    run(&owner, &["branch", "-m", "tail", "middle"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/existing");
    let log = fs::read_to_string(&path).unwrap();
    let altered = log.replace("Created from main", "Created from published");
    assert_ne!(log, altered);
    fs::write(path, altered).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_moved_source_can_root_a_creation_chain_across_exchanges() {
    for (checkout, branch) in [("main", "main"), ("tail", "other"), ("other", "tail")] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "existing"]);
        run(&owner, &["branch", "other"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-m", "existing", "published"]);
        run(&owner, &["branch", "middle", "published"]);
        run(&owner, &["branch", "tail", "middle"]);
        if checkout != "main" {
            run(&owner, &["switch", checkout]);
        }
        run(&owner, &["branch", "-m", "middle", "existing"]);
        run(&owner, &["branch", "-m", "tail", "holding"]);
        run(&owner, &["branch", "-m", "other", "tail"]);
        run(&owner, &["branch", "-m", "holding", "other"]);
        assert_eq!(current(&mut store).unwrap().value, json!({"branch":branch}));
        drop(store);
        finish(owner);
    }
}
