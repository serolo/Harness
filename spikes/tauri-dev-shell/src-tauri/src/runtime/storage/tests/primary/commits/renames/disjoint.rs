//! Separate vacancies can be filled in overlapping intervals between profile reads.
use super::*;

#[test]
fn restart_restores_the_final_checkout_after_interleaved_three_and_two_way_cycles() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["beta", "gamma", "delta", "epsilon"] {
        run(&owner, &["branch", name]);
    }
    run(&owner, &["switch", "-c", "alpha"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "-m", "hold-one"]);
    commit(&owner, "README.md", b"alpha", "Alpha");
    let alpha = tip(&owner, "hold-one");
    run(&owner, &["branch", "-m", "delta", "hold-two"]);
    run(&owner, &["switch", "hold-two"]);
    commit(&owner, "README.md", b"delta", "Delta");
    run(&owner, &["branch", "-m", "epsilon", "delta"]);
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["switch", "alpha"]);
    commit(&owner, "README.md", b"beta", "Beta");
    let beta = tip(&owner, "alpha");
    run(&owner, &["branch", "-m", "gamma", "beta"]);
    run(&owner, &["branch", "-m", "hold-one", "gamma"]);
    run(&owner, &["switch", "hold-two"]);
    run(&owner, &["branch", "-m", "epsilon"]);
    commit(&owner, "README.md", b"delta again", "Delta again");
    let delta = tip(&owner, "epsilon");

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "epsilon");
    assert_eq!(row["baseBranch"], "main");
    for (name, hash, content) in [
        ("epsilon", delta, "delta again"),
        ("gamma", alpha, "alpha"),
        ("alpha", beta, "beta"),
    ] {
        if name != "epsilon" {
            run(&owner, &["switch", name]);
        }
        assert_eq!(
            current(&mut reopened).unwrap().value,
            json!({"branch":name})
        );
        assert_eq!(tip(&owner, name), hash);
        assert_eq!(
            fs::read(owner.profile.repository().join("README.md")).unwrap(),
            content.as_bytes()
        );
    }
    drop(reopened);
    finish(owner);
}

fn swap(owner: &Storage, first: &str, second: &str, temporary: &str) {
    run(owner, &["branch", "-m", first, temporary]);
    run(owner, &["branch", "-m", second, first]);
    run(owner, &["branch", "-m", temporary, second]);
}

#[test]
fn inactive_equal_tip_swaps_retire_preview_without_a_head_record() {
    for names in [["temp-one", "temp-two", "temp-three"], ["hold"; 3]] {
        check_inactive_swaps(names);
    }
}

fn check_inactive_swaps(names: [&str; 3]) {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "gamma", "delta", "epsilon", "zeta"] {
        run(&owner, &["branch", name]);
    }
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let path = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&path).unwrap();
    swap(&owner, "alpha", "gamma", names[0]);
    swap(&owner, "beta", "epsilon", names[1]);
    swap(&owner, "delta", "zeta", names[2]);
    assert_eq!(fs::read(path).unwrap(), before);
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

#[test]
fn forged_second_swap_blocks_the_entire_observation_and_restart() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "gamma", "delta"] {
        run(&owner, &["branch", name]);
    }
    run(&owner, &["switch", "alpha"]);
    current(&mut store).unwrap();
    swap(&owner, "alpha", "beta", "temp-one");
    swap(&owner, "gamma", "delta", "temp-two");
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/gamma");
    let original = fs::read_to_string(&path).unwrap();
    let forged = original.replace("renamed refs/heads/delta to", "renamed refs/heads/alpha to");
    assert_ne!(original, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn temporary_names_cannot_alias_across_completed_swaps() {
    for second in ["HOLD", "hold/child"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        for name in ["alpha", "beta", "gamma", "delta"] {
            run(&owner, &["branch", name]);
        }
        current(&mut store).unwrap();
        swap(&owner, "alpha", "beta", "hold");
        swap(&owner, "gamma", "delta", second);
        assert_eq!(current(&mut store), Err(Error::Conflict), "{second}");
        drop(store);
        finish(owner);
    }
}

#[test]
fn multiple_intermediates_cannot_supply_the_vacancy_for_another_cycle() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "gamma", "delta"] {
        run(&owner, &["branch", name]);
    }
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "alpha", "left"]);
    run(&owner, &["branch", "-m", "beta", "right"]);
    run(&owner, &["branch", "-m", "left", "beta"]);
    run(&owner, &["branch", "-m", "right", "alpha"]);
    swap(&owner, "gamma", "delta", "holding");

    // Leave both equal-tip endpoint moves intact but erase the only
    // evidence that the second swap ever vacated either name.
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/delta");
    let original = fs::read_to_string(&path).unwrap();
    let forged = original
        .split_inclusive('\n')
        .filter(|line| !line.contains("to refs/heads/holding"))
        .collect::<String>()
        .replace("refs/heads/holding", "refs/heads/gamma");
    assert_ne!(original, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn restart_restores_two_distinct_commits_made_under_one_shared_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["beta", "gamma", "delta"] {
        run(&owner, &["branch", name]);
    }
    run(&owner, &["switch", "-c", "alpha"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "-m", "hold"]);
    commit(&owner, "README.md", b"alpha", "Alpha");
    let alpha = tip(&owner, "hold");
    run(&owner, &["switch", "gamma"]);
    run(&owner, &["branch", "-m", "hold", "waiting"]);
    run(&owner, &["branch", "-m", "hold"]);
    commit(&owner, "README.md", b"gamma", "Gamma");
    let gamma = tip(&owner, "hold");
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["branch", "-m", "delta", "gamma"]);
    run(&owner, &["branch", "-m", "waiting", "beta"]);
    run(&owner, &["branch", "-m", "delta"]);

    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "delta");
    assert_eq!(tip(&owner, "beta"), alpha);
    assert_eq!(tip(&owner, "delta"), gamma);
    for name in ["alpha", "gamma"] {
        assert_eq!(tip(&owner, name), tip(&owner, "main"));
    }
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"gamma"
    );
    drop(reopened);
    finish(owner);
}

#[test]
fn a_second_swap_cannot_take_a_name_still_needed_by_the_first() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["beta", "gamma", "delta"] {
        run(&owner, &["branch", name]);
    }
    run(&owner, &["switch", "-c", "alpha"]);
    current(&mut store).unwrap();

    run(&owner, &["branch", "-m", "left"]);
    commit(&owner, "README.md", b"alpha", "Alpha");
    run(&owner, &["switch", "gamma"]);
    run(&owner, &["branch", "-m", "right"]);
    commit(&owner, "README.md", b"gamma", "Gamma");
    run(&owner, &["switch", "main"]);
    run(&owner, &["switch", "left"]);
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["branch", "-m", "beta"]);
    run(&owner, &["branch", "-m", "delta", "gamma"]);
    run(&owner, &["branch", "-m", "right", "delta"]);

    // Both individual moves still match HEAD. The first owner cannot
    // vacate left until its attached rename after the second commit.
    let logs = owner.profile.repository().join(".git/logs");
    for path in [logs.join("HEAD"), logs.join("refs/heads/delta")] {
        let log = fs::read_to_string(&path).unwrap();
        let forged = log.replace("right", "left");
        assert_ne!(log, forged);
        fs::write(path, forged).unwrap();
    }
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}
