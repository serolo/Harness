//! Fixed non-personal rows from devShellAnalyticsSeed. Keep the aggregate
//! independent of the acceptance table in analytics::valid_reply.
use super::{Error, Result};
use crate::analytics_projection::coverage;
use rusqlite::{params, Connection};

pub(super) struct Facts {
    total: u64,
    completed: u64,
    error: u64,
    interrupted: u64,
    inputs: u64,
    output: u64,
    reported: u64,
    completed_tokens: u64,
    cost: u64,
}

impl Facts {
    pub(super) fn query(
        db: &Connection,
        epoch: u64,
        all: bool,
        start: u64,
        end: u64,
    ) -> Result<Self> {
        db.query_row(
            "WITH turns(started,sibling,status,input,output,cost) AS (VALUES
            (?1-7776000000,0,'completed',50,0,25000),
            (?1,0,'completed',100,20,125000),
            (?1,0,'error',NULL,0,NULL),
            (?1,1,'completed',200,40,250000),
            (?1,1,'interrupted',300,60,NULL))
            SELECT count(*),count(*) FILTER(WHERE status='completed'),
                count(*) FILTER(WHERE status='error'),count(*) FILTER(WHERE status='interrupted'),
                coalesce(sum(input),0),coalesce(sum(output),0),count(input),
                coalesce(sum(input+output) FILTER(WHERE status='completed'),0),coalesce(sum(cost),0)
            FROM turns WHERE started>=?2 AND started<?3 AND (?4 OR sibling=0)",
            params![epoch, start, end, all],
            |r| {
                Ok(Self {
                    total: r.get(0)?,
                    completed: r.get(1)?,
                    error: r.get(2)?,
                    interrupted: r.get(3)?,
                    inputs: r.get(4)?,
                    output: r.get(5)?,
                    reported: r.get(6)?,
                    completed_tokens: r.get(7)?,
                    cost: r.get(8)?,
                })
            },
        )
        .map_err(|_| Error::Internal)
    }
    pub(super) fn metric(&self, id: &str) -> (u64, u64, Option<f64>) {
        let n = self.total;
        let k = self.completed;
        let count = |v: u64| (n, n, Some(v as f64));
        let ratio = |eligible: u64, observed: u64| {
            (
                eligible,
                observed,
                (eligible > 0).then(|| coverage(eligible, observed as i64).1),
            )
        };
        let mean = |sum: u64| (k, k, (k > 0).then(|| (sum as f64 / k as f64).round()));
        match id {
            "turns.total" => count(n),
            "turns.completed" => count(k),
            "turns.error" => count(self.error),
            "turns.interrupted" => count(self.interrupted),
            "turns.watchdog" | "knowledge.extractions" => (n, 0, Some(0.)),
            "tokens.input" => (
                n,
                self.reported,
                (self.reported > 0).then_some(self.inputs as f64),
            ),
            "tokens.output" => (n, n, (n > 0).then_some(self.output as f64)),
            "tokens.per_completed_turn" => mean(self.completed_tokens),
            "cost.estimated" => (n, k, (k > 0).then_some(self.cost as f64)),
            "cost.per_completed_turn" => mean(self.cost),
            "coverage.priced_turns" => ratio(n, k),
            "coverage.usage_reported" => ratio(n, n),
            "coverage.models" | "coverage.turn_spans" => ratio(n, 0),
            "coverage.post_turn" => ratio(n * 4, 0),
            "tokens.cache_read" | "tokens.cache_write" | "latency.turn_p50"
            | "latency.turn_p95" => (n, 0, None),
            _ if id.starts_with("errors.") || id.starts_with("post_turn.") => (n, 0, None),
            "workers.calls"
            | "workers.completed"
            | "workers.fallback"
            | "workers.failed"
            | "workers.cancelled"
            | "workers.estimated_coordinator_tokens_avoided"
            | "scheduled.done"
            | "scheduled.missed"
            | "scheduled.error"
            | "scheduled.limit_resume"
            | "agents.runs"
            | "agents.completed"
            | "agents.failed"
            | "agents.cancelled"
            | "agents.dispatches"
            | "agents.dispatch_failed" => (0, 0, Some(0.0)),
            _ => (0, 0, None),
        }
    }
}
