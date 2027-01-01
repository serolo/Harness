//! Read tickets and the narrow version-2 overview admitted by the ordinary
//! disposable shell. No panel, trace, path or private envelope is public.
use crate::{
    analytics_projection::{coverage, delta},
    diff::{self, exact, Scope},
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub const DASHBOARD: &str = "observability:dashboard";
const DAY_MS: u64 = 86_400_000;
const MAX_RANGE_MS: u64 = 366 * DAY_MS;
// Largest exercised payload is 51,831 bytes. Leave 2 KiB for framing,
// authentication and the fixed request ID within a 56 KiB route budget.
pub const MAX_FRAME_BYTES: usize = 56 * 1024;
const MAX_PAYLOAD: usize = MAX_FRAME_BYTES - 2 * 1024;
const METRICS: usize = 107;
// SHA-256 of compact recursively key-sorted LOCAL_ANALYTICS_METRIC_DEFINITIONS.
// Tests import the authoritative catalog so edits require explicit review.
const CATALOG_SHA256: &str = "c10c3b15f9ad392c95d37392619dc6d4d2c1ffe279b6bb2fdc379443e59826db";

pub(crate) fn valid_request(arg: &Value) -> bool {
    let (Some(start), Some(end)) = (arg["startAt"].as_u64(), arg["endAt"].as_u64()) else {
        return false;
    };
    exact(arg, &["scope", "startAt", "endAt", "comparison"])
        && end <= diff::MAX_SAFE
        && start < end
        && end - start <= MAX_RANGE_MS
        && ((arg["scope"] == json!({"kind":"all"}) && arg["comparison"] == "previous_period")
            || (arg["scope"] == json!({"kind":"workspace","workspaceId":diff::WORKSPACE})
                && arg["comparison"] == "none"))
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Ticket {
    pub scope: Scope,
    pub sequence: u64,
    global: bool,
    start: u64,
    end: u64,
}

impl Ticket {
    pub fn arg(self) -> Value {
        let (scope, comparison) = if self.global {
            (json!({"kind":"all"}), "previous_period")
        } else {
            (
                json!({"kind":"workspace","workspaceId":diff::WORKSPACE}),
                "none",
            )
        };
        json!({"scope":scope,"startAt":self.start,"endAt":self.end,"comparison":comparison})
    }

    // The only permitted populations are the two simultaneous groups and
    // one historical sample. Check both intervals against the launch anchor,
    // so even a self-consistent reply from a different month cannot pass.
    pub fn matches_epoch(self, epoch: u64, dashboard: &Value) -> bool {
        let Some(older) = epoch.checked_sub(90 * DAY_MS) else {
            return false;
        };
        let count = |range: std::ops::Range<u64>| {
            let group = if self.global { 4 } else { 2 };
            u64::from(range.contains(&epoch)) * group + u64::from(range.contains(&older))
        };
        let previous = self.start.saturating_sub(self.end - self.start)..self.start;
        dashboard["metrics"][0]["value"] == count(self.start..self.end)
            && (!self.global || dashboard["periodComparisons"][0]["previous"] == count(previous))
    }
}

#[derive(Default)]
pub struct Ledger {
    sequence: u64,
    usage: Option<Ticket>,
    metrics: Option<Ticket>,
}

impl Ledger {
    fn slot(&mut self, global: bool) -> &mut Option<Ticket> {
        if global {
            &mut self.usage
        } else {
            &mut self.metrics
        }
    }

    fn reserve(&mut self, scope: Option<Scope>, arg: &Value) -> Option<Ticket> {
        if !valid_request(arg) {
            return None;
        }
        let global = arg["scope"]["kind"] == "all";
        *self.slot(global) = None;
        let scope = scope?;
        if !(1..=diff::MAX_SAFE).contains(&(scope.0 as u64)) || scope.1 == 0 {
            return None;
        }
        self.sequence = self
            .sequence
            .checked_add(1)
            .filter(|s| *s <= diff::MAX_SAFE)?;
        let ticket = Ticket {
            scope,
            sequence: self.sequence,
            global,
            start: arg["startAt"].as_u64()?,
            end: arg["endAt"].as_u64()?,
        };
        *self.slot(global) = Some(ticket);
        Some(ticket)
    }

    pub fn admit(&mut self, scope: Option<Scope>, arg: &Value) -> Option<(Ticket, diff::Permit)> {
        let ticket = self.reserve(scope, arg)?;
        let Some(permit) = diff::try_acquire() else {
            self.fail(ticket);
            return None;
        };
        Some((ticket, permit))
    }

    pub fn retire(&mut self, owner: impl Fn(Scope) -> bool) {
        for slot in [&mut self.usage, &mut self.metrics] {
            if slot.is_some_and(|t| owner(t.scope)) {
                *slot = None;
            }
        }
    }

    pub fn current(&mut self, t: Ticket) -> bool {
        *self.slot(t.global) == Some(t)
    }

    pub fn fail(&mut self, t: Ticket) {
        if self.current(t) {
            *self.slot(t.global) = None;
        }
    }

    pub fn accept(&mut self, t: Ticket, dashboard: &Value) -> bool {
        if !self.current(t) {
            return false;
        }
        self.fail(t);
        valid_reply(&t.arg(), dashboard)
    }
}

fn valid_catalog(catalog: &Value) -> bool {
    let mut canonical = catalog.clone();
    canonical.sort_all_objects();
    serde_json::to_vec(&canonical)
        .is_ok_and(|bytes| format!("{:x}", Sha256::digest(bytes)) == CATALOG_SHA256)
}

// Independent acceptance bounds for each possible population size. These
// are reviewed overview values, never input rows or a substitute for SQLite.
// All other measures in this fixture are unavailable or zero counts.
fn sample(id: &str, turns: u64) -> (u64, u64, Option<f64>) {
    // Indexed by the verified total (empty, old, Development, Development
    // with history, all, all with history).
    let index = turns as usize;
    let completed = [0, 1, 1, 2, 2, 3][index];
    let error = u64::from(turns >= 2);
    let interrupted = u64::from(turns >= 4);
    let measured = |eligible, observed, value: u64| {
        (eligible, observed, (observed > 0).then_some(value as f64))
    };
    let ratio = |eligible: u64, observed: u64| {
        (
            eligible,
            observed,
            (eligible > 0).then(|| coverage(eligible, observed as i64).1),
        )
    };
    match id {
        "turns.total" => (turns, turns, Some(turns as f64)),
        "turns.completed" => (turns, turns, Some(completed as f64)),
        "turns.error" => (turns, turns, Some(error as f64)),
        "turns.interrupted" => (turns, turns, Some(interrupted as f64)),
        "turns.watchdog" | "knowledge.extractions" => (turns, 0, Some(0.0)),
        "tokens.input" => measured(turns, turns - error, [0, 50, 100, 150, 600, 650][index]),
        "tokens.output" => measured(turns, turns, [0, 0, 20, 20, 120, 120][index]),
        "tokens.per_completed_turn" => {
            measured(completed, completed, [0, 50, 120, 85, 180, 137][index])
        }
        "cost.estimated" => measured(
            turns,
            completed,
            [0, 25_000, 125_000, 150_000, 375_000, 400_000][index],
        ),
        "cost.per_completed_turn" => measured(
            completed,
            completed,
            [0, 25_000, 125_000, 75_000, 187_500, 133_333][index],
        ),
        "coverage.priced_turns" => ratio(turns, completed),
        "coverage.usage_reported" => ratio(turns, turns),
        "coverage.models" | "coverage.turn_spans" => ratio(turns, 0),
        "coverage.post_turn" => ratio(turns * 4, 0),
        "tokens.cache_read" | "tokens.cache_write" | "latency.turn_p50" | "latency.turn_p95" => {
            (turns, 0, None)
        }
        _ if id.starts_with("errors.") || id.starts_with("post_turn.") => (turns, 0, None),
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

fn matches_number(value: &Value, expected: Option<f64>) -> bool {
    match expected {
        Some(n) => value.as_f64() == Some(n),
        None => value.is_null(),
    }
}

fn valid_metric(def: &Value, metric: &Value, turns: u64) -> bool {
    let Some(id) = def["id"].as_str() else {
        return false;
    };
    let evidence = match id {
        "context.compaction_duration" | "context.compaction_reduction" => "measured",
        _ => def["evidence"].as_str().unwrap_or_default(),
    };
    let note = if id.starts_with("health.") {
        Some("Process-lifetime health snapshot is not connected.")
    } else {
        def["unavailableReason"].as_str()
    };
    let (eligible, observed, expected) = sample(id, turns);
    let (bounded, percentage, status) = coverage(eligible, observed as i64);
    let c = &metric["coverage"];
    exact(
        metric,
        &["metricId", "evidence", "unit", "value", "coverage"],
    ) && metric["metricId"] == id
        && metric["unit"] == def["unit"]
        && metric["evidence"] == evidence
        && matches_number(&metric["value"], expected)
        && c.as_object()
            .is_some_and(|o| o.len() == 4 + usize::from(note.is_some()))
        && c["eligible"] == eligible
        && c["observed"] == bounded
        && c["percentage"].as_f64() == Some(percentage)
        && c["status"] == status
        && note.is_none_or(|s| c["note"] == s)
}

fn valid_period(metric: &Value, period: &Value, prior_turns: u64) -> bool {
    let Some(id) = metric["metricId"].as_str() else {
        return false;
    };
    let previous = sample(id, prior_turns).2;
    exact(
        period,
        &["metricId", "unit", "current", "previous", "delta"],
    ) && period["metricId"] == id
        && period["unit"] == metric["unit"]
        && period["current"] == metric["value"]
        && matches_number(&period["previous"], previous)
        && matches_number(&period["delta"], delta(metric["value"].as_f64(), previous))
}

pub(crate) fn valid_reply(arg: &Value, d: &Value) -> bool {
    if !valid_request(arg) || !serde_json::to_vec(d).is_ok_and(|v| v.len() <= MAX_PAYLOAD) {
        return false;
    }
    let global = arg["scope"]["kind"] == "all";
    let (Some(catalog), Some(metrics), Some(start), Some(end)) = (
        d["catalog"].as_array(),
        d["metrics"].as_array(),
        arg["startAt"].as_u64(),
        arg["endAt"].as_u64(),
    ) else {
        return false;
    };
    if !d
        .as_object()
        .is_some_and(|o| o.len() == 6 + usize::from(global))
        || d["schemaVersion"] != 2
        || d["scope"] != arg["scope"]
        || d["range"] != json!({"startAt":start,"endAt":end})
        || d.get("previousRange").is_none()
        || catalog.len() != METRICS
        || metrics.len() != METRICS
        || !valid_catalog(&d["catalog"])
    {
        return false;
    }
    let Some(turns) = metrics[0]["value"].as_u64() else {
        return false;
    };
    let valid_population = if global {
        matches!(turns, 0 | 1 | 4 | 5)
    } else {
        turns <= 3
    };
    if !valid_population
        || !catalog
            .iter()
            .zip(metrics)
            .all(|(def, m)| valid_metric(def, m, turns))
    {
        return false;
    }
    if !global {
        return d["previousRange"].is_null();
    }
    let Some(periods) = d["periodComparisons"]
        .as_array()
        .filter(|p| p.len() == METRICS)
    else {
        return false;
    };
    let Some(prior @ (0 | 1 | 4 | 5)) = periods[0]["previous"].as_u64() else {
        return false;
    };
    d["previousRange"] == json!({"startAt":start.saturating_sub(end-start),"endAt":start})
        && metrics
            .iter()
            .zip(periods)
            .all(|(m, p)| valid_period(m, p, prior))
}

#[cfg(test)]
#[path = "analytics_tests.rs"]
pub(crate) mod tests;
