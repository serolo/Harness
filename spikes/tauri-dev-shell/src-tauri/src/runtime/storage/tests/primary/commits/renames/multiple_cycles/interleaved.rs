//! A child can be checked out between commits on other linked parents.
use super::*;
mod repeated;

#[derive(Clone, Copy, PartialEq)]
enum Visit {
    Original,
    Holding,
    BeforeEastAdvances,
    AfterNorthAdvances,
}

fn interleave(owner: &Storage, visit: Visit) -> Vec<(String, String, Vec<u8>)> {
    let multiple = matches!(visit, Visit::BeforeEastAdvances | Visit::AfterNorthAdvances);
    let visit_holding = visit != Visit::Original;
    let mut expected = Vec::new();
    for &prefix in FOUR {
        start_ring(owner, prefix, true, false);
    }
    for &prefix in FOUR {
        let parent = format!("{prefix}-north");
        let child = format!("{prefix}-child");
        run(owner, &["switch", &parent]);
        commit(owner, "README.md", child.as_bytes(), &child);
        let east = format!("{prefix}-east");
        let (source, contents) = if visit == Visit::BeforeEastAdvances {
            (&east, "advanced".to_owned())
        } else {
            (&parent, child.clone())
        };
        run(owner, &["branch", &child, source]);
        expected.push((format!("{prefix}-published"), contents, tip(owner, source)));
        if multiple {
            run(owner, &["branch", &format!("{prefix}-a"), &parent]);
            expected.push((format!("{prefix}-old"), child, tip(owner, &parent)));
        }
        if prefix == "blue" {
            if visit_holding {
                run(owner, &["branch", "-m", "red-child", "red-holding"]);
                run(owner, &["switch", "red-holding"]);
            } else {
                run(owner, &["switch", "red-child"]);
            }
        }
    }
    // Revisit the cycles in a different order. Either advance north
    // again or let east supply the second round of commits.
    for prefix in ["blue", "red", "amber", "green"] {
        let (suffix, name, dest) = if multiple {
            ("east", "b", "seed")
        } else {
            ("north", "a", "old")
        };
        let parent = format!("{prefix}-{suffix}");
        let latest = format!("{prefix}-{name}");
        run(owner, &["switch", &parent]);
        commit(owner, "README.md", latest.as_bytes(), &latest);
        run(owner, &["branch", &latest, &parent]);
        expected.push((format!("{prefix}-{dest}"), latest, tip(owner, &parent)));
        if multiple && prefix == "red" {
            // Revisit the early child after both of its possible sources advanced.
            run(owner, &["switch", "red-holding"]);
        }
    }
    run(owner, &["switch", "main"]);
    for &prefix in FOUR {
        let name = |suffix: &str| format!("{prefix}-{suffix}");
        let rename = |from: &str, to: &str| run(owner, &["branch", "-m", &name(from), &name(to)]);
        if !multiple {
            run(owner, &["branch", &name("b"), &name("east")]);
        }
        run(owner, &["branch", &name("tail"), &name("west")]);
        rename("a", "old");
        rename("left", "a");
        rename("b", "seed");
        rename("right", "b");
        if prefix != "red" || !visit_holding {
            rename("child", "holding");
        }
        rename("holding", "published");
        rename("tail", "child");
    }
    run(owner, &["switch", "blue-old"]);
    expected
}

#[test]
fn restore_after_checkout_at_private_holding_name() {
    restore(Visit::Holding);
}

#[test]
fn restore_after_checkout_at_original_name() {
    restore(Visit::Original);
}

#[test]
fn multiple_parents_restore_child_before_east_advances() {
    restore(Visit::BeforeEastAdvances);
}

#[test]
fn multiple_parents_restore_child_after_north_advances() {
    restore(Visit::AfterNorthAdvances);
}

fn restore(visit: Visit) {
    restore_history(|owner| interleave(owner, visit));
}

fn restore_history(history: impl FnOnce(&Storage) -> Vec<(String, String, Vec<u8>)>) {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner, FOUR);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    let expected = history(&owner);
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "blue-old");
    for (branch, contents, oid) in expected {
        assert_eq!(tip(&owner, &branch), oid);
        run(&owner, &["switch", &branch]);
        assert_eq!(
            current(&mut reopened).unwrap().value,
            json!({"branch":branch})
        );
        assert_eq!(
            fs::read(owner.profile.repository().join("README.md")).unwrap(),
            contents.as_bytes()
        );
    }
    drop(reopened);
    finish(owner);
}

#[test]
fn reject_a_holding_name_from_another_cycle() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner, FOUR);
    current(&mut store).unwrap();
    interleave(&owner, Visit::Holding);
    // Both parents had advanced by this checkout. Keep the original
    // hashes and make both checkout messages claim the other child.
    assert_ne!(tip(&owner, "red-published"), tip(&owner, "blue-published"));
    let path = owner.profile.repository().join(".git/logs/HEAD");
    let log = fs::read_to_string(&path).unwrap();
    assert_eq!(log.matches("from blue-north to red-holding").count(), 1);
    assert_eq!(log.matches("from red-holding to green-north").count(), 1);
    let forged = log
        .replace(
            "from blue-north to red-holding",
            "from blue-north to blue-holding",
        )
        .replace(
            "from red-holding to green-north",
            "from blue-holding to green-north",
        );
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

#[test]
fn multiple_parents_reject_sibling_as_source_of_later_commit() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner, FOUR);
    current(&mut store).unwrap();
    interleave(&owner, Visit::BeforeEastAdvances);
    // East and north started together, but only east supplied this later tip.
    assert_eq!(tip(&owner, "red-seed"), tip(&owner, "red-east"));
    assert_ne!(tip(&owner, "red-seed"), tip(&owner, "red-north"));
    let path = owner
        .profile
        .repository()
        .join(".git/logs/refs/heads/red-seed");
    let log = fs::read_to_string(&path).unwrap();
    assert_eq!(log.matches("Created from red-east").count(), 1);
    fs::write(
        path,
        log.replace("Created from red-east", "Created from red-north"),
    )
    .unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}
