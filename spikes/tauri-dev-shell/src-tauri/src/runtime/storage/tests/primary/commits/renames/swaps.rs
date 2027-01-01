//! The fixture owner exchanges two existing names via a fresh temporary ref.
use super::*;

fn swap(owner: &Storage) {
    run(owner, &["branch", "-m", "alpha", "temporary"]);
    run(owner, &["branch", "-m", "beta", "alpha"]);
    run(owner, &["branch", "-m", "temporary", "beta"]);
}

#[test]
fn active_swap_preserves_divergent_histories_and_retires_preview() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["switch", "-c", "beta"]);
    commit(&owner, "README.md", b"second", "Second");
    let beta = tip(&owner, "beta");
    run(&owner, &["switch", "-c", "alpha", "main"]);
    commit(&owner, "README.md", b"first", "First");
    let alpha = tip(&owner, "alpha");
    assert_ne!(alpha, beta);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    swap(&owner);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"beta"}));
    assert_eq!(tip(&owner, "alpha"), beta);
    assert_eq!(tip(&owner, "beta"), alpha);
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&readme).unwrap(), b"first");
    run(&owner, &["switch", "alpha"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"alpha"})
    );
    assert_eq!(fs::read(&readme).unwrap(), b"second");
    drop(store);
    finish(owner);
}

#[test]
fn restart_restores_project_on_the_other_side_of_a_swap() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["switch", "-c", "beta"]);
    commit(&owner, "README.md", b"beta work", "Work on beta");
    let original = tip(&owner, "beta");
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    swap(&owner);
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "alpha");
    assert_eq!(row["baseBranch"], "main");
    assert_eq!(tip(&owner, "alpha"), original);
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"beta work"
    );
    drop(reopened);
    finish(owner);
}

#[test]
fn inactive_equal_tip_swap_expires_preview_without_changing_head() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["branch", "beta"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let git = owner.profile.repository().join(".git");
    let head = || ["HEAD", "logs/HEAD"].map(|path| fs::read(git.join(path)).unwrap());
    let before = head();
    swap(&owner);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    let branches = call(
        &mut store,
        "project:listBranches",
        &json!({"projectId":"dev-project"}),
    )
    .unwrap();
    assert_eq!(
        branches.value["branches"],
        json!(["alpha", "beta", "feature/tauri-dev-shell", "main"])
    );
    assert_eq!(tip(&owner, "alpha"), tip(&owner, "beta"));
    assert_eq!(head(), before);
    preview(&mut store, &id, 0);
    drop(store);
    finish(owner);
}

#[test]
fn forged_second_move_cannot_substitute_an_equal_tip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "alpha"]);
    run(&owner, &["branch", "beta"]);
    current(&mut store).unwrap();
    swap(&owner);
    let log = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/alpha");
    let original = fs::read_to_string(&log).unwrap();
    let forged = original.replace("renamed refs/heads/beta to", "renamed refs/heads/main to");
    assert_ne!(forged, original);
    fs::write(log, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn swap_tracks_commits_and_switches_while_names_are_in_flight() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "beta"]);
    run(&owner, &["switch", "-c", "alpha"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "holding/swap"]);
    commit(&owner, "README.md", b"first", "First");
    let first = tip(&owner, "holding/swap");
    run(&owner, &["switch", "beta"]);
    run(&owner, &["branch", "-m", "alpha"]);
    commit(&owner, "README.md", b"second", "Second");
    let second = tip(&owner, "alpha");
    run(&owner, &["branch", "-m", "holding/swap", "beta"]);
    run(&owner, &["switch", "beta"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"beta"}));
    assert_eq!(tip(&owner, "beta"), first);
    assert_eq!(tip(&owner, "alpha"), second);
    assert_ne!(first, second);
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"first"
    );
    drop(store);
    finish(owner);
}

#[test]
fn swap_rejects_missing_active_moves_and_forged_temporary_names() {
    for attack in ["missing head", "protected", "unrelated", "no temporary"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "beta"]);
        run(&owner, &["switch", "-c", "alpha"]);
        current(&mut store).unwrap();
        let git = owner.profile.repository().join(".git");
        let head = git.join("logs/HEAD");
        let prior = fs::read(&head).unwrap();
        swap(&owner);
        let log = git.join("logs/refs/heads/beta");
        match attack {
            "missing head" => fs::write(head, prior).unwrap(),
            "unrelated" => fs::remove_file(git.join("refs/heads/main")).unwrap(),
            "protected" => {
                for path in [head, log] {
                    let original = fs::read_to_string(&path).unwrap();
                    let forged = original
                        .replace("refs/heads/temporary", "refs/heads/feature/tauri-dev-shell");
                    assert_ne!(original, forged);
                    fs::write(path, forged).unwrap();
                }
            }
            _ => {
                let text = fs::read_to_string(&log).unwrap();
                let shortened = text
                    .split_inclusive('\n')
                    .filter(|line| !line.contains("to refs/heads/temporary"))
                    .collect::<String>()
                    .replace("refs/heads/temporary", "refs/heads/alpha");
                fs::write(log, shortened).unwrap();
            }
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{attack}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{attack}");
        finish(owner);
    }
}
