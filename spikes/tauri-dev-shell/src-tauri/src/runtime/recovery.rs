//! Pre-admission recovery only. There is no provider, IPC or scheduler here.
use rusqlite::{Connection, Result, Transaction, TransactionBehavior};
use std::collections::BTreeSet;

struct WorkspaceStatusManager<'a>(&'a Transaction<'a>);

impl WorkspaceStatusManager<'_> {
    fn interrupt_if_working(&self, workspace: &str) -> Result<()> {
        self.0.execute(
            "UPDATE workspaces SET status='needs_attention'
             WHERE id=?1 AND status='working' AND archived_at IS NULL",
            [workspace],
        )?;
        // Startup has no subscribers. No pre-commit notifications can escape.
        Ok(())
    }
}

pub(super) fn reconcile(
    db: &mut Connection,
    now: i64,
    verify: impl Fn(&Transaction<'_>) -> Result<()>,
) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    verify(&tx)?;
    let affected = {
        // Mirror TurnsRepo.reconcileInterruptedChats. Null contexts include
        // closed tabs and scheduled runs, which must never be resumed here.
        let mut statement = tx.prepare(
            "UPDATE turns SET status='interrupted',
                ended_at=max(started_at,min(?1,coalesce(
                   (SELECT max(ts) FROM events WHERE turn_id=turns.id),started_at)))
             WHERE status='streaming' AND context_id IS NOT NULL AND reverted_at IS NULL
             RETURNING workspace_id",
        )?;
        let rows = statement.query_map([now], |row| row.get::<_, String>(0))?;
        rows.collect::<Result<BTreeSet<_>>>()?
    };
    let statuses = WorkspaceStatusManager(&tx);
    for id in affected {
        statuses.interrupt_if_working(&id)?;
    }
    verify(&tx)?;
    tx.commit()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::storage;
    use rusqlite::Error;
    use std::cell::Cell;

    fn fixture() -> Connection {
        let mut db = Connection::open_in_memory().unwrap();
        storage::fixture_schema(&mut db).unwrap();
        db.execute_batch(include_str!(
            "../../../../../scripts/runtime-parity/recovery.sql"
        ))
        .unwrap();
        db
    }

    fn count(db: &Connection, sql: &str) -> i64 {
        db.query_row(sql, [], |row| row.get(0)).unwrap()
    }

    #[test]
    fn reconciles_only_manual_turns_once_and_clamps_event_times() {
        let mut db = fixture();
        reconcile(&mut db, 200, |_| Ok(())).unwrap();
        let turns = db
            .prepare("SELECT id,status,ended_at FROM turns ORDER BY id")
            .unwrap()
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<i64>>(2)?,
                ))
            })
            .unwrap()
            .collect::<Result<Vec<_>>>()
            .unwrap();
        let expected: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../../scripts/runtime-parity/recovery.json"
        ))
        .unwrap();
        assert_eq!(serde_json::json!(turns), expected["turns"]);
        let statuses = db
            .prepare("SELECT id,status FROM workspaces ORDER BY id")
            .unwrap()
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .unwrap()
            .collect::<Result<Vec<_>>>()
            .unwrap();
        assert_eq!(serde_json::json!(statuses), expected["workspaces"]);
        assert_eq!(count(&db, "SELECT count(*) FROM events"), 4);
        let writes = db.total_changes();
        reconcile(&mut db, 1000, |_| Ok(())).unwrap();
        assert_eq!(db.total_changes(), writes);
    }

    #[test]
    fn revoked_ownership_rolls_back_turns_and_status_together() {
        let mut db = fixture();
        let checked = Cell::new(false);
        assert!(reconcile(&mut db, 200, |tx| {
            if checked.replace(true) {
                assert_eq!(
                    count(tx, "SELECT count(*) FROM turns WHERE status='interrupted'"),
                    5
                );
                return Err(Error::InvalidQuery);
            }
            Ok(())
        })
        .is_err());
        assert!(checked.get());
        assert_eq!(
            count(&db, "SELECT count(*) FROM turns WHERE status='interrupted'"),
            0
        );
        assert_eq!(
            count(
                &db,
                "SELECT count(*) FROM workspaces WHERE status='needs_attention'"
            ),
            0
        );
    }
}
