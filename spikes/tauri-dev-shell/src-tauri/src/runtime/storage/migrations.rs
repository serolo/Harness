//! Port of src/main/db/migrations/index.ts. Keep the shipped SQL text, including
//! internal whitespace and comments, for sqlite_schema comparisons. The original
//! per-version rollback notes apply unchanged. No schema version is added here.
use rusqlite::{params, Connection, OptionalExtension, Result};
use uuid::Uuid;

enum Step {
    // Run once, even if some of the DDL already exists (notably the 0016 backfill).
    Once(fn(&Connection) -> Result<()>),
    // Probe on every open, including versions whose marker already advanced.
    Repair(fn(&Connection) -> Result<()>),
}

use Step::{Once, Repair};

// Order matters. The two steps at both 8 and 15 have independent transactions.
const REGISTRY: &[(i64, Step)] = &[
    (
        1,
        Once(|db| db.execute_batch(include_str!("migrations/0001_core.sql"))),
    ),
    (
        3,
        Once(|db| db.execute_batch(include_str!("migrations/0003_turns_events.sql"))),
    ),
    (
        5,
        Once(|db| db.execute_batch(include_str!("migrations/0005_diff_review.sql"))),
    ),
    (
        6,
        Once(|db| db.execute_batch(include_str!("migrations/0006_integrations.sql"))),
    ),
    (
        7,
        Once(|db| db.execute_batch(include_str!("migrations/0007_workspace_pr.sql"))),
    ),
    (
        8,
        Repair(|db| {
            create_table(
                db,
                "scheduled_tasks",
                include_str!("migrations/0008_scheduled_tasks.sql"),
            )
        }),
    ),
    (
        8,
        Repair(|db| {
            if !column(db, "workspaces", "location")? {
                db.execute_batch(include_str!("migrations/0008_workspace_location.sql"))?;
            }
            Ok(())
        }),
    ),
    (
        9,
        Repair(|db| {
            add_columns(
                db,
                "workspaces",
                &[
                    ("is_unread", "INTEGER NOT NULL DEFAULT 0"),
                    ("is_pinned", "INTEGER NOT NULL DEFAULT 0"),
                ],
            )
        }),
    ),
    (
        10,
        Repair(|db| {
            if table(db, "turns")? && !column(db, "turns", "pricing_key")? {
                db.execute_batch(include_str!("migrations/0010_turn_billing.sql"))?;
            }
            Ok(())
        }),
    ),
    (
        11,
        Repair(|db| {
            create_table(
                db,
                "project_settings",
                include_str!("migrations/0011_project_settings.sql"),
            )
        }),
    ),
    (
        12,
        Repair(|db| add_columns(db, "scheduled_tasks", &[("harness_override", "TEXT NULL")])),
    ),
    (
        13,
        Repair(|db| {
            add_columns(
                db,
                "scheduled_tasks",
                &[("attachments_json", "TEXT NOT NULL DEFAULT '[]'")],
            )
        }),
    ),
    (
        14,
        Repair(|db| add_columns(db, "scheduled_tasks", &[("effort", "TEXT")])),
    ),
    (15, Repair(meta_agents)),
    (15, Repair(knowledge_budget)),
    (16, Once(chat_contexts)),
    (
        17,
        Repair(|db| {
            if table(db, "projects")? && !column(db, "projects", "directory_name")? {
                db.execute_batch(include_str!("migrations/0017_project_directory_name.sql"))?;
            }
            Ok(())
        }),
    ),
    (18, Repair(live_workspace_names)),
    (19, Repair(skill_usage)),
    (
        20,
        Repair(|db| {
            add_columns(
                db,
                "workspaces",
                &[
                    ("jira_site", "TEXT"),
                    ("jira_issue_key", "TEXT"),
                    ("jira_issue_title", "TEXT"),
                    ("jira_issue_status", "TEXT"),
                    ("jira_attached_at", "INTEGER"),
                    ("jira_refreshed_at", "INTEGER"),
                ],
            )
        }),
    ),
    (
        21,
        Repair(|db| {
            create_table(
                db,
                "worker_invocations",
                include_str!("migrations/0021_worker_delegation.sql"),
            )
        }),
    ),
    (
        22,
        Repair(|db| {
            if table(db, "chat_contexts")? {
                add_columns(
                    db,
                    "chat_contexts",
                    &[
                        (
                            "fork_session",
                            "INTEGER NOT NULL DEFAULT 0 CHECK(fork_session IN (0, 1))",
                        ),
                        ("initial_harness", "TEXT"),
                        ("initial_model", "TEXT"),
                    ],
                )?;
            }
            Ok(())
        }),
    ),
    (
        23,
        Repair(|db| {
            create_table(
                db,
                "observability_spans",
                include_str!("migrations/0023_observability_spans.sql"),
            )
        }),
    ),
    (
        24,
        Repair(|db| {
            if table(db, "projects")? {
                add_columns(db, "projects", &[("archived_at", "INTEGER")])?;
            }
            Ok(())
        }),
    ),
    (
        25,
        Repair(|db| {
            if table(db, "worker_invocations")?
                && !index(db, "idx_worker_invocations_workspace_created")?
            {
                db.execute_batch(include_str!("migrations/0025_workspace_worker_metrics.sql"))?;
            }
            Ok(())
        }),
    ),
    (26, Repair(analytics_indexes)),
    (27, Repair(usage_coach)),
    // Reserved by the local Evidence Review preview. Never drop existing records.
    (28, Once(|_| Ok(()))),
];

pub(super) fn migrate(db: &mut Connection) -> Result<()> {
    let mut current: i64 = db.pragma_query_value(None, "user_version", |row| row.get(0))?;
    for (version, step) in REGISTRY {
        let apply = match step {
            Once(_) if current >= *version => continue,
            Once(apply) | Repair(apply) => apply,
        };
        // Probe and repair from the same snapshot. On any failure dropping the
        // transaction rolls back both schema edits and the version marker.
        let tx = db.transaction()?;
        apply(&tx)?;
        if current < *version {
            tx.pragma_update(None, "user_version", version)?;
        }
        tx.commit()?;
        current = current.max(*version);
    }
    Ok(())
}

fn table(db: &Connection, name: &str) -> Result<bool> {
    db.prepare_cached("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")?
        .exists([name])
}

fn index(db: &Connection, name: &str) -> Result<bool> {
    db.prepare_cached("SELECT 1 FROM sqlite_master WHERE type='index' AND name=?")?
        .exists([name])
}

fn column(db: &Connection, table: &str, name: &str) -> Result<bool> {
    db.prepare_cached("SELECT 1 FROM pragma_table_info(?) WHERE name=?")?
        .exists([table, name])
}

fn create_table(db: &Connection, name: &str, sql: &'static str) -> Result<()> {
    if !table(db, name)? {
        db.execute_batch(sql)?;
    }
    Ok(())
}

// SQLite cannot bind identifiers. All DDL fragments originate from this registry.
fn add_columns(
    db: &Connection,
    table: &'static str,
    definitions: &[(&'static str, &'static str)],
) -> Result<()> {
    for &(name, definition) in definitions {
        if !column(db, table, name)? {
            db.execute_batch(&format!(
                "ALTER TABLE {table} ADD COLUMN {name} {definition};"
            ))?;
        }
    }
    Ok(())
}

fn meta_agents(db: &Connection) -> Result<()> {
    if !table(db, "agent_runs")?
        || !table(db, "agent_dispatches")?
        || !index(db, "agent_runs_project_created_idx")?
        || !index(db, "agent_runs_status_idx")?
        || !index(db, "agent_dispatches_run_created_idx")?
        || !index(db, "agent_dispatches_status_idx")?
    {
        db.execute_batch(include_str!("migrations/0015_meta_agents.sql"))?;
    }
    add_columns(
        db,
        "scheduled_tasks",
        &[
            ("agent_id", "TEXT"),
            ("agent_name", "TEXT"),
            ("agent_revision", "TEXT"),
            ("agent_snapshot_json", "TEXT"),
            ("agent_snapshot_digest", "TEXT"),
            ("meta_run_id", "TEXT REFERENCES agent_runs(id)"),
        ],
    )?;
    add_columns(
        db,
        "agent_dispatches",
        &[
            (
                "debate_stage",
                "TEXT CHECK (debate_stage IN ('partner','critique'))",
            ),
            ("debate_round", "INTEGER CHECK (debate_round >= 0)"),
        ],
    )
}

fn knowledge_budget(db: &Connection) -> Result<()> {
    // JSON.parse keeps the last occurrence of repeated object keys.
    // SQLite json_extract instead selects the first match.
    if !table(db, "project_settings")? {
        return Ok(());
    }
    let rows = db
        .prepare("SELECT project_id,settings_json FROM project_settings")?
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<Result<Vec<_>>>()?;
    for (id, raw) in rows {
        let Ok(mut settings) = serde_json::from_str::<serde_json::Value>(&raw) else {
            continue;
        };
        if let Some(budget) = settings.pointer_mut("/knowledge/search/max_context_tokens") {
            if budget.as_f64() == Some(12_000.0) {
                *budget = 4000.into();
                db.execute(
                    "UPDATE project_settings SET settings_json=?1 WHERE project_id=?2",
                    params![settings.to_string(), id],
                )?;
            }
        }
    }
    Ok(())
}

fn chat_contexts(db: &Connection) -> Result<()> {
    create_table(
        db,
        "chat_contexts",
        include_str!("migrations/0016_chat_contexts.sql"),
    )?;
    if !table(db, "turns")? {
        return Ok(());
    }
    if !column(db, "turns", "context_id")? {
        db.execute_batch(include_str!("migrations/0016_assign_contexts.sql"))?;
    }
    // Ignore NULL task links or NOT IN would skip every legacy manual turn.
    let manual = if table(db, "scheduled_tasks")? {
        "AND id NOT IN (SELECT turn_id FROM scheduled_tasks WHERE turn_id IS NOT NULL)"
    } else {
        ""
    };
    let mut select = db.prepare(&format!(
        "SELECT DISTINCT workspace_id FROM turns WHERE context_id IS NULL {manual}"
    ))?;
    let workspaces = select
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>>>()?;
    if workspaces.is_empty() {
        return Ok(());
    }
    let mut insert = db.prepare(
        "INSERT INTO chat_contexts (id,workspace_id,label,initial_session_id,position,created_at)
         VALUES (?,?,'Untitled',NULL,0,?)",
    )?;
    let mut adopt = db.prepare(&format!(
        "UPDATE turns SET context_id=? WHERE workspace_id=? AND context_id IS NULL {manual}"
    ))?;
    let now: i64 = db.query_row(
        "SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER)",
        [],
        |r| r.get(0),
    )?;
    for workspace in workspaces {
        let id = Uuid::now_v7().to_string();
        insert.execute(params![id, workspace, now])?;
        adopt.execute(params![id, workspace])?;
    }
    Ok(())
}

fn live_workspace_names(db: &Connection) -> Result<()> {
    if !table(db, "workspaces")? {
        return Ok(());
    }
    for name in ["project_id", "name", "status"] {
        if !column(db, "workspaces", name)? {
            return Ok(());
        }
    }
    let sql: Option<String> = db
        .query_row(
            "SELECT coalesce(sql,'') FROM sqlite_master WHERE type='index' AND name=?",
            ["uidx_workspaces_project_id_name"],
            |row| row.get(0),
        )
        .optional()?;
    let normalized = sql
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase();
    if !normalized.contains("where status <> 'archived'") {
        db.execute_batch(include_str!("migrations/0018_live_workspace_names.sql"))?;
    }
    Ok(())
}

fn skill_usage(db: &Connection) -> Result<()> {
    if !table(db, "agent_runs")? && !table(db, "agent_dispatches")? {
        return Ok(());
    }
    const DEFAULT: &str = r#"TEXT NOT NULL DEFAULT '{"reported":false,"skills":[]}'"#;
    add_columns(
        db,
        "agent_runs",
        &[("coordinator_skill_usage_json", DEFAULT)],
    )?;
    add_columns(db, "agent_dispatches", &[("skill_usage_json", DEFAULT)])
}

fn analytics_indexes(db: &Connection) -> Result<()> {
    for (name, table_name, first, second) in [
        (
            "idx_turns_workspace_started",
            "turns",
            "workspace_id",
            "started_at",
        ),
        (
            "idx_scheduled_tasks_workspace_updated",
            "scheduled_tasks",
            "workspace_id",
            "updated_at",
        ),
        (
            "idx_agent_runs_source_workspace_created",
            "agent_runs",
            "source_workspace_id",
            "created_at",
        ),
        (
            "idx_agent_dispatches_created_run",
            "agent_dispatches",
            "created_at",
            "run_id",
        ),
    ] {
        if table(db, table_name)?
            && column(db, table_name, first)?
            && column(db, table_name, second)?
            && !index(db, name)?
        {
            db.execute_batch(&format!(
                "CREATE INDEX IF NOT EXISTS {name} ON {table_name}({first}, {second})"
            ))?;
        }
    }
    Ok(())
}

fn usage_coach(db: &Connection) -> Result<()> {
    const TABLES: [&str; 2] = ["usage_coach_preferences", "usage_coach_explanations"];
    for name in TABLES {
        if !table(db, name)?
            || !column(db, name, "evidence_digest")?
            || !column(db, name, "pricing_version")?
        {
            db.execute_batch(include_str!("migrations/0027_usage_coach.sql"))?;
            break;
        }
    }
    // Earlier builds require nullable additions for preexisting rows.
    const METADATA: &[(&str, &str)] = &[
            ("evidence_digest", "TEXT\n         CHECK(evidence_digest IS NULL OR length(evidence_digest) BETWEEN 16 AND 128)"),
            ("pricing_version", "TEXT\n         CHECK(pricing_version IS NULL OR length(pricing_version) BETWEEN 1 AND 128)"),
    ];
    for name in TABLES {
        add_columns(db, name, METADATA)?;
    }
    Ok(())
}
