//! Git can rename one branch and delete another between profile reads.
use super::*;

#[test]
fn restart_restores_on_renamed_branch_after_leaving_and_deleting_the_original() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    run(&owner, &["switch", "-c", "old/topic"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["switch", "draft"]);
    run(&owner, &["branch", "-m", "published"]);
    commit(&owner, "README.md", b"published", "Publish");
    let published = tip(&owner, "published");
    run(&owner, &["branch", "-d", "old/topic"]);

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "published");
    assert_eq!(row["baseBranch"], "main");
    assert_eq!(tip(&owner, "published"), published);
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"published"
    );
    let list = call(
        &mut reopened,
        "project:listBranches",
        &json!({"projectId":"dev-project"}),
    )
    .unwrap();
    assert_eq!(
        list.value["branches"],
        json!(["feature/tauri-dev-shell", "main", "published"])
    );
    drop(reopened);
    finish(owner);
}

#[test]
fn inactive_swap_and_nested_deletions_invalidate_the_same_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "retired/one", "retired/two"] {
        run(&owner, &["branch", name]);
    }
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let prior = fs::read(&head).unwrap();
    run(&owner, &["branch", "-m", "alpha", "holding"]);
    run(&owner, &["branch", "-d", "retired/one"]);
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["branch", "-d", "retired/two"]);
    run(&owner, &["branch", "-m", "holding", "beta"]);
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
        json!(["alpha", "beta", "feature/tauri-dev-shell", "main"])
    );
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn rename_and_merged_deletion_cannot_conceal_other_ref_loss_or_tampering() {
    for attack in ["packed-refs", "ref only", "log only", "unmerged", "default"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        let git = owner.profile.repository().join(".git");
        run(&owner, &["branch", "draft"]);
        run(&owner, &["branch", "merged"]);
        run(&owner, &["switch", "-c", "topic"]);
        if attack == "unmerged" {
            commit(&owner, "README.md", b"private", "Topic only");
        }
        if attack != "default" {
            run(&owner, &["switch", "main"]);
        }
        current(&mut store).unwrap();
        let head = fs::read(git.join("HEAD")).unwrap();
        run(&owner, &["branch", "-m", "draft", "published"]);
        run(&owner, &["branch", "-d", "merged"]);
        match attack {
            "packed-refs" => {
                let path = git.join("packed-refs");
                let mut packed = fs::read(&path).unwrap();
                packed.extend_from_slice(b"# unexpected\n");
                fs::write(path, packed).unwrap();
            }
            "ref only" => fs::remove_file(git.join("refs/heads/topic")).unwrap(),
            "log only" => fs::remove_file(git.join("logs/refs/heads/topic")).unwrap(),
            "unmerged" => run(&owner, &["branch", "-D", "topic"]),
            _ => run(&owner, &["branch", "-d", "main"]),
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        assert_eq!(fs::read(git.join("HEAD")).unwrap(), head);
        finish(owner);
    }
}

#[test]
fn independent_rename_cannot_authorize_deleting_an_archived_worktree_branch() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    let request = json!({"projectId":"dev-project","location":"worktree","sourceKind":"branch",
        "name":"Sibling","worktreeName":"sibling","branch":"sibling","baseBranch":"main"});
    let row = call(&mut store, "workspace:create", &request)
        .unwrap()
        .value;
    let id = json!({"id":row["id"]});
    call(&mut store, "workspace:archivePreview", &id).unwrap();
    call(&mut store, "workspace:archive", &id).unwrap();
    run(&owner, &["branch", "-m", "draft", "ready"]);
    run(&owner, &["branch", "-d", "sibling"]);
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
fn only_the_deleted_branch_must_be_merged_into_the_final_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "topic/old"]);
    run(&owner, &["switch", "-c", "topic/draft"]);
    commit(&owner, "README.md", b"unmerged", "Draft only");
    let draft = tip(&owner, "topic/draft");
    run(&owner, &["switch", "main"]);
    current(&mut store).unwrap();

    // HEAD still records the checkout and departure even after the log is gone.
    run(&owner, &["switch", "topic/old"]);
    run(&owner, &["branch", "-m", "topic/draft", "topic/ready"]);
    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "topic/old"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    run(&owner, &["switch", "topic/ready"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"topic/ready"})
    );
    assert_eq!(tip(&owner, "topic/ready"), draft);
    drop(store);
    finish(owner);
}

#[test]
fn a_swap_and_a_new_branch_can_borrow_the_same_deleted_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "retired"] {
        run(&owner, &["branch", name]);
    }
    current(&mut store).unwrap();
    let original = tip(&owner, "beta");
    // All three owners first appear at the same tip.
    run(&owner, &["switch", "retired"]);
    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "retired"]);
    run(&owner, &["branch", "-m", "alpha", "retired"]);
    run(&owner, &["switch", "retired"]);
    commit(&owner, "README.md", b"swap", "Swap");
    let swapped = tip(&owner, "retired");
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["branch", "-m", "beta"]);
    run(&owner, &["branch", "draft", "main"]);
    run(&owner, &["branch", "-m", "draft", "retired"]);
    run(&owner, &["switch", "retired"]);
    commit(&owner, "README.md", b"draft", "Draft");
    let draft = tip(&owner, "retired");
    run(&owner, &["branch", "-m", "published"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"published"})
    );
    assert_eq!(tip(&owner, "alpha"), original);
    assert_eq!(tip(&owner, "beta"), swapped);
    assert_eq!(tip(&owner, "published"), draft);
    drop(store);
    finish(owner);
}
