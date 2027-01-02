//! Synthetic repositories only. Each test owns its checkout and library.
use super::{repo::Repo, Library};
use std::{
    fs,
    os::unix::fs::symlink,
    path::{Path, PathBuf},
};
use tempfile::tempdir;

fn checkout(parent: &Path, name: &str) -> PathBuf {
    let root = parent.join(name);
    fs::create_dir_all(root.join(".git/refs/heads")).unwrap();
    fs::create_dir(root.join(".git/objects")).unwrap();
    fs::write(root.join(".git/HEAD"), "ref: refs/heads/topic/test\n").unwrap();
    fs::create_dir(root.join("src")).unwrap();
    fs::write(root.join("src/notes 🦀.md"), "local changes\n").unwrap();
    root.canonicalize().unwrap()
}

#[test]
fn opens_an_unborn_branch_and_reads_current_working_files_without_writing() {
    let temp = tempdir().unwrap();
    let root = checkout(temp.path(), "project with spaces");
    let repo = Repo::open(&root).unwrap();
    assert_eq!(
        repo.head(),
        Some(crate::repo::Head::Branch("topic/test".into()))
    );
    let entries = repo.list("").unwrap();
    assert_eq!(entries.len(), 1);
    assert!(entries[0].directory);
    assert_eq!(entries[0].name, "src");
    let entries = repo.list("src").unwrap();
    assert_eq!(entries.len(), 1);
    assert!(!entries[0].directory);
    assert_eq!(entries[0].name, "notes 🦀.md");
    let path = "src/notes 🦀.md";
    assert_eq!(repo.read(path).unwrap(), "local changes\n");
    fs::write(root.join(path), "new edits").unwrap();
    assert_eq!(repo.read(path).unwrap(), "new edits");
    assert!(!root.join(".git/index").exists());
    assert_eq!(
        fs::read_to_string(root.join(".git/HEAD")).unwrap(),
        "ref: refs/heads/topic/test\n"
    );
}

#[test]
fn rejects_non_repository_and_redirected_metadata() {
    let temp = tempdir().unwrap();
    let actual = checkout(temp.path(), "real");
    let other = temp.path().join("other");
    fs::create_dir(&other).unwrap();
    let other = other.canonicalize().unwrap();
    assert!(Repo::open(&other).is_err());
    symlink(actual.join(".git"), other.join(".git")).unwrap();
    assert!(Repo::open(&other).is_err());
    fs::remove_file(other.join(".git")).unwrap();
    fs::write(
        other.join(".git"),
        format!("gitdir: {}\n", actual.join(".git").display()),
    )
    .unwrap();
    assert!(Repo::open(&other).is_err());
}

#[test]
fn denies_traversal_and_links_even_when_they_replace_a_listed_directory() {
    let temp = tempdir().unwrap();
    let root = checkout(temp.path(), "project");
    let outside = checkout(temp.path(), "outside");
    let other = outside.join("src/notes 🦀.md");
    let repo = Repo::open(&root).unwrap();
    assert!(repo.list("src").is_ok());
    fs::rename(root.join("src"), root.join("before")).unwrap();
    symlink(outside.join("src"), root.join("src")).unwrap();
    symlink(&other, root.join("link")).unwrap();
    let linked = outside.join("separate");
    fs::write(&linked, "second fixture").unwrap();
    fs::hard_link(linked, root.join("alias")).unwrap();
    for path in [
        "src/notes 🦀.md",
        "link",
        "alias",
        "../outside/src/notes 🦀.md",
        "before/../../outside/src/notes 🦀.md",
        other.to_str().unwrap(),
    ] {
        assert!(repo.read(path).is_err(), "read allowed for {path}");
    }
    for path in ["src", "../outside", outside.to_str().unwrap()] {
        assert!(repo.list(path).is_err(), "list allowed for {path}");
    }
}

#[test]
fn direct_requests_cannot_bypass_sensitive_name_filters() {
    let temp = tempdir().unwrap();
    let root = checkout(temp.path(), "project");
    let repo = Repo::open(&root).unwrap();
    let hidden = [".env", ".env.local", "key.pem"];
    for name in hidden {
        let path = format!("src/{name}");
        fs::write(root.join(&path), "fixture").unwrap();
        assert!(repo.read(&path).is_err(), "read allowed for {path}");
    }
    assert!(repo
        .list("src")
        .unwrap()
        .iter()
        .all(|entry| !hidden.contains(&entry.name.as_str())));
    assert!(repo.list(".git").is_err());
    assert!(repo.read(".git/HEAD").is_err());
    assert!(repo.read(".GIT/HEAD").is_err());
}

#[test]
fn rejects_binary_invalid_utf8_and_oversize_content_without_truncating() {
    let temp = tempdir().unwrap();
    let root = checkout(temp.path(), "project");
    let repo = Repo::open(&root).unwrap();
    let file = root.join("text");
    fs::write(&file, []).unwrap();
    assert_eq!(repo.read("text").unwrap(), "");
    let limit = 1024 * 1024;
    fs::write(&file, vec![b'x'; limit]).unwrap();
    assert_eq!(repo.read("text").unwrap().len(), limit);
    for content in [vec![0xff], vec![b'x', 0, b'y'], vec![b'x'; limit + 1]] {
        fs::write(&file, content).unwrap();
        assert!(repo.read("text").is_err());
    }
}

#[test]
fn selection_survives_restart_and_forget_only_removes_the_registration() {
    let temp = tempdir().unwrap();
    let first = checkout(temp.path(), "first");
    let second = checkout(temp.path(), "second");
    let file = temp.path().join("library.json");
    let mut library = Library::load(file.clone()).unwrap();
    assert!(library.selected().is_none());
    let a = library.add(&first).unwrap();
    assert_eq!(library.add(&first).unwrap(), a);
    let b = library.add(&second).unwrap();
    assert_ne!(a, b);
    assert_eq!(library.selected(), Some(b.as_str()));
    assert!(library.active(&a).is_err());
    library.select(&a).unwrap();
    assert!(library.select("unknown").is_err());
    assert!(library.add(&first.join("src")).is_err());
    assert_eq!(library.selected(), Some(a.as_str()));
    drop(library);

    let mut library = Library::load(file.clone()).unwrap();
    assert_eq!(library.selected(), Some(a.as_str()));
    assert_eq!(
        library.active(&a).unwrap().read("src/notes 🦀.md").unwrap(),
        "local changes\n"
    );
    library.forget(&a).unwrap();
    assert!(library.active(&a).is_err());
    drop(library);

    let mut library = Library::load(file).unwrap();
    assert!(library.select(&a).is_err());
    library.select(&b).unwrap();
    assert!(library.active(&b).is_ok());
    assert_eq!(
        fs::read_to_string(first.join("src/notes 🦀.md")).unwrap(),
        "local changes\n"
    );
}

#[test]
fn replacing_a_saved_path_does_not_grant_access_to_the_new_repository() {
    let temp = tempdir().unwrap();
    let root = checkout(temp.path(), "project");
    let file = temp.path().join("library.json");
    let mut library = Library::load(file.clone()).unwrap();
    let id = library.add(&root).unwrap();
    fs::rename(&root, temp.path().join("moved")).unwrap();
    let replacement = checkout(temp.path(), "project");
    fs::write(replacement.join("src/notes 🦀.md"), "different checkout").unwrap();
    assert!(library
        .active(&id)
        .and_then(|repo| repo.read("src/notes 🦀.md"))
        .is_err());
    drop(library);

    let mut library = Library::load(file).unwrap();
    assert!(library.select(&id).is_err());
    assert!(library.active(&id).is_err());
    library.forget(&id).unwrap();
    assert!(replacement.exists());
}

#[test]
fn failed_save_keeps_the_previous_active_project_and_selection() {
    let temp = tempdir().unwrap();
    let first = checkout(temp.path(), "first");
    let second = checkout(temp.path(), "second");
    let file = temp.path().join("library.json");
    let mut library = Library::load(file.clone()).unwrap();
    let id = library.add(&first).unwrap();
    let backup = temp.path().join("backup.json");
    fs::rename(&file, &backup).unwrap();
    fs::create_dir(&file).unwrap();
    assert!(library.add(&second).is_err());
    assert!(library.forget(&id).is_err());
    assert_eq!(library.selected(), Some(id.as_str()));
    assert_eq!(
        library.active(&id).unwrap().identity(),
        Repo::open(&first).unwrap().identity()
    );
    assert!(file.is_dir());
}

#[test]
fn corrupt_or_redirected_library_cannot_silently_replace_project_grants() {
    let temp = tempdir().unwrap();
    let file = temp.path().join("library.json");
    fs::write(&file, b"{").unwrap();
    assert!(Library::load(file.clone()).is_err());
    assert_eq!(fs::read(&file).unwrap(), b"{");
    let other = temp.path().join("other.json");
    fs::write(&other, br#"{"projects":[],"selected":null}"#).unwrap();
    fs::remove_file(&file).unwrap();
    symlink(&other, &file).unwrap();
    assert!(Library::load(file).is_err());
    assert!(Library::load(other).is_ok());
}

#[test]
fn picker_cannot_register_a_redirected_root() {
    let temp = tempdir().unwrap();
    let root = checkout(temp.path(), "project");
    let alias = root.with_file_name("alias");
    symlink(&root, &alias).unwrap();
    let mut library = Library::load(temp.path().join("library.json")).unwrap();
    assert!(library.add(&alias).is_err());
    assert_eq!(library.selected(), None);
}

#[test]
fn refresh_reconnects_the_same_returning_directory() {
    let temp = tempdir().unwrap();
    let root = checkout(temp.path(), "project");
    let away = root.with_file_name("away");
    let file = temp.path().join("library.json");
    let id = Library::load(file.clone()).unwrap().add(&root).unwrap();
    fs::rename(&root, &away).unwrap();
    let mut library = Library::load(file).unwrap();
    assert!(library.active(&id).is_err());
    fs::rename(away, root).unwrap();
    assert_eq!(library.state()["projects"][0]["available"], true);
    assert!(library.active(&id).is_ok());
}

#[test]
fn legacy_library_keeps_selected_project_and_adds_a_main_workspace() {
    let temp = tempdir().unwrap();
    let root = checkout(temp.path(), "existing");
    let file = temp.path().join("library.json");
    let id = "1234567890abcdef1234567890abcdef";
    let legacy = serde_json::json!({
        "projects":[{"id":id,"path":root,"identity":Repo::open(&root).unwrap().identity()}],
        "selected":id
    });
    fs::write(&file, legacy.to_string()).unwrap();
    let mut library = Library::load(file.clone()).unwrap();
    let state = library.state();
    assert_eq!(state["selected"], id);
    assert_eq!(state["projects"][0]["available"], true);
    assert_eq!(
        state["settings"],
        serde_json::json!({"theme":"dark","fontSize":13,"wrap":false})
    );
    let project = &state["projects"][0];
    let main = project["activeWorkspace"].as_str().unwrap();
    assert_eq!(
        project["workspaces"],
        serde_json::json!([{"id":main,"name":"Main","folder":"","file":""}])
    );
    library.add(&root).unwrap();
    drop(library);
    assert_eq!(Library::load(file).unwrap().state(), state);
}

fn workspace(library: &mut Library) -> String {
    library.state()["projects"][0]["activeWorkspace"]
        .as_str()
        .unwrap()
        .to_owned()
}

#[test]
fn named_workspaces_keep_separate_locations_and_do_not_store_file_contents() {
    let temp = tempdir().unwrap();
    let root = checkout(temp.path(), "repo");
    let file = temp.path().join("library.json");
    let mut library = Library::load(file.clone()).unwrap();
    let id = library.add(&root).unwrap();
    let main = workspace(&mut library);
    library
        .navigate(&id, &main, "src", "src/notes 🦀.md")
        .unwrap();
    library.create_workspace(&id, "Second").unwrap();
    let second = workspace(&mut library);
    assert_ne!(main, second);
    library.rename_workspace(&id, &second, "Review").unwrap();
    library.navigate(&id, &second, "src", "").unwrap();
    let before = library.state();
    assert!(library.navigate(&id, &main, "", "").is_err());
    assert_eq!(library.state(), before);
    drop(library);
    assert!(!fs::read_to_string(&file).unwrap().contains("local changes"));
    let mut library = Library::load(file.clone()).unwrap();
    assert_eq!(library.state(), before);
    let workspaces = &before["projects"][0]["workspaces"];
    for (workspace_id, name, location) in
        [(&main, "Main", "src/notes 🦀.md"), (&second, "Review", "")]
    {
        assert!(workspaces.as_array().unwrap().contains(
            &serde_json::json!({"id":workspace_id,"name":name,"folder":"src","file":location})
        ));
    }
    library.select_workspace(&id, &main).unwrap();
    assert_eq!(workspace(&mut Library::load(file.clone()).unwrap()), main);
    library.remove_workspace(&id, &main).unwrap();
    assert_eq!(workspace(&mut library), second);
    assert!(library.remove_workspace(&id, &second).is_err());
    assert!(library.select_workspace(&id, &main).is_err());
    drop(library);
    let mut library = Library::load(file).unwrap();
    assert_eq!(
        library.state()["projects"][0]["workspaces"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        fs::read_to_string(root.join("src/notes 🦀.md")).unwrap(),
        "local changes\n"
    );
}

#[test]
fn workspace_writes_reject_invalid_names_and_foreign_or_stale_targets() {
    let temp = tempdir().unwrap();
    let file = temp.path().join("library.json");
    let mut library = Library::load(file.clone()).unwrap();
    let a = library.add(&checkout(temp.path(), "first")).unwrap();
    let old = workspace(&mut library);
    let b = library.add(&checkout(temp.path(), "second")).unwrap();
    let active = workspace(&mut library);
    let before = fs::read(&file).unwrap();
    for name in ["  ", "main", "a\nb", &"x".repeat(65)] {
        assert!(library.create_workspace(&b, name).is_err());
    }
    assert!(library.create_workspace(&a, "stale").is_err());
    assert!(library.rename_workspace(&b, &old, "stale").is_err());
    assert!(library.select_workspace(&b, &old).is_err());
    assert!(library.navigate(&a, &old, "src", "").is_err());
    for (folder, path) in [
        ("src", "../first"),
        ("src", "notes 🦀.md"),
        ("", "src/notes 🦀.md"),
        ("..", ""),
        (".git", ".git/HEAD"),
        ("src", "src/absent"),
    ] {
        assert!(
            library.navigate(&b, &active, folder, path).is_err(),
            "{folder} {path}"
        );
    }
    assert_eq!(fs::read(file).unwrap(), before);
}

#[test]
fn settings_are_global_bounded_and_independent_of_project_registration() {
    use crate::library::Settings;
    let temp = tempdir().unwrap();
    let file = temp.path().join("library.json");
    let mut library = Library::load(file.clone()).unwrap();
    for (theme, size) in [("light", 11), ("system", 22)] {
        let value = serde_json::json!({"theme":theme,"fontSize":size,"wrap":true});
        library
            .settings(serde_json::from_value(value.clone()).unwrap())
            .unwrap();
        let id = library.add(&checkout(temp.path(), theme)).unwrap();
        library.forget(&id).unwrap();
        library = Library::load(file.clone()).unwrap();
        assert_eq!(library.state()["settings"], value);
    }
    for (theme, size) in [("light", 10), ("dark", 23), ("unknown", 15)] {
        let value = serde_json::json!({"theme":theme,"fontSize":size,"wrap":true});
        assert!(serde_json::from_value::<Settings>(value).is_err());
    }
}

#[test]
fn failed_workspace_or_settings_save_leaves_visible_state_unchanged() {
    let temp = tempdir().unwrap();
    let file = temp.path().join("library.json");
    let mut library = Library::load(file.clone()).unwrap();
    let id = library.add(&checkout(temp.path(), "repo")).unwrap();
    let active = workspace(&mut library);
    let original = library.state();
    fs::rename(&file, temp.path().join("saved.json")).unwrap();
    fs::create_dir(&file).unwrap();
    assert!(library.create_workspace(&id, "Draft").is_err());
    assert!(library.navigate(&id, &active, "src", "").is_err());
    let settings =
        serde_json::from_value(serde_json::json!({"theme":"system","fontSize":17,"wrap":true}))
            .unwrap();
    assert!(library.settings(settings).is_err());
    assert_eq!(library.state(), original);
}

#[test]
fn picking_a_replacement_requires_forgetting_the_previous_workspaces() {
    let temp = tempdir().unwrap();
    let root = checkout(temp.path(), "project");
    let file = temp.path().join("library.json");
    let mut library = Library::load(file.clone()).unwrap();
    let id = library.add(&root).unwrap();
    library.create_workspace(&id, "Review").unwrap();
    let review = workspace(&mut library);
    let before = fs::read(&file).unwrap();
    fs::rename(&root, temp.path().join("previous")).unwrap();
    let replacement = checkout(temp.path(), "project");
    assert!(library.add(&replacement).is_err());
    assert_eq!(fs::read(&file).unwrap(), before);
    assert_eq!(workspace(&mut library), review);
    library.forget(&id).unwrap();
    assert_ne!(library.add(&replacement).unwrap(), id);
}

mod editing {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    const NOTES: &str = "src/notes 🦀.md";
    const ORIGINAL: &str = "local changes\n";

    #[test]
    fn repeated_saves_preserve_mode_and_exact_bytes_without_leftovers() {
        let temp = tempdir().unwrap();
        let root = checkout(temp.path(), "work");
        let file = root.join(NOTES);
        fs::set_permissions(&file, fs::Permissions::from_mode(0o751)).unwrap();
        let repo = Repo::open(&root).unwrap();
        let mut edit = repo.begin_edit(NOTES, ORIGINAL).unwrap();
        for contents in ["", "🦀\r\nsecond line", "last\n"] {
            edit.save(&repo, contents).unwrap();
            assert_eq!(fs::read(&file).unwrap(), contents.as_bytes());
            assert_eq!(
                fs::metadata(&file).unwrap().permissions().mode() & 0o777,
                0o751
            );
            assert_eq!(fs::read_dir(root.join("src")).unwrap().count(), 1);
        }
        assert!(!root.join(".git/index").exists());
    }

    #[test]
    fn validates_bytes_before_writing_and_allows_correction() {
        let temp = tempdir().unwrap();
        let root = checkout(temp.path(), "work");
        let repo = Repo::open(&root).unwrap();
        let mut edit = repo.begin_edit(NOTES, ORIGINAL).unwrap();
        let limit = "🦀".repeat(1024 * 1024 / 4);
        for invalid in ["hi\0there", &format!("{limit}x")] {
            assert!(edit.save(&repo, invalid).is_err());
            assert_eq!(repo.read(NOTES).unwrap(), ORIGINAL);
        }
        edit.save(&repo, &limit).unwrap();
        assert_eq!(repo.read(NOTES).unwrap(), limit);
    }

    #[test]
    fn refuses_stale_previews_and_same_length_changes_after_a_save() {
        let temp = tempdir().unwrap();
        let root = checkout(temp.path(), "work");
        let repo = Repo::open(&root).unwrap();
        assert!(repo.begin_edit(NOTES, "stale").is_err());
        let mut edit = repo.begin_edit(NOTES, ORIGINAL).unwrap();
        edit.save(&repo, "mine").unwrap();
        fs::write(root.join(NOTES), "peer").unwrap();
        assert!(edit.save(&repo, "overwrite").is_err());
        assert_eq!(repo.read(NOTES).unwrap(), "peer");
        assert_eq!(fs::read_dir(root.join("src")).unwrap().count(), 1);
    }

    #[test]
    fn refuses_replaced_files_or_directories_even_with_identical_contents() {
        for replace_parent in [false, true] {
            let temp = tempdir().unwrap();
            let root = checkout(temp.path(), "work");
            let repo = Repo::open(&root).unwrap();
            let mut edit = repo.begin_edit(NOTES, ORIGINAL).unwrap();
            let file = root.join(NOTES);
            if replace_parent {
                fs::rename(root.join("src"), root.join("old")).unwrap();
                fs::create_dir(root.join("src")).unwrap();
                // Keep the file inode intact so only the directory identity changes.
                fs::rename(root.join("old/notes 🦀.md"), &file).unwrap();
            } else {
                fs::rename(&file, root.join("old")).unwrap();
                fs::write(&file, ORIGINAL).unwrap();
            }
            assert!(edit.save(&repo, "overwrite").is_err());
            assert_eq!(repo.read(NOTES).unwrap(), ORIGINAL);
        }
    }

    #[test]
    fn rejects_sensitive_missing_and_out_of_scope_targets() {
        let temp = tempdir().unwrap();
        let root = checkout(temp.path(), "work");
        let repo = Repo::open(&root).unwrap();
        fs::write(root.join(".env"), ORIGINAL).unwrap();
        fs::write(temp.path().join("outside"), ORIGINAL).unwrap();
        for path in [".env", "../outside", "src/../.env"] {
            assert!(repo.begin_edit(path, ORIGINAL).is_err(), "{path}");
        }
        assert!(repo
            .begin_edit(".git/HEAD", "ref: refs/heads/topic/test\n")
            .is_err());
        assert!(repo.begin_edit("missing", "").is_err());
        assert!(!root.join("missing").exists());
    }

    #[test]
    fn rechecks_links_and_write_permissions_on_save() {
        for case in ["symlink", "hardlink", "read-only"] {
            let temp = tempdir().unwrap();
            let root = checkout(temp.path(), "work");
            let file = root.join(NOTES);
            let other = temp.path().join("other");
            let repo = Repo::open(&root).unwrap();
            let mut edit = repo.begin_edit(NOTES, ORIGINAL).unwrap();
            match case {
                "symlink" => {
                    fs::rename(&file, &other).unwrap();
                    symlink(&other, &file).unwrap();
                }
                "hardlink" => fs::hard_link(&file, &other).unwrap(),
                _ => fs::set_permissions(&file, fs::Permissions::from_mode(0o444)).unwrap(),
            }
            assert!(repo.begin_edit(NOTES, ORIGINAL).is_err(), "{case}");
            assert!(edit.save(&repo, "overwrite").is_err(), "{case}");
            assert_eq!(fs::read_to_string(&file).unwrap(), ORIGINAL);
        }
    }
}

mod creation {
    use super::*;

    #[test]
    fn creates_immediate_children_and_can_edit_the_empty_file() {
        let temp = tempdir().unwrap();
        let root = checkout(temp.path(), "example");
        let repo = Repo::open(&root).unwrap();
        repo.create_entry("", "New folder", true).unwrap();
        assert!(repo.list("New folder").unwrap().is_empty());
        repo.create_entry("New folder", "notes 🦀.md", false)
            .unwrap();
        let path = "New folder/notes 🦀.md";
        assert_eq!(repo.read(path).unwrap(), "");
        let mut edit = repo.begin_edit(path, "").unwrap();
        edit.save(&repo, "draft\n").unwrap();
        assert_eq!(fs::read_to_string(root.join(path)).unwrap(), "draft\n");
    }

    #[test]
    fn never_replaces_existing_files_directories_or_links() {
        let temp = tempdir().unwrap();
        let root = checkout(temp.path(), "example");
        let repo = Repo::open(&root).unwrap();
        let outside = temp.path().join("outside");
        symlink(&outside, root.join("dangling")).unwrap();
        for directory in [true, false] {
            for (folder, name) in [("", "src"), ("src", "notes 🦀.md"), ("", "dangling")] {
                assert!(repo.create_entry(folder, name, directory).is_err());
            }
        }
        assert!(!outside.exists());
        assert_eq!(fs::read_link(root.join("dangling")).unwrap(), outside);
        assert_eq!(repo.read("src/notes 🦀.md").unwrap(), "local changes\n");
    }

    #[test]
    fn rejects_traversal_and_hidden_or_invalid_names_before_creating_anything() {
        let temp = tempdir().unwrap();
        let root = checkout(temp.path(), "example");
        let repo = Repo::open(&root).unwrap();
        for directory in [true, false] {
            for name in [
                "",
                ".",
                "..",
                "   ",
                "src/other",
                "../outside",
                "a\\b",
                "a\nb",
                "hi\0there",
                ".env",
                ".GiT",
                "AUTH.json",
                "signing.PEM",
            ] {
                assert!(repo.create_entry("", name, directory).is_err(), "{name:?}");
            }
            for folder in [".git", "..", "src/..", "/src", "missing"] {
                assert!(repo.create_entry(folder, "other", directory).is_err());
            }
        }
        assert_eq!(fs::read_dir(&root).unwrap().count(), 2);
        assert!(!root.join("src/other").exists());
        assert!(!root.join(".git/other").exists());
        assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 1);
    }

    #[test]
    fn rejects_redirected_parent_and_moved_repository() {
        let temp = tempdir().unwrap();
        let root = checkout(temp.path(), "example");
        let repo = Repo::open(&root).unwrap();
        repo.list("src").unwrap();
        let moved = temp.path().join("moved");
        fs::rename(root.join("src"), &moved).unwrap();
        symlink(&moved, root.join("src")).unwrap();
        assert!(repo.create_entry("src", "test", false).is_err());
        assert!(!moved.join("test").exists());
        let old = temp.path().join("old");
        fs::rename(&root, &old).unwrap();
        checkout(temp.path(), "example");
        assert!(repo.create_entry("", "test", true).is_err());
        assert!(!old.join("test").exists());
        assert!(!root.join("test").exists());
    }

    #[test]
    fn counts_hidden_entries_toward_the_folder_limit() {
        let temp = tempdir().unwrap();
        let root = checkout(temp.path(), "example");
        let repo = Repo::open(&root).unwrap();
        let folder = root.join("many");
        fs::create_dir(&folder).unwrap();
        for n in 0..4095 {
            fs::File::create(folder.join(format!(".hidden-{n}"))).unwrap();
        }
        repo.create_entry("many", "last", false).unwrap();
        assert!(repo.create_entry("many", "extra", true).is_err());
        assert!(!folder.join("extra").exists());
        assert_eq!(repo.list("many").unwrap().len(), 1);
    }

    #[test]
    fn does_not_create_an_unbrowsable_folder_beyond_the_depth_limit() {
        let temp = tempdir().unwrap();
        let root = checkout(temp.path(), "example");
        let repo = Repo::open(&root).unwrap();
        let deepest = vec!["a"; crate::repo::MAX_DEPTH].join("/");
        fs::create_dir_all(root.join(&deepest)).unwrap();
        assert!(repo.list(&deepest).unwrap().is_empty());
        assert!(repo.create_entry(&deepest, "extra", true).is_err());
        assert!(!root.join(deepest).join("extra").exists());
    }
}
