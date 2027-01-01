//! Multiple independent branch histories between primary observations.
use super::*;

#[test]
fn restore_follows_two_renamed_branches_across_switches_and_commits() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "beta"]);
    run(&owner, &["switch", "-c", "alpha"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    let main = tip(&owner, "main");
    drop(store);

    run(&owner, &["branch", "-m", "alpha-review"]);
    commit(&owner, "README.md", b"draft", "Draft");
    run(&owner, &["branch", "-m", "beta", "beta-review"]);
    run(&owner, &["switch", "beta-review"]);
    commit(&owner, "README.md", b"beta", "Publish beta");
    run(&owner, &["branch", "-m", "alpha-review", "ready/alpha"]);
    run(&owner, &["branch", "-m", "ready/beta"]);
    let beta = tip(&owner, "ready/beta");
    run(&owner, &["switch", "ready/alpha"]);
    commit(&owner, "README.md", b"alpha", "Publish alpha");
    let alpha = tip(&owner, "ready/alpha");
    assert_ne!(alpha, beta);

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "ready/alpha");
    assert_eq!(row["baseBranch"], "main");
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&readme).unwrap(), b"alpha");
    run(&owner, &["switch", "ready/beta"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"ready/beta"})
    );
    assert_eq!(fs::read(readme).unwrap(), b"beta");
    assert_eq!(tip(&owner, "ready/alpha"), alpha);
    assert_eq!(tip(&owner, "ready/beta"), beta);
    assert_eq!(tip(&owner, "main"), main);
    drop(reopened);
    finish(owner);
}

#[test]
fn inactive_equal_tips_move_independently_and_invalidate_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "topic/alpha"]);
    run(&owner, &["branch", "topic/beta"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let log = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&log).unwrap();
    run(&owner, &["branch", "-m", "topic/beta", "published/beta"]);
    run(&owner, &["branch", "-m", "topic/alpha", "published/alpha"]);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    let project = json!({"projectId":"dev-project"});
    let list = call(&mut store, "project:listBranches", &project).unwrap();
    assert_eq!(
        list.value["branches"],
        json!([
            "feature/tauri-dev-shell",
            "main",
            "published/alpha",
            "published/beta"
        ])
    );
    assert_eq!(
        tip(&owner, "published/alpha"),
        tip(&owner, "published/beta")
    );
    assert_eq!(fs::read(log).unwrap(), before);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn a_forged_second_rename_blocks_the_entire_observation() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["branch", "beta"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "alpha", "first"]);
    run(&owner, &["branch", "-m", "beta", "second"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/second");
    let original = fs::read_to_string(&path).unwrap();
    let forged = original.replace("renamed refs/heads/beta", "renamed refs/heads/alpha");
    assert_ne!(original, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn three_moves_recreate_a_shared_namespace_and_preserve_a_round_trip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "topic/one"]);
    run(&owner, &["branch", "topic/two"]);
    run(&owner, &["switch", "-c", "draft"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "review"]);
    run(&owner, &["branch", "-m", "topic/one", "temp/one"]);
    run(&owner, &["branch", "-m", "topic/two", "temp/two"]);
    run(&owner, &["switch", "temp/one"]);
    run(&owner, &["branch", "-m", "topic/first"]);
    run(&owner, &["branch", "-m", "temp/two", "topic/second"]);
    run(&owner, &["branch", "-m", "review", "draft"]);
    run(&owner, &["switch", "draft"]);
    let list = call(
        &mut store,
        "project:listBranches",
        &json!({"projectId":"dev-project"}),
    )
    .unwrap();
    assert_eq!(
        list.value["branches"],
        json!([
            "draft",
            "feature/tauri-dev-shell",
            "main",
            "topic/first",
            "topic/second"
        ])
    );
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"draft"})
    );
    drop(store);
    finish(owner);
}

#[test]
fn independent_moves_can_reuse_only_the_exact_temporary_name() {
    for alias in ["shared", "SHARED", "shared/child"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "alpha"]);
        run(&owner, &["branch", "beta"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-m", "alpha", "shared"]);
        run(&owner, &["branch", "-m", "shared", "first"]);
        run(&owner, &["branch", "-m", "beta", alias]);
        run(&owner, &["branch", "-m", alias, "second"]);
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
fn one_valid_move_cannot_hide_an_archived_worktree_rename() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    let request = json!({"projectId":"dev-project","location":"worktree","sourceKind":"branch",
        "name":"Sibling","worktreeName":"sibling","branch":"sibling","baseBranch":"main"});
    let row = call(&mut store, "workspace:create", &request)
        .unwrap()
        .value;
    let id = json!({"id":row["id"]});
    call(&mut store, "workspace:archivePreview", &id).unwrap();
    call(&mut store, "workspace:archive", &id).unwrap();
    run(&owner, &["branch", "-m", "alpha", "first"]);
    run(&owner, &["branch", "-m", "sibling", "second"]);
    assert_eq!(
        call(&mut store, "workspace:restore", &id),
        Err(Error::Conflict)
    );
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    assert!(!owner.profile.checkout().with_file_name("sibling").exists());
    finish(owner);
}

#[test]
fn shared_directory_stays_pinned_while_a_sibling_is_stationary() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["topic/alpha", "topic/beta", "topic/stationary"] {
        run(&owner, &["branch", name]);
    }
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "topic/alpha", "topic/first"]);
    run(&owner, &["branch", "-m", "topic/beta", "topic/second"]);
    let dir = owner.profile.repository().join(".git/refs/heads/topic");
    let replacement = dir.with_file_name("replacement");
    fs::create_dir(&replacement).unwrap();
    for name in ["first", "second", "stationary"] {
        fs::rename(dir.join(name), replacement.join(name)).unwrap();
    }
    fs::remove_dir(&dir).unwrap();
    fs::rename(replacement, dir).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn restart_restores_commits_from_successive_owners_of_an_independent_temporary_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "beta"]);
    run(&owner, &["switch", "-c", "alpha"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "-m", "shared"]);
    commit(&owner, "README.md", b"first", "First");
    let first = tip(&owner, "shared");
    run(&owner, &["switch", "beta"]);
    run(&owner, &["branch", "-m", "shared", "waiting"]);
    run(&owner, &["branch", "-m", "shared"]);
    commit(&owner, "README.md", b"second", "Second");
    let second = tip(&owner, "shared");
    run(&owner, &["branch", "-m", "waiting", "first"]);
    run(&owner, &["branch", "-m", "second"]);

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "second");
    assert_eq!(tip(&owner, "first"), first);
    assert_eq!(tip(&owner, "second"), second);
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&readme).unwrap(), b"second");
    run(&owner, &["switch", "first"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"first"})
    );
    assert_eq!(fs::read(readme).unwrap(), b"first");
    drop(reopened);
    finish(owner);
}

#[test]
fn independent_renames_cannot_claim_the_same_temporary_name_at_once() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "beta"]);
    run(&owner, &["switch", "-c", "alpha"]);
    current(&mut store).unwrap();

    run(&owner, &["branch", "-m", "hold-one"]);
    commit(&owner, "README.md", b"first", "First");
    run(&owner, &["switch", "beta"]);
    run(&owner, &["branch", "-m", "hold-two"]);
    commit(&owner, "README.md", b"second", "Second");
    run(&owner, &["branch", "-m", "second"]);
    run(&owner, &["switch", "hold-one"]);
    run(&owner, &["branch", "-m", "first"]);

    // The last checkout still needs the first commit under hold-one.
    // A second owner using hold-one before that checkout would overlap.
    let logs = owner.profile.repository().join(".git/logs");
    for path in [logs.join("HEAD"), logs.join("refs/heads/second")] {
        let original = fs::read_to_string(&path).unwrap();
        let forged = original.replace("hold-two", "hold-one");
        assert_ne!(original, forged);
        fs::write(path, forged).unwrap();
    }
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}
