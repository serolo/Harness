//! Separate rings of creation records must each have a feasible first owner.
use super::*;
mod generations;
mod interleaved;

#[derive(Clone, Copy, PartialEq)]
enum Scenario {
    Independent,
    LinkedWithoutCommits,
    LinkedNorth,
    LinkedEastAndNorth,
    LinkedNorthTwice,
    LinkedNorthTwiceLateCheckout,
}

impl Scenario {
    fn advances_twice(self) -> bool {
        matches!(
            self,
            Self::LinkedNorthTwice | Self::LinkedNorthTwiceLateCheckout
        )
    }
}

fn start_ring(owner: &Storage, prefix: &str, linked: bool, forged: bool) -> [String; 7] {
    let branch = |suffix| format!("{prefix}-{suffix}");
    let [first, second, third] = ["north", "east", "west"].map(branch);
    let [old, seed, left, right] = ["old", "seed", "left", "right"].map(branch);
    run(owner, &["branch", "-d", &old, &seed]);
    run(owner, &["branch", &old, "old"]);
    run(owner, &["branch", "-m", &old, &first]);
    if linked {
        run(owner, &["branch", "-m", &first, "shared"]);
        run(owner, &["branch", "-m", "shared", &second]);
    } else {
        run(owner, &["branch", "-m", &first, &second]);
    }
    run(owner, &["branch", "-m", &second, &left]);
    // Only west's temporary owner can start north -> east -> west.
    run(
        owner,
        &["branch", &seed, if forged { "old" } else { "main" }],
    );
    run(owner, &["branch", "-m", &seed, &third]);
    run(
        owner,
        &["branch", &first, if forged { "main" } else { &third }],
    );
    run(owner, &["branch", "-m", &third, &right]);
    run(owner, &["branch", &second, &first]);
    run(owner, &["branch", &third, &second]);
    [first, second, third, old, seed, left, right]
}

fn ring(owner: &Storage, prefix: &str, scenario: Scenario, forged: bool) {
    let [first, second, third, old, seed, left, right] =
        start_ring(owner, prefix, scenario != Scenario::Independent, forged);
    let [a, b, child, published, tail] =
        ["a", "b", "child", "published", "tail"].map(|suffix| format!("{prefix}-{suffix}"));
    let commits: &[&str] = match scenario {
        Scenario::Independent | Scenario::LinkedWithoutCommits => &[],
        Scenario::LinkedNorth
        | Scenario::LinkedNorthTwice
        | Scenario::LinkedNorthTwiceLateCheckout => &[&first],
        Scenario::LinkedEastAndNorth => &[&second, &first],
    };
    for name in commits {
        run(owner, &["switch", name]);
        commit(owner, "README.md", name.as_bytes(), name);
    }
    // The child is checked out before it moves. Its former name is
    // then reused by a branch from west at the original commit.
    if scenario.advances_twice() {
        run(owner, &["branch", &child, &first]);
        let initial = tip(owner, &first);
        if scenario == Scenario::LinkedNorthTwice {
            run(owner, &["switch", &child]);
            run(owner, &["switch", &first]);
        }
        let later = format!("{first}-later");
        commit(owner, "README.md", later.as_bytes(), &later);
        assert_ne!(initial, tip(owner, &first));
        assert_eq!(initial, tip(owner, &child));
        if scenario == Scenario::LinkedNorthTwiceLateCheckout {
            run(owner, &["switch", &child]);
        }
    }
    if !commits.is_empty() {
        run(owner, &["switch", "main"]);
    }
    run(owner, &["branch", &a, &first]);
    run(owner, &["branch", &b, &second]);
    if !scenario.advances_twice() {
        run(owner, &["branch", &child, &first]);
    }
    let inherited = tip(owner, &child);
    for (from, to) in [
        (&a, &old),
        (&left, &a),
        (&b, &seed),
        (&right, &b),
        (&child, &published),
    ] {
        run(owner, &["branch", "-m", from, to]);
    }
    assert_eq!(tip(owner, &published), inherited);
    run(owner, &["branch", &tail, &third]);
    run(owner, &["branch", "-m", &tail, &child]);
    if forged {
        // Claim that the visitor at the older commit supplied main's tip.
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads")
            .join(&first);
        let log = fs::read_to_string(&path).unwrap();
        let changed = log.replace("Created from main", &format!("Created from {third}"));
        assert_ne!(log, changed);
        fs::write(path, changed).unwrap();
    }
}

const THREE: &[&str] = &["red", "blue", "green"];
const FOUR: &[&str] = &["red", "blue", "green", "amber"];
const FIVE: &[&str] = &["violet", "green", "blue", "amber", "red"];

fn prepare(owner: &Storage, prefixes: &[&str]) {
    run(owner, &["branch", "old"]);
    for prefix in prefixes {
        for suffix in ["old", "seed"] {
            run(owner, &["branch", &format!("{prefix}-{suffix}")]);
        }
    }
    commit(owner, "README.md", b"advanced", "Advance");
}

#[test]
fn three_linked_cycles_preserve_advances_on_restart() {
    linked_restart(THREE, Scenario::LinkedEastAndNorth, true);
}

#[test]
fn four_linked_cycles_with_two_advanced_parents_restore_after_checkout() {
    linked_restart(FOUR, Scenario::LinkedEastAndNorth, false);
}

#[test]
fn five_linked_cycles_with_two_advanced_parents_restore_after_two_checkouts() {
    linked_restart(FIVE, Scenario::LinkedEastAndNorth, true);
}

#[test]
fn four_linked_cycles_with_two_commits_on_one_parent_retain_both_tips() {
    linked_restart(FOUR, Scenario::LinkedNorthTwice, false);
}

#[test]
fn four_linked_cycles_with_two_commits_on_one_parent_checkout_the_first_tip_after_the_second() {
    linked_restart(FOUR, Scenario::LinkedNorthTwiceLateCheckout, false);
}

#[test]
fn five_linked_cycles_with_two_commits_on_one_parent_restore_after_two_checkouts() {
    linked_restart(FIVE, Scenario::LinkedNorthTwice, true);
}

#[test]
fn five_linked_cycles_with_two_commits_on_one_parent_reject_a_sibling_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner, FIVE);
    current(&mut store).unwrap();
    for &prefix in FIVE {
        ring(&owner, prefix, Scenario::LinkedNorthTwice, false);
    }
    // Both children have moved by observation. Keep both checkout
    // hashes and the return to red-north, but claim another child.
    assert_ne!(tip(&owner, "red-published"), tip(&owner, "blue-published"));
    let path = owner.profile.repository().join(".git/logs/HEAD");
    let log = fs::read_to_string(&path).unwrap();
    assert_eq!(log.matches("red-child").count(), 2);
    fs::write(path, log.replace("red-child", "blue-child")).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn five_linked_cycles_with_two_advanced_parents_reject_a_forged_sibling() {
    forged_before_checkout(FIVE, Scenario::LinkedEastAndNorth, "amber");
}

#[test]
fn three_linked_cycles_with_one_advance_each_survive_restart() {
    linked_restart(THREE, Scenario::LinkedNorth, false);
}

#[test]
fn four_linked_cycles_with_one_advance_each_survive_restart() {
    linked_restart(FOUR, Scenario::LinkedNorth, false);
}

#[test]
fn five_linked_cycles_with_one_advance_each_restore_after_two_checkouts() {
    linked_restart(FIVE, Scenario::LinkedNorth, true);
}

#[test]
fn five_linked_cycles_with_one_advance_each_reject_a_forged_sibling() {
    forged_before_checkout(FIVE, Scenario::LinkedNorth, "amber");
}

#[test]
fn four_linked_cycles_with_one_advance_each_reject_a_child_at_the_wrong_parent_tip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner, FOUR);
    current(&mut store).unwrap();
    for &prefix in FOUR {
        ring(&owner, prefix, Scenario::LinkedNorth, false);
    }
    run(&owner, &["switch", "blue-old"]);
    // Both parents exist and share an initial tip. Only red advanced
    // to the exact commit inherited by the published child.
    assert_eq!(tip(&owner, "red-published"), tip(&owner, "red-north"));
    assert_ne!(tip(&owner, "red-published"), tip(&owner, "blue-north"));
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/red-published");
    let log = fs::read_to_string(&path).unwrap();
    let changed = log.replace("Created from red-north", "Created from blue-north");
    assert_ne!(changed, log);
    fs::write(path, changed).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn four_linked_cycles_with_one_advance_each_expire_preview_on_return_to_main() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner, FOUR);
    let main = tip(&owner, "main");
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    for &prefix in FOUR {
        ring(&owner, prefix, Scenario::LinkedNorth, false);
    }
    assert_eq!(tip(&owner, "main"), main);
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
fn three_linked_cycles_without_commits_survive_restart() {
    linked_restart(THREE, Scenario::LinkedWithoutCommits, false);
}

#[test]
fn three_linked_cycles_cannot_share_a_missing_source() {
    forged_before_checkout(THREE, Scenario::LinkedNorth, "blue");
}

#[test]
fn four_linked_cycles_without_commits_reject_a_forged_sibling_on_checkout() {
    // The checked-out branch has valid evidence. Only the final group is forged.
    forged_before_checkout(FOUR, Scenario::LinkedWithoutCommits, "amber");
}

fn forged_before_checkout(names: &[&str], scenario: Scenario, forged: &str) {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner, names);
    current(&mut store).unwrap();
    for &prefix in names {
        ring(&owner, prefix, scenario, prefix == forged);
    }
    run(&owner, &["switch", "blue-old"]);
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn four_linked_cycles_without_commits_reject_the_deleted_owners_tip_on_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner, FOUR);
    current(&mut store).unwrap();
    let deleted = String::from_utf8(tip(&owner, "blue-old")).unwrap();
    let path = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read_to_string(&path).unwrap();
    for &prefix in FOUR {
        ring(&owner, prefix, Scenario::LinkedWithoutCommits, false);
    }
    run(&owner, &["switch", "blue-old"]);
    let replacement = String::from_utf8(tip(&owner, "blue-old")).unwrap();
    assert_ne!(replacement, deleted);
    // Keep the final branch name and checkout source intact. Only the
    // claimed destination tip belongs to the owner that was deleted.
    let log = fs::read_to_string(&path).unwrap();
    let checkout = log.strip_prefix(&before).unwrap();
    let (from, rest) = checkout.split_once(' ').unwrap();
    let suffix = rest.strip_prefix(replacement.trim()).unwrap();
    fs::write(path, format!("{before}{from} {}{suffix}", deleted.trim())).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn four_linked_cycles_without_commits_survive_restart() {
    linked_restart(FOUR, Scenario::LinkedWithoutCommits, false);
}

#[test]
fn five_linked_cycles_without_commits_survive_restart() {
    linked_restart(FIVE, Scenario::LinkedWithoutCommits, false);
}

#[test]
fn five_linked_cycles_without_commits_restore_after_two_checkouts() {
    linked_restart(FIVE, Scenario::LinkedWithoutCommits, true);
}

#[test]
fn four_linked_cycles_without_commits_expire_preview() {
    inactive(FOUR, Scenario::LinkedWithoutCommits, false);
}

#[test]
fn five_linked_cycles_without_commits_expire_preview() {
    inactive(FIVE, Scenario::LinkedWithoutCommits, false);
}

#[test]
fn five_linked_cycles_without_commits_reject_a_forged_source() {
    inactive(FIVE, Scenario::LinkedWithoutCommits, true);
}

fn linked_restart(names: &[&str], scenario: Scenario, visit_older_tip: bool) {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner, names);
    let older = tip(&owner, "old");
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    let mut inherited = Vec::new();
    for &prefix in names {
        ring(&owner, prefix, scenario, false);
        inherited.push(tip(&owner, &format!("{prefix}-published")));
    }
    if visit_older_tip {
        // Checkout requires the last move from red-left into red-a at the old tip.
        run(&owner, &["switch", "red-a"]);
        assert_eq!(tip(&owner, "red-a"), older);
    }
    run(&owner, &["switch", "blue-old"]);
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "blue-old");
    for (&prefix, expected) in names.iter().zip(inherited) {
        let parent = format!("{prefix}-north");
        let child = format!("{prefix}-published");
        assert_eq!(expected, tip(&owner, &child));
        assert_eq!(tip(&owner, &parent), tip(&owner, &format!("{prefix}-old")));
        if scenario.advances_twice() {
            assert_ne!(tip(&owner, &parent), tip(&owner, &child));
            let later = format!("{prefix}-old");
            run(&owner, &["switch", &later]);
            assert_eq!(
                current(&mut reopened).unwrap().value,
                json!({"branch":later})
            );
            assert_eq!(
                fs::read(owner.profile.repository().join("README.md")).unwrap(),
                format!("{parent}-later").as_bytes()
            );
        } else {
            assert_eq!(tip(&owner, &parent), tip(&owner, &child));
        }
        if scenario == Scenario::LinkedWithoutCommits {
            assert_eq!(tip(&owner, &parent), tip(&owner, "main"));
            assert_eq!(tip(&owner, &format!("{prefix}-a")), older);
        }
        assert_eq!(
            tip(&owner, &format!("{prefix}-seed")),
            tip(&owner, &format!("{prefix}-east"))
        );
        assert_eq!(
            tip(&owner, &format!("{prefix}-east")) == tip(&owner, "main"),
            scenario != Scenario::LinkedEastAndNorth
        );
        assert_eq!(tip(&owner, &format!("{prefix}-child")), tip(&owner, "main"));
        run(&owner, &["switch", &child]);
        assert_eq!(
            current(&mut reopened).unwrap().value,
            json!({"branch":child})
        );
        assert_eq!(
            fs::read(owner.profile.repository().join("README.md")).unwrap(),
            if scenario == Scenario::LinkedWithoutCommits {
                b"advanced"
            } else {
                parent.as_bytes()
            }
        );
    }
    drop(reopened);
    finish(owner);
}

#[test]
fn independent_cycles_expire_preview_in_either_order() {
    for names in [["red", "blue"], ["blue", "red"]] {
        inactive(&names, Scenario::Independent, false);
    }
}

#[test]
fn a_valid_cycle_cannot_supply_a_siblings_missing_tip() {
    inactive(&["red", "blue"], Scenario::Independent, true);
}

#[test]
fn three_linked_cycles_without_commits_expire_preview() {
    inactive(THREE, Scenario::LinkedWithoutCommits, false);
}

#[test]
fn three_linked_cycles_without_commits_reject_a_forged_source() {
    inactive(THREE, Scenario::LinkedWithoutCommits, true);
}

fn inactive(names: &[&str], scenario: Scenario, forged: bool) {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner, names);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&head).unwrap();
    for &prefix in names {
        ring(&owner, prefix, scenario, forged && prefix == "blue");
    }
    assert_eq!(fs::read(head).unwrap(), before);
    if forged {
        assert_eq!(current(&mut store), Err(Error::Conflict));
        drop(store);
        assert!(owner.bootstrap(2).is_err());
    } else {
        assert_eq!(
            call(&mut store, "workspace:archive", &id),
            Err(Error::Conflict)
        );
        assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
        let advanced = tip(&owner, "main");
        for prefix in names {
            for suffix in [
                "north",
                "east",
                "west",
                "old",
                "seed",
                "published",
                "child",
                "b",
            ] {
                assert_eq!(tip(&owner, &format!("{prefix}-{suffix}")), advanced);
            }
            assert_eq!(tip(&owner, &format!("{prefix}-a")), tip(&owner, "old"));
        }
        preview(&mut store, &id, 0);
        call(&mut store, "workspace:archive", &id).unwrap();
        drop(store);
    }
    finish(owner);
}
