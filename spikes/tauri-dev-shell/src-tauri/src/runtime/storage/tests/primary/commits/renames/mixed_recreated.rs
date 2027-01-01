//! New and recreated branches can move in a single observation.
use super::*;

#[test]
fn replacement_can_borrow_a_fresh_name_before_its_creation() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-d", "alpha"]);
    run(&owner, &["branch", "alpha", "main"]);
    run(&owner, &["branch", "-m", "alpha", "beta"]);
    run(&owner, &["branch", "-m", "beta", "first"]);
    run(&owner, &["branch", "beta", "first"]);
    run(&owner, &["branch", "-m", "beta", "second"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    drop(store);
    finish(owner);
}

#[test]
fn restart_follows_swapped_branches_after_an_earlier_visit_to_the_fresh_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "alpha"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "alpha"]);
    run(&owner, &["switch", "-c", "alpha", "main"]);
    run(&owner, &["branch", "-m", "beta"]);
    commit(&owner, "README.md", b"replacement", "Replacement");
    let replacement = tip(&owner, "beta");
    run(&owner, &["branch", "-m", "holding"]);
    run(&owner, &["switch", "-c", "beta", "holding"]);
    commit(&owner, "README.md", b"fresh", "Fresh");
    let fresh = tip(&owner, "beta");
    run(&owner, &["branch", "-m", "alpha"]);
    run(&owner, &["branch", "-m", "holding", "beta"]);

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "alpha");
    assert_eq!(tip(&owner, "alpha"), fresh);
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&readme).unwrap(), b"fresh");
    run(&owner, &["switch", "beta"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"beta"})
    );
    assert_eq!(tip(&owner, "beta"), replacement);
    assert_eq!(fs::read(readme).unwrap(), b"replacement");
    drop(reopened);
    finish(owner);
}

#[test]
fn inactive_mixed_chain_expires_the_preview_in_either_order() {
    for recreated in ["alpha", "beta"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", recreated]);
        let id = create(&mut store);
        preview(&mut store, &id, 0);
        let head = owner.profile.repository().join(".git/logs/HEAD");
        let before = fs::read(&head).unwrap();

        run(&owner, &["branch", "-d", recreated]);
        run(&owner, &["branch", "alpha", "main"]);
        run(&owner, &["branch", "beta", "alpha"]);
        run(&owner, &["branch", "-m", "alpha", "first"]);
        run(&owner, &["branch", "-m", "beta", "alpha"]);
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
            json!(["alpha", "feature/tauri-dev-shell", "first", "main"])
        );
        drop(store);
        finish(owner);
    }
}

#[test]
fn a_replacement_cannot_borrow_the_fresh_name_between_its_commits() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-d", "alpha"]);
    run(&owner, &["switch", "-c", "beta", "main"]);
    commit(&owner, "README.md", b"before", "Before");
    run(&owner, &["switch", "-c", "alpha", "main"]);
    run(&owner, &["branch", "-m", "spare"]);
    run(&owner, &["branch", "-m", "holding"]);
    run(&owner, &["switch", "beta"]);
    commit(&owner, "README.md", b"after", "After");
    run(&owner, &["branch", "-m", "alpha"]);
    run(&owner, &["branch", "-m", "holding", "beta"]);

    // Both logs agree on the visit, but the fresh branch has not left beta yet.
    let logs = owner.profile.repository().join(".git/logs");
    for path in [logs.join("HEAD"), logs.join("refs/heads/beta")] {
        let log = fs::read_to_string(&path).unwrap();
        assert!(log.contains("spare"));
        fs::write(path, log.replace("spare", "beta")).unwrap();
    }
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn a_temporary_source_must_coincide_with_a_vacant_creation_name() {
    for (forged, advance, reuse) in [
        (false, false, false),
        (true, false, false),
        (false, true, false),
        (true, true, false),
        (false, true, true),
        (true, true, true),
    ] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "alpha"]);
        run(&owner, &["branch", "gamma"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-d", "alpha", "gamma"]);
        run(&owner, &["switch", "-c", "alpha", "main"]);
        run(&owner, &["branch", "-m", "beta"]);
        commit(&owner, "README.md", b"left", "Left");
        run(&owner, &["switch", "-c", "gamma", "main"]);
        run(&owner, &["branch", "-m", "relay"]);
        if advance {
            commit(&owner, "README.md", b"relay", "Relay");
        }
        if forged {
            run(&owner, &["branch", "-m", "right"]);
        }
        run(&owner, &["switch", "beta"]);
        run(&owner, &["branch", "-m", "left"]);
        if forged {
            run(&owner, &["branch", "beta", "right"]);
        } else {
            // The visit lasts until beta is free. Creation can happen
            // before relay moves, even without a checkout of the child.
            run(&owner, &["branch", "beta", "relay"]);
            run(&owner, &["branch", "-m", "relay", "right"]);
        }
        let base = if advance { "main" } else { "beta" };
        run(&owner, &["branch", "delta", base]);
        for (from, to) in [
            ("beta", "alpha"),
            ("delta", "gamma"),
            ("left", "beta"),
            ("right", "delta"),
        ] {
            run(&owner, &["branch", "-m", from, to]);
        }
        if reuse {
            // This later owner cannot supply the earlier relay commit.
            run(&owner, &["branch", "relay", "main"]);
        }
        if forged {
            // The recreated alpha occupied beta for the entire relay visit.
            // Its distinct commit pins both checkouts to the same owner.
            let path = owner
                .profile
                .repository()
                .join(".git/logs/refs/heads/alpha");
            let log = fs::read_to_string(&path).unwrap();
            let changed = log.replace("Created from right", "Created from relay");
            assert_ne!(log, changed);
            fs::write(path, changed).unwrap();
            assert_eq!(current(&mut store), Err(Error::Conflict));
            drop(store);
            assert!(owner.bootstrap(2).is_err());
        } else {
            assert_eq!(current(&mut store).unwrap().value, json!({"branch":"beta"}));
            drop(store);
        }
        finish(owner);
    }
}

#[test]
fn a_silent_creation_can_use_a_borrowed_tip_between_two_commits() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["branch", "gamma"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-d", "alpha", "gamma"]);
    run(&owner, &["switch", "-c", "alpha", "main"]);
    run(&owner, &["branch", "-m", "beta"]);
    run(&owner, &["switch", "-c", "gamma", "beta"]);
    run(&owner, &["branch", "-m", "delta"]);
    commit(&owner, "README.md", b"source", "Source");
    let source = tip(&owner, "delta");
    // HEAD records neither the vacancy nor the creation before delta advances.
    run(&owner, &["branch", "-m", "beta", "left"]);
    run(&owner, &["branch", "beta", "delta"]);
    commit(&owner, "README.md", b"advanced", "Advance");
    let advanced = tip(&owner, "delta");
    run(&owner, &["branch", "-m", "right"]);
    run(&owner, &["branch", "delta", "beta"]);
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["branch", "-m", "delta", "gamma"]);
    run(&owner, &["branch", "-m", "left", "beta"]);
    run(&owner, &["branch", "-m", "delta"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"delta"})
    );
    assert_eq!(tip(&owner, "delta"), advanced);
    for name in ["alpha", "gamma"] {
        assert_eq!(tip(&owner, name), source);
    }
    drop(store);
    finish(owner);
}

#[test]
fn an_intermediate_tip_must_survive_until_the_swapped_name_is_free() {
    for later_tip in [false, true] {
        for scenario in ["early", "saved", "forged"] {
            let owner = Storage::create().unwrap();
            let mut store = owner.bootstrap(1).unwrap();
            run(&owner, &["branch", "alpha"]);
            current(&mut store).unwrap();
            run(&owner, &["branch", "-d", "alpha"]);
            run(&owner, &["switch", "-c", "alpha", "main"]);
            run(&owner, &["branch", "-m", "beta"]);
            commit(&owner, "README.md", b"source", "Source");
            run(&owner, &["branch", "bridge", "beta"]);
            if later_tip {
                run(&owner, &["switch", "bridge"]);
                commit(&owner, "README.md", b"intermediate", "Intermediate");
                run(&owner, &["switch", "beta"]);
            }
            let source = tip(&owner, "bridge");
            run(&owner, &["branch", "saved", "bridge"]);
            commit(&owner, "README.md", b"replacement", "Replacement");
            run(&owner, &["switch", "bridge"]);
            if scenario == "early" {
                run(&owner, &["branch", "-m", "beta", "left"]);
                run(&owner, &["branch", "beta", "bridge"]);
            }
            commit(&owner, "README.md", b"advanced", "Advance bridge");
            if scenario == "early" {
                run(&owner, &["switch", "left"]);
            } else {
                run(&owner, &["switch", "beta"]);
                run(&owner, &["branch", "-m", "left"]);
                run(&owner, &["branch", "beta", "saved"]);
            }
            run(&owner, &["branch", "-m", "beta", "alpha"]);
            run(&owner, &["branch", "-m", "beta"]);

            if scenario == "forged" {
                // Only saved retained the source commit until beta became free.
                let path = owner
                    .profile
                    .repository()
                    .join(".git/logs/refs/heads/alpha");
                let log = fs::read_to_string(&path).unwrap();
                let changed = log.replace("Created from saved", "Created from bridge");
                assert_ne!(log, changed);
                fs::write(path, changed).unwrap();
                assert_eq!(current(&mut store), Err(Error::Conflict));
                drop(store);
                assert!(owner.bootstrap(2).is_err());
            } else {
                assert_eq!(current(&mut store).unwrap().value, json!({"branch":"beta"}));
                assert_eq!(tip(&owner, "alpha"), source);
                drop(store);
            }
            finish(owner);
        }
    }
}
