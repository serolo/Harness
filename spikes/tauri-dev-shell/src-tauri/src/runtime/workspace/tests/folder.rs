// Session counterparts to the ordinary Node project folder lifecycle cases.
use super::*;

fn request() -> Value {
    json!({"projectId":"dev-project","location":"project","sourceKind":"branch"})
}

fn create(session: &Session, name: Option<&str>) -> Value {
    let mut payload = request();
    if let Some(name) = name {
        payload["name"] = json!(name);
    }
    let reply = call(session, "workspace:create", payload).unwrap();
    let row = reply.value;
    assert_eq!(
        reply.events,
        vec![json!({"channel":"workspace:created","payload":{"workspace":row}})]
    );
    let id = row["id"].as_str().unwrap();
    assert_eq!(uuid::Uuid::parse_str(id).unwrap().get_version_num(), 7);
    assert_eq!(row["projectId"], "dev-project");
    assert_eq!(row["location"], "project");
    assert_eq!(row["branch"], "main");
    assert_eq!(row["baseBranch"], "main");
    assert_eq!(
        row["worktreePath"],
        format!("synthetic://dev-shell/workspace/{id}")
    );
    assert_eq!(row["status"], "idle");
    assert_eq!(row["sourceKind"], "branch");
    assert_eq!(row["harness"], "claude_code");
    for field in ["sourceRef", "archivedAt", "prNumber", "jiraIssue"] {
        assert_eq!(row.get(field), Some(&Value::Null));
    }
    assert_eq!(row["isPinned"], false);
    assert_eq!(row["isUnread"], false);
    assert!((3000..=3999).contains(&row["port"].as_u64().unwrap()));
    row
}

fn read(session: &Session, row: &Value) -> Value {
    let reply = call(session, "workspace:get", json!({"id":row["id"]})).unwrap();
    assert!(reply.events.is_empty());
    reply.value
}

fn check_preview(session: &Session, row: &Value) {
    let preview = call(session, "workspace:archivePreview", json!({"id":row["id"]})).unwrap();
    assert!(preview.events.is_empty());
    assert_eq!(
        preview.value,
        json!({"hasUncommittedChanges":false,"changedFileCount":0,"willDeleteWorktree":false})
    );
}

fn archive(session: &Session, row: &Value) {
    check_preview(session, row);
    let reply = call(session, "workspace:archive", json!({"id":row["id"]})).unwrap();
    assert_eq!(reply.value, Value::Null);
    assert_eq!(
        reply.events,
        vec![
            json!({"channel":"workspace:archived","payload":{"workspaceId":row["id"],"worktreePath":row["worktreePath"]}})
        ]
    );
    let saved = read(session, row);
    assert_eq!(saved["status"], "archived");
    assert_eq!(saved["worktreePath"], row["worktreePath"]);
    assert!(saved["archivedAt"].as_i64().is_some_and(|t| t > 0));
}

#[test]
fn primary_registration_and_archive_survive_recovery_under_both_policies() {
    for delete in [true, false] {
        let mut session = start();
        if !delete {
            policy(&session, false)
        }
        let seed = get(&session);
        let row = create(&session, Some("  My checkout  "));
        assert_eq!(row["name"], "My checkout");
        let selector = json!({"id":row["id"]});
        crash_and_recover(&mut session);
        assert_eq!(read(&session, &row), row);
        assert!(call(
            &session,
            "workspace:update",
            json!({"id":row["id"],"name":"other","renameBranch":true})
        )
        .is_err());
        archive(&session, &row);
        let saved = read(&session, &row);
        let live = call(&session, "workspace:list", project()).unwrap();
        assert_eq!(live.value, json!([seed]));
        assert_eq!(read(&session, &row), saved);
        let restored = call(&session, "workspace:restore", selector.clone()).unwrap();
        assert_eq!(restored.value, row);
        assert_eq!(
            restored.events,
            vec![
                json!({"channel":"workspace:status","payload":{"workspaceId":row["id"],"status":"idle"}})
            ]
        );
        assert_eq!(
            call(&session, "workspace:archive", selector),
            Err(Error::Conflict)
        );
        assert_only_feature(&session, "feature/tauri-dev-shell");
        assert_eq!(get(&session), seed);
        session.shutdown(DEADLINE).unwrap();
    }
}

#[test]
fn archived_primary_rows_can_share_the_checkout_but_only_one_can_be_live() {
    let mut session = start();
    let first = create(&session, None);
    assert_eq!(first["name"], "current");
    archive(&session, &first);
    let archived = read(&session, &first);
    crash_and_recover(&mut session);
    assert_eq!(read(&session, &first), archived);
    let second = create(&session, Some("Second"));
    let selector = json!({"id":first["id"]});
    assert_eq!(
        call(&session, "workspace:restore", selector.clone()),
        Err(Error::Conflict)
    );
    assert_eq!(read(&session, &first), archived);
    assert_eq!(read(&session, &second), second);
    archive(&session, &second);
    let restored = call(&session, "workspace:restore", selector).unwrap();
    assert_eq!(restored.value, first);
    assert_eq!(read(&session, &second)["status"], "archived");
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn primary_preview_cannot_cross_policy_owner_workspace_or_generation() {
    let mut session = start();
    let row = create(&session, None);
    let selector = json!({"id":row["id"]});
    let denied = |session: &Session| {
        assert_eq!(
            call(session, "workspace:archive", selector.clone()),
            Err(Error::Conflict)
        );
        assert_eq!(read(session, &row), row);
    };
    denied(&session);
    check_preview(&session, &row);
    policy(&session, false);
    policy(&session, true);
    denied(&session);
    check_preview(&session, &row);
    let owner = session.scope();
    session.retire();
    assert_eq!(
        session.request(owner, "workspace:archive", selector.clone()),
        Err(Fault::Stale)
    );
    denied(&session);
    check_preview(&session, &row);
    assert_eq!(
        call(&session, "workspace:archive", workspace()),
        Err(Error::Conflict)
    );
    denied(&session);
    preview(&session, true);
    denied(&session);
    check_preview(&session, &row);
    crash_and_recover(&mut session);
    denied(&session);
    archive(&session, &row);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn mixed_variants_and_malformed_names_cannot_register_a_checkout() {
    let mut session = start();
    for (key, value) in [
        ("projectId", "registered"),
        ("sourceKind", "pr"),
        ("sourceRef", "main"),
        ("branch", "main"),
        ("baseBranch", "main"),
        ("worktreeName", "current"),
        ("path", DISPLAY),
        ("worktreePath", DISPLAY),
        ("harness", "codex"),
        ("name", ""),
        ("name", "   "),
        ("name", "***"),
        ("name", "x\u{200b}y"),
        ("name", "x\ny"),
        ("name", &"é".repeat(65)),
    ] {
        let mut arg = request();
        arg[key] = json!(value);
        assert_eq!(
            call(&session, "workspace:create", arg),
            Err(Error::Invalid),
            "{key}={value:?}"
        );
    }
    let mut duplicate = request();
    duplicate["name"] = json!(" Development ");
    assert_eq!(
        call(&session, "workspace:create", duplicate),
        Err(Error::Conflict)
    );
    assert_eq!(
        call(&session, "workspace:list", project()).unwrap().value,
        json!([get(&session)])
    );
    let at_limit = "é".repeat(64);
    let row = create(&session, Some(&at_limit));
    assert_eq!(row["name"], at_limit);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn managed_checkout_claims_a_live_name_but_never_the_primary() {
    let mut session = start();
    let prior = create(&session, Some("Previous"));
    archive(&session, &prior);
    let managed = json!({"projectId":"dev-project","location":"worktree","sourceKind":"branch",
        "name":"Previous","worktreeName":"sibling","branch":"sibling","baseBranch":"main"});
    let sibling = call(&session, "workspace:create", managed).unwrap().value;
    assert_eq!(
        call(&session, "workspace:restore", json!({"id":prior["id"]})),
        Err(Error::Conflict)
    );
    let primary = create(&session, Some("Primary"));
    assert_ne!(sibling["port"], primary["port"]);
    let selector = json!({"id":sibling["id"]});
    let preview = call(&session, "workspace:archivePreview", selector.clone()).unwrap();
    assert_eq!(preview.value["willDeleteWorktree"], true);
    call(&session, "workspace:archive", selector).unwrap();
    assert_eq!(read(&session, &sibling)["worktreePath"], Value::Null);
    crash_and_recover(&mut session);
    assert_eq!(read(&session, &primary), primary);
    archive(&session, &primary);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn uncollected_create_wins_once_and_is_not_replayed_after_restart() {
    let mut session = start();
    let lost = session
        .submit(
            session.scope(),
            Operation::Service("workspace:create", request()),
        )
        .unwrap();
    let mut other = request();
    other["name"] = json!("Other");
    assert_eq!(
        call(&session, "workspace:create", other),
        Err(Error::Conflict)
    );
    let live = call(&session, "workspace:list", project()).unwrap();
    assert_eq!(live.value.as_array().unwrap().len(), 2);
    assert_eq!(live.value[0]["name"], "current");
    drop(lost);
    session.retire();
    crash_and_recover(&mut session);
    let recovered = call(&session, "workspace:list", project()).unwrap();
    assert_eq!(recovered, live);
    assert!(recovered.events.is_empty());
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn restore_reallocates_a_managed_port_reused_by_the_primary() {
    let mut session = start();
    let managed = json!({"projectId":"dev-project","location":"worktree","sourceKind":"branch",
        "name":"Sibling","worktreeName":"sibling","branch":"sibling","baseBranch":"main"});
    let sibling = call(&session, "workspace:create", managed).unwrap().value;
    let id = json!({"id":sibling["id"]});
    call(&session, "workspace:archivePreview", id.clone()).unwrap();
    call(&session, "workspace:archive", id.clone()).unwrap();
    let primary = create(&session, None);
    assert_eq!(primary["port"], sibling["port"]);
    let restored = call(&session, "workspace:restore", id).unwrap().value;
    assert_ne!(primary["port"], restored["port"]);
    crash_and_recover(&mut session);
    assert_eq!(read(&session, &primary), primary);
    assert_eq!(read(&session, &sibling), restored);
    session.shutdown(DEADLINE).unwrap();
}
