// Independent witnesses for ordinary edits, disjoint changes, rename and
// binary. The launcher and sidecar tests cover Git observation. These
// tests exercise real descriptor seals and the broker's response checks.
use super::*;
use crate::workspace_review::{Grant, MARKER};
use std::{
    fs,
    os::unix::fs::{MetadataExt, PermissionsExt},
    path::Path,
};

const OWNER: Scope = (14, 3);
const BASE: &str = "# Disposable Tauri development workspace\n";
const EDIT: &str = "# Disposable Tauri development workspace\n\nTracked comparison edit.\n";
const ORIGINAL_FILE: &str = "alpha\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nlast\n";

fn query() -> Value {
    json!({"workspaceId":"dev-workspace","targetRef":"main","scope":{"kind":"uncommitted"}})
}

fn selection(list: u64, path: &str) -> Value {
    let mut arg = query();
    arg["path"] = json!(path);
    json!({"list":list,"arg":arg})
}

fn list(files: Value) -> Value {
    json!({"baseRef":"HEAD","headRef":"HEAD","files":files})
}

fn modified() -> Value {
    list(
        json!([{"path":"README.md","oldPath":null,"change":"modified","additions":2,"deletions":0}]),
    )
}

fn preview() -> Value {
    json!({"path":"README.md","oldContent":BASE,"newContent":EDIT,
      "hunks":[{"oldStart":1,"oldLines":1,"newStart":1,"newLines":3,
                "lines":[" # Disposable Tauri development workspace","+","+Tracked comparison edit."]}]})
}

fn edited_proof() -> Proof {
    Proof {
        isolated: false,
        list: modified(),
        previews: vec![preview()],
    }
}

fn refresh(ledger: &mut Ledger, proof: &Proof) -> Ticket {
    ledger
        .reserve(Some(OWNER), Read::List, &query(), proof)
        .unwrap()
}

fn accepted_list(ledger: &mut Ledger, proof: &Proof) -> u64 {
    let ticket = refresh(ledger, proof);
    assert_eq!(ticket.list, ticket.sequence);
    assert_eq!(
        ledger.accept(ticket, proof, &proof.list),
        Some(json!({"list":ticket.sequence,"value":proof.list}))
    );
    ticket.sequence
}

fn select(ledger: &mut Ledger, proof: &Proof, list: u64) -> Ticket {
    ledger
        .reserve(
            Some(OWNER),
            Read::Preview,
            &selection(list, "README.md"),
            proof,
        )
        .unwrap()
}

#[test]
fn selection_requires_an_accepted_query_and_a_distinct_one_shot_ticket() {
    let p = edited_proof();
    let mut ledger = Ledger::default();
    assert!(ledger
        .reserve(Some(OWNER), Read::Preview, &selection(1, "README.md"), &p)
        .is_none());
    let query_ticket = refresh(&mut ledger, &p);
    let id = query_ticket.sequence;
    assert_eq!(
        query_ticket.request(&p),
        Some(json!({"feed":14,"ticket":id,"arg":query()}))
    );
    assert_eq!(
        ledger.accept(query_ticket, &p, &modified()),
        Some(json!({"list":id,"value":modified()}))
    );
    assert!(ledger.accept(query_ticket, &p, &modified()).is_none());
    let first = select(&mut ledger, &p, id);
    let last = select(&mut ledger, &p, id);
    assert!(last.sequence > first.sequence && first.sequence > id);
    assert_eq!(
        last.request(&p),
        Some(
            json!({"feed":14,"ticket":last.sequence,"list":id,"arg":selection(id,"README.md")["arg"]})
        )
    );
    ledger.fail(first);
    assert!(ledger.accept(first, &p, &preview()).is_none());
    assert!(ledger.current(last));
    assert_eq!(
        ledger.accept(last, &p, &preview()),
        Some(json!({"list":id,"value":preview()}))
    );
    assert!(ledger.accept(last, &p, &preview()).is_none());
}

#[test]
fn replacement_refresh_retires_selection_even_on_refusal_or_failure() {
    let p = edited_proof();
    let mut l = Ledger::default();
    for (owner, payload) in [
        (None, query()),
        (Some(OWNER), Value::Null),
        (Some(OWNER), json!({"arg":query()})),
        (Some(OWNER), selection(1, "README.md")),
    ] {
        let id = accepted_list(&mut l, &p);
        let stale = select(&mut l, &p, id);
        assert!(l.reserve(owner, Read::List, &payload, &p).is_none());
        assert!(l.accept(stale, &p, &preview()).is_none());
        assert!(l
            .reserve(Some(OWNER), Read::Preview, &selection(id, "README.md"), &p)
            .is_none());
    }
    let before = accepted_list(&mut l, &p);
    let initial = refresh(&mut l, &p);
    let replacement = refresh(&mut l, &p);
    l.fail(initial);
    assert!(l.accept(initial, &p, &modified()).is_none());
    // Mirrors the supervisor's permit-denial path after reservation.
    l.fail(replacement);
    for id in [before, initial.sequence, replacement.sequence] {
        assert!(l
            .reserve(Some(OWNER), Read::Preview, &selection(id, "README.md"), &p)
            .is_none());
    }
}

#[test]
fn listed_destination_cannot_be_reused_across_owner_generation_retirement_or_reload() {
    let mut l = Ledger::default();
    let p = edited_proof();
    let old = accepted_list(&mut l, &p);
    for scope in [None, Some((14, 4)), Some((15, 3))] {
        assert!(l
            .reserve(scope, Read::Preview, &selection(old, "README.md"), &p)
            .is_none());
    }
    let pending = select(&mut l, &p, old);
    l.retire(|owner| owner != OWNER);
    assert!(l.current(pending));
    l.retire(|owner| owner == OWNER);
    assert!(!l.current(pending));
    assert!(l.accept(pending, &p, &preview()).is_none());
    assert!(l
        .reserve(Some(OWNER), Read::Preview, &selection(old, "README.md"), &p)
        .is_none());
    let current = accepted_list(&mut l, &p);
    assert!(current > old);
    assert!(l
        .reserve(Some(OWNER), Read::Preview, &selection(old, "README.md"), &p)
        .is_none());
    let listing = refresh(&mut l, &p);
    l.retire(|_| true);
    assert!(l.accept(listing, &p, &modified()).is_none());
}

#[test]
fn no_branch_commit_scope_extra_fields_or_alternate_path_can_select_a_file() {
    let mut l = Ledger::default();
    let p = edited_proof();
    for (field, value) in [
        ("targetRef", json!("HEAD")),
        ("targetRef", json!("refs/heads/main")),
        ("workspaceId", json!("other")),
        ("workspaceId", Value::Null),
        ("list", json!(1)),
        ("scope", json!({"kind":"all"})),
        ("scope", json!({"kind":"commit","sha":"a".repeat(40)})),
        ("scope", json!({"kind":"uncommitted","path":"README.md"})),
    ] {
        let mut arg = query();
        arg[field] = value.clone();
        assert!(l.reserve(Some(OWNER), Read::List, &arg, &p).is_none());
        let id = accepted_list(&mut l, &p);
        let mut file = selection(id, "README.md");
        file["arg"][field] = value;
        assert!(l.reserve(Some(OWNER), Read::Preview, &file, &p).is_none());
    }
    let id = accepted_list(&mut l, &p);
    for path in [
        "",
        ".git",
        "readme.md",
        "../README.md",
        "./README.md",
        "README.md\0",
        "README.md ",
        "/README.md",
        "a\\README.md",
        "new.txt",
    ] {
        assert!(l
            .reserve(Some(OWNER), Read::Preview, &selection(id, path), &p)
            .is_none());
    }
    let valid = selection(id, "README.md");
    for bad in [
        valid["arg"].clone(),
        json!({"arg":valid["arg"]}),
        json!({"list":id,"arg":valid["arg"],"owner":"main"}),
        json!({"list":id.to_string(),"arg":valid["arg"]}),
        json!({"list":id,"arg":null}),
        json!({"list":0,"arg":valid["arg"]}),
        json!({"list":1u64<<53,"arg":valid["arg"]}),
    ] {
        assert!(l.reserve(Some(OWNER), Read::Preview, &bad, &p).is_none());
    }
}

#[test]
fn replies_require_exact_launch_witness_and_cannot_be_retried_after_failure() {
    let mut l = Ledger::default();
    let p = edited_proof();
    for (pointer, value) in [
        ("/baseRef", json!("main")),
        ("/files/0/additions", json!(1)),
        ("/files/0/oldPath", json!("old.txt")),
        ("/files/0/path", json!("new.txt")),
        ("/files", json!([])),
    ] {
        let mut wrong = modified();
        *wrong.pointer_mut(pointer).unwrap() = value;
        let t = refresh(&mut l, &p);
        assert!(l.accept(t, &p, &wrong).is_none());
        assert!(l.accept(t, &p, &modified()).is_none());
        assert!(l
            .reserve(
                Some(OWNER),
                Read::Preview,
                &selection(t.list, "README.md"),
                &p
            )
            .is_none());
    }
    for (pointer, value) in [
        ("/path", json!("README.MD")),
        ("/oldContent", json!(EDIT)),
        ("/newContent", json!(BASE)),
        ("/hunks/0/oldStart", json!(2)),
        ("/hunks/0/newLines", json!(2)),
        ("/hunks/0/lines/2", json!("+Different content")),
        ("/hunks", json!([])),
    ] {
        let id = accepted_list(&mut l, &p);
        let t = select(&mut l, &p, id);
        let mut wrong = preview();
        *wrong.pointer_mut(pointer).unwrap() = value;
        assert!(l.accept(t, &p, &wrong).is_none());
        assert!(l.accept(t, &p, &preview()).is_none());
        assert!(l
            .reserve(Some(OWNER), Read::Preview, &selection(id, "README.md"), &p)
            .is_none());
    }
}

#[test]
fn timeout_and_js_safe_sequence_ceiling_drop_outstanding_authority() {
    let p = edited_proof();
    let mut l = Ledger::default();
    let id = accepted_list(&mut l, &p);
    let mut expired = select(&mut l, &p, id);
    expired.admitted -= Duration::from_secs(10);
    l.pending = Some(expired);
    assert!(!l.current(expired));
    assert!(l.accept(expired, &p, &preview()).is_none());
    assert!(l
        .reserve(Some(OWNER), Read::Preview, &selection(id, "README.md"), &p)
        .is_none());

    l.sequence = (1u64 << 53) - 3;
    let id = accepted_list(&mut l, &p);
    let last = select(&mut l, &p, id);
    assert_eq!(last.sequence, (1u64 << 53) - 1);
    assert!(l.reserve(Some(OWNER), Read::List, &query(), &p).is_none());
    assert!(!l.current(last));
    assert!(l.accept(last, &p, &preview()).is_none());
}

fn digest(bytes: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

// Build independent entry stamps from the filesystem rather than invoking
// Shape::for_recipe, so the test cannot inherit the same membership error.
fn manifest(root: &Path, relative: &str, entries: &mut Vec<Value>) {
    let path = root.join(relative);
    let m = path.metadata().unwrap();
    let changed = m.ctime() as f64 * 1000.0 + m.ctime_nsec() as f64 / 1_000_000.0;
    let mut names = Vec::new();
    let seal = if m.is_file() {
        json!(digest(fs::read(&path).unwrap()))
    } else {
        names = fs::read_dir(&path)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort_unstable();
        json!(names)
    };
    entries.push(json!([
        relative,
        [m.dev(), m.ino(), m.mode(), m.size(), changed],
        seal
    ]));
    for name in names {
        manifest(root, &format!("{relative}/{name}"), entries);
    }
}

fn checkout(recipe: &str) -> (tempfile::TempDir, Value) {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).unwrap();
    for path in [
        "control",
        "repository/.git/worktrees/development",
        "managed-worktrees/development",
    ] {
        fs::create_dir_all(root.join(path)).unwrap();
    }
    fs::set_permissions(root.join("control"), fs::Permissions::from_mode(0o700)).unwrap();
    let marker = root.join(MARKER);
    fs::write(&marker, b"").unwrap();
    fs::set_permissions(&marker, fs::Permissions::from_mode(0o600)).unwrap();
    let m = marker.metadata().unwrap();
    for path in [
        "config",
        "index",
        "HEAD",
        "worktrees/development/index",
        "worktrees/development/HEAD",
    ] {
        fs::write(root.join("repository/.git").join(path), path).unwrap();
    }
    fs::write(root.join("repository/README.md"), BASE).unwrap();
    let tree = root.join("managed-worktrees/development");
    fs::write(tree.join(".git"), "gitdir: ../..\n").unwrap();
    let readme = if recipe == "changed" { EDIT } else { BASE };
    fs::write(tree.join("README.md"), readme).unwrap();

    let mut heads = json!({"README.md":BASE});
    let mut patches = json!({});
    let mut patch = "";
    let (kind, status, names, stats, rows, files) = match recipe {
        "clean" => ("ordinary", "", "", "", list(json!([])), json!([])),
        "changed" => {
            patch = "@@ -1 +1,3 @@\n # Disposable Tauri development workspace\n+\n+Tracked comparison edit.\n";
            patches["README.md"] = json!(patch.trim_end());
            (
                "ordinary",
                " M README.md\0",
                "M\0README.md\0",
                "2\t0\tREADME.md\0",
                modified(),
                json!([preview()]),
            )
        }
        "disjoint" => {
            let staged = ORIGINAL_FILE.replacen("alpha", "staged", 1);
            fs::write(root.join("repository/alpha.txt"), ORIGINAL_FILE).unwrap();
            fs::write(root.join("repository/bravo.txt"), "bravo\n").unwrap();
            fs::write(tree.join("alpha.txt"), &staged).unwrap();
            fs::write(tree.join("bravo.txt"), "changed\n").unwrap();
            heads["alpha.txt"] = json!(ORIGINAL_FILE);
            heads["bravo.txt"] = json!("bravo\n");
            patches["alpha.txt"] = json!("@@ -1,4 +1,4 @@\n-alpha\n+staged\n two\n three\n four");
            patches["bravo.txt"] = json!("@@ -1 +1 @@\n-bravo\n+changed");
            let rows = list(json!([
                {"path":"alpha.txt","oldPath":null,"change":"modified","additions":1,"deletions":1},
                {"path":"bravo.txt","oldPath":null,"change":"modified","additions":1,"deletions":1}
            ]));
            let files = json!([
                {"path":"alpha.txt","oldContent":ORIGINAL_FILE,"newContent":staged,
                 "hunks":[{"oldStart":1,"oldLines":4,"newStart":1,"newLines":4,
                           "lines":["-alpha","+staged"," two"," three"," four"]}]},
                {"path":"bravo.txt","oldContent":"bravo\n","newContent":"changed\n",
                 "hunks":[{"oldStart":1,"oldLines":1,"newStart":1,"newLines":1,
                           "lines":["-bravo","+changed"]}]}
            ]);
            (
                "isolated",
                "M  alpha.txt\0 M bravo.txt\0",
                "M\0alpha.txt\0M\0bravo.txt\0",
                "1\t1\talpha.txt\x001\t1\tbravo.txt\0",
                rows,
                files,
            )
        }
        "renamed" => {
            fs::write(root.join("repository/alpha.txt"), ORIGINAL_FILE).unwrap();
            fs::write(tree.join("renamed.txt"), ORIGINAL_FILE).unwrap();
            heads["alpha.txt"] = json!(ORIGINAL_FILE);
            patches["renamed.txt"] =
                json!("similarity index 100%\nrename from alpha.txt\nrename to renamed.txt");
            let rows = list(
                json!([{"oldPath":"alpha.txt","path":"renamed.txt","change":"renamed","additions":0,"deletions":0}]),
            );
            let files = json!([{"path":"renamed.txt","oldContent":ORIGINAL_FILE,"newContent":ORIGINAL_FILE,"hunks":[]}]);
            (
                "isolated",
                "R  renamed.txt\0alpha.txt\0",
                "R100\0alpha.txt\0renamed.txt\0",
                "0\t0\t\0alpha.txt\0renamed.txt\0",
                rows,
                files,
            )
        }
        "binary" | "invalid" => {
            let bytes: &[u8] = if recipe == "binary" {
                &[0, 1, 2]
            } else {
                &[255]
            };
            fs::write(tree.join("binary.bin"), bytes).unwrap();
            let rows = list(
                json!([{"oldPath":null,"path":"binary.bin","change":"added","additions":usize::from(recipe=="invalid"),"deletions":0}]),
            );
            ("isolated", "?? binary.bin\0", "", "", rows, json!([]))
        }
        _ => unreachable!(),
    };
    let mut entries = Vec::new();
    for name in ["repository", "managed-worktrees"] {
        manifest(&root, name, &mut entries);
    }
    let document = json!({
        "dev":m.dev(),"ino":m.ino(),"index":BASE,"readmeSha256":digest(readme),"patch":patch,"manifest":entries,
        "combined":{"kind":kind,"recipe":recipe,
            "expected":{"list":rows,"previews":files},
            "observations":{"names":names,"stats":stats,"status":status,"heads":heads,"patches":patches}
        }
    });
    (temp, document)
}

fn pin(temp: &tempfile::TempDir, marker: &Value) -> Option<Grant> {
    let root = temp.path().canonicalize().unwrap();
    let bytes = serde_json::to_vec(marker).unwrap();
    fs::write(root.join(MARKER), &bytes).unwrap();
    Grant::pin(&root, &digest(&bytes))
}

#[test]
fn only_the_clean_and_edited_readme_share_ordinary_authority() {
    for recipe in ["clean", "changed", "renamed", "binary", "invalid"] {
        let (temp, mut marker) = checkout(recipe);
        let grant = pin(&temp, &marker).unwrap();
        let ordinary = matches!(recipe, "clean" | "changed");
        assert!(grant.checkout_intact());
        assert_eq!(grant.combined_only(), !ordinary);
        assert_eq!(grant.valid(), ordinary);
        let proof = grant.combined.as_ref().unwrap();
        let mut l = Ledger::default();
        let id = accepted_list(&mut l, proof);
        if recipe == "renamed" {
            assert!(l
                .reserve(
                    Some(OWNER),
                    Read::Preview,
                    &selection(id, "alpha.txt"),
                    proof
                )
                .is_none());
            let t = l
                .reserve(
                    Some(OWNER),
                    Read::Preview,
                    &selection(id, "renamed.txt"),
                    proof,
                )
                .unwrap();
            let file = &marker["combined"]["expected"]["previews"][0];
            assert_eq!(
                l.accept(t, proof, file),
                Some(json!({"list":id,"value":file}))
            );
        } else if recipe == "changed" {
            let t = select(&mut l, proof, id);
            assert_eq!(
                l.accept(t, proof, &preview()),
                Some(json!({"list":id,"value":preview()}))
            );
        } else {
            for path in ["binary.bin", "README.md"] {
                assert!(l
                    .reserve(Some(OWNER), Read::Preview, &selection(id, path), proof)
                    .is_none());
            }
        }
        marker.as_object_mut().unwrap().remove("combined");
        match pin(&temp, &marker) {
            Some(legacy) => {
                assert!(ordinary && legacy.valid());
                assert!(legacy.combined.is_none());
            }
            None => assert!(!ordinary),
        }
    }
}

#[test]
fn latest_selection_owns_only_its_own_witness_in_a_multi_file_list() {
    let (temp, marker) = checkout("disjoint");
    let grant = pin(&temp, &marker).unwrap();
    assert!(grant.combined_only());
    let proof = grant.combined.as_ref().unwrap();
    let files = &marker["combined"]["expected"]["previews"];
    let mut ledger = Ledger::default();
    let id = accepted_list(&mut ledger, proof);
    let reserve = |ledger: &mut Ledger, path| {
        ledger.reserve(Some(OWNER), Read::Preview, &selection(id, path), proof)
    };
    let first = reserve(&mut ledger, "alpha.txt").unwrap();
    let second = reserve(&mut ledger, "bravo.txt").unwrap();
    assert!(ledger.accept(first, proof, &files[0]).is_none());
    assert_eq!(
        ledger.accept(second, proof, &files[1]),
        Some(json!({"list":id,"value":files[1]}))
    );
    let pending = reserve(&mut ledger, "alpha.txt").unwrap();
    assert!(reserve(&mut ledger, "ALPHA.TXT").is_none());
    assert!(ledger.accept(pending, proof, &files[0]).is_none());
    let current = reserve(&mut ledger, "alpha.txt").unwrap();
    assert!(ledger.accept(current, proof, &files[1]).is_none());
    assert!(reserve(&mut ledger, "bravo.txt").is_none());

    let mut wrong_order = marker.clone();
    wrong_order["combined"]["expected"]["list"]["files"]
        .as_array_mut()
        .unwrap()
        .reverse();
    assert!(pin(&temp, &wrong_order).is_none());
}

#[test]
fn reject_unsupported_or_mixed_markers_even_when_their_digest_is_recomputed() {
    let (temp, marker) = checkout("renamed");
    assert!(pin(&temp, &marker).unwrap().combined_only());
    for (pointer, value) in [
        ("/index", json!("substituted\n")),
        ("/combined/recipe", json!("unsupported")),
        ("/combined/recipe", json!("deleted")),
        ("/combined/kind", json!("ordinary")),
        ("/combined/observations/status", json!("")),
        ("/combined/observations/heads/alpha.txt", json!(BASE)),
        ("/combined/expected/list/baseRef", json!("main")),
        (
            "/combined/expected/list/files/0/oldPath",
            json!("README.md"),
        ),
        ("/combined/expected/list/files/0/change", json!("added")),
        ("/combined/expected/previews/0/newContent", json!("new\n")),
        ("/combined/expected/previews/0/oldContent", json!("old\n")),
        ("/combined/expected/previews/0/path", json!("alpha.txt")),
        ("/combined/expected/previews", json!([])),
    ] {
        let mut bad = marker.clone();
        *bad.pointer_mut(pointer).unwrap() = value;
        assert!(pin(&temp, &bad).is_none(), "{pointer}");
    }
    for pointer in [
        "/combined",
        "/combined/observations",
        "/combined/expected",
        "/combined/expected/list",
        "/combined/expected/list/files/0",
        "/combined/expected/previews/0",
    ] {
        let mut bad = marker.clone();
        bad.pointer_mut(pointer).unwrap()["extra"] = json!(true);
        assert!(pin(&temp, &bad).is_none(), "{pointer}");
    }
}

#[test]
fn withdrawal_of_marker_or_index_identity_survives_same_byte_replacement() {
    for name in [
        MARKER,
        "repository/.git/worktrees/development/index",
        "managed-worktrees/development/renamed.txt",
    ] {
        let (temp, marker) = checkout("renamed");
        let grant = pin(&temp, &marker).unwrap();
        assert!(grant.checkout_intact());
        let path = grant.root.join(name);
        fs::rename(&path, grant.root.join("prior")).unwrap();
        fs::copy(grant.root.join("prior"), path).unwrap();
        assert!(!grant.checkout_intact());
        assert!(Grant::pin(&grant.root, &grant.digest).is_none());
    }
}

#[test]
fn pinned_marker_limit_is_inclusive_and_oversized_hunk_data_is_never_accepted() {
    let (temp, mut marker) = checkout("changed");
    let root = temp.path().canonicalize().unwrap();
    let mut bytes = serde_json::to_vec(&marker).unwrap();
    bytes.resize(16 * 1024, b' ');
    fs::write(root.join(MARKER), &bytes).unwrap();
    assert!(Grant::pin(&root, &digest(&bytes)).is_some());
    bytes.push(b' ');
    fs::write(root.join(MARKER), &bytes).unwrap();
    assert!(Grant::pin(&root, &digest(&bytes)).is_none());

    // Exercise parser limits separately from the stricter outer marker budget.
    let hunk = preview()["hunks"][0].clone();
    for bad in [
        json!(vec![hunk; 257]),
        json!([{"oldStart":1,"oldLines":1,"newStart":1,"newLines":3,"lines":["x".repeat(128*1024)]}]),
        json!([{"oldStart":1,"oldLines":1,"newStart":1,"newLines":3,"lines":["+line\nbreak"]}]),
    ] {
        marker["combined"]["expected"]["previews"][0]["hunks"] = bad;
        assert!(Proof::parse(&marker).is_none());
    }
}
