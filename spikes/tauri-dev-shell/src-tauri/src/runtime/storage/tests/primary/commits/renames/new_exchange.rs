//! Newly created logs can trade names with previously observed logs.
use super::*;

#[test]
fn restart_follows_a_new_branch_that_swapped_with_an_existing_branch() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "existing"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["switch", "-c", "draft"]);
    commit(&owner, "README.md", b"new", "New");
    run(&owner, &["branch", "-m", "holding/new"]);
    run(&owner, &["switch", "existing"]);
    commit(&owner, "README.md", b"old", "Existing");
    run(&owner, &["branch", "-m", "draft"]);
    let old = tip(&owner, "draft");
    run(&owner, &["switch", "holding/new"]);
    run(&owner, &["branch", "-m", "existing"]);
    commit(&owner, "README.md", b"published", "Publish");
    let new = tip(&owner, "existing");

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "existing");
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(tip(&owner, "existing"), new);
    assert_eq!(fs::read(&readme).unwrap(), b"published");
    run(&owner, &["switch", "draft"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"draft"})
    );
    assert_eq!(tip(&owner, "draft"), old);
    assert_eq!(fs::read(readme).unwrap(), b"old");
    drop(reopened);
    finish(owner);
}

#[test]
fn inactive_creation_at_any_position_in_a_chain_retires_the_preview() {
    for fresh in ["alpha", "beta", "gamma"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        for name in ["alpha", "beta", "gamma"] {
            if name != fresh {
                run(&owner, &["branch", name]);
            }
        }
        let id = create(&mut store);
        preview(&mut store, &id, 0);
        let head = owner.profile.repository().join(".git/logs/HEAD");
        let prior = fs::read(&head).unwrap();

        run(&owner, &["branch", fresh, "main"]);
        run(&owner, &["branch", "-m", "alpha", "ready/topic"]);
        run(&owner, &["branch", "-m", "beta", "alpha"]);
        run(&owner, &["branch", "-m", "gamma", "beta"]);
        assert_eq!(fs::read(head).unwrap(), prior);
        assert_eq!(
            call(&mut store, "workspace:archive", &id),
            Err(Error::Conflict),
            "{fresh}"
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
                "beta",
                "feature/tauri-dev-shell",
                "main",
                "ready/topic"
            ]),
            "{fresh}"
        );
        preview(&mut store, &id, 0);
        call(&mut store, "workspace:archive", &id).unwrap();
        drop(store);
        finish(owner);
    }
}

#[test]
fn an_inactive_swap_cannot_hide_a_missing_or_invalid_creation() {
    for attack in ["missing", "duplicate", "unknown", "self"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "existing"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "draft", "main"]);
        run(&owner, &["branch", "-m", "existing", "holding"]);
        run(&owner, &["branch", "-m", "draft", "existing"]);
        run(&owner, &["branch", "-m", "holding", "draft"]);

        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/existing");
        let log = fs::read_to_string(&path).unwrap();
        let (creation, moves) = log.split_once('\n').unwrap();
        assert!(creation.ends_with("branch: Created from main"));
        let forged = match attack {
            "missing" => moves.to_owned(),
            "duplicate" => format!("{creation}\n{log}"),
            "unknown" => log.replace("from main", "from absent"),
            _ => log.replace("from main", "from draft"),
        };
        fs::write(path, forged).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        finish(owner);
    }
}

#[test]
fn a_new_branch_cannot_overwrite_a_sealed_destination_even_when_its_source_is_reused() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "existing"]);
    run(&owner, &["branch", "other"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft", "main"]);
    run(&owner, &["branch", "-M", "draft", "existing"]);
    run(&owner, &["branch", "-m", "other", "draft"]);
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn an_inactive_chain_can_create_its_new_owner_from_a_moved_source() {
    for checkout in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["switch", "-c", "existing"]);
        commit(&owner, "README.md", b"existing", "Existing");
        let tip_before = tip(&owner, "existing");
        run(&owner, &["switch", "main"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-m", "existing", "published"]);
        run(&owner, &["branch", "fresh", "published"]);
        if checkout {
            run(&owner, &["switch", "fresh"]);
            commit(&owner, "README.md", b"new", "New");
        }
        run(&owner, &["branch", "-m", "fresh", "existing"]);
        let expected = if checkout { "existing" } else { "main" };
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":expected})
        );
        assert_eq!(tip(&owner, "published"), tip_before);
        drop(store);
        finish(owner);
    }
}

#[test]
fn a_fresh_swap_cannot_use_a_source_that_only_exists_after_its_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "existing"]);
    current(&mut store).unwrap();
    run(&owner, &["switch", "-c", "fresh"]);
    run(&owner, &["branch", "-m", "existing", "holding"]);
    run(&owner, &["branch", "-m", "existing"]);
    run(&owner, &["branch", "-m", "holding", "fresh"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/existing");
    let original = fs::read_to_string(&path).unwrap();
    let forged = original.replace("Created from HEAD", "Created from holding");
    assert_ne!(forged, original);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn checkout_of_a_reused_name_requires_the_blockers_creation_first() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "other"]);
    run(&owner, &["switch", "-c", "existing"]);
    commit(&owner, "README.md", b"existing", "Existing");
    run(&owner, &["switch", "main"]);
    let other = tip(&owner, "other");
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "existing", "published"]);
    run(&owner, &["branch", "fresh", "published"]);
    run(&owner, &["branch", "-m", "fresh", "existing"]);
    run(&owner, &["branch", "-m", "other", "fresh"]);
    run(&owner, &["switch", "fresh"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"fresh"})
    );
    assert_eq!(tip(&owner, "fresh"), other);
    drop(store);
    finish(owner);
}

#[test]
fn an_independent_rename_can_supply_the_new_side_of_a_swap() {
    for checkout in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "other"]);
        run(&owner, &["switch", "-c", "source"]);
        commit(&owner, "README.md", b"source", "Source");
        let source = tip(&owner, "source");
        run(&owner, &["switch", "main"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-m", "source", "published"]);
        run(&owner, &["branch", "fresh", "published"]);
        if checkout {
            run(&owner, &["switch", "fresh"]);
        }
        run(&owner, &["branch", "-m", "fresh", "holding"]);
        run(&owner, &["branch", "-m", "other", "fresh"]);
        run(&owner, &["branch", "-m", "holding", "other"]);
        let branch = if checkout { "other" } else { "main" };
        assert_eq!(current(&mut store).unwrap().value, json!({"branch":branch}));
        assert_eq!(tip(&owner, "other"), source);
        drop(store);
        finish(owner);
    }
}

#[test]
fn visiting_the_existing_owner_does_not_advance_the_future_creation_source() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "existing"]);
    run(&owner, &["switch", "-c", "source"]);
    commit(&owner, "README.md", b"source", "Source");
    let source = tip(&owner, "source");
    run(&owner, &["switch", "main"]);
    current(&mut store).unwrap();
    run(&owner, &["switch", "existing"]);
    run(&owner, &["switch", "source"]);
    run(&owner, &["branch", "-m", "published"]);
    run(&owner, &["branch", "fresh", "published"]);
    run(&owner, &["branch", "-m", "fresh", "holding"]);
    run(&owner, &["branch", "-m", "existing", "fresh"]);
    run(&owner, &["branch", "-m", "holding", "existing"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"published"})
    );
    assert_eq!(tip(&owner, "existing"), source);
    drop(store);
    finish(owner);
}
