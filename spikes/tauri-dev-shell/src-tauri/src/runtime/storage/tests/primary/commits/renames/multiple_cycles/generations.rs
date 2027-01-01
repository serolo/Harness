//! Children created at different commits keep their own tips after moves.
use super::*;

#[derive(Clone, Copy, PartialEq)]
enum Advances {
    Unchanged { visit: bool },
    OneOnNorth,
    TwoOnNorth,
    ThreeParents,
    ThreeOnNorth,
    FourOnNorth,
}

struct Inherited {
    branch: String,
    contents: String,
    oid: Vec<u8>,
}

fn generations(owner: &Storage, prefix: &str, advances: Advances) -> Vec<Inherited> {
    let [north, east, west, old, seed, left, right] = start_ring(owner, prefix, true, false);
    let [child, midway, holding, published, a, b, tail] =
        ["child", "midway", "holding", "published", "a", "b", "tail"]
            .map(|suffix| format!("{prefix}-{suffix}"));

    let mut expected = Vec::new();
    let mut advance = |parent: &str, name: &str, destination: &str| {
        commit(owner, "README.md", name.as_bytes(), name);
        run(owner, &["branch", name, parent]);
        expected.push(Inherited {
            branch: destination.to_owned(),
            contents: name.to_owned(),
            oid: tip(owner, parent),
        });
    };
    if let Advances::Unchanged { visit } = advances {
        if visit {
            run(owner, &["switch", &north]);
        }
        run(owner, &["branch", &child, &north]);
        expected.push(Inherited {
            branch: published.clone(),
            contents: "advanced".into(),
            oid: tip(owner, &north),
        });
        run(owner, &["branch", &a, &north]);
        run(owner, &["branch", &b, &east]);
        run(owner, &["branch", &tail, &west]);
    } else if advances == Advances::ThreeParents {
        for (parent, name, destination) in [
            (&north, &a, &old),
            (&east, &b, &seed),
            (&west, &tail, &child),
        ] {
            run(owner, &["switch", parent]);
            advance(parent, name, destination);
        }
        run(owner, &["branch", &child, &north]);
    } else {
        run(owner, &["switch", &north]);
        let count = match advances {
            Advances::OneOnNorth => 1,
            Advances::TwoOnNorth => 2,
            _ => 3,
        };
        for (name, destination) in [(&child, &published), (&midway, &midway), (&a, &old)]
            .into_iter()
            .take(count)
        {
            advance(&north, name, destination);
            if advances == Advances::ThreeOnNorth {
                run(owner, &["switch", name]);
                run(owner, &["switch", &north]);
            }
        }
        if count < 3 {
            run(owner, &["branch", &a, &north]);
        }
        if advances == Advances::FourOnNorth {
            // Check out the first two children only after the fourth commit.
            let last = format!("{prefix}-last");
            advance(&north, &last, &last);
            run(owner, &["switch", &midway]);
            run(owner, &["switch", &child]);
        }
        run(owner, &["branch", &b, &east]);
        run(owner, &["branch", &tail, &west]);
    }
    run(owner, &["switch", "main"]);
    for (from, to) in [
        (&a, &old),
        (&left, &a),
        (&b, &seed),
        (&right, &b),
        (&child, &holding),
        (&holding, &published),
        (&tail, &child),
    ] {
        run(owner, &["branch", "-m", from, to]);
    }
    expected
}

#[test]
fn four_linked_cycles_with_three_commits_preserve_all_generations() {
    restore(FOUR, &[Advances::ThreeOnNorth; 4]);
}

#[test]
fn five_linked_cycles_with_three_commits_advance_all_parents() {
    restore(FIVE, &[Advances::ThreeParents; 5]);
}

#[test]
fn four_linked_cycles_with_four_commits_preserve_earlier_checkouts() {
    restore(FOUR, &[Advances::FourOnNorth; 4]);
}

#[test]
fn five_linked_cycles_with_mixed_counts_restore_after_visiting_an_unchanged_parent() {
    restore(FIVE, &mixed_counts(true));
}

#[test]
fn five_linked_cycles_with_mixed_counts_restore_without_visiting_an_unchanged_parent() {
    restore(FIVE, &mixed_counts(false));
}

#[test]
fn four_linked_cycles_with_mixed_counts_restore_when_every_cycle_advances() {
    restore(FOUR, &mixed_counts(false)[1..]);
}

#[test]
fn five_linked_cycles_with_mixed_counts_reject_a_sibling_checkout() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner, FIVE);
    current(&mut store).unwrap();
    for (prefix, advances) in FIVE.iter().zip(mixed_counts(true)) {
        generations(&owner, prefix, advances);
    }
    // Preserve the checkout hashes but claim the first child from a
    // different cycle. Both children have since moved to published.
    assert_ne!(
        tip(&owner, "blue-published"),
        tip(&owner, "green-published")
    );
    let path = owner.profile.repository().join(".git/logs/HEAD");
    let log = fs::read_to_string(&path).unwrap();
    assert_eq!(log.matches("from blue-midway to blue-child").count(), 1);
    assert_eq!(log.matches("from blue-child to main").count(), 1);
    let forged = log
        .replace(
            "from blue-midway to blue-child",
            "from blue-midway to green-child",
        )
        .replace("from blue-child to main", "from green-child to main");
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}

fn mixed_counts(visit: bool) -> [Advances; 5] {
    [
        Advances::Unchanged { visit },
        Advances::TwoOnNorth,
        Advances::FourOnNorth,
        Advances::OneOnNorth,
        Advances::ThreeParents,
    ]
}

fn restore(names: &[&str], counts: &[Advances]) {
    assert_eq!(names.len(), counts.len());
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner, names);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    let mut expected = Vec::new();
    for (prefix, &advances) in names.iter().zip(counts) {
        expected.extend(generations(&owner, prefix, advances));
    }
    run(&owner, &["switch", "blue-old"]);
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "blue-old");
    for Inherited {
        branch,
        contents,
        oid,
    } in expected
    {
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
fn four_linked_cycles_with_four_commits_reject_a_wrong_generation() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner, FOUR);
    current(&mut store).unwrap();
    for &prefix in FOUR {
        generations(&owner, prefix, Advances::FourOnNorth);
    }
    // The same parent supplied both children, but at different commits.
    // Keep the hashes and substitute the third child's name for the first.
    assert_ne!(tip(&owner, "red-published"), tip(&owner, "red-old"));
    let path = owner.profile.repository().join(".git/logs/HEAD");
    let log = fs::read_to_string(&path).unwrap();
    let forged = log
        .replace("from red-midway to red-child", "from red-midway to red-a")
        .replace("from red-child to main", "from red-a to main");
    assert_eq!(
        forged
            .matches("checkout: moving from red-a to main")
            .count(),
        1
    );
    assert_eq!(
        forged
            .matches("checkout: moving from red-midway to red-a")
            .count(),
        1
    );
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}
