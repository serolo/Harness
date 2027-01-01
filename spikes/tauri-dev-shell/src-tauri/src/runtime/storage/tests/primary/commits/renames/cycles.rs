//! The fixture owner rotates occupied branch names through a single vacancy.
use super::*;

fn rotate(owner: &Storage, names: &[&str]) {
    run(owner, &["branch", "-m", names[0], "holding/temp"]);
    for pair in names.windows(2) {
        run(owner, &["branch", "-m", pair[1], pair[0]]);
    }
    run(
        owner,
        &["branch", "-m", "holding/temp", names.last().unwrap()],
    );
}

#[test]
fn restart_recovers_the_attached_middle_branch_of_a_divergent_cycle() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["gamma", "beta", "alpha"] {
        run(&owner, &["switch", "-c", name, "main"]);
        commit(&owner, "README.md", name.as_bytes(), name);
    }
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    let [gamma, alpha, beta] = ["gamma", "alpha", "beta"].map(|name| tip(&owner, name));
    drop(store);
    rotate(&owner, &["gamma", "alpha", "beta"]);
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "gamma");
    assert_eq!(row["baseBranch"], "main");
    for (name, hash, content) in [
        ("gamma", alpha, "alpha"),
        ("alpha", beta, "beta"),
        ("beta", gamma, "gamma"),
    ] {
        if name != "gamma" {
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

#[test]
fn five_equal_inactive_tips_retire_preview_despite_unchanged_head_and_branch_list() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let names = ["zulu", "alpha", "echo", "bravo", "delta"];
    for name in names {
        run(&owner, &["branch", name]);
    }
    let id = create(&mut store);
    let project = json!({"projectId":"dev-project"});
    let list = call(&mut store, "project:listBranches", &project)
        .unwrap()
        .value;
    let head = || {
        ["HEAD", "logs/HEAD"]
            .map(|p| fs::read(owner.profile.repository().join(".git").join(p)).unwrap())
    };
    let before = head();
    preview(&mut store, &id, 0);
    rotate(&owner, &names);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    assert_eq!(
        call(&mut store, "project:listBranches", &project)
            .unwrap()
            .value,
        list
    );
    assert_eq!(head(), before);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn checkouts_and_commits_follow_the_vacancy_across_four_names() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "gamma", "beta"] {
        run(&owner, &["branch", name]);
    }
    run(&owner, &["switch", "-c", "delta"]);
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "holding"]);
    commit(&owner, "README.md", b"delta", "Delta");
    let delta = tip(&owner, "holding");
    run(&owner, &["branch", "-m", "alpha", "delta"]);
    run(&owner, &["switch", "gamma"]);
    run(&owner, &["branch", "-m", "alpha"]);
    commit(&owner, "README.md", b"gamma", "Gamma");
    let gamma = tip(&owner, "alpha");
    run(&owner, &["switch", "delta"]);
    commit(&owner, "README.md", b"alpha", "Alpha");
    let alpha = tip(&owner, "delta");
    run(&owner, &["branch", "-m", "beta", "gamma"]);
    run(&owner, &["branch", "-m", "holding", "beta"]);
    run(&owner, &["switch", "beta"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"beta"}));
    assert_eq!(tip(&owner, "alpha"), gamma);
    assert_eq!(tip(&owner, "beta"), delta);
    assert_eq!(tip(&owner, "gamma"), tip(&owner, "main"));
    assert_eq!(tip(&owner, "delta"), alpha);
    assert_eq!(
        fs::read(owner.profile.repository().join("README.md")).unwrap(),
        b"delta"
    );
    drop(store);
    finish(owner);
}

#[test]
fn forged_middle_move_denies_the_whole_cycle_and_recovery() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let names = ["gamma", "alpha", "beta", "delta"];
    for name in names {
        run(&owner, &["branch", name]);
    }
    current(&mut store).unwrap();
    rotate(&owner, &names);
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/alpha");
    let original = fs::read_to_string(&path).unwrap();
    let forged = original.replace("renamed refs/heads/beta to", "renamed refs/heads/delta to");
    assert_ne!(original, forged);
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn long_cycle_preserves_dirty_files_and_can_be_reversed() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let mut names = [
        "a/one", "b/one", "a/two", "b/two", "a/three", "b/three", "a/four", "b/four", "a/five",
        "b/five", "a/six", "b/six",
    ];
    for name in names {
        run(&owner, &["branch", name]);
    }
    run(&owner, &["switch", names[0]]);
    commit(&owner, "README.md", b"initial", "Initial branch");
    let original = tip(&owner, names[0]);
    let repo = owner.profile.repository();
    let readme = repo.join("README.md");
    fs::write(&readme, b"staged").unwrap();
    run(&owner, &["add", "README.md"]);
    fs::write(&readme, b"working").unwrap();
    let index = fs::read(repo.join(".git/index")).unwrap();
    current(&mut store).unwrap();
    for _ in 0..2 {
        rotate(&owner, &names);
        names.reverse();
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":names[0]})
        );
        assert_eq!(tip(&owner, names[0]), original);
        assert_eq!(fs::read(&readme).unwrap(), b"working");
        assert_eq!(fs::read(repo.join(".git/index")).unwrap(), index);
    }
    drop(store);
    finish(owner);
}

#[test]
fn a_rotation_and_a_swap_can_reuse_a_vacated_temporary_name() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "gamma", "delta", "epsilon"] {
        run(&owner, &["branch", name]);
    }
    current(&mut store).unwrap();
    rotate(&owner, &["alpha", "beta", "gamma"]);
    rotate(&owner, &["delta", "epsilon"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    drop(store);
    finish(owner);
}

#[test]
fn an_open_chain_can_return_to_its_own_temporary_name_before_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "gamma"] {
        run(&owner, &["branch", name]);
    }
    current(&mut store).unwrap();
    run(&owner, &["branch", "-m", "alpha", "via"]);
    run(&owner, &["branch", "-m", "via", "other"]);
    run(&owner, &["branch", "-m", "other", "via"]);
    run(&owner, &["switch", "via"]);
    run(&owner, &["branch", "-m", "holding"]);
    run(&owner, &["branch", "-m", "beta", "alpha"]);
    run(&owner, &["branch", "-m", "gamma", "beta"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"holding"})
    );
    drop(store);
    finish(owner);
}

#[test]
fn protected_moves_fail_closed() {
    for case in ["default", "protected temporary"] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        for name in ["alpha", "beta", "gamma", "delta", "epsilon"] {
            run(&owner, &["branch", name]);
        }
        if case == "default" {
            run(&owner, &["switch", "epsilon"]);
        }
        current(&mut store).unwrap();
        match case {
            "default" => rotate(&owner, &["alpha", "main", "beta"]),
            _ => {
                rotate(&owner, &["alpha", "beta", "gamma"]);
                let path = owner
                    .profile
                    .repository()
                    .join(".git/logs/refs/heads/gamma");
                let log = fs::read_to_string(&path).unwrap();
                let forged = log.replace("holding/temp", "feature/tauri-dev-shell");
                assert_ne!(log, forged);
                fs::write(path, forged).unwrap();
            }
        }
        assert_eq!(current(&mut store), Err(Error::Conflict), "{case}");
        drop(store);
        assert!(owner.bootstrap(2).is_err(), "{case}");
        finish(owner);
    }
}
