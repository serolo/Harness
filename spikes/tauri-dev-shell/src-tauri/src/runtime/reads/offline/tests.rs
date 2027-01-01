use super::*;
use std::{
    fs,
    os::unix::fs::{symlink, PermissionsExt},
};
use tempfile::TempDir;

fn session() -> (TempDir, Offline) {
    let dir = tempfile::tempdir().unwrap();
    fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700)).unwrap();
    let offline = Offline::new(&dir.path().canonicalize().unwrap()).unwrap();
    (dir, offline)
}

fn call(service: &mut Offline, route: &str, request: Value) -> Result<Value> {
    let mut db = rusqlite::Connection::open_in_memory().unwrap();
    let reply = service.dispatch(&mut db, route, &request, &|| Ok(()))?;
    assert!(reply.events.is_empty());
    Ok(reply.value)
}

fn next(reply: &Value, action: &str) -> Value {
    let mut request = json!({"action":action,"revision":reply["revision"],"token":reply["token"]});
    if let Some(provider) = reply.get("provider") {
        request["provider"] = provider.clone()
    }
    request
}

#[test]
fn agent_precedence_provider_isolation_and_replacement_reads() {
    let (dir, _) = session();
    let root = dir.path().canonicalize().unwrap();
    let witness = Arc::default();
    let mut service = Offline::with_witness(&root, Arc::clone(&witness)).unwrap();
    let route = agents::ROUTE;
    let read = json!({"action":"read","provider":"codex"});
    let mut state = call(&mut service, route, read.clone()).unwrap();
    assert_eq!(state["revision"], 0);
    for (action, method, revision) in [
        ("begin", "none", 0),
        ("complete", "cli", 1),
        ("configure", "api_key", 2),
        ("remove", "cli", 3),
    ] {
        let request = next(&state, action);
        state = call(&mut service, route, request.clone()).unwrap();
        assert_eq!(state["authMethod"], method);
        assert_eq!(state["revision"], revision);
        assert_eq!(call(&mut service, route, request), Err(Error::Conflict));
    }
    let other = call(
        &mut service,
        route,
        json!({"action":"read","provider":"claude_code"}),
    )
    .unwrap();
    assert_eq!(other["revision"], 0);
    assert_eq!(
        call(&mut service, route, next(&state, "disconnect")),
        Err(Error::Conflict)
    );
    let mut restarted = Offline::with_witness(&root, witness).unwrap();
    assert_eq!(call(&mut restarted, route, read).unwrap()["revision"], 3);
}

#[test]
fn prepare_is_inert_and_authorization_loss_cannot_publish() {
    let (dir, mut service) = session();
    let route = environment::ROUTE;
    let read = json!({"action":"read"});
    let mut state = call(&mut service, route, read.clone()).unwrap();
    for env in [json!([[1, 1], [1, 2]]), json!([[1, "value"]])] {
        let mut bad = next(&state, "prepare");
        bad["env"] = env;
        assert_eq!(call(&mut service, route, bad), Err(Error::Invalid));
    }
    for revoke in [Some(Error::Cancelled), Some(Error::Conflict), None] {
        let mut prepare = next(&state, "prepare");
        prepare["env"] = json!([[1, 2]]);
        state = call(&mut service, route, prepare).unwrap();
        assert_eq!(state["env"], json!([]));
        let commit = next(&state, "commit");
        if let Some(reason) = revoke {
            let mut db = rusqlite::Connection::open_in_memory().unwrap();
            assert_eq!(
                service.dispatch(&mut db, route, &commit, &|| Err(reason)),
                Err(reason)
            );
            if reason == Error::Cancelled {
                assert_eq!(
                    call(&mut service, route, next(&state, "cancel")).unwrap()["pending"],
                    false
                );
            } else {
                assert_eq!(call(&mut service, route, commit), Err(Error::Conflict));
            }
            assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
            state = call(&mut service, route, read.clone()).unwrap();
        } else {
            state = call(&mut service, route, commit).unwrap();
            assert_eq!(state["env"], json!([[1, 2]]));
        }
    }
}

#[test]
fn expiry_retirement_and_untrusted_slots_fail_closed() {
    let (dir, mut service) = session();
    let route = integrations::ROUTE;
    let read = json!({"action":"read"});
    let mut state = call(&mut service, route, read.clone()).unwrap();
    state = call(&mut service, route, next(&state, "begin")).unwrap();
    service.integrations.as_mut().unwrap().issued -= PENDING_TIMEOUT;
    assert_eq!(
        call(&mut service, route, next(&state, "complete")),
        Err(Error::Conflict)
    );
    state = call(&mut service, route, read.clone()).unwrap();
    service.retire();
    assert_eq!(
        call(&mut service, route, next(&state, "refresh")),
        Err(Error::Conflict)
    );
    let path = dir.path().join("integrations.json");
    symlink(dir.path(), &path).unwrap();
    assert_eq!(
        call(&mut service, route, read.clone()),
        Err(Error::Conflict)
    );
    fs::remove_file(&path).unwrap();
    fs::write(&path, b"{}").unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
    assert_eq!(call(&mut service, route, read), Err(Error::Conflict));
}

#[test]
fn witness_rejects_missing_replaced_or_rolled_back_commit_across_reopen() {
    for change in ["remove", "replace", "rollback"] {
        let (dir, _) = session();
        let root = dir.path().canonicalize().unwrap();
        let path = root.join("codex.json");
        let witness = Arc::default();
        let mut service = Offline::with_witness(&root, Arc::clone(&witness)).unwrap();
        let read = json!({"action":"read","provider":"codex"});
        let route = agents::ROUTE;
        let state = call(&mut service, route, read.clone()).unwrap();
        let configured = call(&mut service, route, next(&state, "configure")).unwrap();
        let prior = fs::read(&path).unwrap();
        call(&mut service, route, next(&configured, "remove")).unwrap();
        match change {
            "remove" => fs::remove_file(&path).unwrap(),
            "replace" => {
                let other = root.join("copy");
                fs::copy(&path, &other).unwrap();
                fs::rename(other, &path).unwrap();
            }
            _ => fs::write(&path, &prior).unwrap(),
        }
        assert_eq!(
            call(&mut service, route, read.clone()),
            Err(Error::Conflict)
        );
        drop(service);
        let mut reopened = Offline::with_witness(&root, witness).unwrap();
        assert_eq!(call(&mut reopened, route, read), Err(Error::Conflict));
    }
}

#[test]
fn deletion_at_authorization_cannot_publish_successor() {
    let (dir, mut service) = session();
    let route = agents::ROUTE;
    let state = call(
        &mut service,
        route,
        json!({"action":"read","provider":"codex"}),
    )
    .unwrap();
    let configured = call(&mut service, route, next(&state, "configure")).unwrap();
    let path = dir.path().join("codex.json");
    let mut db = rusqlite::Connection::open_in_memory().unwrap();
    assert!(matches!(
        service.dispatch(&mut db, route, &next(&configured, "remove"), &|| {
            fs::remove_file(&path).unwrap();
            Ok(())
        }),
        Err(Error::Conflict)
    ));
    assert!(!path.exists());
    assert!(!dir.path().join("stage").exists());
}

#[test]
fn wrong_phase_preserves_pending_lease() {
    let (_dir, mut service) = session();
    let route = integrations::ROUTE;
    let state = call(&mut service, route, json!({"action":"read"})).unwrap();
    let pending = call(&mut service, route, next(&state, "begin")).unwrap();
    assert_eq!(
        call(&mut service, route, next(&pending, "refresh")),
        Err(Error::Conflict)
    );
    assert_eq!(
        call(&mut service, route, next(&pending, "cancel")).unwrap()["pending"],
        false
    );
}
