//! Distinct exchanges can depend on the same permanent intermediate.
use super::*;

#[test]
fn two_inactive_swaps_share_a_borrowed_intermediate_at_a_different_tip() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "gamma", "old"] {
        run(&owner, &["branch", name]);
    }
    commit(&owner, "README.md", b"advanced", "Advance");
    let advanced = tip(&owner, "main");
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    let head = owner.profile.repository().join(".git/logs/HEAD");
    let before = fs::read(&head).unwrap();

    run(&owner, &["branch", "-d", "alpha", "gamma"]);
    run(&owner, &["branch", "alpha", "old"]);
    run(&owner, &["branch", "-m", "alpha", "bridge"]);
    run(&owner, &["branch", "-m", "bridge", "left"]);
    run(&owner, &["branch", "gamma", "main"]);
    run(&owner, &["branch", "-m", "gamma", "relay"]);
    run(&owner, &["branch", "bridge", "relay"]);
    run(&owner, &["branch", "-m", "relay", "right"]);
    for (fresh, replacement, holding) in [("beta", "alpha", "left"), ("delta", "gamma", "right")] {
        run(&owner, &["branch", fresh, "bridge"]);
        run(&owner, &["branch", "-m", fresh, replacement]);
        run(&owner, &["branch", "-m", holding, fresh]);
    }

    assert_eq!(fs::read(head).unwrap(), before);
    assert_eq!(
        call(&mut store, "workspace:archive", &id),
        Err(Error::Conflict)
    );
    assert_eq!(current(&mut store).unwrap().value, json!({"branch":"main"}));
    for name in ["bridge", "alpha", "gamma", "delta"] {
        assert_eq!(tip(&owner, name), advanced);
    }
    assert_eq!(tip(&owner, "beta"), tip(&owner, "old"));
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);
    finish(owner);
}

#[test]
fn a_swap_and_open_chain_restore_distinct_children_of_a_shared_bridge() {
    linked_children(false);
}

#[test]
fn neither_child_can_explain_a_cycle_in_the_shared_bridge() {
    linked_children(true);
}

fn linked_children(forge_cycle: bool) {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    run(&owner, &["branch", "gamma"]);
    run(&owner, &["switch", "-c", "alpha"]);
    let id = create(&mut store);
    preview(&mut store, &id, 0);
    call(&mut store, "workspace:archive", &id).unwrap();
    drop(store);

    run(&owner, &["switch", "main"]);
    run(&owner, &["branch", "-d", "alpha", "gamma"]);
    run(&owner, &["branch", "alpha", "main"]);
    run(&owner, &["branch", "-m", "alpha", "bridge"]);
    run(&owner, &["branch", "-m", "bridge", "left"]);
    run(&owner, &["switch", "-c", "gamma", "main"]);
    run(&owner, &["branch", "-m", "relay"]);
    commit(&owner, "README.md", b"shared", "Shared source");
    let shared = tip(&owner, "relay");
    run(&owner, &["branch", "bridge", "relay"]);
    run(&owner, &["branch", "-m", "right"]);
    // Each child has a distinct parent, both rooted in the same bridge.
    run(&owner, &["branch", "one", "bridge"]);
    run(&owner, &["branch", "two", "bridge"]);
    run(&owner, &["switch", "-c", "beta", "one"]);
    commit(&owner, "README.md", b"first", "First");
    let first = tip(&owner, "beta");
    run(&owner, &["branch", "-m", "alpha"]);
    run(&owner, &["branch", "-m", "left", "beta"]);
    run(&owner, &["switch", "-c", "delta", "two"]);
    commit(&owner, "README.md", b"second", "Second");
    let second = tip(&owner, "delta");
    run(&owner, &["branch", "-m", "gamma"]);

    if forge_cycle {
        // The temporary bridge predates the shared commit. Neither
        // child's starting tip proves that the permanent bridge existed.
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads/bridge");
        let log = fs::read_to_string(&path).unwrap();
        let changed = log.replace("Created from relay", "Created from one");
        assert_ne!(log, changed);
        fs::write(path, changed).unwrap();
        assert!(owner.bootstrap(2).is_err());
        finish(owner);
        return;
    }
    let mut reopened = owner.bootstrap(2).unwrap();
    let row = call(&mut reopened, "workspace:restore", &id).unwrap().value;
    assert_eq!(row["branch"], "gamma");
    let readme = owner.profile.repository().join("README.md");
    assert_eq!(fs::read(&readme).unwrap(), b"second");
    assert_eq!(tip(&owner, "gamma"), second);
    for name in ["bridge", "one", "two", "right"] {
        assert_eq!(tip(&owner, name), shared);
    }
    assert_eq!(tip(&owner, "beta"), tip(&owner, "main"));
    run(&owner, &["switch", "alpha"]);
    assert_eq!(
        current(&mut reopened).unwrap().value,
        json!({"branch":"alpha"})
    );
    assert_eq!(tip(&owner, "alpha"), first);
    assert_eq!(fs::read(readme).unwrap(), b"first");
    drop(reopened);
    finish(owner);
}

#[test]
fn one_swap_can_use_the_shared_tip_before_the_other_name_is_free() {
    for forged in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        run(&owner, &["branch", "alpha"]);
        run(&owner, &["branch", "gamma"]);
        current(&mut store).unwrap();
        run(&owner, &["branch", "-d", "alpha", "gamma"]);
        run(&owner, &["branch", "alpha", "main"]);
        run(&owner, &["branch", "-m", "alpha", "bridge"]);
        run(&owner, &["branch", "-m", "bridge", "left"]);
        run(&owner, &["switch", "-c", "gamma", "main"]);
        run(&owner, &["branch", "-m", "delta"]);
        commit(&owner, "README.md", b"shared", "Shared");
        let first = tip(&owner, "delta");
        run(&owner, &["switch", "-c", "bridge", "delta"]);
        run(&owner, &["branch", "beta", "bridge"]);
        run(&owner, &["branch", "saved", "bridge"]);
        commit(&owner, "README.md", b"advanced", "Advance bridge");
        let second = tip(&owner, "bridge");
        run(&owner, &["switch", "delta"]);
        run(&owner, &["branch", "-m", "right"]);
        let base = if forged { "saved" } else { "bridge" };
        run(&owner, &["branch", "delta", base]);
        for (from, to) in [
            ("beta", "alpha"),
            ("delta", "gamma"),
            ("left", "beta"),
            ("right", "delta"),
        ] {
            run(&owner, &["branch", "-m", from, to]);
        }
        if forged {
            // Only beta could use the original bridge tip. The earlier
            // owner of delta was still attached after bridge advanced.
            let path = owner
                .profile
                .repository()
                .join(".git/logs/refs/heads/gamma");
            let log = fs::read_to_string(&path).unwrap();
            let changed = log.replace("Created from saved", "Created from bridge");
            assert_ne!(log, changed);
            fs::write(path, changed).unwrap();
            assert_eq!(current(&mut store), Err(Error::Conflict));
            drop(store);
            assert!(owner.bootstrap(2).is_err());
        } else {
            assert_eq!(
                current(&mut store).unwrap().value,
                json!({"branch":"delta"})
            );
            assert_eq!(tip(&owner, "alpha"), first);
            assert_eq!(tip(&owner, "gamma"), second);
            drop(store);
        }
        finish(owner);
    }
}

#[derive(Clone, Copy, Debug)]
enum Source {
    Temporary,
    WrongTip,
    TooEarly,
    Retained,
    IndirectCycle,
}

impl Source {
    fn indirect(self) -> bool {
        matches!(self, Self::Retained | Self::IndirectCycle)
    }

    fn forged(self) -> bool {
        !matches!(self, Self::Temporary | Self::Retained)
    }

    fn create_pair(self, owner: &Storage) {
        let indirect = self.indirect();
        let forged = self.forged();
        if matches!(self, Self::TooEarly | Self::Retained) {
            // HEAD pins the entire relay visit before bridge becomes free.
            run(owner, &["switch", "bridge"]);
            run(owner, &["switch", "-c", "gamma", "main"]);
            run(owner, &["branch", "-m", "relay"]);
            if indirect {
                run(owner, &["branch", "saved", "relay"]);
            }
            run(owner, &["branch", "-m", "right"]);
            run(owner, &["switch", "bridge"]);
            run(owner, &["branch", "-m", "left"]);
            run(
                owner,
                &["branch", "bridge", if indirect { "saved" } else { "main" }],
            );
        } else {
            run(owner, &["branch", "-m", "bridge", "left"]);
            let supplier = if forged { "old" } else { "main" };
            run(owner, &["branch", "gamma", supplier]);
            run(owner, &["branch", "-m", "gamma", "relay"]);
            let base = if forged { "main" } else { "relay" };
            if indirect {
                run(owner, &["branch", "saved", base]);
                run(owner, &["branch", "bridge", "saved"]);
            } else {
                run(owner, &["branch", "bridge", base]);
            }
            run(owner, &["branch", "-m", "relay", "right"]);
        }
        if indirect {
            run(owner, &["branch", "copy", "bridge"]);
            run(owner, &["branch", "relay", "copy"]);
        } else {
            run(owner, &["branch", "relay", "bridge"]);
        }
    }
}

#[test]
fn a_temporary_source_can_root_two_shared_intermediates_that_name_each_other() {
    for checkout in [false, true] {
        for source in [
            Source::Temporary,
            Source::WrongTip,
            Source::TooEarly,
            Source::Retained,
            Source::IndirectCycle,
        ] {
            shared_pair(source, checkout);
        }
    }
}

fn shared_pair(source: Source, checkout: bool) {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for name in ["alpha", "gamma", "old"] {
        run(&owner, &["branch", name]);
    }
    commit(&owner, "README.md", b"advanced", "Advance");
    current(&mut store).unwrap();
    let advanced = tip(&owner, "main");
    run(&owner, &["branch", "-d", "alpha", "gamma"]);
    run(&owner, &["branch", "alpha", "old"]);
    run(&owner, &["branch", "-m", "alpha", "bridge"]);
    source.create_pair(&owner);
    if checkout {
        run(&owner, &["switch", "relay"]);
        commit(&owner, "README.md", b"relay", "Advance relay");
    }
    let relay = tip(&owner, "relay");
    for (fresh, parent, target) in [
        ("beta", "bridge", "alpha"),
        ("delta", "relay", "gamma"),
        ("draft", "bridge", "published"),
        ("topic", "relay", "draft"),
    ] {
        run(&owner, &["branch", fresh, parent]);
        run(&owner, &["branch", "-m", fresh, target]);
    }
    run(&owner, &["branch", "-m", "left", "beta"]);
    run(&owner, &["branch", "-m", "right", "delta"]);
    if source.forged() {
        // No temporary visitor supplied this commit while bridge was free.
        let path = owner
            .profile
            .repository()
            .join(".git/logs/refs/heads")
            .join(if source.indirect() { "saved" } else { "bridge" });
        let log = fs::read_to_string(&path).unwrap();
        let changed = log.replace("Created from main", "Created from relay");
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
        let expected = if checkout {
            "relay"
        } else if source.indirect() {
            "beta"
        } else {
            "main"
        };
        assert_eq!(
            current(&mut store).unwrap().value,
            json!({"branch":expected})
        );
        for name in ["gamma", "draft"] {
            assert_eq!(tip(&owner, name), relay);
        }
        for name in ["alpha", "bridge", "published"] {
            assert_eq!(tip(&owner, name), advanced);
        }
        drop(store);
    }
    finish(owner);
}
