mod folder;
mod managed;
mod primary;

use super::{open, read_only, seed};
use rusqlite::Connection;
use serde_json::Value;
use std::{
    fs,
    io::Write,
    os::unix::fs::{symlink, OpenOptionsExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

fn fixture() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().canonicalize().unwrap().join("app.db");
    fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(&path)
        .unwrap();
    (dir, path)
}

fn development(db: &mut Connection) -> rusqlite::Result<()> {
    seed(
        db,
        Path::new("/synthetic/repository"),
        Path::new("/synthetic/development"),
    )
}

fn scalar<T: rusqlite::types::FromSql>(db: &Connection, sql: &str) -> T {
    db.query_row(sql, [], |row| row.get(0)).unwrap()
}

fn current(db: &Connection) {
    assert_eq!(scalar::<i64>(db, "PRAGMA user_version"), 28);
    assert_eq!(scalar::<String>(db, "PRAGMA integrity_check"), "ok");
    assert_eq!(
        scalar::<i64>(db, "SELECT count(*) FROM pragma_foreign_key_check"),
        0
    );
}

fn node(mode: &str, bytes: &[u8]) -> Vec<u8> {
    let mut child = Command::new("node")
        .current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.."))
        .args(["--import", "tsx", "scripts/runtime-parity/storage.ts", mode])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(bytes).unwrap();
    let result = child.wait_with_output().unwrap();
    assert!(result.status.success(), "Node oracle failed in {mode}");
    result.stdout
}

fn compare(reference: &[u8], candidate: &[u8]) {
    let snapshot = |input: &[u8]| serde_json::from_slice::<Value>(&node("check", input)).unwrap();
    let expected = snapshot(reference);
    let actual = snapshot(candidate);
    let a = expected["schema"].as_array().unwrap();
    let b = actual["schema"].as_array().unwrap();
    assert_eq!(a.len(), b.len());
    for (left, right) in a.iter().zip(b) {
        assert_eq!(left, right);
    }
    assert_eq!(expected["rows"], actual["rows"]);
}

#[test]
#[ignore = "requires Node 22 and npm rebuild better-sqlite3"]
fn node_cross_open() {
    let (_dir, path) = fixture();
    let reference = node("fresh", &[]);
    fs::write(&path, &reference).unwrap();
    current(&read_only(&path).unwrap());
    current(&open(&path).unwrap());
    compare(&reference, &fs::read(&path).unwrap());

    let (_dir, fresh) = fixture();
    let mut db = open(&fresh).unwrap();
    development(&mut db).unwrap();
    drop(db);
    compare(&reference, &fs::read(&fresh).unwrap());

    let legacy = node("legacy", &[]);
    let upgraded = node("upgrade", &legacy);
    fs::write(&path, &legacy).unwrap();
    assert!(read_only(&path).is_err());
    current(&open(&path).unwrap());
    compare(&upgraded, &fs::read(&path).unwrap());
}

#[test]
fn fresh_open_enforces_constraints_and_seed_transaction_is_atomic() {
    let (_dir, path) = fixture();
    let mut db = open(&path).unwrap();
    current(&db);
    assert_eq!(scalar::<String>(&db, "PRAGMA journal_mode"), "wal");
    assert!(db
        .execute("INSERT INTO project_settings VALUES ('unknown','{}',0)", [])
        .is_err());
    assert_eq!(
        scalar::<i64>(
            &db,
            "SELECT count(*) FROM sqlite_schema WHERE name='evidence_review_runs'"
        ),
        0
    );
    db.execute_batch("CREATE TRIGGER deny_seed BEFORE INSERT ON workspaces BEGIN SELECT RAISE(ABORT,'reject'); END;").unwrap();
    assert!(development(&mut db).is_err());
    assert_eq!(scalar::<i64>(&db, "SELECT count(*) FROM projects"), 0);
    db.execute_batch("DROP TRIGGER deny_seed;").unwrap();
    development(&mut db).unwrap();
    assert!(development(&mut db).is_err());
    drop(db);
    let db = open(&path).unwrap();
    assert_eq!(scalar::<i64>(&db, "SELECT count(*) FROM workspaces"), 1);
    assert_eq!(
        scalar::<String>(&db, "SELECT location FROM workspaces"),
        "worktree"
    );
    current(&db);
}

#[test]
fn probes_repair_sibling_versions_and_keep_custom_and_malformed_settings() {
    let (_dir, path) = fixture();
    let mut db = open(&path).unwrap();
    development(&mut db).unwrap();
    db.execute_batch(r#"
        CREATE TABLE evidence_review_runs(id TEXT PRIMARY KEY);
        INSERT INTO evidence_review_runs VALUES ('preview');
        ALTER TABLE workspaces DROP COLUMN location;
        DROP INDEX idx_turns_workspace_started;
        INSERT INTO project_settings VALUES ('dev-project','{"knowledge":{"search":{"max_context_tokens":12000}}}',5);
    "#).unwrap();
    drop(db);
    let db = open(&path).unwrap();
    assert_eq!(
        scalar::<String>(&db, "SELECT location FROM workspaces"),
        "worktree"
    );
    assert_eq!(
        scalar::<String>(&db, "SELECT id FROM evidence_review_runs"),
        "preview"
    );
    assert_eq!(
        scalar::<i64>(
            &db,
            "SELECT count(*) FROM sqlite_schema WHERE name='idx_turns_workspace_started'"
        ),
        1
    );
    assert_eq!(scalar::<i64>(&db,"SELECT json_extract(settings_json,'$.knowledge.search.max_context_tokens') FROM project_settings"),4000);
    current(&db);
    drop(db);
    for text in [
        "{broken",
        r#"{"knowledge":{"search":{"max_context_tokens":12001}}}"#,
    ] {
        let db = open(&path).unwrap();
        db.execute("UPDATE project_settings SET settings_json=?1", [text])
            .unwrap();
        drop(db);
        assert_eq!(
            scalar::<String>(
                &open(&path).unwrap(),
                "SELECT settings_json FROM project_settings"
            ),
            text
        );
    }
}

#[test]
fn aborted_migration_rolls_back_ddl_and_user_version_then_retries() {
    let (_dir, path) = fixture();
    // Cause the second CREATE TABLE in v1 to fail after creating projects.
    let db = Connection::open(&path).unwrap();
    db.execute_batch("CREATE TABLE workspaces(blocker TEXT);")
        .unwrap();
    drop(db);
    assert!(open(&path).is_err());
    let db = Connection::open(&path).unwrap();
    assert_eq!(scalar::<i64>(&db, "PRAGMA user_version"), 0);
    assert_eq!(
        scalar::<i64>(
            &db,
            "SELECT count(*) FROM sqlite_schema WHERE name='projects'"
        ),
        0
    );
    db.execute_batch("DROP TABLE workspaces;").unwrap();
    drop(db);
    current(&open(&path).unwrap());
}

#[test]
fn blocked_writer_cannot_advance_an_outstanding_repair() {
    let (_dir, path) = fixture();
    let db = open(&path).unwrap();
    db.execute_batch("DROP INDEX idx_turns_workspace_started; BEGIN IMMEDIATE;")
        .unwrap();
    // Exercise a real contended migration separately from the admission
    // policy, which rejects any snapshot that still has WAL side files.
    let mut contender = Connection::open(&path).unwrap();
    contender.busy_timeout(std::time::Duration::ZERO).unwrap();
    let error = super::migrations::migrate(&mut contender).unwrap_err();
    assert!(matches!(
        error.sqlite_error_code(),
        Some(rusqlite::ErrorCode::DatabaseBusy)
    ));
    drop(contender);
    assert_eq!(
        scalar::<i64>(
            &db,
            "SELECT count(*) FROM sqlite_schema WHERE name='idx_turns_workspace_started'"
        ),
        0
    );
    db.execute_batch("ROLLBACK;").unwrap();
    drop(db);
    let db = open(&path).unwrap();
    assert_eq!(
        scalar::<i64>(
            &db,
            "SELECT count(*) FROM sqlite_schema WHERE name='idx_turns_workspace_started'"
        ),
        1
    );
}

#[test]
fn future_version_refused_before_wal_or_other_writes() {
    let (dir, path) = fixture();
    let db = Connection::open(&path).unwrap();
    db.execute_batch("PRAGMA journal_mode=DELETE; PRAGMA user_version=29;")
        .unwrap();
    drop(db);
    let before = fs::read(&path).unwrap();
    assert!(open(&path).is_err());
    assert!(read_only(&path).is_err());
    assert_eq!(fs::read(&path).unwrap(), before);
    assert_eq!(dir.path().read_dir().unwrap().count(), 1);
    let wal = dir.path().join("app.db-wal");
    fs::write(&wal, b"residual").unwrap();
    assert!(open(&path).is_err());
    assert_eq!(fs::read(&path).unwrap(), before);
    assert_eq!(fs::read(wal).unwrap(), b"residual");
    assert_eq!(dir.path().read_dir().unwrap().count(), 2);
}

#[test]
fn read_only_requires_a_closed_current_copy_and_never_creates_files() {
    let (dir, path) = fixture();
    assert!(read_only(&path.with_extension("missing")).is_err());
    let db = Connection::open(&path).unwrap();
    db.execute_batch("CREATE TABLE projects(id TEXT); PRAGMA user_version=28;")
        .unwrap();
    drop(db);
    assert!(read_only(&path).is_err());
    fs::write(&path, []).unwrap();
    let db = open(&path).unwrap();
    assert!(read_only(&path).is_err());
    drop(db);
    let before = fs::read(&path).unwrap();
    let db = read_only(&path).unwrap();
    current(&db);
    assert!(db.execute("DELETE FROM projects", []).is_err());
    drop(db);
    assert_eq!(fs::read(&path).unwrap(), before);
    assert_eq!(dir.path().read_dir().unwrap().count(), 1);
    let link = path.with_extension("link");
    symlink(&path, &link).unwrap();
    assert!(read_only(&link).is_err());
    assert!(open(&link).is_err());
    fs::hard_link(&path, path.with_extension("alias")).unwrap();
    assert!(read_only(&path).is_err());
    assert!(open(&path).is_err());
}

#[test]
fn failed_boot_never_admits_traffic_or_touches_an_external_target() {
    use crate::runtime::session::{Fault, Operation, Phase, Session};
    let storage = super::Storage::create().unwrap();
    let path = storage.profile.database().to_owned();
    let saved = path.with_extension("saved");
    let (_outside, target) = fixture();
    fs::write(&target, b"outside").unwrap();
    fs::rename(&path, &saved).unwrap();
    symlink(&target, &path).unwrap();
    let mut session = Session::with_storage(storage);
    assert_eq!(session.start(), Err(Fault::Failed));
    assert_eq!(session.phase(), Phase::Failed);
    assert_eq!(
        session
            .submit(session.scope(), Operation::Ping)
            .unwrap_err(),
        Fault::Unavailable
    );
    assert_eq!(fs::read(&target).unwrap(), b"outside");
    assert_eq!(target.parent().unwrap().read_dir().unwrap().count(), 1);
    fs::remove_file(&path).unwrap();
    fs::rename(&saved, &path).unwrap();
    drop(session);
    assert!(!path.exists());
}

#[test]
fn exclusive_store_reconciles_only_on_the_next_generation() {
    let storage = super::Storage::create().unwrap();
    let path = storage.profile.database().to_owned();
    let first = storage.bootstrap(1).unwrap();
    first
        .db
        .execute_batch(
            "
        UPDATE workspaces SET status='working' WHERE id='dev-workspace';
        INSERT INTO chat_contexts(id,workspace_id,label,position,created_at)
          VALUES ('tab','dev-workspace','First',0,1);
        INSERT INTO turns(id,workspace_id,idx,status,started_at,context_id)
          VALUES ('manual','dev-workspace',0,'streaming',42,'tab');
        INSERT INTO events(id,turn_id,kind,payload_json,ts)
          VALUES ('event','manual','text','{}',53);",
        )
        .unwrap();
    assert!(storage.bootstrap(2).is_err());
    first.ping().unwrap();
    assert_eq!(
        scalar::<String>(&first.db, "SELECT status FROM turns"),
        "streaming"
    );
    drop(first);
    assert!(storage.bootstrap(1).is_err());
    assert!(storage.bootstrap(3).is_err());
    let second = storage.bootstrap(2).unwrap();
    assert_eq!(
        scalar::<String>(&second.db, "SELECT status FROM workspaces"),
        "needs_attention"
    );
    assert_eq!(
        scalar::<i64>(
            &second.db,
            "SELECT ended_at FROM turns WHERE status='interrupted' AND context_id='tab'"
        ),
        53
    );
    assert_eq!(scalar::<i64>(&second.db, "SELECT count(*) FROM turns"), 1);
    current(&second.db);
    drop(second);
    assert!(storage.bootstrap(2).is_err());
    drop(storage);
    assert!(!path.exists());
}

#[test]
fn worker_restart_keeps_the_original_store_and_quit_removes_the_session() {
    use crate::runtime::{
        session::{Fault, Operation, Session},
        Backend,
    };
    let storage = super::Storage::create().unwrap();
    let path = storage.profile.database().to_owned();
    let mut session = Session::with_storage(storage);
    session.start().unwrap();
    let initial = session.scope();
    let crash = session.submit(initial, Operation::Crash).unwrap();
    assert_eq!(session.receive(crash), Err(Fault::Failed));
    session.recover(std::time::Duration::from_secs(5)).unwrap();
    assert_eq!(session.backend().ping().unwrap(), "ok");
    assert_eq!(
        session.submit(initial, Operation::Ping).unwrap_err(),
        Fault::Stale
    );
    drop(session);
    assert!(!path.exists());
}

#[test]
fn settings_budget_matches_last_key_semantics_and_preserves_other_settings() {
    let (_dir, path) = fixture();
    let mut db = open(&path).unwrap();
    development(&mut db).unwrap();
    let unchanged =
        r#"{"knowledge":{"search":{"max_context_tokens":12000,"max_context_tokens":500}}}"#;
    db.execute(
        "INSERT INTO project_settings VALUES ('dev-project',?1,10)",
        [unchanged],
    )
    .unwrap();
    super::migrations::migrate(&mut db).unwrap();
    assert_eq!(
        scalar::<String>(&db, "SELECT settings_json FROM project_settings"),
        unchanged
    );
    let old = r#"{"z":2,"knowledge":{"search":{"max_context_tokens":500,"max_context_tokens":12000.0}},"a":1}"#;
    db.execute("UPDATE project_settings SET settings_json=?1", [old])
        .unwrap();
    super::migrations::migrate(&mut db).unwrap();
    assert_eq!(
        scalar::<String>(&db, "SELECT settings_json FROM project_settings"),
        r#"{"z":2,"knowledge":{"search":{"max_context_tokens":4000}},"a":1}"#
    );
}

#[test]
fn workspace_registration_times_and_final_authorization_gate_publication() {
    use crate::runtime::reads::Error;
    let owner = super::Storage::create().unwrap();
    let mut store = owner.bootstrap(1).unwrap();
    for table in ["projects", "workspaces"] {
        store
            .db
            .execute(&format!("UPDATE {table} SET created_at=created_at+1"), [])
            .unwrap();
        assert!(store.ping().is_err());
        store
            .db
            .execute(&format!("UPDATE {table} SET created_at=created_at-1"), [])
            .unwrap();
    }
    let payload = serde_json::json!({"id":"dev-workspace","name":"not committed"});
    assert_eq!(
        store.dispatch(
            "workspace:update",
            &payload,
            &|| Err(Error::Conflict),
            &|| true
        ),
        Err(Error::Conflict)
    );
    assert_eq!(
        scalar::<String>(&store.db, "SELECT name FROM workspaces"),
        "Development"
    );
    // Drop the connection with a registration edit still pending. A replacement
    // worker may observe only the last committed path, never the partial update.
    store
        .db
        .execute_batch("BEGIN IMMEDIATE; UPDATE workspaces SET worktree_path='uncommitted';")
        .unwrap();
    drop(store);
    let restarted = owner.bootstrap(2).unwrap();
    restarted.ping().unwrap();
}

#[test]
fn workspace_swapped_checkout_wrong_head_and_unfinished_cleanup_fail_closed() {
    use super::Storage;
    for swap in [true, false] {
        let owner = Storage::create().unwrap();
        let store = owner.bootstrap(1).unwrap();
        let root = owner.profile.repository().parent().unwrap().to_owned();
        let tree = owner.profile.checkout();
        if swap {
            fs::rename(tree, root.join("saved")).unwrap();
            fs::create_dir(tree).unwrap();
        } else {
            fs::write(
                owner
                    .profile
                    .repository()
                    .join(".git/worktrees/development/HEAD"),
                "ref: refs/heads/main\n",
            )
            .unwrap();
        }
        assert!(store.ping().is_err());
        drop(store);
        assert!(owner.bootstrap(2).is_err());
        drop(owner);
        assert!(root.join("repository/.git/HEAD").is_file());
        // Only the isolated temporary test root is disposable here.
        fs::remove_dir_all(root).unwrap();
    }
}

mod branch_rename {
    use super::*;
    use crate::runtime::{reads::Error, storage::Storage, workspace::process::git};
    use serde_json::json;
    const ORIGINAL: &str = "feature/tauri-dev-shell";
    const NEXT: &str = "feature/new-label";
    fn assert_clean(owner: &Storage, expected: &str) {
        let (repo, tree) = owner.profile.roots();
        for (root, name) in [(repo, "main"), (tree, expected)] {
            let run = |args: &[&str]| git(root, args, &|| true).unwrap();
            assert_eq!(
                run(&["symbolic-ref", "--short", "HEAD"]),
                format!("{name}\n").as_bytes()
            );
            assert!(run(&["status", "--porcelain=v1", "-z"]).is_empty());
        }
        assert!(fs::read(owner.profile.services().join("rename.intent"))
            .unwrap()
            .is_empty());
        owner.profile.verify().unwrap();
    }
    #[test]
    fn replacement_worker_observes_intent_git_and_sql_boundaries() {
        for step in 0..=3 {
            let owner = Storage::create().unwrap();
            let store = owner.bootstrap(1).unwrap();
            let profile = &owner.profile;
            assert_clean(&owner, ORIGINAL);
            profile.prepare(NEXT).unwrap();
            if step >= 1 {
                git(
                    profile.roots().1,
                    &["branch", "-m", ORIGINAL, NEXT],
                    &|| true,
                )
                .unwrap();
            }
            if step >= 2 {
                profile.verify_moved().unwrap();
            }
            if step == 3 {
                store
                    .db
                    .execute(
                        "UPDATE workspaces SET branch=?1,name='New label' WHERE id='dev-workspace'",
                        [NEXT],
                    )
                    .unwrap();
            }
            let root = profile.repository().parent().unwrap().to_owned();
            drop(store);
            let reopened = owner.bootstrap(2).unwrap();
            let expected = if step == 3 { NEXT } else { ORIGINAL };
            assert_clean(&owner, expected);
            assert_eq!(
                scalar::<String>(&reopened.db, "SELECT branch FROM workspaces"),
                expected
            );
            reopened.ping().unwrap();
            drop(reopened);
            drop(owner);
            assert!(!root.exists());
        }
    }

    fn change() -> Value {
        json!({"id":"dev-workspace","name":"New label","renameBranch":true})
    }
    #[test]
    fn revocation_after_git_compensates_and_suppresses_publication() {
        let owner = Storage::create().unwrap();
        let mut store = owner.bootstrap(1).unwrap();
        let revoke = || {
            assert_eq!(owner.profile.branch().unwrap(), NEXT);
            Err(Error::Cancelled)
        };
        assert_eq!(
            store.dispatch("workspace:update", &change(), &revoke, &|| true),
            Err(Error::Cancelled)
        );
        assert_clean(&owner, ORIGINAL);
        assert_eq!(
            scalar::<String>(&store.db, "SELECT name FROM workspaces"),
            "Development"
        );
        store.ping().unwrap();
    }

    fn retained(db: &Connection) {
        db.execute("INSERT INTO workspaces(id,project_id,name,branch,base_branch,worktree_path,status,harness,created_at,location,is_unread,is_pinned)
        VALUES('other','dev-project','Other','FEATURE/NEW-LABEL','main','/synthetic/other','archived','codex',201,'worktree',0,0)",[]).unwrap();
    }
    #[test]
    fn changed_registration_or_retained_ref_denies_git_before_commit() {
        for trigger in [true, false] {
            let owner = Storage::create().unwrap();
            let mut store = owner.bootstrap(1).unwrap();
            if trigger {
                store.db.execute_batch("CREATE TRIGGER invalidate AFTER UPDATE OF branch ON workspaces BEGIN UPDATE workspaces SET created_at=0; END;").unwrap();
            } else {
                retained(&store.db)
            }
            assert_eq!(
                store.dispatch("workspace:update", &change(), &|| Ok(()), &|| true),
                Err(Error::Conflict)
            );
            assert!(!owner.profile.changed().unwrap());
            assert_clean(&owner, ORIGINAL);
            store.ping().unwrap();
        }
    }
    #[test]
    fn retained_ref_prevents_recovery_and_preserves_intent() {
        let owner = Storage::create().unwrap();
        let store = owner.bootstrap(1).unwrap();
        let root = owner.profile.repository().parent().unwrap().to_owned();
        owner.profile.move_branch(NEXT, &|| true).unwrap();
        retained(&store.db);
        drop(store);
        let failed = owner.bootstrap(2).is_err();
        drop(owner);
        let kept = root.join("services/rename.intent").is_file();
        if root.exists() {
            fs::remove_dir_all(root).unwrap();
        }
        assert!(failed && kept);
    }

    #[test]
    fn altered_intent_or_unrelated_git_change_never_authorizes_repair() {
        for alter_intent in [true, false] {
            let owner = Storage::create().unwrap();
            let store = owner.bootstrap(1).unwrap();
            let profile = &owner.profile;
            let root = profile.repository().parent().unwrap().to_owned();
            profile.move_branch(NEXT, &|| true).unwrap();
            let head = profile.repository().join(".git/worktrees/development/HEAD");
            let journal = profile.services().join("rename.intent");
            if alter_intent {
                fs::write(
                    &journal,
                    "v1 dev-workspace ../foreign feature/other feature/new-label",
                )
                .unwrap();
            } else {
                fs::write(profile.checkout().join("README.md"), "changed").unwrap();
            }
            drop(store);
            assert!(owner.bootstrap(2).is_err());
            drop(owner);
            assert!(journal.exists());
            assert_eq!(
                fs::read_to_string(head).unwrap(),
                format!("ref: refs/heads/{NEXT}\n")
            );
            fs::remove_dir_all(root).unwrap();
        }
    }
}
