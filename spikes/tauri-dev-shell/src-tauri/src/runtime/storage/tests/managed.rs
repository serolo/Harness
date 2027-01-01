// Stop the worker at the Git/SQLite boundary without unwinding through dispatch.
use super::*;
use crate::runtime::{
    reads::Error,
    storage::{Storage, Store},
    workspace::managed::{Kind, Plan},
};
use serde_json::json;

const SEED: &str = "feature/tauri-dev-shell";

fn seed_plan(kind: Kind) -> Plan {
    Plan {
        id: "dev-workspace".into(),
        relative: "development".into(),
        branch: SEED.into(),
        base: "main".into(),
        kind,
    }
}

fn create_plan() -> Plan {
    Plan {
        id: uuid::Uuid::now_v7().to_string(),
        relative: "alpha".into(),
        branch: "alpha".into(),
        base: "main".into(),
        kind: Kind::Create {
            create_branch: true,
        },
    }
}

fn intent(owner: &Storage) -> PathBuf {
    owner.profile.services().join("managed.intent")
}

fn interrupt(owner: &Storage, store: Store, plan: &Plan) {
    owner.profile.apply_managed(&store.db, plan).unwrap();
    assert!(!fs::read(intent(owner)).unwrap().is_empty());
    drop(store);
}

fn assert_settled(owner: &Storage, store: &Store, deleted: bool) {
    store.ping().unwrap();
    assert!(fs::read(intent(owner)).unwrap().is_empty());
    let git = owner.profile.repository().join(".git");
    assert_eq!(
        fs::read(git.join("HEAD")).unwrap(),
        b"ref: refs/heads/main\n"
    );
    assert_eq!(
        fs::read(git.join("refs/heads").join(SEED)).unwrap(),
        fs::read(git.join("refs/heads/main")).unwrap()
    );
    assert_eq!(
        scalar::<i64>(&store.db, "SELECT COUNT(*) FROM workspaces"),
        1
    );
    let (status, path, archived): (String, Option<String>, Option<i64>) = store
        .db
        .query_row(
            "SELECT status,worktree_path,archived_at FROM workspaces WHERE id='dev-workspace'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    let tree = owner.profile.checkout();
    let registration = git.join("worktrees/development");
    if deleted {
        assert_eq!(status, "archived");
        assert!(path.is_none() && archived.is_some_and(|time| time > 0));
        assert!(!tree.try_exists().unwrap());
        assert!(!registration.try_exists().unwrap());
    } else {
        assert_eq!(status, "idle");
        assert_eq!(path.as_deref(), tree.to_str());
        assert_eq!(archived, None);
        assert_eq!(
            fs::read(tree.join("README.md")).unwrap(),
            fs::read(owner.profile.repository().join("README.md")).unwrap()
        );
        assert_eq!(
            fs::read_to_string(registration.join("HEAD")).unwrap(),
            format!("ref: refs/heads/{SEED}\n")
        );
    }
}

fn delete(store: &mut Store) -> crate::runtime::reads::Result<crate::runtime::reads::Reply> {
    let id = json!({"id":"dev-workspace"});
    let preview = store
        .dispatch("workspace:archivePreview", &id, &|| Ok(()), &|| true)
        .unwrap();
    assert_eq!(preview.value["willDeleteWorktree"], true);
    store.dispatch("workspace:archive", &id, &|| Ok(()), &|| true)
}

#[test]
fn uncommitted_create_removes_only_new_checkout_registration_and_branch() {
    let owner = Storage::create().unwrap();
    let store = owner.bootstrap(1).unwrap();
    interrupt(&owner, store, &create_plan());
    let git = owner.profile.repository().join(".git");
    let additions = [
        owner.profile.checkout().with_file_name("alpha"),
        git.join("worktrees/alpha"),
        git.join("refs/heads/alpha"),
    ];
    assert!(additions.iter().all(|p| p.try_exists().unwrap()));
    let reopened = owner.bootstrap(2).unwrap();
    assert_settled(&owner, &reopened, false);
    assert!(additions.iter().all(|p| !p.try_exists().unwrap()));
}

#[test]
fn interrupted_delete_finishes_archive_and_allows_restore() {
    let owner = Storage::create().unwrap();
    let store = owner.bootstrap(1).unwrap();
    interrupt(&owner, store, &seed_plan(Kind::Delete));
    assert!(!owner.profile.checkout().try_exists().unwrap());
    let mut reopened = owner.bootstrap(2).unwrap();
    assert_settled(&owner, &reopened, true);
    reopened
        .dispatch(
            "workspace:restore",
            &json!({"id":"dev-workspace"}),
            &|| Ok(()),
            &|| true,
        )
        .unwrap();
    assert_settled(&owner, &reopened, false);
}

#[test]
fn uncommitted_restore_removes_checkout_but_preserves_archived_branch() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    delete(&mut store).unwrap();
    assert_settled(&owner, &store, true);
    interrupt(&owner, store, &seed_plan(Kind::Restore));
    assert!(owner.profile.checkout().join(".git").is_file());
    let reopened = owner.bootstrap(2).unwrap();
    assert_settled(&owner, &reopened, true);
}

#[test]
fn altered_intent_blocks_recovery_without_removing_git_evidence() {
    let owner = Storage::create().unwrap();
    let store = owner.bootstrap(1).unwrap();
    interrupt(&owner, store, &create_plan());
    let root = owner.profile.repository().parent().unwrap().to_owned();
    let journal = intent(&owner);
    let checkout = owner.profile.checkout().with_file_name("alpha");
    let damaged = b"create ../development";
    fs::write(&journal, damaged).unwrap();
    assert!(owner.bootstrap(2).is_err());
    drop(owner);
    assert_eq!(fs::read(journal).unwrap(), damaged);
    assert!(checkout.join(".git").is_file());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn failed_archive_write_compensates_delete_before_a_fresh_retry() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    store
        .db
        .execute_batch(
            "CREATE TEMP TRIGGER reject_archive BEFORE UPDATE OF status ON workspaces
        WHEN NEW.status='archived' BEGIN SELECT RAISE(ABORT,'archive failed'); END;",
        )
        .unwrap();
    assert_eq!(delete(&mut store), Err(Error::Conflict));
    assert_settled(&owner, &store, false);
    store
        .db
        .execute_batch("DROP TRIGGER reject_archive")
        .unwrap();
    delete(&mut store).unwrap();
    assert_settled(&owner, &store, true);
}

#[test]
fn projected_path_cannot_hide_a_redirected_registration() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    store
        .db
        .execute_batch(
            "CREATE TRIGGER redirect AFTER INSERT ON workspaces BEGIN
        UPDATE workspaces SET worktree_path='foreign' WHERE id=NEW.id; END;",
        )
        .unwrap();
    let request = json!({"projectId":"dev-project","name":"alpha","worktreeName":"alpha",
        "branch":"alpha","baseBranch":"main","sourceKind":"branch","location":"worktree"});
    assert_eq!(
        store.dispatch("workspace:create", &request, &|| Ok(()), &|| true),
        Err(Error::Conflict)
    );
    assert_settled(&owner, &store, false);
    assert!(!owner
        .profile
        .repository()
        .join(".git/refs/heads/alpha")
        .exists());
}

#[test]
fn cancelled_create_compensates_a_nested_ref_before_retry() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let request = json!({"projectId":"dev-project","name":"feature","worktreeName":"feature",
        "branch":"feature/alpha","baseBranch":"main","sourceKind":"branch","location":"worktree","harness":"codex"});
    let reference = owner
        .profile
        .repository()
        .join(".git/refs/heads/feature/alpha");
    let cancel = || {
        assert!(reference.exists());
        Err(Error::Conflict)
    };
    assert_eq!(
        store.dispatch("workspace:create", &request, &cancel, &|| true),
        Err(Error::Conflict)
    );
    assert_settled(&owner, &store, false);
    assert!(!reference.exists());
    let reply = store
        .dispatch("workspace:create", &request, &|| Ok(()), &|| true)
        .unwrap();
    assert_eq!(reply.value["branch"], "feature/alpha");
    assert_eq!(reply.events.len(), 1);
}

#[test]
fn committed_create_is_adopted_once_and_a_redirected_row_denies_restart() {
    let owner = Storage::create().unwrap();
    let store = owner.bootstrap(1).unwrap();
    let p = create_plan();
    owner.profile.apply_managed(&store.db, &p).unwrap();
    let path = owner.profile.checkout().parent().unwrap().join(&p.relative);
    store.db.execute("INSERT INTO workspaces(id,project_id,name,branch,base_branch,worktree_path,status,source_kind,source_ref,harness,created_at,location,is_unread,is_pinned)
        VALUES (?1,'dev-project','alpha','alpha','main',?2,'idle','branch','main','codex',300,'worktree',0,0)", rusqlite::params![p.id,path.to_str()]).unwrap();
    drop(store);
    let store = owner.bootstrap(2).unwrap();
    assert_eq!(owner.profile.relative(&p.id), Some(p.relative));
    assert!(fs::read(intent(&owner)).unwrap().is_empty());
    assert_eq!(
        scalar::<i64>(&store.db, "SELECT count(*) FROM workspaces"),
        2
    );
    store
        .db
        .execute(
            "UPDATE workspaces SET worktree_path='foreign' WHERE id=?",
            [p.id],
        )
        .unwrap();
    drop(store);
    assert!(owner.bootstrap(3).is_err());
    assert!(path.join("README.md").exists());
}
