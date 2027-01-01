//! Two fresh branches and two replacements share one observation.
use super::*;

#[test]
fn inactive_chain_and_swap_share_both_fresh_names() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["branch", "gamma"]);
    commit(&owner, "README.md", b"advanced", "Advance");
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&head).unwrap();

    run(&owner, &["branch", "-d", "alpha", "gamma"]);
    run(&owner, &["branch", "alpha", "main"]);
    run(&owner, &["branch", "-m", "alpha", "beta"]);
    run(&owner, &["branch", "gamma", "beta"]);
    run(&owner, &["branch", "-m", "beta", "holding"]);
    run(&owner, &["branch", "-m", "gamma", "delta"]);
    run(&owner, &["branch", "beta", "delta"]);
    run(&owner, &["branch", "-m", "delta", "third"]);
    run(&owner, &["branch", "delta", "beta"]);
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["branch", "-m", "holding", "beta"]);
    run(&owner, &["branch", "-m", "delta", "gamma"]);

    assert_eq!(fs::read(head).unwrap(), before);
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
            "beta",
            "feature/tauri-dev-shell",
            "gamma",
            "main",
            "third"
        ])
    );
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn restart_restores_linked_swaps_after_commits_under_borrowed_names() {
    linked_swaps(false);
}

#[test]
fn neither_visit_to_the_shared_name_can_supply_the_wrong_tip() {
    linked_swaps(true);
}

fn linked_swaps(forge_source: bool) {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "gamma"]);
    run(&owner, &["switch", "-c", "alpha"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "alpha", "gamma"]);
    run(&owner, &["switch", "-c", "alpha", "main"]);
    run(&owner, &["branch", "-m", "beta"]);
    commit(&owner, "README.md", b"first", "First");
    let first = tip(&owner, "beta");
    run(&owner, &["branch", "gamma", "beta"]);
    run(&owner, &["branch", "-m", "relay"]);
    run(&owner, &["switch", "gamma"]);
    run(&owner, &["branch", "-m", "delta"]);
    commit(&owner, "README.md", b"second", "Second");
    let second = tip(&owner, "delta");
    run(&owner, &["branch", "beta", "delta"]);
    run(&owner, &["switch", "beta"]);
    commit(&owner, "README.md", b"third", "Third");
    let third = tip(&owner, "beta");
    run(&owner, &["branch", "-m", "alpha"]);
    run(&owner, &["branch", "-m", "relay", "beta"]);
    run(&owner, &["branch", "-m", "delta", "relay"]);
    run(&owner, &["switch", "-c", "delta", "alpha"]);
    commit(&owner, "README.md", b"fourth", "Fourth");
    let fourth = tip(&owner, "delta");
    run(&owner, &["branch", "-m", "gamma"]);
    run(&owner, &["branch", "-m", "relay", "delta"]);

    if forge_source {
        // Relay held the first and second commits. Delta started at the third.
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/gamma");
        let log = fs::read_to_string(&path).unwrap();
        let forged = log.replace("Created from alpha", "Created from relay");
        assert_ne!(log, forged);
        fs::write(path, forged).unwrap();
        assert!(owner.bootstrap(2).is_err());
        finish(owner);
        return;
    }

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "gamma");
    assert_eq!(tip(&owner, "gamma"), fourth);
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&readme).unwrap(), b"fourth");
    for (name, expected, content) in [
        ("beta", first, "first"),
        ("delta", second, "second"),
        ("alpha", third, "third"),
    ] {
        run(&owner, &["switch", name]);
        assert_eq!(
            current(&mut reopened).unwrap().value,
            json!({"branch":name})
        );
        assert_eq!(tip(&owner, name), expected);
        assert_eq!(fs::read(&readme).unwrap(), content.as_bytes());
    }
    drop(reopened);
    finish(owner);
}
