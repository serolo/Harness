//! Two shared creation records must support all their children in one replay.
use super::*;

#[test]
fn both_shared_intermediates_can_advance_before_distinct_swaps_inherit_their_tips() {
    shared_swaps(false);
}

#[test]
fn a_sibling_swap_cannot_supply_the_other_intermediates_commit() {
    shared_swaps(true);
}

fn shared_swaps(forged: bool) {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "gamma"] {
        run(&owner, &["branch", name]);
    }
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["branch", "-d", "alpha", "gamma"]);
    for (original, borrowed, holding) in [("alpha", "west", "left"), ("gamma", "east", "right")] {
        run(&owner, &["branch", original, "main"]);
        run(&owner, &["branch", "-m", original, borrowed]);
        run(&owner, &["branch", "-m", borrowed, holding]);
    }
    // East depends on west even though its name sorts first.
    run(&owner, &["switch", "-c", "west", "main"]);
    commit(&owner, "README.md", b"west", "West");
    let west = tip(&owner, "west");
    run(&owner, &["switch", "-c", "east", "west"]);
    commit(&owner, "README.md", b"east", "East");
    let east = tip(&owner, "east");
    run(&owner, &["branch", "beta", "west"]);
    run(&owner, &["branch", "delta", "east"]);
    run(&owner, &["branch", "first", "east"]);
    run(&owner, &["switch", "-c", "second", "west"]);
    for (from, to) in [
        ("beta", "alpha"),
        ("left", "beta"),
        ("delta", "gamma"),
        ("right", "delta"),
        ("second", "holding"),
        ("first", "second"),
        ("holding", "first"),
    ] {
        run(&owner, &["branch", "-m", from, to]);
    }
    if forged {
        // West never held east's later commit. A valid sibling is insufficient.
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/second");
        let log = fs::read_to_string(&path).unwrap();
        let changed = log.replace("Created from east", "Created from west");
        assert_ne!(log, changed);
        fs::write(path, changed).unwrap();
        assert!(owner.bootstrap(2).is_err());
    } else {
        let mut reopened = owner.bootstrap(2).unwrap();
        let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
        assert_eq!(row["branch"], "first");
        let readme = owner.profile.repository().join("README.md");
        assert_eq!(fs::read(&readme).unwrap(), b"west");
        for name in ["alpha", "first"] {
            assert_eq!(tip(&owner, name), west);
        }
        for name in ["gamma", "second"] {
            assert_eq!(tip(&owner, name), east);
        }
        run(&owner, &["switch", "second"]);
        assert_eq!(
            current(&mut reopened).unwrap().value,
            json!({"branch":"second"})
        );
        assert_eq!(fs::read(&readme).unwrap(), b"east");
        drop(reopened);
    }
    finish(owner);
}

#[test]
fn inactive_chain_and_swaps_can_share_intermediates_from_different_owners() {
    for (upstream, downstream) in [("west", "east"), ("east", "west")] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        for name in ["alpha", "gamma", "old"] {
            run(&owner, &["branch", name]);
        }
        let old = tip(&owner, "old");
        commit(&owner, "README.md", b"advanced", "Advance");
        let advanced = tip(&owner, "main");
        let id = create(&mut store);
        preview(&mut store, &id, 0);
        let head = owner.profile.repository().join(".git/logs/HEAD");
        let before = fs::read(&head).unwrap();
        run(&owner, &["branch", "-d", "alpha", "gamma"]);
        run(&owner, &["branch", "alpha", "main"]);
        run(&owner, &["branch", "-m", "alpha", upstream]);
        run(&owner, &["branch", "gamma", "old"]);
        run(&owner, &["branch", "-m", "gamma", downstream]);
        run(&owner, &["branch", "-m", downstream, "right"]);
        // Only the temporary upstream owner held the advanced commit.
        run(&owner, &["branch", downstream, upstream]);
        run(&owner, &["branch", "-m", upstream, "left"]);
        run(&owner, &["branch", upstream, "old"]);
        for (name, base) in [
            ("beta", upstream),
            ("delta", downstream),
            ("first", downstream),
            ("second", upstream),
        ] {
            run(&owner, &["branch", name, base]);
        }
        for (from, to) in [
            ("beta", "alpha"),
            ("left", "beta"),
            ("delta", "gamma"),
            ("right", "delta"),
            ("first", "last"),
            ("second", "first"),
        ] {
            run(&owner, &["branch", "-m", from, to]);
        }
        assert_eq!(fs::read(head).unwrap(), before);
        assert_eq!(
            call(&mut store, "workspace:archive", &id),
            Err(Error::Conflict)
        );
        assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
        for name in [upstream, "alpha", "delta", "first"] {
            assert_eq!(tip(&owner, name), old);
        }
        for name in [downstream, "gamma", "beta", "last"] {
            assert_eq!(tip(&owner, name), advanced);
        }
        preview(&mut store, &id, 0);
        call(&mut store, "workspace:archive", &id).unwrap();
        drop(store);
        finish(owner);
    }
}

#[derive(Clone, Copy, Debug)]
enum CycleStart {
    Temporary,
    Retained,
    WrongTip,
    Expired,
}

impl CycleStart {
    fn prepare(self, owner: &Storage) {
        run(owner, &["branch", "-m", "gamma", "east"]);
        run(owner, &["branch", "-m", "delta", "gamma"]);
        run(owner, &["branch", "-m", "east", "delta"]);
        run(owner, &["branch", "-m", "alpha", "north"]);
        run(owner, &["branch", "-m", "beta", "alpha"]);
        if matches!(self, Self::Retained | Self::Expired) {
            // HEAD proves west was gone before north became available.
            run(owner, &["switch", "north"]);
            run(owner, &["switch", "epsilon"]);
            run(owner, &["branch", "-m", "west"]);
            if matches!(self, Self::Retained) {
                run(owner, &["branch", "saved", "west"]);
            }
            run(owner, &["branch", "-m", "published"]);
            run(owner, &["switch", "north"]);
            run(owner, &["branch", "-m", "beta"]);
            let base = if matches!(self, Self::Retained) {
                "saved"
            } else {
                "main"
            };
            run(owner, &["branch", "north", base]);
            run(owner, &["switch", "main"]);
        } else {
            run(owner, &["branch", "-m", "north", "beta"]);
            run(owner, &["branch", "-m", "epsilon", "west"]);
            let base = if matches!(self, Self::Temporary) {
                "west"
            } else {
                "main"
            };
            run(owner, &["branch", "north", base]);
            run(owner, &["branch", "-m", "west", "published"]);
        }
    }
}

#[test]
fn a_shared_cycle_can_start_from_an_existing_chain_without_moving_children() {
    for checkout in [false, true] {
        for source in [
            CycleStart::Temporary,
            CycleStart::Retained,
            CycleStart::WrongTip,
            CycleStart::Expired,
        ] {
            check_cycle(source, checkout);
        }
    }
}

fn check_cycle(source: CycleStart, checkout: bool) {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "beta", "gamma", "delta", "zeta"] {
        run(&owner, &["branch", name]);
    }
    if matches!(source, CycleStart::WrongTip) {
        run(&owner, &["branch", "epsilon"]);
    }
    commit(&owner, "README.md", b"advanced", "Advance");
    if !matches!(source, CycleStart::WrongTip) {
        run(&owner, &["branch", "epsilon"]);
    }
    current(&mut store).unwrap();
    let advanced = tip(&owner, "main");
    source.prepare(&owner);
    run(&owner, &["branch", "-m", "zeta", "epsilon"]);
    run(&owner, &["branch", "east", "north"]);
    run(&owner, &["branch", "west", "east"]);
    for name in ["north", "east", "west"] {
        for suffix in ["one", "two"] {
            run(&owner, &["branch", &format!("{name}-{suffix}"), name]);
        }
    }
    if checkout {
        run(&owner, &["switch", "west"]);
    }
    if matches!(source, CycleStart::WrongTip | CycleStart::Expired) {
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/north");
        let log = fs::read_to_string(&path).unwrap();
        let changed = log.replace("Created from main", "Created from west");
        assert_ne!(log, changed);
        fs::write(path, changed).unwrap();
        assert_eq!(
            current(&mut store),
            Err(Error::Conflict),
            "{source:?} checkout={checkout}"
        );
        drop(store);
        assert!(owner.bootstrap(2).is_err());
    } else {
        let expected = if checkout { "west" } else { "main" };
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":expected})
        );
        drop(store);
        let mut reopened = owner.bootstrap(2).unwrap();
        assert_eq!(
            current(&mut reopened).unwrap().value,
            json!({"branch":expected})
        );
        for name in ["north", "east", "west", "north-one", "east-two", "west-one"] {
            assert_eq!(tip(&owner, name), advanced);
        }
        drop(reopened);
    }
    finish(owner);
}

#[test]
fn two_three_way_cycles_can_share_a_temporary_name_across_six_swaps() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let rings = [["north", "east", "west"], ["red", "green", "blue"]];
    for name in rings.into_iter().flatten() {
        for suffix in ["first", "second"] {
            run(&owner, &["branch", &format!("{name}-{suffix}")]);
        }
    }
    current(&mut store).unwrap();
    let main = tip(&owner, "main");
    for names in rings {
        for (i, name) in names.iter().enumerate() {
            let first = format!("{name}-first");
            let second = format!("{name}-second");
            run(&owner, &["branch", "-m", &first, "shared"]);
            run(&owner, &["branch", "-m", "shared", name]);
            if i == 2 {
                // The last temporary visitor starts this cycle.
                run(&owner, &["branch", names[0], name]);
            }
            run(&owner, &["branch", "-m", &second, &first]);
            if i == 0 {
                let hold = format!("{name}-holding");
                run(&owner, &["branch", "-m", name, &hold]);
                run(&owner, &["branch", "-m", &hold, &second]);
            } else {
                run(&owner, &["branch", "-m", name, &second]);
            }
        }
        run(&owner, &["branch", names[1], names[0]]);
        run(&owner, &["branch", names[2], names[1]]);
    }
    run(&owner, &["switch", "north"]);
    run(&owner, &["switch", "red"]);
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"red"}));
    for name in rings.into_iter().flatten() {
        assert_eq!(tip(&owner, name), main);
    }
    drop(store);
    finish(owner);
}

#[test]
fn three_linked_cycles_without_commits_can_keep_all_children_in_place() {
    stationary_children(&["red", "green", "blue"], &[], 0);
}

#[test]
fn six_linked_cycles_without_commits_can_keep_all_children_in_place() {
    stationary_children(
        &["violet", "green", "orange", "red", "yellow", "blue"],
        &[],
        0,
    );
}

#[test]
fn four_linked_cycles_with_one_commit_keep_stationary_children_at_their_parents_tips() {
    stationary_children(&["green", "blue", "red", "amber"], &["north"; 4], 1);
}

#[test]
fn six_linked_cycles_with_one_commit_can_advance_different_parents() {
    stationary_children(
        &["green", "blue", "red", "amber", "violet", "orange"],
        &["north", "east", "west", "east", "west", "north"],
        1,
    );
}

#[test]
fn six_linked_cycles_with_two_commits_retain_the_tip_between_advances() {
    stationary_children(
        &["green", "blue", "red", "amber", "violet", "orange"],
        &["north", "east", "west", "east", "west", "north"],
        2,
    );
}

#[test]
fn five_linked_cycles_with_three_commits_preserve_stationary_children() {
    stationary_children(
        &["green", "blue", "red", "amber", "violet"],
        &["north", "east", "west", "east", "west"],
        3,
    );
}

#[test]
fn four_linked_cycles_with_four_commits_preserve_stationary_children() {
    stationary_children(
        &["violet", "red", "blue", "orange"],
        &["east", "west", "north", "west"],
        4,
    );
}

#[test]
fn five_linked_cycles_keep_stationary_children_at_different_commit_counts() {
    check_stationary_children(&[
        ("blue", "north", 0),
        ("green", "west", 3),
        ("red", "west", 2),
        ("amber", "east", 1),
        ("orange", "north", 4),
    ]);
}

fn stationary_children(prefixes: &[&str], advances: &[&str], commits: usize) {
    assert_eq!(
        advances.len(),
        if commits == 0 { 0 } else { prefixes.len() }
    );
    let groups: Vec<_> = prefixes
        .iter()
        .enumerate()
        .map(|(i, &prefix)| (prefix, advances.get(i).copied().unwrap_or("north"), commits))
        .collect();
    check_stationary_children(&groups);
}

fn seed_cycle(owner: &Storage, prefix: &str) {
    for suffix in ["alpha", "beta", "gamma", "delta", "epsilon", "zeta"] {
        run(owner, &["branch", &format!("{prefix}-{suffix}")]);
    }
}

fn link_cycle(owner: &Storage, prefix: &str) {
    let name = |suffix: &str| format!("{prefix}-{suffix}");
    let rename = |a: &str, b: &str| run(owner, &["branch", "-m", &name(a), &name(b)]);
    for (first, second, via) in [("alpha", "beta", "north"), ("gamma", "delta", "east")] {
        rename(first, via);
        rename(second, first);
        rename(via, second);
    }
    run(owner, &["branch", "-m", &name("epsilon"), "shared"]);
    run(owner, &["branch", "-m", "shared", &name("west")]);
    run(owner, &["branch", &name("north"), &name("west")]);
    rename("west", "published");
    rename("zeta", "epsilon");
    run(owner, &["branch", &name("east"), &name("north")]);
    run(owner, &["branch", &name("west"), &name("east")]);
}

fn check_stationary_children(groups: &[(&str, &str, usize)]) {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for &(prefix, _, _) in groups {
        seed_cycle(&owner, prefix);
    }
    current(&mut store).unwrap();
    let main = tip(&owner, "main");
    let mut midway = Vec::new();
    for &(prefix, advanced, commits) in groups {
        let name = |suffix: &str| format!("{prefix}-{suffix}");
        link_cycle(&owner, prefix);
        if commits == 0 && groups.iter().any(|&(_, _, count)| count > 0) {
            // Visit the unchanged parent before a different cycle advances.
            run(&owner, &["switch", &name(advanced)]);
            run(&owner, &["switch", "main"]);
        }
        if commits > 0 {
            let branch = name(advanced);
            run(&owner, &["switch", &branch]);
            for generation in 1..commits {
                let child = name(&format!("midway-{generation}"));
                commit(&owner, "README.md", child.as_bytes(), &child);
                midway.push((child.clone(), tip(&owner, &branch)));
                run(&owner, &["branch", &child, &branch]);
                run(&owner, &["switch", &child]);
                run(&owner, &["switch", &branch]);
            }
            commit(&owner, "README.md", branch.as_bytes(), &branch);
            run(&owner, &["switch", "main"]);
            if commits > 1 {
                // Keep one child per commit within the profile entry limit.
                run(&owner, &["branch", &name("later"), &branch]);
                continue;
            }
        }
        for parent in ["north", "east", "west"] {
            for child in ["one", "two"] {
                run(
                    &owner,
                    &[
                        "branch",
                        &format!("{prefix}-{parent}-{child}"),
                        &name(parent),
                    ],
                );
            }
        }
    }
    run(&owner, &["switch", "red-west"]);
    assert_eq!(
        current(&mut store).unwrap().value,
        json!({"branch":"red-west"})
    );
    drop(store);
    let mut reopened = owner.bootstrap(2).unwrap();
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"red-west"})
    );
    for &(prefix, advanced, commits) in groups {
        assert_eq!(tip(&owner, &format!("{prefix}-published")), main);
        for parent in ["north", "east", "west"] {
            let branch = format!("{prefix}-{parent}");
            let expected = tip(&owner, &branch);
            if commits > 0 && advanced == parent {
                assert_ne!(expected, main);
                run(&owner, &["switch", &branch]);
                assert_eq!(
                    current(&mut reopened).unwrap().value,
                    json!({"branch":branch})
                );
                assert_eq!(
                    fs::read(owner.profile.repository().join("README.md")).unwrap(),
                    branch.as_bytes()
                );
            } else {
                assert_eq!(expected, main);
            }
            if commits <= 1 {
                for suffix in ["one", "two"] {
                    assert_eq!(tip(&owner, &format!("{branch}-{suffix}")), expected);
                }
            } else if advanced == parent {
                assert_eq!(tip(&owner, &format!("{prefix}-later")), expected);
            }
        }
    }
    check_snapshots(&owner, &mut reopened, midway);
    drop(reopened);
    finish(owner);
}

#[test]
fn interleaved_commits_expire_preview_and_preserve_stationary_children() {
    interleaved_snapshots(&[0, 0, 0], 4);
}

#[test]
fn interleaved_commits_across_three_parents_keep_stationary_children() {
    // Return to the first parent after both siblings advance.
    interleaved_snapshots(&[0, 1, 2, 0], 4);
}

#[test]
fn repeated_interleaved_commits_keep_both_generations_per_parent() {
    interleaved_snapshots(&[0, 1, 0, 1], 4);
}

#[test]
fn repeated_interleaved_commits_keep_three_generations_per_parent() {
    // Use three cycles to fit all eighteen snapshots in the primary profile.
    interleaved_snapshots(&[0, 1, 0, 1, 0, 1], 3);
}

fn interleaved_snapshots(rotations: &[usize], cycles: usize) {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let groups = &["blue", "red", "green", "amber"][..cycles];
    for prefix in groups {
        seed_cycle(&owner, prefix);
    }
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    for prefix in groups {
        link_cycle(&owner, prefix);
    }

    // Return to each parent after other cycles advance, in a different order.
    let mut snapshots = Vec::new();
    let orders = [[0, 1, 2, 3], [1, 3, 0, 2], [3, 0, 2, 1], [0, 2, 1, 3]];
    let parents = ["north", "west", "east"];
    for (round, &rotation) in rotations.iter().enumerate() {
        for i in orders[round % orders.len()]
            .into_iter()
            .filter(|&i| i < cycles)
        {
            let parent = format!("{}-{}", groups[i], parents[(i + rotation) % parents.len()]);
            let child = format!("{parent}-{round}");
            run(&owner, &["switch", &parent]);
            commit(&owner, "README.md", child.as_bytes(), &child);
            run(&owner, &["branch", &child, &parent]);
            snapshots.push((child, tip(&owner, &parent)));
        }
    }
    run(&owner, &["switch", "main"]);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    drop(store);
    let mut reopened = owner.bootstrap(2).unwrap();
    check_snapshots(&owner, &mut reopened, snapshots);
    drop(reopened);
    finish(owner);
}

fn check_snapshots(owner: &Storage, reopened: &mut Store, snapshots: Vec<(String, Vec<u8>)>) {
    for (child, expected) in snapshots {
        assert_eq!(tip(owner, &child), expected);
        run(owner, &["switch", &child]);
        assert_eq!(current(reopened).unwrap().value, json!({"branch":child}));
        assert_eq!(
            fs::read(owner.profile.repository().join("README.md")).unwrap(),
            child.as_bytes()
        );
    }
}
