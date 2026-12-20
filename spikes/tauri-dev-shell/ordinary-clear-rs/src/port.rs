//! The locked runner extracts live broker predicates into native.rs. Stamps
//! are storage-only in production and are modeled here for verification.
use serde_json::{Value, json};
use std::collections::HashSet;
include!("native.rs");

// Numeric encodings such as 3.0 become integers when serialized by JS.
fn wire_integer(value: &mut Value) -> Option<()> {
    let n = value.as_f64()?;
    if n.fract() != 0.0 || !(0.0..=9_007_199_254_740_991.0).contains(&n) {
        return None;
    }
    *value = json!(n as u64);
    Some(())
}

fn checked_turns<'a>(data: &'a Value, ids: &[&str]) -> Option<&'a [Value]> {
    let turns = data["turns"].as_array()?;
    let mut used: HashSet<&str> = ids.iter().copied().collect();
    if turns.len() > 32 {
        return None;
    }
    for (idx, t) in turns.iter().enumerate() {
        let id = t["id"].as_str()?;
        let events = t["events"].as_array()?;
        let message = &events.first()?["event"];
        let text = message["text"].as_str()?;
        if t.as_object()?.len() != 11
            || !chat::uuid(id)
            || !used.insert(id)
            || t["idx"] != idx
            || t["workspaceId"] != chat::PRIMARY
            || !(t.get("contextId") == Some(&Value::Null)
                || ids.contains(&t["contextId"].as_str()?))
            || t["mode"] != "default"
            || ["sessionId", "harness", "model"]
                .iter()
                .any(|key| t.get(*key) != Some(&Value::Null))
            || t["stamp"] == 0
            || !matches!(
                t["status"].as_str()?,
                "completed" | "interrupted" | "error" | "streaming"
            )
            || (t["status"] == "streaming"
                && (!t["stamp"].is_null() || t["contextId"].is_null() || idx + 1 != turns.len()))
            || events.len() != 1
            || message["kind"] != "user_message"
            || text.len() > 1024
            || text.chars().any(|c| c != '\n' && c.is_control())
            || text
                .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
                .is_empty()
        {
            return None;
        }
    }
    Some(turns)
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 65536 {
        return None;
    }
    let mut data: Value = serde_json::from_str(encoded).ok()?;
    wire_integer(data.get_mut("stamp")?)?;
    for tab in data.get_mut("tabs")?.as_array_mut()? {
        wire_integer(tab.get_mut("position")?)?;
        wire_integer(tab.get_mut("createdAt")?)?;
    }
    for turn in data.get_mut("turns")?.as_array_mut()? {
        wire_integer(turn.get_mut("idx")?)?;
        let stamp = turn.get_mut("stamp")?;
        if !stamp.is_null() {
            wire_integer(stamp)?;
        }
    }
    let tabs = data["tabs"].as_array()?;
    if data.as_object()?.len() != 6
        || !valid_membership(tabs)
        || data["stamp"] == 0
        || !matches!(
            data["status"].as_str()?,
            "idle" | "working" | "needs_attention"
        )
    {
        return None;
    }
    let target = match (data["scope"].as_str()?, data.get("contextId")?) {
        ("workspace", Value::Null) => None,
        ("context", Value::String(id)) if chat::uuid(id) => Some(id.as_str()),
        _ => return None,
    };
    let ids = tabs
        .iter()
        .map(|tab| tab["id"].as_str())
        .collect::<Option<Vec<_>>>()?;
    let turns = checked_turns(&data, &ids)?;
    let current = turns.iter().filter(|t| t["stamp"].is_null());
    let contexts = current
        .clone()
        .filter_map(|t| t["contextId"].as_str())
        .collect::<Vec<_>>();
    let detached = current.clone().any(|t| t["contextId"].is_null());
    let eligible = data["status"] == "idle"
        && !turns.iter().any(|t| t["status"] == "streaming")
        && ordinary_clear_eligible(target, &contexts, detached);
    let mut affected = Vec::new();
    let mut stamps = Vec::new();
    let mut visible = Vec::new();
    let mut remaining_detached = false;
    for t in turns {
        let context = t["contextId"].as_str();
        if !t["stamp"].is_null() {
            stamps.push(&t["stamp"]);
        } else if eligible && ordinary_clear_hides(target, context) {
            stamps.push(&data["stamp"]);
            affected.push(&t["id"]);
        } else {
            stamps.push(&Value::Null);
            if context.is_some() {
                visible.push(t);
            } else {
                remaining_detached = true;
            }
        }
    }
    let mut offers = Vec::new();
    let mut titles = Vec::new();
    for (tab, id) in tabs.iter().zip(ids) {
        let selected = visible
            .iter()
            .copied()
            .filter(|t| t["contextId"] == id)
            .cloned()
            .collect::<Vec<_>>();
        offers.push(ordinary_resume_source(&selected, id).map(str::to_owned));
        titles.push(tab["label"] == "Untitled" && selected.is_empty());
    }
    let retained_ids = turns.iter().map(|t| &t["id"]).collect::<Vec<_>>();
    let visible_ids = visible.iter().map(|t| &t["id"]).collect::<Vec<_>>();
    let next_index = turns.len();
    Some(
        json!([
            eligible,
            affected,
            retained_ids,
            stamps,
            visible_ids,
            remaining_detached,
            offers,
            titles,
            next_index
        ])
        .to_string(),
    )
}
