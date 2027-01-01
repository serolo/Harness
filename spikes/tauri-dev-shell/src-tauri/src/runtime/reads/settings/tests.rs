use super::*;
use std::{fs, os::unix::fs::PermissionsExt};

fn fixture() -> (tempfile::TempDir, Settings, Connection) {
    let dir = tempfile::tempdir().unwrap();
    fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700)).unwrap();
    let settings = Settings::new(&dir.path().canonicalize().unwrap()).unwrap();
    let mut db = Connection::open_in_memory().unwrap();
    crate::runtime::storage::fixture_schema(&mut db).unwrap();
    db.execute(
        "INSERT INTO projects(id,name,origin_url,default_branch,repo_path,created_at,directory_name)
         VALUES ('dev-project','test','none','main','/synthetic',1,'test')",
        [],
    ).unwrap();
    (dir, settings, db)
}

fn set(key: &str, value: Value) -> Value {
    json!({"layer":"user","keyPath":key,"value":value})
}

#[test]
fn optional_watchdog_removal_and_archive_policy_follow_commits() {
    let (_dir, mut service, mut db) = fixture();
    let key = "agent.codexIdleWatchdogMinutes";
    let request = set(key, json!(5));
    let put = service
        .dispatch(&mut db, "settings:set", &request, &|| Ok(()))
        .unwrap();
    assert_eq!(
        put.events,
        [json!({"channel":"settings:changed","payload":{}})]
    );
    assert!(service
        .dispatch(&mut db, "settings:set", &request, &|| panic!())
        .unwrap()
        .events
        .is_empty());
    let removed = service
        .dispatch(
            &mut db,
            "settings:set",
            &json!({"layer":"user","keyPath":key}),
            &|| Ok(()),
        )
        .unwrap();
    assert!(removed.value["agent"]
        .get("codexIdleWatchdogMinutes")
        .is_none());
    for (value, expected) in [(true, 0), (false, 1), (false, 1), (true, 2)] {
        service
            .dispatch(
                &mut db,
                "settings:set",
                &set("git.deleteWorktreeOnArchive", json!(value)),
                &|| Ok(()),
            )
            .unwrap();
        assert_eq!(service.archive_revision, expected);
    }
}

#[test]
fn invalid_layers_are_reported_without_overwrite_and_torn_records_fall_back() {
    let (dir, mut service, mut db) = fixture();
    let request = set("appearance.theme", json!("light"));
    service
        .dispatch(&mut db, "settings:set", &request, &|| Ok(()))
        .unwrap();
    // Node v1 hashes the compact body in insertion order. A Rust-only
    // roundtrip would also pass with an incompatible sorted-key encoding.
    let bytes = fs::read(dir.path().join(".tauri-settings-user-a")).unwrap();
    let record: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(
        record["checksum"],
        "dad52085ef77ef1902ec306f39ab8ba11b3c3abaf871b82d37c5fc5df55f3c68"
    );
    fs::write(dir.path().join(".tauri-settings-user-b"), b"{").unwrap();
    drop(service);
    let mut service = Settings::new(&dir.path().canonicalize().unwrap()).unwrap();
    let read = service
        .dispatch(&mut db, "settings:getEffective", &Value::Null, &|| Ok(()))
        .unwrap();
    assert_eq!(read.value["appearance"]["theme"], "light");
    fs::write(
        dir.path().join(".tauri-settings-user-a"),
        vec![0; MAX_LAYER_BYTES + 257],
    )
    .unwrap();
    let issues = service
        .dispatch(&mut db, "settings:getIssues", &Value::Null, &|| Ok(()))
        .unwrap();
    assert_eq!(
        issues.value,
        json!([{"file":Layer::User.source(),"message":INVALID_LAYER}])
    );
    assert!(matches!(
        service.dispatch(&mut db, "settings:set", &request, &|| panic!()),
        Err(Error::Settings)
    ));
}

#[test]
fn replaced_slot_or_retired_writer_cannot_publish() {
    let (dir, mut service, mut db) = fixture();
    let request = set("appearance.theme", json!("light"));
    assert!(matches!(
        service.dispatch(&mut db, "settings:set", &request, &|| Err(Error::Conflict)),
        Err(Error::Conflict)
    ));
    let path = dir.path().join(".tauri-settings-user-a");
    let old = dir.path().join("old");
    assert!(matches!(
        service.dispatch(&mut db, "settings:set", &request, &|| {
            fs::rename(&path, &old).unwrap();
            fs::write(&path, b"replacement").unwrap();
            Ok(())
        }),
        Err(Error::Conflict)
    ));
    assert_eq!(fs::metadata(old).unwrap().len(), 0);
    assert_eq!(fs::read(path).unwrap(), b"replacement");
}

#[test]
fn shared_jira_validation_and_failed_sqlite_publication() {
    let (_dir, mut service, mut db) = fixture();
    let mut request = json!({"projectId":"dev-project","keyPath":"jira.statusColors","value":[{"status":"  Done ","color":"red"},{"status":"done","color":"green"}]});
    assert!(matches!(
        service.dispatch(&mut db, "settings:setProject", &request, &|| panic!()),
        Err(Error::Invalid)
    ));
    request["value"].as_array_mut().unwrap().pop();
    db.execute_batch("CREATE TRIGGER refuse BEFORE INSERT ON project_settings BEGIN SELECT RAISE(ABORT, 'test'); END").unwrap();
    assert!(matches!(
        service.dispatch(&mut db, "settings:setProject", &request, &|| Ok(())),
        Err(Error::Internal)
    ));
    assert_eq!(read_shared(&db).unwrap(), Some(json!({})));
    db.execute_batch("DROP TRIGGER refuse").unwrap();
    let result = service
        .dispatch(&mut db, "settings:setProject", &request, &|| Ok(()))
        .unwrap();
    assert_eq!(
        result.value["settings"]["jira"]["statusColors"],
        json!([{"status":"Done","color":"red"}])
    );
    db.execute("UPDATE project_settings SET settings_json='[]'", [])
        .unwrap();
    assert!(matches!(
        service.dispatch(&mut db, "settings:setProject", &request, &|| panic!()),
        Err(Error::Settings)
    ));
}

#[test]
fn project_precedence_and_provenance_survive_reopen() {
    let (dir, mut service, mut db) = fixture();
    let key = "delegation.bulkReader.minLines";
    for (layer, value) in [
        ("project-shared", 420),
        ("project-local", 350),
        ("project-shared", 600),
    ] {
        let reply = service
            .dispatch(
                &mut db,
                "settings:setProjectLayer",
                &json!({"projectId":"dev-project","layer":layer,"keyPath":key,"value":value}),
                &|| Ok(()),
            )
            .unwrap();
        assert_eq!(reply.events.len(), 1);
    }
    drop(service);
    let mut service = Settings::new(&dir.path().canonicalize().unwrap()).unwrap();
    let project = json!({"projectId":"dev-project"});
    let reply = service
        .dispatch(&mut db, "settings:getProject", &project, &|| panic!())
        .unwrap();
    assert_eq!(
        reply.value["settings"]["delegation"]["bulkReader"]["minLines"],
        350
    );
    assert_eq!(reply.value["provenance"][key], "project-local");
    assert_eq!(
        read_shared(&db).unwrap().unwrap()["delegation"]["bulkReader"]["minLines"],
        600
    );
    db.execute("UPDATE projects SET archived_at=1", []).unwrap();
    assert!(matches!(
        service.dispatch(&mut db, "settings:getProject", &project, &|| panic!()),
        Err(Error::NotFound)
    ));
}
