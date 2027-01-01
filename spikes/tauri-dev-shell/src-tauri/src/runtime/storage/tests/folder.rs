// The primary repository is owned by the launcher. Project registrations
// can change SQLite metadata but can never authorize a Git transition.
use super::*;
use crate::runtime::{
    reads::Error,
    storage::{Storage, Store},
    workspace::managed::{Kind, Plan},
};
use serde_json::json;

fn request() -> Value {
    json!({"projectId":"dev-project","location":"project","sourceKind":"branch"})
}

fn create(store: &mut Store) -> Value {
    let reply = store
        .dispatch("workspace:create", &request(), &|| Ok(()), &|| true)
        .unwrap();
    assert_eq!(reply.value["location"], "project");
    json!({"id":reply.value["id"]})
}

fn archive(store: &mut Store, id: &Value) {
    for route in ["workspace:archivePreview", "workspace:archive"] {
        store.dispatch(route, id, &|| Ok(()), &|| true).unwrap();
    }
}

fn unchanged(owner: &Storage) {
    owner.profile.verify().unwrap();
    assert!(!owner.profile.changed().unwrap());
    for file in ["managed.intent", "rename.intent"] {
        assert!(fs::read(owner.profile.services().join(file))
            .unwrap()
            .is_empty());
    }
}

#[test]
fn project_registration_keeps_primary_out_of_managed_registry_across_restart() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    archive(&mut store, &id);
    let next = create(&mut store);
    assert_ne!(next, id);
    archive(&mut store, &next);
    unchanged(&owner);
    drop(store);

    let mut reopened = owner.bootstrap(2).unwrap();
    let count: i64 = reopened
        .db
        .query_row(
            "SELECT COUNT(*) FROM workspaces WHERE location='project'
         AND worktree_path=?1 AND status='archived' AND archived_at IS NOT NULL",
            [owner.profile.repository().to_str().unwrap()],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 2);
    for selector in [&id, &next] {
        assert!(owner
            .profile
            .relative(selector["id"].as_str().unwrap())
            .is_none());
    }
    reopened
        .dispatch("workspace:restore", &id, &|| Ok(()), &|| true)
        .unwrap();
    reopened.ping().unwrap();
    unchanged(&owner);
}

#[test]
fn revocation_and_redirected_insert_roll_back_the_project_row() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    assert_eq!(
        store.dispatch(
            "workspace:create",
            &request(),
            &|| Err(Error::Cancelled),
            &|| true
        ),
        Err(Error::Cancelled)
    );
    store
        .db
        .execute_batch(
            "CREATE TEMP TRIGGER redirect AFTER INSERT ON workspaces
         WHEN NEW.location='project' BEGIN
         UPDATE workspaces SET worktree_path='foreign' WHERE id=NEW.id; END;",
        )
        .unwrap();
    assert_eq!(
        store.dispatch("workspace:create", &request(), &|| Ok(()), &|| true),
        Err(Error::Conflict)
    );
    assert_eq!(
        scalar::<i64>(&store.db, "SELECT count(*) FROM workspaces"),
        1
    );
    store.ping().unwrap();
    unchanged(&owner);
}

#[test]
fn forged_archived_project_path_blocks_recovery_before_managed_compensation() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    archive(&mut store, &id);
    let plan = Plan {
        id: uuid::Uuid::now_v7().to_string(),
        relative: "alpha".into(),
        branch: "alpha".into(),
        base: "main".into(),
        kind: Kind::Create {
            create_branch: true,
        },
    };
    owner.profile.apply_managed(&store.db, &plan).unwrap();
    let root = owner.profile.repository().parent().unwrap().to_owned();
    let intent = owner.profile.services().join("managed.intent");
    let bytes = fs::read(&intent).unwrap();
    assert!(!bytes.is_empty());
    // A path unrelated to the provisional checkout avoids accidentally
    // passing because managed recovery caught an ordinary path collision.
    assert_eq!(
        store
            .db
            .execute(
                "UPDATE workspaces SET worktree_path='foreign'
         WHERE location='project' AND status='archived'",
                []
            )
            .unwrap(),
        1
    );
    drop(store);
    let denied = owner.bootstrap(2).is_err();
    drop(owner);
    let untouched = fs::read(intent).is_ok_and(|b| b == bytes)
        && root.join("managed-worktrees/alpha/.git").is_file()
        && root.join("repository/.git/refs/heads/alpha").is_file();
    if root.exists() {
        fs::remove_dir_all(root).unwrap();
    }
    assert!(denied && untouched);
}

#[test]
fn substituted_primary_head_with_identical_bytes_denies_replacement_worker() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    create(&mut store);
    let repo = owner.profile.repository().to_owned();
    let head = repo.join(".git/HEAD");
    let replacement = repo.join(".git/replacement");
    fs::copy(&head, &replacement).unwrap();
    fs::rename(&replacement, &head).unwrap();
    assert!(store.ping().is_err());
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    drop(owner);
    assert_eq!(fs::read(head).unwrap(), b"ref: refs/heads/main\n");
    fs::remove_dir_all(repo.parent().unwrap()).unwrap();
}

#[test]
fn preview_cannot_archive_a_different_valid_row_version() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    store
        .dispatch("workspace:archivePreview", &id, &|| Ok(()), &|| true)
        .unwrap();
    assert_eq!(
        store
            .db
            .execute(
                "UPDATE workspaces SET name='replacement' WHERE location='project'",
                []
            )
            .unwrap(),
        1
    );
    assert_eq!(
        store.dispatch("workspace:archive", &id, &|| Ok(()), &|| true),
        Err(Error::Conflict)
    );
    assert_eq!(
        scalar::<String>(
            &store.db,
            "SELECT status FROM workspaces WHERE location='project'"
        ),
        "idle"
    );
    unchanged(&owner);
}

#[test]
fn valid_project_registration_survives_interrupted_managed_removal() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    let id = create(&mut store);
    let plan = Plan {
        id: "dev-workspace".into(),
        relative: "development".into(),
        branch: "feature/tauri-dev-shell".into(),
        base: "main".into(),
        kind: Kind::Delete,
    };
    owner.profile.apply_managed(&store.db, &plan).unwrap();
    drop(store);
    let mut reopened = owner.bootstrap(2).unwrap();
    assert_eq!(
        scalar::<String>(
            &reopened.db,
            "SELECT status FROM workspaces WHERE id='dev-workspace'"
        ),
        "archived"
    );
    assert!(!owner.profile.checkout().exists());
    assert!(owner.profile.repository().join("README.md").is_file());
    archive(&mut reopened, &id);
    reopened.ping().unwrap();
}

#[test]
fn linked_edit_cannot_redirect_primary_registration() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    create(&mut store);
    store
        .db
        .execute_batch(
            "CREATE TEMP TRIGGER redirect AFTER UPDATE OF name ON workspaces
        BEGIN UPDATE workspaces SET worktree_path='foreign' WHERE location='project'; END;",
        )
        .unwrap();
    let edit = json!({"id":"dev-workspace","name":"Other"});
    assert_eq!(
        store.dispatch("workspace:update", &edit, &|| Ok(()), &|| true),
        Err(Error::Conflict)
    );
    store.ping().unwrap();
    unchanged(&owner);
}

#[test]
fn worker_loss_at_project_commit_accepts_only_the_observed_outcome() {
    for committed in [false, true] {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        let selector = create(&mut store);
        let id = selector["id"].as_str().unwrap();
        let tx = store.db.transaction().unwrap();
        tx.execute(
            "UPDATE workspaces SET status='archived',archived_at=456 WHERE id=?",
            [id],
        )
        .unwrap();
        owner
            .profile
            .folders
            .lock()
            .unwrap()
            .prepare(&tx, &owner.profile, id)
            .unwrap();
        if committed {
            tx.commit().unwrap()
        } else {
            drop(tx)
        }
        drop(store);
        let mut reopened = owner.bootstrap(2).unwrap();
        let result = reopened
            .dispatch("workspace:get", &selector, &|| Ok(()), &|| true)
            .unwrap();
        assert!(result.events.is_empty());
        assert_eq!(
            result.value["status"],
            if committed { "archived" } else { "idle" }
        );
        unchanged(&owner);
    }
}

#[test]
fn archive_repair_rejects_trigger_redirect_before_clearing_intent() {
    let owner = Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    create(&mut store);
    store.db.execute_batch("CREATE TRIGGER redirect AFTER UPDATE OF status ON workspaces
        WHEN NEW.location='worktree' BEGIN UPDATE workspaces SET worktree_path='foreign' WHERE location='project'; END;").unwrap();
    let plan = Plan {
        id: "dev-workspace".into(),
        relative: "development".into(),
        branch: "feature/tauri-dev-shell".into(),
        base: "main".into(),
        kind: Kind::Delete,
    };
    owner.profile.apply_managed(&store.db, &plan).unwrap();
    drop(store);
    assert!(owner.bootstrap(2).is_err());
    let db = super::read_only(owner.profile.database()).unwrap();
    assert_eq!(
        scalar::<String>(
            &db,
            "SELECT worktree_path FROM workspaces WHERE location='project'"
        ),
        owner.profile.repository().to_str().unwrap()
    );
    drop(db);
    assert!(
        owner
            .profile
            .services()
            .join("managed.intent")
            .metadata()
            .unwrap()
            .len()
            > 0
    );
    let root = owner.profile.repository().parent().unwrap().to_owned();
    drop(owner);
    fs::remove_dir_all(root).unwrap();
}
