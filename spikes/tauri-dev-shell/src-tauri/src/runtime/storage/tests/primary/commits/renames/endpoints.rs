//! Temporary visits to a different branch's original or final name.
use super::*;

#[test]
fn inactive_renames_can_borrow_an_original_or_final_name() {
    for temporary in ["alpha", "published"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "alpha"]);
        run(&owner, &["branch", "beta"]);
        let id = create(&mut store);
        preview(&mut store, &id, 0);
        let head = owner.profile.repository().join(".git/logs/HEAD");
        let before = fs::read(&head).unwrap();
        if temporary == "alpha" {
            run(&owner, &["branch", "-m", "alpha", "published"]);
        }
        run(&owner, &["branch", "-m", "beta", temporary]);
        run(&owner, &["branch", "-m", temporary, "ready"]);
        if temporary == "published" {
            run(&owner, &["branch", "-m", "alpha", "published"]);
        }
        assert_eq!(fs::read(head).unwrap(), before);
        assert_eq!(
            call(&mut store, "workspace:archive", &id),
            Err(Error::Conflict)
        );
        assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
        preview(&mut store, &id, 0);
        call(&mut store, "workspace:archive", &id).unwrap();
        drop(store);
        finish(owner);
    }
}

#[test]
fn restart_preserves_a_temporary_owners_commits_under_both_endpoint_names() {
    for fresh in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        if !fresh {
            run(&owner, &["branch", "alpha"]);
            run(&owner, &["branch", "beta"]);
        }
        let id = create(&mut store);
        preview(&mut store, &id, 0);
        call(&mut store, "workspace:archive", &id).unwrap();
        drop(store);
        if fresh {
            run(&owner, &["branch", "alpha", "main"]);
            run(&owner, &["branch", "beta", "main"]);
        }
        run(&owner, &["branch", "-m", "alpha", "away"]);
        run(&owner, &["switch", "beta"]);
        run(&owner, &["branch", "-m", "alpha"]);
        commit(&owner, "README.md", b"original", "On original");
        run(&owner, &["branch", "-m", "published"]);
        commit(&owner, "README.md", b"temporary", "On final");
        let temporary = tip(&owner, "published");
        run(&owner, &["branch", "-m", "ready"]);
        run(&owner, &["branch", "-m", "away", "published"]);
        run(&owner, &["switch", "published"]);
        commit(&owner, "README.md", b"final", "Final");
        let published = tip(&owner, "published");

        let mut reopened = owner.bootstrap(2).unwrap();
        let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
        assert_eq!(row["branch"], "published");
        assert_eq!(tip(&owner, "published"), published);
        assert_eq!(tip(&owner, "ready"), temporary);
        let readme = owner.profile.repository().join("README.md");
        assert_eq!(fs::read(&readme).unwrap(), b"final");
        run(&owner, &["switch", "ready"]);
        assert_eq!(
            current(&mut reopened).unwrap().value,
            json!({"branch":"ready"})
        );
        assert_eq!(fs::read(readme).unwrap(), b"temporary");
        drop(reopened);
        finish(owner);
    }
}

#[test]
fn a_temporary_visit_cannot_precede_departure_or_follow_final_arrival() {
    for endpoint in ["alpha", "published"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "beta"]);
        run(&owner, &["switch", "-c", "alpha"]);
        current(&mut store).unwrap();
        if endpoint == "published" {
            run(&owner, &["branch", "-m", "published"]);
        }
        run(&owner, &["switch", "beta"]);
        run(&owner, &["branch", "-m", "spare"]);
        commit(&owner, "README.md", b"temporary", "Temporary");
        run(&owner, &["branch", "-m", "ready"]);
        run(&owner, &["switch", endpoint]);
        if endpoint == "alpha" {
            run(&owner, &["branch", "-m", "published"]);
        }
        // Both logs agree about beta's moves, but alpha must still own
        // its endpoint throughout the temporary visit.
        let logs = owner.profile.repository().join(".git/logs");
        for path in [logs.join("HEAD"), logs.join("refs/heads/ready")] {
            let log = fs::read_to_string(&path).unwrap();
            let forged = log.replace("spare", endpoint);
            assert_ne!(log, forged);
            fs::write(path, forged).unwrap();
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{endpoint}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{endpoint}");
        finish(owner);
    }
}

#[test]
fn borrowing_an_endpoint_requires_the_exact_name() {
    for alias in ["Alpha", "alpha/sub", "Published", "published/sub"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "alpha"]);
        run(&owner, &["branch", "beta"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-m", "alpha", "away"]);
        run(&owner, &["branch", "-m", "beta", alias]);
        run(&owner, &["branch", "-m", alias, "ready"]);
        run(&owner, &["branch", "-m", "away", "published"]);
        assert_eq!(current(&mut store), Err(Error::Conflict), "{alias}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{alias}");
        finish(owner);
    }
}

#[test]
fn a_third_branch_can_borrow_a_swap_endpoint_between_owners() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for branch in ["alpha", "beta", "draft"] {
        run(&owner, &["branch", branch]);
    }
    current(&mut store).unwrap();
    let original = tip(&owner, "beta");
    run(&owner, &["branch", "-m", "alpha", "holding"]);
    run(&owner, &["branch", "-m", "draft", "alpha"]);
    run(&owner, &["switch", "alpha"]);
    commit(&owner, "README.md", b"draft", "Draft");
    let draft = tip(&owner, "alpha");
    run(&owner, &["branch", "-m", "published"]);
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["branch", "-m", "holding", "beta"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"published"})
    );
    run(&owner, &["switch", "alpha"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"alpha"})
    );
    assert_eq!(tip(&owner, "alpha"), original);
    assert_eq!(tip(&owner, "published"), draft);
    drop(store);
    finish(owner);
}

#[test]
fn a_stationary_name_remains_reserved() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "draft"]);
    run(&owner, &["branch", "reserved"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "draft", "spare"]);
    run(&owner, &["branch", "-m", "spare", "ready"]);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/ready");
    let log = fs::read_to_string(&path).unwrap();
    assert!(log.contains("spare"));
    fs::write(path, log.replace("spare", "reserved")).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}
