// Compare with the synthetic branch requests in devShellWorkspace.test.ts.
use super::*;

fn request(name: &str) -> Value {
    json!({
        "projectId":"dev-project", "name":name, "worktreeName":name,
        "branch":name, "baseBranch":"main", "sourceKind":"branch",
        "location":"worktree", "harness":"codex"
    })
}

fn create(session: &Session, name: &str) -> Value {
    let reply = call(session, "workspace:create", request(name)).unwrap();
    let row = reply.value;
    let id = row["id"].as_str().unwrap();
    assert!(!id.is_empty());
    assert_ne!(id, "dev-workspace");
    assert_eq!(row["projectId"], "dev-project");
    assert_eq!(row["name"], name);
    assert_eq!(row["branch"], name);
    assert_eq!(row["baseBranch"], "main");
    assert_eq!(
        row["worktreePath"],
        format!("synthetic://dev-shell/workspace/{id}")
    );
    assert_eq!(
        reply.events,
        vec![json!({"channel":"workspace:created","payload":{"workspace":row}})]
    );
    assert_eq!(
        call(session, "workspace:get", json!({"id":id}))
            .unwrap()
            .value,
        row
    );
    row
}

fn archive(session: &Session, row: &Value, delete: bool) {
    let selector = json!({"id":row["id"]});
    let preview = call(session, "workspace:archivePreview", selector.clone()).unwrap();
    assert!(preview.events.is_empty());
    assert_eq!(
        preview.value,
        json!({"hasUncommittedChanges":false,"changedFileCount":0,"willDeleteWorktree":delete})
    );
    let reply = call(session, "workspace:archive", selector.clone()).unwrap();
    assert_eq!(reply.value, Value::Null);
    let path = if delete {
        Value::Null
    } else {
        row["worktreePath"].clone()
    };
    assert_eq!(
        reply.events,
        vec![
            json!({"channel":"workspace:archived","payload":{"workspaceId":row["id"],"worktreePath":path}})
        ]
    );
    let archived = call(session, "workspace:get", selector).unwrap().value;
    assert_eq!(archived["status"], "archived");
    assert_eq!(archived["worktreePath"], path);
    assert_eq!(archived["branch"], row["branch"]);
    assert!(archived["archivedAt"].as_i64().is_some_and(|time| time > 0));
}

#[test]
fn delete_preserves_branch_and_restores_managed_checkout_after_restart() {
    let mut session = start();
    let seed = get(&session);
    let row = create(&session, "alpha");
    let selector = json!({"id":row["id"]});
    preview(&session, true);
    assert_eq!(
        call(&session, "workspace:archive", selector.clone()),
        Err(Error::Conflict)
    );
    archive(&session, &row, true);
    crash_and_recover(&mut session);
    assert_eq!(
        call(&session, "workspace:list", project()).unwrap().value,
        json!([seed])
    );
    let branches = call(&session, "project:listBranches", project())
        .unwrap()
        .value;
    assert!(branches["branches"]
        .as_array()
        .unwrap()
        .contains(&row["branch"]));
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
    assert_eq!(get(&session), seed);
    archive(&session, &row, true);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn delete_of_linked_seed_leaves_primary_and_other_workspace_intact() {
    let mut session = start();
    let seed = get(&session);
    let row = create(&session, "alpha");
    archive(&session, &seed, true);
    crash_and_recover(&mut session);
    assert_eq!(
        call(&session, "project:getCurrentBranch", project())
            .unwrap()
            .value,
        json!({"branch":"main"})
    );
    assert_eq!(
        call(&session, "workspace:list", project()).unwrap().value,
        json!([row])
    );
    assert_eq!(
        call(&session, "workspace:restore", workspace())
            .unwrap()
            .value,
        seed
    );
    preview(&session, true);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn kept_checkout_reserves_path_and_branch_across_restart() {
    let mut session = start();
    policy(&session, false);
    let row = create(&session, "alpha");
    archive(&session, &row, false);
    crash_and_recover(&mut session);
    let before = call(&session, "project:listBranches", project())
        .unwrap()
        .value;
    for field in ["worktreeName", "branch"] {
        let mut duplicate = request("beta");
        duplicate[field] = json!("alpha");
        assert_eq!(
            call(&session, "workspace:create", duplicate),
            Err(Error::Conflict),
            "{field}"
        );
    }
    assert_eq!(
        call(&session, "project:listBranches", project())
            .unwrap()
            .value,
        before
    );
    assert_eq!(
        call(&session, "workspace:restore", json!({"id":row["id"]}))
            .unwrap()
            .value,
        row
    );
    assert_ne!(create(&session, "beta")["id"], row["id"]);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn create_rejects_path_authority_and_primary_checkout_before_mutation() {
    let mut session = start();
    let seed = get(&session);
    let before = call(&session, "project:listBranches", project())
        .unwrap()
        .value;
    for (field, value) in [
        ("worktreeName", ""),
        ("worktreeName", ".."),
        ("worktreeName", "../escape"),
        ("worktreeName", "/escape"),
        ("worktreePath", DISPLAY),
        ("location", "project"),
        ("sourceRef", "development"),
        ("sourceKind", "pr"),
        ("branch", "--force"),
    ] {
        let mut arg = request("alpha");
        arg[field] = json!(value);
        assert_eq!(
            call(&session, "workspace:create", arg),
            Err(Error::Invalid),
            "{field}={value}"
        );
    }
    let mut primary = request("alpha");
    primary["branch"] = json!("main");
    assert_eq!(
        call(&session, "workspace:create", primary),
        Err(Error::Conflict)
    );
    assert_eq!(
        call(&session, "project:listBranches", project())
            .unwrap()
            .value,
        before
    );
    assert_eq!(
        call(&session, "workspace:list", project()).unwrap().value,
        json!([seed])
    );
    create(&session, "alpha");
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn managed_delete_requires_a_fresh_preview_after_recovery() {
    let mut session = start();
    let row = create(&session, "alpha");
    let selector = json!({"id":row["id"]});
    call(&session, "workspace:archivePreview", selector.clone()).unwrap();
    crash_and_recover(&mut session);
    assert_eq!(
        call(&session, "workspace:archive", selector.clone()),
        Err(Error::Conflict)
    );
    assert_eq!(
        call(&session, "workspace:get", selector).unwrap().value,
        row
    );
    archive(&session, &row, true);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn namespaces_and_ports_remain_exclusive_through_restore() {
    let mut session = start();
    let mut alias = request("alpha");
    alias["branch"] = json!("Feature/alpha");
    assert_eq!(
        call(&session, "workspace:create", alias),
        Err(Error::Conflict)
    );
    let a = create(&session, "alpha");
    archive(&session, &a, true);
    let b = create(&session, "beta");
    assert_ne!(a["port"], b["port"]);
    let restored = call(&session, "workspace:restore", json!({"id":a["id"]})).unwrap();
    assert_eq!(restored.value, a);
    session.shutdown(DEADLINE).unwrap();
}
