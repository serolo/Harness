//! Several deleted names can acquire new owners and move between observations.
use super::*;

#[test]
fn one_replacement_can_borrow_another_name_before_its_recreation() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["branch", "beta"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-d", "alpha", "beta"]);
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
fn independent_inactive_replacements_expire_the_same_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for branch in ["alpha", "beta", "gamma"] {
        run(&owner, &["branch", branch]);
    }
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&head).unwrap();
    run(&owner, &["branch", "-d", "alpha", "beta", "gamma"]);
    for (old, new) in [("alpha", "first"), ("beta", "second"), ("gamma", "third")] {
        run(&owner, &["branch", old, "main"]);
        run(&owner, &["branch", "-m", old, new]);
    }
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
            "feature/tauri-dev-shell",
            "first",
            "main",
            "second",
            "third"
        ])
    );
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn restart_keeps_each_replacements_commits_after_a_swap() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "beta"]);
    run(&owner, &["switch", "-c", "alpha"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "alpha", "beta"]);
    run(&owner, &["switch", "-c", "alpha", "main"]);
    commit(&owner, "README.md", b"first", "First");
    let first = tip(&owner, "alpha");
    run(&owner, &["switch", "-c", "beta", "main"]);
    commit(&owner, "README.md", b"second", "Second");
    let second = tip(&owner, "beta");
    run(&owner, &["branch", "-m", "holding"]);
    run(&owner, &["branch", "-m", "alpha", "beta"]);
    run(&owner, &["branch", "-m", "alpha"]);

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "alpha");
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&readme).unwrap(), b"second");
    assert_eq!(tip(&owner, "alpha"), second);
    run(&owner, &["switch", "beta"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"beta"})
    );
    assert_eq!(tip(&owner, "beta"), first);
    assert_eq!(fs::read(readme).unwrap(), b"first");
    drop(reopened);
    finish(owner);
}

#[test]
fn one_replacement_cannot_hide_another_owners_loss_or_invalid_source() {
    for unmerged in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "alpha"]);
        run(&owner, &["switch", "-c", "beta"]);
        if unmerged {
            commit(&owner, "README.md", b"lost", "Unmerged");
        }
        run(&owner, &["switch", "main"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-D", "alpha", "beta"]);
        for (old, new) in [("alpha", "first"), ("beta", "second")] {
            run(&owner, &["branch", old, "main"]);
            run(&owner, &["branch", "-m", old, new]);
        }
        if !unmerged {
            let path = owner
                .profile
                .repository()
                .join(".git/logs/refs/heads/second");
            let log = fs::read_to_string(&path).unwrap();
            let forged = log.replace("Created from main", "Created from absent");
            assert_ne!(log, forged);
            fs::write(path, forged).unwrap();
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{unmerged}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{unmerged}");
        finish(owner);
    }
}

#[test]
fn a_temporary_visit_cannot_interrupt_the_other_replacements_ownership() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["branch", "beta"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-d", "alpha", "beta"]);
    run(&owner, &["switch", "-c", "beta", "main"]);
    commit(&owner, "README.md", b"before", "Before");
    run(&owner, &["switch", "-c", "alpha", "main"]);
    run(&owner, &["branch", "-m", "spare"]);
    run(&owner, &["branch", "-m", "first"]);
    run(&owner, &["switch", "beta"]);
    commit(&owner, "README.md", b"after", "After");
    run(&owner, &["branch", "-m", "second"]);

    // Both logs agree on the visit, but beta's own log requires that it
    // stayed at that name between its two attached commits.
    let logs = owner.profile.repository().join(".git/logs");
    for path in [logs.join("HEAD"), logs.join("refs/heads/first")] {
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
fn a_later_replacement_can_inherit_a_commit_made_under_its_vacant_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["switch", "-c", "beta"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "alpha", "beta"]);
    run(&owner, &["switch", "-c", "alpha", "main"]);
    run(&owner, &["branch", "-m", "beta"]);
    commit(&owner, "README.md", b"first", "First replacement");
    let first = tip(&owner, "beta");
    run(&owner, &["branch", "-m", "published"]);
    run(&owner, &["switch", "-c", "beta", "published"]);
    commit(&owner, "README.md", b"second", "Second replacement");
    let second = tip(&owner, "beta");
    run(&owner, &["branch", "-m", "ready"]);

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "ready");
    assert_eq!(tip(&owner, "ready"), second);
    assert_eq!(tip(&owner, "published"), first);
    run(&owner, &["switch", "published"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"published"})
    );
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"first"
    );
    drop(reopened);
    finish(owner);
}

#[test]
fn three_replacements_can_form_a_chain_through_a_temporary_source() {
    for (circular, inactive) in [(false, false), (true, false), (true, true)] {
        temporary_source_chain(&["alpha", "beta", "gamma"], circular, inactive);
    }
}

#[test]
fn mixed_creation_cycle_needs_the_temporary_source() {
    for replaced in ["alpha", "beta", "gamma"] {
        for inactive in [false, true] {
            temporary_source_chain(&[replaced], true, inactive);
        }
    }
}

fn temporary_source_chain(replaced: &[&str], circular: bool, inactive: bool) {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for &name in replaced {
        run(&owner, &["branch", name]);
    }
    commit(&owner, "README.md", b"advanced", "Advance");
    current(&mut store).unwrap();
    let advanced = tip(&owner, "main");
    for &name in replaced {
        run(&owner, &["branch", "-d", name]);
    }
    run(&owner, &["branch", "alpha", "main"]);
    run(&owner, &["branch", "-m", "alpha", "beta"]);
    // Gamma must come from the temporary beta. The permanent beta
    // depends on gamma and cannot exist yet.
    if inactive {
        run(&owner, &["branch", "gamma", "beta"]);
    } else {
        run(&owner, &["switch", "-c", "gamma", "beta"]);
    }
    run(&owner, &["branch", "-m", "beta", "first"]);
    if circular {
        if inactive {
            run(&owner, &["branch", "beta", "gamma"]);
        } else {
            run(&owner, &["switch", "-c", "beta", "gamma"]);
        }
        run(&owner, &["branch", "-m", "gamma", "third"]);
    } else {
        run(&owner, &["branch", "-m", "third"]);
        run(&owner, &["branch", "beta", "third"]);
    }
    run(&owner, &["branch", "-m", "beta", "second"]);
    if !circular {
        run(&owner, &["switch", "second"]);
    }
    let expected = if inactive { "main" } else { "second" };
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":expected})
    );
    for name in ["first", "second", "third"] {
        assert_eq!(tip(&owner, name), advanced);
    }
    drop(store);
    finish(owner);
}

#[test]
fn a_future_borrower_cannot_supply_a_cycle_of_replacements() {
    for fresh_beta in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        let replaced: &[&str] = if fresh_beta {
            &["alpha", "gamma"]
        } else {
            &["alpha", "beta", "gamma"]
        };
        for &name in replaced {
            run(&owner, &["branch", name]);
        }
        commit(&owner, "README.md", b"advanced", "Advance");
        current(&mut store).unwrap();
        for &name in replaced {
            run(&owner, &["branch", "-d", name]);
        }
        run(&owner, &["switch", "-c", "alpha", "main"]);
        run(&owner, &["switch", "-c", "gamma", "main"]);
        run(&owner, &["branch", "-m", "third"]);
        run(&owner, &["switch", "alpha"]);
        run(&owner, &["branch", "-m", "beta"]);
        run(&owner, &["branch", "-m", "first"]);
        run(&owner, &["branch", "beta", "third"]);
        run(&owner, &["branch", "-m", "beta", "second"]);

        // The old beta is absent or has the wrong tip. Neither the later attached visit
        // nor the replacement created from third can explain gamma's checkout.
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/third");
        let log = fs::read_to_string(&path).unwrap();
        let forged = log.replace("Created from main", "Created from beta");
        assert_ne!(log, forged);
        fs::write(path, forged).unwrap();
        assert_eq!(current(&mut store), Err(Error::Conflict));
        drop(store);
        assert!(owner.bootstrap(2).is_err());
        finish(owner);
    }
}
