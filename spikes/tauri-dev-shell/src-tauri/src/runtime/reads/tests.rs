use super::{Error, Reads};
use crate::runtime::storage::{open, seed};
use serde_json::{json, Value};
use std::{
    fs,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::Path,
    process::Command,
};

fn fixture() -> (tempfile::TempDir, rusqlite::Connection, Reads) {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let path = root.join("app.db");
    fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(&path)
        .unwrap();
    let mut db = open(&path).unwrap();
    seed(
        &mut db,
        Path::new("/synthetic/repository"),
        Path::new("/synthetic/development"),
    )
    .unwrap();
    db.execute_batch(include_str!(
        "../../../../../../scripts/runtime-parity/reads.sql"
    ))
    .unwrap();
    let private = root.join("services");
    fs::DirBuilder::new().mode(0o700).create(&private).unwrap();
    let reads = Reads::new(&private).unwrap();
    (temp, db, reads)
}

#[test]
fn workspace_projection_rejects_broken_paths_and_recovers_after_correction() {
    let (_temp, mut db, mut reads) = fixture();
    let project = json!({"projectId":"dev-project","includeArchived":true});
    let selector = json!({"id":"second"});
    let run = |db: &mut rusqlite::Connection, reads: &mut Reads| {
        reads
            .dispatch(db, "workspace:list", &project, &|| Ok(()))
            .map(|reply| reply.value)
    };
    let before = run(&mut db, &mut reads).unwrap();
    let rows = before.as_array().unwrap();
    assert_eq!(
        rows.iter()
            .map(|row| row["id"].as_str().unwrap())
            .collect::<Vec<_>>(),
        vec!["archive", "second", "dev-workspace"]
    );
    assert_eq!(rows[0]["worktreePath"], Value::Null);
    assert_eq!(
        rows[1]["worktreePath"],
        "synthetic://dev-shell/workspace/second"
    );
    assert!(!before.to_string().contains("/synthetic/"));
    db.execute(
        "UPDATE workspaces SET worktree_path=NULL WHERE id='second'",
        [],
    )
    .unwrap();
    assert_eq!(run(&mut db, &mut reads), Err(Error::Conflict));
    assert_eq!(
        reads.dispatch(&mut db, "workspace:get", &selector, &|| Ok(())),
        Err(Error::Conflict)
    );
    db.execute(
        "UPDATE workspaces SET worktree_path='/synthetic/changed' WHERE id='second'",
        [],
    )
    .unwrap();
    assert_eq!(run(&mut db, &mut reads).unwrap(), before);
}

#[test]
fn offline_previews_cannot_connect_to_github() {
    let (_temp, mut db, mut reads) = fixture();
    assert_eq!(
        reads.dispatch(&mut db, "github:connectGhCli", &json!({}), &|| Ok(())),
        Err(Error::Invalid)
    );
}

#[test]
#[ignore = "requires Node 22 and npm rebuild better-sqlite3"]
fn node_read_and_settings_parity() {
    let output = Command::new("node")
        .current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.."))
        .args(["--import", "tsx", "scripts/runtime-parity/reads.ts"])
        .output()
        .unwrap();
    assert!(output.status.success(), "Node read oracle failed");
    let observations: Vec<Value> = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(observations.len(), 50, "incomplete Node read replay");
    let (_temp, mut db, mut reads) = fixture();
    let mut tokens = std::collections::HashMap::new();
    for (index, item) in observations.into_iter().enumerate() {
        let channel = item["channel"].as_str().unwrap();
        let mut arg = item["arg"].clone();
        if arg["token"] == "current" {
            arg["token"] = tokens.get(channel).cloned().expect("missing lease");
        }
        let result = reads.dispatch(&mut db, channel, &arg, &|| Ok(()));
        let actual = match result {
            Ok(mut reply) => {
                if matches!(
                    channel,
                    crate::offline_agents::ROUTE
                        | crate::offline_integrations::ROUTE
                        | crate::offline_environment::ROUTE
                ) {
                    let token = reply
                        .value
                        .as_object_mut()
                        .unwrap()
                        .remove("token")
                        .unwrap();
                    assert!(crate::offline_agents::valid_token(token.as_str().unwrap()));
                    assert_ne!(
                        tokens.insert(channel.to_owned(), token.clone()),
                        Some(token)
                    );
                }
                json!({"value":reply.value,"events":reply.events})
            }
            Err(Error::Invalid) => json!({"error":"invalid_input"}),
            Err(Error::NotFound) => json!({"error":"not_found"}),
            Err(Error::Conflict) => json!({"error":"conflict"}),
            Err(other) => panic!("unexpected {channel} error: {other:?}"),
        };
        let expected = if item.get("error").is_some() {
            json!({"error":item["error"]})
        } else {
            json!({"value":item["value"],"events":item["events"]})
        };
        // Avoid printing entire dashboards on failure.
        if actual != expected {
            for field in ["catalog", "metrics", "periodComparisons"] {
                if let Some(rows) = expected["value"][field].as_array() {
                    for (i, row) in rows.iter().enumerate() {
                        assert_eq!(
                            &actual["value"][field][i], row,
                            "Node observation {index} ({channel}) {field}[{i}]"
                        );
                    }
                }
            }
            panic!("Node observation {index} ({channel}) differs");
        }
    }
    reads.retire();
}

#[test]
fn ordinary_service_table_does_not_imply_private_grants() {
    let (_temp, mut db, mut reads) = fixture();
    for name in [
        "github:findOpenPr",
        "github:getPrWorkspace",
        "github:getPrActivityPage",
        "github:listWorkspacePrs",
        "knowledge:config",
        "knowledge:search",
        "knowledge:rejectProposal",
        "knowledge:acceptProposal",
        "run:list",
        "run:start",
        "run:stop",
        "notifications:previewSound",
        "__harness:fixtureKnowledgeEnabled",
    ] {
        assert_eq!(
            reads.dispatch(
                &mut db,
                name,
                &json!({"projectId":"dev-project"}),
                &|| panic!("private grant")
            ),
            Err(Error::Invalid)
        );
    }
}
