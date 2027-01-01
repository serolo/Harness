//! Intermediate branches can preserve a tip after the source moves on.
use super::*;

#[test]
fn restart_restores_a_swap_through_a_previously_borrowed_intermediate_name() {
    for two_hops in [false, true] {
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
        run(&owner, &["branch", "-m", "bridge"]);
        if two_hops {
            run(&owner, &["branch", "-m", "relay"]);
        }
        run(&owner, &["branch", "-m", "beta"]);
        commit(&owner, "README.md", b"source", "Source");
        let source = tip(&owner, "beta");
        // Only the permanent bridge saw this commit. The initial visit
        // ended before the source advanced, and beta is still occupied.
        run(&owner, &["branch", "bridge", "beta"]);
        run(&owner, &["branch", "-m", "left"]);
        let parent = if two_hops {
            run(&owner, &["branch", "relay", "bridge"]);
            "relay"
        } else {
            "bridge"
        };
        run(&owner, &["switch", "-c", "beta", parent]);
        commit(&owner, "README.md", b"child", "Child");
        let child = tip(&owner, "beta");
        run(&owner, &["branch", "-m", "alpha"]);
        run(&owner, &["branch", "-m", "left", "beta"]);

        let mut reopened = owner.bootstrap(2).unwrap();
        let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
        assert_eq!(row["branch"], "alpha");
        assert_eq!(tip(&owner, "alpha"), child);
        assert_eq!(tip(&owner, "bridge"), source);
        if two_hops {
            assert_eq!(tip(&owner, parent), source);
        }
        assert_eq!(tip(&owner, "beta"), source);
        assert_eq!(
            fs::read(owner.profile.repository().join("README.md")).unwrap(),
            b"child"
        );
        drop(reopened);
        finish(owner);
    }
}

#[test]
fn an_inactive_chain_can_use_two_intermediates_after_the_temporary_source_leaves() {
    inactive_chain(false);
}

#[test]
fn a_borrower_at_the_wrong_tip_cannot_explain_a_cycle_between_intermediates() {
    inactive_chain(true);
}

fn inactive_chain(forge_cycle: bool) {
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

    run(&owner, &["branch", "-d", "alpha", "gamma"]);
    run(&owner, &["branch", "alpha", "old"]);
    run(&owner, &["branch", "-m", "alpha", "bridge"]);
    run(&owner, &["branch", "-m", "bridge", "left"]);
    run(&owner, &["branch", "gamma", "main"]);
    run(&owner, &["branch", "-m", "gamma", "beta"]);
    run(&owner, &["branch", "bridge", "beta"]);
    run(&owner, &["branch", "-m", "beta", "right"]);
    run(&owner, &["branch", "relay", "bridge"]);
    run(&owner, &["branch", "beta", "relay"]);
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    assert_eq!(fs::read(head).unwrap(), before);

    if forge_cycle {
        // The only earlier visit to bridge was at old, not advanced.
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/bridge");
        let log = fs::read_to_string(&path).unwrap();
        let forged = log.replace("Created from beta", "Created from relay");
        assert_ne!(forged, log);
        fs::write(path, forged).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict));
        drop(store);
        assert!(owner.bootstrap(2).is_err());
    } else {
        assert_eq!(
            call(&mut store, "workspace:archive", &id),
            Err(Error::Conflict)
        );
        assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
        for branch in ["bridge", "relay", "alpha", "right"] {
            assert_eq!(tip(&owner, branch), advanced);
        }
        assert_eq!(tip(&owner, "left"), tip(&owner, "old"));
        preview(&mut store, &id, 0);
        call(&mut store, "workspace:archive", &id).unwrap();
        drop(store);
    }
    finish(owner);
}

#[test]
fn a_permanent_intermediate_must_be_free_during_the_source_visit() {
    for checkout in [false, true] {
        for forged in [false, true] {
            let owner = Storage::create().unwrap();
            let mut store = owner.bootstrap(1).unwrap();
            run(&owner, &["branch", "alpha"]);
            run(&owner, &["branch", "gamma"]);
            current(&mut store).unwrap();
            run(&owner, &["branch", "-d", "alpha", "gamma"]);
            run(&owner, &["switch", "-c", "alpha", "main"]);
            run(&owner, &["branch", "-m", "bridge"]);
            commit(&owner, "README.md", b"borrower", "Borrower");
            run(&owner, &["switch", "-c", "gamma", "main"]);
            run(&owner, &["branch", "-m", "beta"]);
            commit(&owner, "README.md", b"source", "Source");
            let source = tip(&owner, "beta");
            if forged {
                run(&owner, &["branch", "-m", "right"]);
            }
            run(&owner, &["switch", "bridge"]);
            run(&owner, &["branch", "-m", "left"]);
            if forged {
                run(&owner, &["branch", "bridge", "right"]);
            } else {
                run(&owner, &["branch", "bridge", "beta"]);
                run(&owner, &["branch", "-m", "beta", "right"]);
            }
            if checkout {
                run(&owner, &["switch", "bridge"]);
                run(&owner, &["switch", "left"]);
            }
            run(&owner, &["branch", "beta", "bridge"]);
            run(&owner, &["branch", "-m", "beta", "alpha"]);
            if forged {
                // The borrower blocked bridge until beta had already left.
                let path = owner
                    .profile
                    .repository()
                    .join(".git/logs/refs/heads/bridge");
                let log = fs::read_to_string(&path).unwrap();
                let changed = log.replace("Created from right", "Created from beta");
                assert_ne!(log, changed);
                fs::write(path, changed).unwrap();
                assert_eq!(current(&mut store), Err(Error::Conflict));
                drop(store);
                assert!(owner.bootstrap(2).is_err());
            } else {
                assert_eq!(current(&mut store).unwrap().value, json!({"branch":"left"}));
                assert_eq!(tip(&owner, "alpha"), source);
                drop(store);
            }
            finish(owner);
        }
    }
}

#[test]
fn a_borrowed_intermediate_needs_its_own_parent_before_that_parent_advances() {
    for forged in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "alpha"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-d", "alpha"]);
        run(&owner, &["switch", "-c", "alpha", "main"]);
        run(&owner, &["branch", "-m", "bridge"]);
        commit(&owner, "README.md", b"borrower", "Borrower");
        run(&owner, &["switch", "-c", "relay", "main"]);
        if !forged {
            run(&owner, &["branch", "-m", "bridge", "beta"]);
            run(&owner, &["branch", "bridge", "relay"]);
        }
        commit(&owner, "README.md", b"advanced", "Advance relay");
        if forged {
            run(&owner, &["switch", "bridge"]);
            run(&owner, &["branch", "-m", "beta"]);
            run(&owner, &["branch", "bridge", "main"]);
        } else {
            run(&owner, &["switch", "beta"]);
        }
        run(&owner, &["branch", "-m", "left"]);
        run(&owner, &["branch", "beta", "bridge"]);
        run(&owner, &["branch", "-m", "beta", "alpha"]);
        run(&owner, &["branch", "-m", "beta"]);
        if forged {
            let path = owner
                .profile
                .repository()
                .join(".git/logs/refs/heads/bridge");
            let log = fs::read_to_string(&path).unwrap();
            let changed = log.replace("Created from main", "Created from relay");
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
fn both_swaps_need_the_same_feasible_intermediate_creation() {
    for (third_chain, advance) in [(false, false), (true, false), (false, true), (true, true)] {
        for forged in [false, true] {
            let owner = Storage::create().unwrap();
            let mut store = owner.bootstrap(1).unwrap();
            run(&owner, &["branch", "alpha"]);
            run(&owner, &["branch", "gamma"]);
            if third_chain {
                run(&owner, &["branch", "epsilon"]);
            }
            current(&mut store).unwrap();
            if third_chain {
                // A third chain temporarily occupies the second intermediate
                // at a different tip and later needs the permanent one.
                run(&owner, &["branch", "-d", "epsilon"]);
                run(&owner, &["branch", "epsilon", "main"]);
                run(&owner, &["branch", "-m", "epsilon", "saved"]);
                run(&owner, &["branch", "-m", "saved", "extra"]);
            }
            run(&owner, &["branch", "-d", "alpha", "gamma"]);
            run(&owner, &["switch", "-c", "alpha", "main"]);
            run(&owner, &["branch", "-m", "bridge"]);
            commit(&owner, "README.md", b"occupied", "Occupy bridge");
            run(&owner, &["switch", "-c", "gamma", "main"]);
            run(&owner, &["branch", "-m", "relay"]);
            commit(&owner, "README.md", b"common", "Shared source");
            if forged {
                run(&owner, &["branch", "-m", "right"]);
            }
            run(&owner, &["switch", "bridge"]);
            run(&owner, &["branch", "-m", "left"]);
            if forged {
                run(&owner, &["branch", "bridge", "right"]);
            } else {
                run(&owner, &["branch", "bridge", "relay"]);
                run(&owner, &["branch", "-m", "relay", "right"]);
            }
            if advance {
                run(&owner, &["switch", "bridge"]);
                commit(&owner, "README.md", b"later", "Advance bridge");
                run(&owner, &["switch", "left"]);
            }
            let common = tip(&owner, "bridge");
            run(&owner, &["branch", "saved", "bridge"]);
            if third_chain {
                run(&owner, &["branch", "zeta", "saved"]);
                run(&owner, &["branch", "-m", "zeta", "epsilon"]);
            }
            run(&owner, &["branch", "beta", "bridge"]);
            run(&owner, &["branch", "delta", "saved"]);
            for (from, to) in [
                ("beta", "alpha"),
                ("delta", "gamma"),
                ("left", "beta"),
                ("right", "delta"),
            ] {
                run(&owner, &["branch", "-m", from, to]);
            }
            if forged {
                // The two swaps agree on the commit, but relay was gone
                // before the first swap released the intermediate name.
                let path = owner
                    .profile
                    .repository()
                    .join(".git/logs/refs/heads/bridge");
                let log = fs::read_to_string(&path).unwrap();
                let changed = log.replace("Created from right", "Created from relay");
                assert_ne!(log, changed);
                fs::write(path, changed).unwrap();
                assert_eq!(current(&mut store), Err(Error::Conflict));
                drop(store);
                assert!(owner.bootstrap(2).is_err());
            } else {
                assert_eq!(current(&mut store).unwrap().value, json!({"branch":"beta"}));
                if third_chain {
                    assert_eq!(tip(&owner, "epsilon"), common);
                    assert_eq!(tip(&owner, "extra"), tip(&owner, "main"));
                }
                for name in ["alpha", "gamma", "bridge", "saved"] {
                    assert_eq!(tip(&owner, name), common);
                }
                drop(store);
            }
            finish(owner);
        }
    }
}
