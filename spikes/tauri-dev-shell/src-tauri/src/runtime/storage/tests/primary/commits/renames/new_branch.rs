//! Created and renamed branches have no pre-observation reflog identity.
use super::*;

#[test]
fn restart_restores_a_new_branch_after_commits_and_multiple_renames() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["switch", "-c", "draft"]);
    commit(&owner, "README.md", b"draft", "Draft");
    run(&owner, &["branch", "-m", "review"]);
    commit(&owner, "README.md", b"review", "Review");
    run(&owner, &["branch", "-m", "release/topic"]);
    commit(&owner, "README.md", b"published", "Publish");
    let published = tip(&owner, "release/topic");

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "release/topic");
    assert_eq!(row["baseBranch"], "main");
    assert_eq!(tip(&owner, "release/topic"), published);
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"published"
    );
    run(&owner, &["switch", "main"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"main"})
    );
    drop(reopened);
    finish(owner);
}

#[test]
fn inactive_creation_from_a_named_tip_then_rename_retires_the_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "retired"]);
    run(&owner, &["switch", "-c", "source"]);
    commit(&owner, "README.md", b"source", "Source only");
    let source = tip(&owner, "source");
    run(&owner, &["switch", "main"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let prior = fs::read(&head).unwrap();

    run(&owner, &["branch", "draft", "source"]);
    run(&owner, &["branch", "-m", "source", "published"]);
    run(&owner, &["branch", "-m", "draft", "review/topic"]);
    run(&owner, &["branch", "-d", "retired"]);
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
            "feature/tauri-dev-shell",
            "main",
            "published",
            "review/topic"
        ])
    );
    assert_eq!(tip(&owner, "review/topic"), source);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn new_branch_rename_requires_a_single_creation_and_each_attached_move() {
    for attack in ["missing", "duplicate", "unknown", "head"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        current(&mut store).unwrap();
        let git = owner.profile.repository().join(".git");
        run(&owner, &["switch", "-c", "draft"]);
        let prior = fs::read(git.join("logs/HEAD")).unwrap();
        run(&owner, &["branch", "-m", "published"]);
        let path = git.join("logs/refs/heads/published");
        let log = fs::read_to_string(&path).unwrap();
        let (created, renamed) = log.split_once('\n').unwrap();
        assert!(created.ends_with("branch: Created from HEAD"));
        match attack {
            "missing" => fs::write(path, renamed).unwrap(),
            "duplicate" => fs::write(path, format!("{created}\n{log}")).unwrap(),
            "unknown" => fs::write(
                path,
                log.replace("Created from HEAD", "Created from absent"),
            )
            .unwrap(),
            _ => fs::write(git.join("logs/HEAD"), prior).unwrap(),
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        finish(owner);
    }
}

#[test]
fn initial_and_intermediate_names_cannot_displace_a_sealed_branch() {
    for (old, forged) in [
        ("draft", "existing"),
        ("draft", "feature/tauri-dev-shell"),
        ("review", "main"),
        ("review", "existing/child"),
    ] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "existing"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "draft"]);
        run(&owner, &["branch", "-m", "draft", "review"]);
        run(&owner, &["branch", "-m", "review", "published"]);
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/published");
        let log = fs::read_to_string(&path).unwrap();
        let altered = log.replace(
            &format!("refs/heads/{old}"),
            &format!("refs/heads/{forged}"),
        );
        assert_ne!(log, altered);
        fs::write(path, altered).unwrap();
        assert_eq!(
            current(&mut store),
            Err(Error::Conflict),
            "{old} as {forged}"
        );
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{old} as {forged}");
        finish(owner);
    }
}

#[test]
fn two_new_renamed_branches_cannot_validate_circular_origins() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    current(&mut store).unwrap();
    for (draft, published, other) in [("left", "first", "second"), ("right", "second", "first")] {
        run(&owner, &["branch", draft, "main"]);
        run(&owner, &["branch", "-m", draft, published]);
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads")
            .join(published);
        let log = fs::read_to_string(&path).unwrap();
        let forged = log.replace("Created from main", &format!("Created from {other}"));
        assert_ne!(log, forged);
        fs::write(path, forged).unwrap();
    }
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn first_checkout_can_land_on_an_intermediate_name_and_return_to_the_original() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    current(&mut store).unwrap();
    run(&owner, &["branch", "draft"]);
    run(&owner, &["branch", "-m", "draft", "review"]);
    run(&owner, &["switch", "review"]);
    commit(&owner, "README.md", b"reviewed", "Review");
    run(&owner, &["branch", "-m", "draft"]);
    let expected = tip(&owner, "draft");
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"draft"})
    );
    drop(store);
    let mut reopened = owner.bootstrap(2).unwrap();
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"draft"})
    );
    assert_eq!(tip(&owner, "draft"), expected);
    drop(reopened);
    finish(owner);
}

#[test]
fn a_later_rename_cannot_supply_the_origin_of_a_new_renamed_branch() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "source"]);
    current(&mut store).unwrap();
    run(&owner, &["switch", "-c", "draft"]);
    run(&owner, &["branch", "-m", "published"]);
    run(&owner, &["switch", "source"]);
    run(&owner, &["branch", "-m", "future"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/published");
    let log = fs::read_to_string(&path).unwrap();
    let forged = log.replace("Created from HEAD", "Created from future");
    assert_ne!(forged, log);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_verified_new_branch_can_supply_an_inactive_creation_after_renaming() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    current(&mut store).unwrap();
    run(&owner, &["switch", "-c", "draft"]);
    commit(&owner, "README.md", b"work", "Work");
    let expected = tip(&owner, "draft");
    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-m", "draft", "published"]);
    run(&owner, &["branch", "snapshot", "published"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    assert_eq!(tip(&owner, "snapshot"), expected);
    drop(store);
    finish(owner);
}
