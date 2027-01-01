//! Only internal envelopes from the verified checkout owner qualify here.
use super::{Error, Reply, Result};
use crate::{
    analytics,
    analytics_projection::{coverage, delta},
    diff, offline_github,
};
use serde_json::{json, Value};

#[derive(Default)]
struct Tickets {
    feed: u64,
    latest: [u64; 3],
}
fn positive(v: &Value) -> Result<u64> {
    v.as_u64()
        .filter(|n| (1..=diff::MAX_SAFE).contains(n))
        .ok_or(Error::Invalid)
}
impl Tickets {
    fn reserve(&mut self, p: &Value, index: usize) -> Result<()> {
        let feed = positive(&p["feed"])?;
        let ticket = positive(&p["ticket"])?;
        if self.feed > feed || self.latest[index] >= ticket {
            return Err(Error::Conflict);
        }
        self.feed = feed;
        self.latest[index] = ticket;
        Ok(())
    }
}
#[derive(Default)]
pub(super) struct Previews {
    github: Tickets,
    analytics: Tickets,
    epoch: Option<u64>,
}
impl Previews {
    pub(super) fn github(&mut self, name: &str, p: &Value) -> Result<Reply> {
        let read = offline_github::Read::parse(name).ok_or(Error::Invalid)?;
        if !diff::exact(p, &["feed", "ticket", "arg"]) || read.arg() != p["arg"] {
            return Err(Error::Invalid);
        }
        self.github.reserve(p, read as usize)?;
        read.expected().map(Reply::new).ok_or(Error::Internal)
    }

    pub(super) fn dashboard(&mut self, p: &Value) -> Result<Reply> {
        let arg = &p["arg"];
        if !diff::exact(p, &["feed", "ticket", "epoch", "arg"]) || !analytics::valid_request(arg) {
            return Err(Error::Invalid);
        }
        let epoch = positive(&p["epoch"])?;
        let all = arg["scope"]["kind"] == "all";
        if self.epoch.is_some_and(|e| e != epoch) {
            return Err(Error::Conflict);
        }
        self.analytics.reserve(p, usize::from(all))?;
        self.epoch = Some(epoch);
        let start = arg["startAt"].as_u64().ok_or(Error::Invalid)?;
        let end = arg["endAt"].as_u64().ok_or(Error::Invalid)?;
        let prior = start.saturating_sub(end - start);
        let db = rusqlite::Connection::open_in_memory().map_err(|_| Error::Internal)?;
        db.pragma_update(None, "query_only", true)
            .map_err(|_| Error::Internal)?;
        let current = super::facts::Facts::query(&db, epoch, all, start, end)?;
        let previous_period = super::facts::Facts::query(&db, epoch, all, prior, start)?;
        let catalog: Vec<Value> =
            serde_json::from_str(include_str!("catalog.json")).map_err(|_| Error::Internal)?;
        let mut metrics = vec![];
        let mut periods = vec![];
        for def in &catalog {
            let id = def["id"].as_str().ok_or(Error::Internal)?;
            let (eligible, observed, value) = current.metric(id);
            let (bounded, percentage, status) = coverage(eligible, observed as i64);
            let mut c = json!({"eligible":eligible,"observed":bounded,"percentage":number(Some(percentage)),"status":status});
            if id.starts_with("health.") {
                c["note"] = json!("Process-lifetime health snapshot is not connected.")
            } else if let Some(note) = def.get("unavailableReason") {
                c["note"] = note.clone()
            }
            let evidence = match id {
                "context.compaction_duration" | "context.compaction_reduction" => json!("measured"),
                _ => def["evidence"].clone(),
            };
            metrics.push(json!({"metricId":id,"evidence":evidence,"unit":def["unit"],"value":number(value),"coverage":c}));
            if all {
                let previous = previous_period.metric(id).2;
                periods.push(json!({"metricId":id,"unit":def["unit"],"current":number(value),"previous":number(previous),"delta":number(delta(value,previous))}));
            }
        }
        let mut result = json!({"schemaVersion":2,"scope":arg["scope"],"range":{"startAt":start,"endAt":end},"previousRange":null,"catalog":catalog,"metrics":metrics});
        if all {
            result["previousRange"] = json!({"startAt":prior,"endAt":start});
            result["periodComparisons"] = Value::Array(periods);
        }
        if !analytics::valid_reply(arg, &result) {
            return Err(Error::Internal);
        }
        Ok(Reply::new(result))
    }
}
fn number(value: Option<f64>) -> Value {
    match value {
        Some(v) if v.fract() == 0.0 => json!(v as i64),
        _ => json!(value),
    }
}
