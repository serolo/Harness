// Compare the externally visible service results with devShellWorkspace.ts.
// Only the session owns filesystem paths and its paired synthetic Git trees.
use crate::runtime::{
    reads::{Error, Reply, Result},
    session::{Fault, Operation, Session},
};
use serde_json::{json, Value};
use std::time::Duration;

mod folder;
mod managed;

const DEADLINE: Duration = Duration::from_secs(5);
const DISPLAY: &str = "synthetic://dev-shell/workspace/dev-workspace";

fn start() -> Session {
    let mut session = Session::development().unwrap();
    session.start().unwrap();
    session
}

fn call(session: &Session, name: &'static str, arg: Value) -> Result<Reply> {
    session.request(session.scope(), name, arg).unwrap()
}

fn project() -> Value {
    json!({"projectId":"dev-project"})
}

fn workspace() -> Value {
    json!({"id":"dev-workspace"})
}

fn get(session: &Session) -> Value {
    call(session, "workspace:get", workspace()).unwrap().value
}

fn policy(session: &Session, delete: bool) {
    let change = json!({"layer":"user","keyPath":"git.deleteWorktreeOnArchive","value":delete});
    call(session, "settings:set", change).unwrap();
}

fn preview(session: &Session, delete: bool) {
    let reply = call(session, "workspace:archivePreview", workspace()).unwrap();
    assert!(reply.events.is_empty());
    assert_eq!(
        reply.value,
        json!({"hasUncommittedChanges":false,"changedFileCount":0,"willDeleteWorktree":delete})
    );
}

#[test]
fn project_branch_comes_from_primary_and_suggestions_use_live_prefix() {
    let mut session = start();
    let branches = call(&session, "project:listBranches", project()).unwrap();
    assert!(branches.events.is_empty());
    assert_eq!(
        branches.value,
        json!({"defaultBranch":"main","branches":["feature/tauri-dev-shell","main"]})
    );
    assert_eq!(
        call(&session, "project:getCurrentBranch", project())
            .unwrap()
            .value,
        json!({"branch":"main"})
    );
    let suggest = || {
        call(&session, "workspace:suggestNames", project())
            .unwrap()
            .value
    };
    assert_eq!(
        suggest(),
        json!({"workspaceName":"paris","worktreeName":"paris","branchName":"agent/paris"})
    );
    for (prefix, branch) in [("feature2", "feature2/paris"), ("main", "paris")] {
        call(
            &session,
            "settings:set",
            json!({"layer":"user","keyPath":"git.branchPrefix","value":prefix}),
        )
        .unwrap();
        assert_eq!(suggest()["branchName"], branch);
    }
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn selectors_and_invalid_updates_never_supply_checkout_authority() {
    let mut session = start();
    let original = get(&session);
    for route in [
        "project:listBranches",
        "project:getCurrentBranch",
        "workspace:suggestNames",
    ] {
        assert_eq!(
            call(
                &session,
                route,
                json!({"projectId":"dev-project","repoPath":"../repository"})
            ),
            Err(Error::Invalid)
        );
        assert_eq!(
            call(&session, route, json!({"projectId":"other"})),
            Err(Error::NotFound)
        );
    }
    for route in [
        "workspace:archivePreview",
        "workspace:archive",
        "workspace:restore",
        "workspace:update",
    ] {
        assert!(call(&session, route, json!({"id":"../dev-workspace"})).is_err());
        assert!(call(
            &session,
            route,
            json!({"id":"dev-workspace","worktreePath":DISPLAY})
        )
        .is_err());
    }
    for (field, value) in [
        ("name", json!(" ")),
        ("name", json!("é".repeat(65))),
        ("name", json!("dev\nname")),
        ("status", json!("archived")),
        ("isPinned", json!(1)),
        ("isUnread", Value::Null),
        ("renameBranch", json!("true")),
    ] {
        let mut arg = workspace();
        arg[field] = value;
        assert_eq!(call(&session, "workspace:update", arg), Err(Error::Invalid));
    }
    assert_eq!(get(&session), original);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn projected_updates_commit_before_ordered_events_and_hide_real_paths() {
    let mut session = start();
    let mut expected = get(&session);
    expected["name"] = json!("é".repeat(64));
    expected["isUnread"] = json!(true);
    expected["isPinned"] = json!(false);
    expected["status"] = json!("working");
    let arg = json!({"id":"dev-workspace","name":expected["name"],"renameBranch":false,"isUnread":true,"isPinned":false,"status":"working"});
    let reply = call(&session, "workspace:update", arg.clone()).unwrap();
    assert_eq!(reply.value["worktreePath"], DISPLAY);
    assert_eq!(reply.value, expected);
    assert_eq!(get(&session), expected);
    let updated = json!({"channel":"workspace:updated","payload":{"workspace":expected}});
    assert_eq!(
        reply.events,
        vec![
            json!({"channel":"workspace:status","payload":{"workspaceId":"dev-workspace","status":"working"}}),
            updated.clone()
        ]
    );
    assert_eq!(
        call(&session, "workspace:update", arg).unwrap().events,
        vec![updated]
    );
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn policy_roundtrip_and_retired_document_revoke_previews() {
    let mut session = start();
    let archive = || call(&session, "workspace:archive", workspace());
    let before = get(&session);
    preview(&session, true);
    policy(&session, false);
    assert_eq!(archive(), Err(Error::Conflict));
    preview(&session, false);
    policy(&session, true);
    policy(&session, false);
    assert_eq!(archive(), Err(Error::Conflict));
    let owner = session.scope();
    preview(&session, false);
    session.retire();
    assert_eq!(
        session.request(owner, "workspace:archive", workspace()),
        Err(Fault::Stale)
    );
    assert_eq!(archive(), Err(Error::Conflict));
    assert_eq!(get(&session), before);
    session.shutdown(DEADLINE).unwrap();
}

fn crash_and_recover(session: &mut Session) {
    let crash = session.submit(session.scope(), Operation::Crash).unwrap();
    assert_eq!(session.receive(crash), Err(Fault::Failed));
    session.recover(DEADLINE).unwrap();
}

#[test]
fn worker_restart_discards_outstanding_archive_preview() {
    let mut session = start();
    policy(&session, false);
    preview(&session, false);
    crash_and_recover(&mut session);
    assert_eq!(
        call(&session, "workspace:archive", workspace()),
        Err(Error::Conflict)
    );
    assert_eq!(get(&session)["status"], "idle");
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn retained_archive_survives_restart_and_restore_never_reuses_preview() {
    let mut session = start();
    policy(&session, false);
    let before = get(&session);
    preview(&session, false);
    let archived = call(&session, "workspace:archive", workspace()).unwrap();
    assert_eq!(archived.value, Value::Null);
    assert_eq!(
        archived.events,
        vec![
            json!({"channel":"workspace:archived","payload":{"workspaceId":"dev-workspace","worktreePath":DISPLAY}})
        ]
    );
    assert_eq!(
        call(&session, "workspace:list", project()).unwrap().value,
        json!([])
    );
    let row = get(&session);
    assert!(row["archivedAt"].as_i64().is_some_and(|t| t > 0));
    assert_eq!(row["status"], "archived");
    assert_eq!(row["worktreePath"], DISPLAY);
    assert_eq!(
        call(
            &session,
            "workspace:update",
            json!({"id":"dev-workspace","status":"idle"})
        ),
        Err(Error::Conflict)
    );
    crash_and_recover(&mut session);
    assert_eq!(get(&session), row);
    let restored = call(&session, "workspace:restore", workspace()).unwrap();
    assert_eq!(restored.value, before);
    assert_eq!(
        restored.events,
        vec![
            json!({"channel":"workspace:status","payload":{"workspaceId":"dev-workspace","status":"idle"}})
        ]
    );
    assert_eq!(
        call(&session, "workspace:restore", workspace()),
        Err(Error::Conflict)
    );
    assert_eq!(
        call(&session, "workspace:archive", workspace()),
        Err(Error::Conflict)
    );
    assert_eq!(get(&session), before);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn preview_is_single_use_even_within_one_generation() {
    let mut session = start();
    policy(&session, false);
    call(
        &session,
        "workspace:update",
        json!({"id":"dev-workspace","name":"paris"}),
    )
    .unwrap();
    let next = || {
        call(&session, "workspace:suggestNames", project())
            .unwrap()
            .value["workspaceName"]
            .clone()
    };
    assert_eq!(next(), "tokyo");
    preview(&session, false);
    call(&session, "workspace:archive", workspace()).unwrap();
    assert_eq!(next(), "paris");
    call(&session, "workspace:restore", workspace()).unwrap();
    assert_eq!(next(), "tokyo");
    assert_eq!(
        call(&session, "workspace:archive", workspace()),
        Err(Error::Conflict)
    );
    session.shutdown(DEADLINE).unwrap();
}

fn rename(name: &str) -> Value {
    json!({"id":"dev-workspace","name":name,"renameBranch":true})
}

fn assert_only_feature(session: &Session, branch: &str) {
    assert_eq!(
        call(session, "project:listBranches", project())
            .unwrap()
            .value,
        json!({"defaultBranch":"main","branches":[branch,"main"]})
    );
    assert_eq!(
        call(session, "project:getCurrentBranch", project())
            .unwrap()
            .value,
        json!({"branch":"main"})
    );
}

#[test]
fn rename_preserves_namespace_source_and_checkout_across_restart() {
    let mut session = start();
    let mut expected = get(&session);
    let label = "Crème brûlée / ÉTÉ — 42";
    let mut request = rename(label);
    request["status"] = json!("needs_attention");
    request["isUnread"] = json!(true);
    expected["name"] = json!(label);
    expected["branch"] = json!("feature/creme-brulee-ete-42");
    expected["status"] = request["status"].clone();
    expected["isUnread"] = json!(true);
    let saved = call(&session, "workspace:update", request).unwrap();
    assert_eq!(saved.value, expected);
    assert_eq!(
        saved.events,
        vec![
            json!({"channel":"workspace:status","payload":{"workspaceId":"dev-workspace","status":"needs_attention"}}),
            json!({"channel":"workspace:updated","payload":{"workspace":expected}})
        ]
    );
    assert_only_feature(&session, "feature/creme-brulee-ete-42");
    crash_and_recover(&mut session);
    assert_only_feature(&session, "feature/creme-brulee-ete-42");
    assert_eq!(get(&session), expected);
    // Different display spelling, identical slug. Git should not be asked to
    // move a ref onto itself.
    let label = "Creme-Brulee-Ete-42";
    expected["name"] = json!(label);
    assert_eq!(
        call(&session, "workspace:update", rename(label))
            .unwrap()
            .value,
        expected
    );
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn rename_rejects_empty_slug_and_bounds_the_ref_only() {
    let mut session = start();
    let original = get(&session);
    for name in ["---", "💡", "… / ___"] {
        assert_eq!(
            call(&session, "workspace:update", rename(name)),
            Err(Error::Invalid)
        );
        assert_eq!(get(&session), original);
    }
    assert_only_feature(&session, "feature/tauri-dev-shell");
    let label = "Z".repeat(128);
    let saved = call(&session, "workspace:update", rename(&label)).unwrap();
    let shortened = format!("feature/{}", "z".repeat(63));
    assert_eq!(saved.value["name"], label);
    assert_eq!(saved.value["branch"], shortened);
    assert_only_feature(&session, &shortened);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn rename_revokes_old_preview_and_retained_restore_uses_the_new_ref() {
    let mut session = start();
    policy(&session, false);
    preview(&session, false);
    let changed = call(&session, "workspace:update", rename("Next branch")).unwrap();
    assert_eq!(
        call(&session, "workspace:archive", workspace()),
        Err(Error::Conflict)
    );
    assert_eq!(get(&session), changed.value);
    preview(&session, false);
    call(&session, "workspace:archive", workspace()).unwrap();
    assert_eq!(
        call(&session, "workspace:update", rename("Not allowed")),
        Err(Error::Conflict)
    );
    assert_only_feature(&session, "feature/next-branch");
    crash_and_recover(&mut session);
    let restored = call(&session, "workspace:restore", workspace()).unwrap();
    assert_eq!(restored.value, changed.value);
    assert_only_feature(&session, "feature/next-branch");
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn lost_rename_reply_cannot_overwrite_a_later_committed_name_on_recovery() {
    let mut session = start();
    let old_owner = session.scope();
    let lost = session
        .submit(
            old_owner,
            Operation::Service("workspace:update", rename("First")),
        )
        .unwrap();
    // The following read runs on the same serial store lane, proving that
    // the write committed without collecting its response or events.
    assert_eq!(get(&session)["branch"], "feature/first");
    drop(lost);
    session.retire();
    assert_eq!(
        session.request(old_owner, "workspace:update", rename("First")),
        Err(Fault::Stale)
    );
    assert_only_feature(&session, "feature/first");
    let latest = call(&session, "workspace:update", rename("Second")).unwrap();
    crash_and_recover(&mut session);
    assert_eq!(get(&session), latest.value);
    assert_only_feature(&session, "feature/second");
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn node_rename_fixture_preserves_primary_branch_and_worktree() {
    let mut session = start();
    let cases: Vec<Value> = serde_json::from_str(include_str!(
        "../../../../../../scripts/runtime-parity/rename.json"
    ))
    .unwrap();
    assert_eq!(cases.len(), 5);
    let initial = get(&session);
    for case in cases {
        let reply = call(
            &session,
            "workspace:update",
            rename(case["name"].as_str().unwrap()),
        )
        .unwrap();
        assert_eq!(reply.value["branch"], case["branch"]);
        assert_eq!(reply.value["name"], case["name"]);
        assert_eq!(reply.value["worktreePath"], initial["worktreePath"]);
        assert_eq!(reply.value["sourceRef"], initial["sourceRef"]);
        assert_only_feature(&session, case["branch"].as_str().unwrap());
    }
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn rename_back_and_worker_recovery_cannot_reseal_combined() {
    let mut session = start();
    let query = |ticket| json!({"feed":1,"ticket":ticket,"arg":{"workspaceId":"dev-workspace","targetRef":"main","scope":{"kind":"uncommitted"}}});
    call(&session, "diff:query", query(1)).unwrap();
    call(&session, "workspace:update", rename("Other")).unwrap();
    assert_eq!(call(&session, "diff:query", query(2)), Err(Error::Conflict));
    call(&session, "workspace:update", rename("tauri dev shell")).unwrap();
    crash_and_recover(&mut session);
    assert_eq!(call(&session, "diff:query", query(3)), Err(Error::Conflict));
    session.shutdown(DEADLINE).unwrap();
}
