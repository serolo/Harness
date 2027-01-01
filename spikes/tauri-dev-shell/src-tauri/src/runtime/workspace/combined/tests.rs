use super::*;
use std::fs;

struct Fixture {
    dir: tempfile::TempDir,
    cwd: File,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let cwd = File::open(dir.path()).unwrap();
        let fixture = Self { dir, cwd };
        fixture.run(&["init", "--template=", "-b", "main"]);
        fixture.write(README, ORIGINAL);
        fixture.run(&["add", "--", README]);
        fixture.commit();
        fixture
    }
    fn commit(&self) {
        self.run(&["config", "user.name", "Fixture"]);
        self.run(&["config", "user.email", "fixture@example.invalid"]);
        self.run(&["commit", "-m", "seed"]);
    }
    fn write(&self, path: &str, data: impl AsRef<[u8]>) {
        fs::write(self.dir.path().join(path), data).unwrap()
    }
    fn run(&self, args: &[&str]) -> Vec<u8> {
        git(&self.cwd, args, &|| true).unwrap()
    }
    fn rich(&self) -> Snapshot {
        let status = self.run(&["status", "--porcelain=v1", "-z"]);
        let result = observe(&self.cwd, &|| true, false).unwrap();
        assert_eq!(status, self.run(&["status", "--porcelain=v1", "-z"]));
        result
    }
}
fn query(ticket: u64) -> Value {
    json!({"feed":1,"ticket":ticket,"arg":{"workspaceId":"dev-workspace","targetRef":"main","scope":{"kind":"uncommitted"}}})
}
fn file(ticket: u64, list: u64, path: &str) -> Value {
    let mut q = query(ticket);
    q["arg"]["path"] = json!(path);
    q["list"] = json!(list);
    q
}

#[test]
fn readme_preview_requires_a_current_list_and_only_the_fixed_scope() {
    let fixture = Fixture::new();
    let clean = capture(&fixture.cwd, &|| true).unwrap();
    assert_eq!(clean.list["files"], json!([]));
    fixture.write(README, EDITED);
    let mut snapshot = capture(&fixture.cwd, &|| true).unwrap();
    assert_eq!(
        snapshot.dispatch(diff::FILE, &file(1, 1, README)),
        Err(Error::Conflict)
    );
    let list = snapshot.dispatch(diff::QUERY, &query(2)).unwrap();
    assert_eq!(
        list,
        json!({"baseRef":"HEAD","headRef":"HEAD","files":[{"path":README,"oldPath":null,"change":"modified","additions":2,"deletions":0}]})
    );
    let preview = snapshot.dispatch(diff::FILE, &file(3, 2, README)).unwrap();
    assert_eq!(
        preview,
        json!({"path":README,"oldContent":ORIGINAL,"newContent":EDITED,"hunks":[{"oldStart":1,"oldLines":1,"newStart":1,"newLines":3,"lines":[" # Disposable Tauri development workspace","+","+Tracked comparison edit."]}]})
    );
    assert_eq!(
        snapshot.dispatch(diff::FILE, &file(3, 2, README)),
        Err(Error::Conflict)
    );
    assert_eq!(
        snapshot.dispatch(diff::FILE, &file(4, 2, "../README.md")),
        Err(Error::Conflict)
    );
    let mut malformed = query(5);
    malformed["arg"]["targetRef"] = json!("other");
    assert_eq!(
        snapshot.dispatch(diff::QUERY, &malformed),
        Err(Error::Invalid)
    );
    assert_eq!(
        snapshot.dispatch(diff::FILE, &file(6, 2, README)),
        Err(Error::Conflict)
    );
    snapshot.dispatch(diff::QUERY, &query(7)).unwrap();
    snapshot.retire();
    assert_eq!(
        snapshot.dispatch(diff::FILE, &file(8, 7, README)),
        Err(Error::Conflict)
    );
}

#[test]
fn partial_staging_and_cancellation_project_only_net_head_changes() {
    let f = Fixture::new();
    let alpha = "alpha\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nlast\n";
    f.write("alpha.txt", alpha);
    f.run(&["add", "--", "alpha.txt"]);
    f.commit();
    let staged = alpha.replace("alpha", "staged");
    f.write("alpha.txt", &staged);
    f.run(&["add", "--", "alpha.txt"]);
    assert_eq!(f.rich().list["files"][0]["additions"], 1);
    let partial = staged.replace("last", "unstaged");
    f.write("alpha.txt", &partial);
    let both = f.rich();
    assert_eq!(both.list["files"][0]["deletions"], 2);
    assert_eq!(both.previews[0]["oldContent"], alpha);
    assert_eq!(both.previews[0]["newContent"], partial);
    assert_eq!(both.previews[0]["hunks"].as_array().unwrap().len(), 2);
    f.write("alpha.txt", alpha);
    assert_eq!(f.rich().list["files"], json!([]));
    assert!(capture(&f.cwd, &|| true).is_err());
    f.run(&["add", "--", "alpha.txt"]);
    f.run(&["mv", "--", "alpha.txt", "renamed.txt"]);
    let rename = f.rich();
    assert_eq!(rename.list["files"][0]["oldPath"], "alpha.txt");
    assert_eq!(rename.previews[0]["path"], "renamed.txt");
    assert_eq!(rename.previews[0]["hunks"], json!([]));
}

#[test]
fn untracked_text_binary_and_invalid_utf8_are_bounded() {
    let f = Fixture::new();
    f.write("new.txt", "new\ntext\n");
    let text = f.rich();
    assert_eq!(
        text.previews[0]["hunks"][0]["lines"],
        json!(["+new", "+text"])
    );
    f.write("new.txt", "");
    assert_eq!(f.rich().previews[0]["hunks"][0]["newStart"], 0);
    fs::remove_file(f.dir.path().join("new.txt")).unwrap();
    for (data, count) in [(vec![0, 1, 2], 0), (vec![255], 1)] {
        f.write("binary.bin", data);
        let mut binary = f.rich();
        let list = binary.dispatch(diff::QUERY, &query(1)).unwrap();
        assert_eq!(list["files"][0]["additions"], count);
        assert_eq!(
            binary.dispatch(diff::FILE, &file(2, 1, "binary.bin")),
            Err(Error::Conflict)
        );
    }
    f.write("binary.bin", vec![b'a'; MAX_SIDE + 1]);
    assert!(observe(&f.cwd, &|| true, false).is_err());
}

#[test]
fn replaced_entry_and_retargeted_symlink_fail_before_read() {
    let f = Fixture::new();
    let pins = files::Pins::open(&f.cwd, true).unwrap();
    let readme = f.dir.path().join(README);
    fs::remove_file(&readme).unwrap();
    f.write(README, ORIGINAL);
    assert!(pins.read().is_err());
    fs::remove_file(&readme).unwrap();
    std::os::unix::fs::symlink(".git/HEAD", &readme).unwrap();
    assert!(capture(&f.cwd, &|| true).is_err());
}

#[test]
fn staged_additions_deletions_and_disjoint_files_are_ordered() {
    let fixture = Fixture::new();
    fixture.write("new.txt", "new\ntext\n");
    fixture.run(&["add", "--", "new.txt"]);
    let added = fixture.rich();
    assert_eq!(added.list["files"][0]["change"], "added");
    assert_eq!(added.previews[0]["hunks"][0]["oldLines"], 0);
    fixture.commit();
    fs::remove_file(fixture.dir.path().join("new.txt")).unwrap();
    fixture.run(&["add", "--", "new.txt"]);
    let deleted = fixture.rich();
    assert_eq!(deleted.list["files"][0]["change"], "deleted");
    assert_eq!(deleted.previews[0]["newContent"], "");
    assert_eq!(deleted.previews[0]["hunks"][0]["newLines"], 0);
    fixture.commit();
    fixture.write("alpha.txt", "alpha\n");
    fixture.write("bravo.txt", "bravo\n");
    fixture.run(&["add", "--", "alpha.txt", "bravo.txt"]);
    fixture.commit();
    fixture.write("alpha.txt", "staged\n");
    fixture.run(&["add", "--", "alpha.txt"]);
    fixture.write("bravo.txt", "changed\n");
    let disjoint = fixture.rich();
    assert_eq!(disjoint.list["files"][0]["path"], "alpha.txt");
    assert_eq!(disjoint.list["files"][1]["path"], "bravo.txt");
    assert_eq!(disjoint.previews[0]["newContent"], "staged\n");
    assert_eq!(disjoint.previews[1]["newContent"], "changed\n");
}
