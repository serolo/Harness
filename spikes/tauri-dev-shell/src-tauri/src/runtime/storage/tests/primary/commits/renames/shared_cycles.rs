//! One temporary owner can explain a cycle of permanent creation records.
use super::*;

fn create_ring(owner: &Storage, names: &[&str], forged: bool) {
    run(owner, &["branch", "-d", "alpha", "gamma"]);
    run(owner, &["branch", "alpha", "old"]);
    let (last, earlier) = names.split_last().unwrap();
    let mut from = "alpha";
    for &name in earlier {
        run(owner, &["branch", "-m", from, name]);
        from = name;
    }
    run(owner, &["branch", "-m", from, "left"]);
    // Only the last temporary owner can supply the advanced tip.
    run(
        owner,
        &["branch", "gamma", if forged { "old" } else { "main" }],
    );
    run(owner, &["branch", "-m", "gamma", last]);
    run(
        owner,
        &["branch", names[0], if forged { "main" } else { last }],
    );
    run(owner, &["branch", "-m", last, "right"]);
    for pair in names.windows(2) {
        run(owner, &["branch", pair[1], pair[0]]);
    }
}

fn swaps_and_chain(owner: &Storage, names: &[&str]) {
    for (i, name) in ["beta", "delta", "first", "second"].iter().enumerate() {
        run(owner, &["branch", name, names[i % names.len()]]);
    }
    for (from, to) in [
        ("beta", "alpha"),
        ("left", "beta"),
        ("delta", "gamma"),
        ("right", "delta"),
        ("first", "holding"),
        ("second", "first"),
        ("holding", "second"),
    ] {
        run(owner, &["branch", "-m", from, to]);
    }
    for (i, &parent) in names.iter().enumerate() {
        let branch = format!("child-{i}");
        let target = if i == 0 {
            "published".to_owned()
        } else {
            format!("child-{}", i - 1)
        };
        run(owner, &["branch", &branch, parent]);
        run(owner, &["branch", "-m", &branch, &target]);
    }
}

#[test]
fn restart_keeps_advances_after_three_mutual_creation_records() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for branch in ["alpha", "gamma", "old"] {
        run(&owner, &["branch", branch]);
    }
    commit(&owner, "README.md", b"advanced", "Advance");
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    let names = ["zulu", "middle", "able"];
    create_ring(&owner, &names, false);
    for name in names.iter().rev() {
        run(&owner, &["switch", name]);
        commit(&owner, "README.md", name.as_bytes(), name);
    }
    swaps_and_chain(&owner, &names);
    run(&owner, &["switch", "first"]);
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "first");
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&readme).unwrap(), b"zulu");
    for (parent, swap, chain) in [
        ("zulu", "alpha", "published"),
        ("middle", "gamma", "child-0"),
        ("able", "second", "child-1"),
    ] {
        let expected = tip(&owner, parent);
        assert_eq!(tip(&owner, swap), expected);
        assert_eq!(tip(&owner, chain), expected);
        run(&owner, &["switch", chain]);
        assert_eq!(
            current(&mut reopened).unwrap().value,
            json!({"branch":chain})
        );
        assert_eq!(fs::read(&readme).unwrap(), parent.as_bytes());
    }
    drop(reopened);
    finish(owner);
}

#[test]
fn four_shared_names_expire_the_preview_in_either_order() {
    for names in [
        ["able", "baker", "charlie", "delta-source"],
        ["delta-source", "charlie", "baker", "able"],
    ] {
        inactive_ring(names, false);
    }
}

#[test]
fn a_four_way_cycle_needs_an_independent_matching_tip() {
    inactive_ring(["able", "baker", "charlie", "delta-source"], true);
}

fn inactive_ring(names: [&str; 4], forged: bool) {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for branch in ["alpha", "gamma", "old"] {
        run(&owner, &["branch", branch]);
    }
    commit(&owner, "README.md", b"advanced", "Advance");
    let advanced = tip(&owner, "main");
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&head).unwrap();

    create_ring(&owner, &names, forged);
    swaps_and_chain(&owner, &names);
    assert_eq!(fs::read(head).unwrap(), before);

    if forged {
        let log = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads")
            .join(names[0]);
        let original = fs::read_to_string(&log).unwrap();
        let changed = original.replace("Created from main", &format!("Created from {}", names[3]));
        assert_ne!(changed, original);
        fs::write(log, changed).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict));
        drop(store);
        assert!(owner.bootstrap(2).is_err());
    } else {
        assert_eq!(
            call(&mut store, "workspace:archive", &id),
            Err(Error::Conflict)
        );
        assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
        for branch in names.into_iter().chain([
            "alpha",
            "gamma",
            "first",
            "second",
            "published",
            "child-0",
            "child-1",
            "child-2",
        ]) {
            assert_eq!(tip(&owner, branch), advanced);
        }
        assert_eq!(tip(&owner, "beta"), tip(&owner, "old"));
        preview(&mut store, &id, 0);
        call(&mut store, "workspace:archive", &id).unwrap();
        drop(store);
    }
    finish(owner);
}
