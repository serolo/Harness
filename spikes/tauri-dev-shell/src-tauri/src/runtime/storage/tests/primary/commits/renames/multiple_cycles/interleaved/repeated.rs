//! Each cycle revisits both parents after their siblings have advanced.
use super::*;

fn repeated(owner: &Storage, initial_visit: bool) -> Vec<(String, String, Vec<u8>)> {
    for &prefix in FOUR {
        start_ring(owner, prefix, true, false);
    }
    let mut expected = vec![(
        "red-published".into(),
        "advanced".into(),
        tip(owner, "red-east"),
    )];
    run(owner, &["branch", "red-child", "red-east"]);
    run(owner, &["branch", "-m", "red-child", "red-holding"]);
    if initial_visit {
        run(owner, &["switch", "red-holding"]);
    }
    for (source, suffix, dest, order) in [
        ("north", "a", "old", [0, 1, 2, 3]),
        ("east", "b", "seed", [1, 0, 3, 2]),
        ("north", "late-north", "late-north", [3, 2, 0, 1]),
        ("east", "late-east", "late-east", [2, 3, 1, 0]),
    ] {
        for i in order {
            let prefix = FOUR[i];
            let parent = format!("{prefix}-{source}");
            let child = format!("{prefix}-{suffix}");
            run(owner, &["switch", &parent]);
            commit(owner, "README.md", child.as_bytes(), &child);
            run(owner, &["branch", &child, &parent]);
            expected.push((format!("{prefix}-{dest}"), child, tip(owner, &parent)));
            if prefix == "red" && suffix == "late-north" {
                run(owner, &["branch", "-m", "red-a", "red-early"]);
                run(owner, &["switch", "red-early"]);
            }
        }
    }
    run(owner, &["switch", "main"]);
    run(owner, &["branch", "-m", "red-holding", "red-published"]);
    run(owner, &["branch", "red-tail", "red-west"]);
    run(owner, &["branch", "-m", "red-tail", "red-child"]);
    for &prefix in FOUR {
        for (from, to) in [
            (if prefix == "red" { "early" } else { "a" }, "old"),
            ("left", "a"),
            ("b", "seed"),
            ("right", "b"),
        ] {
            run(
                owner,
                &[
                    "branch",
                    "-m",
                    &format!("{prefix}-{from}"),
                    &format!("{prefix}-{to}"),
                ],
            );
        }
    }
    run(owner, &["switch", "blue-old"]);
    expected
}

#[test]
fn restore_after_visiting_the_initial_child_first() {
    restore_history(|owner| repeated(owner, true));
}

#[test]
fn restore_after_visiting_an_early_child_after_a_second_advance() {
    restore_history(|owner| repeated(owner, false));
}

#[test]
fn a_later_child_cannot_explain_a_checkout_at_the_earlier_tip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    prepare(&owner, FOUR);
    current(&mut store).unwrap();
    repeated(&owner, true);
    // Both children were already created. Preserve the hashes and
    // substitute the second child of the same parent in both messages.
    assert_ne!(tip(&owner, "red-old"), tip(&owner, "red-late-north"));
    let path = owner.profile.repository().join(".git/logs/HEAD");
    let log = fs::read_to_string(&path).unwrap();
    assert_eq!(log.matches("from red-north to red-early").count(), 1);
    assert_eq!(log.matches("from red-early to blue-north").count(), 1);
    let forged = log
        .replace(
            "from red-north to red-early",
            "from red-north to red-late-north",
        )
        .replace(
            "from red-early to blue-north",
            "from red-late-north to blue-north",
        );
    fs::write(path, forged).unwrap();
    assert_eq!(current(&mut store), Err(Error::Conflict));
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    finish(owner);
}
