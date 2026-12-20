//! The isolated runner inserts the live broker predicates into native.rs.
//! This verification-only port models the Node owner's validated rows and
//! append decision. It cannot open storage, allocate IDs or consume a seed.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
include!("native.rs");

const MAX: u64 = 9_007_199_254_740_991;
fn integer(value: &mut Value) -> Option<u64> {
    let n = value.as_f64()?;
    if n.fract() != 0.0 || !(0.0..=MAX as f64).contains(&n) {
        return None;
    }
    *value = json!(n as u64);
    Some(n as u64)
}
fn tab_shape(row: &mut Value) -> Option<()> {
    integer(row.get_mut("position")?)?;
    if row.as_object()?.len() != 9
        || !chat::uuid(row["id"].as_str()?)
        || integer(row.get_mut("createdAt")?)? == 0
        || !row["label"].is_string()
        || !row["workspaceId"].is_string()
        || !row["forkSession"].is_boolean()
    {
        return None;
    }
    for field in ["initialSessionId", "initialHarness", "initialModel"] {
        let v = row.get(field)?;
        if !v.is_null() && !v.is_string() {
            return None;
        }
    }
    Some(())
}

// Validate the replay projection and identify the unique retained source.
// A detached or stamped source still constrains all persisted child tuples.
fn check_turns(tabs: &[Value], turns: &mut [Value]) -> Option<Option<usize>> {
    let mut ids = tabs.iter().map(|t| t["id"].clone()).collect::<Vec<_>>();
    let mut parent = None;
    for (idx, t) in turns.iter_mut().enumerate() {
        if integer(t.get_mut("idx")?)? != idx as u64
            || t.as_object()?.len() != 13
            || t["workspaceId"] != chat::PRIMARY
            || t["mode"] != "default"
            || !chat::uuid(t["id"].as_str()?)
            || ids.contains(&t["id"])
            || !matches!(
                t["status"].as_str()?,
                "completed" | "interrupted" | "error" | "streaming"
            )
        {
            return None;
        }
        ids.push(t["id"].clone());
        if !t.get("contextId")?.is_null()
            && !tabs
                .iter()
                .any(|tab| tab["id"] == t["contextId"] && tab["forkSession"] == false)
        {
            return None;
        }
        let stamp = t.get_mut("stamp")?;
        if !stamp.is_null() && integer(stamp)? == 0 {
            return None;
        }
        let start = integer(t.get_mut("startedAt")?)?;
        let end = if t["status"] == "streaming" {
            if !t.get("endedAt")?.is_null() || t["contextId"].is_null() || !t["stamp"].is_null() {
                return None;
            }
            MAX
        } else {
            integer(t.get_mut("endedAt")?)?
        };
        let events = t.get_mut("events")?.as_array_mut()?;
        if start == 0 || start > end || events.len() > 5 {
            return None;
        }
        for (i, e) in events.iter_mut().enumerate() {
            let ts = integer(e.get_mut("ts")?)?;
            if e.as_object()?.len() != 2
                || e["event"].as_object()?.len() != 2
                || !(start..=end).contains(&ts)
            {
                return None;
            }
            if i > 0 && (e["event"]["kind"] != "text" || e["event"]["delta"] != SCRIPT[i - 1]) {
                return None;
            }
        }
        let msg = &events.first()?["event"];
        let text = msg["text"].as_str()?;
        if msg["kind"] != "user_message"
            || text.len() > 1024
            || text.chars().any(|c| c != '\n' && c.is_control())
            || text
                .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
                .is_empty()
        {
            return None;
        }
        let is_example = events.len() == 5 && text == EXAMPLE_PROMPT;
        if t.get("sessionId")?.is_null() {
            if !t.get("harness")?.is_null() || !t.get("model")?.is_null() {
                return None;
            }
        } else {
            if parent.is_some()
                || !is_example
                || t["status"] != "completed"
                || end != start
                || t["harness"] != "codex"
                || t["model"] != EXAMPLE_MODEL
                || t["sessionId"] != marker(t["id"].as_str()?)
            {
                return None;
            }
            parent = Some(idx);
        }
    }
    for (index, turn) in turns.iter().enumerate() {
        if turn["status"] == "streaming" && index + 1 != turns.len() {
            return None;
        }
        if let Some(p) = parent {
            let src = &turns[p];
            if !src["contextId"].is_null()
                && turn["contextId"] == src["contextId"]
                && index != p
                && (index < p || src["stamp"].is_null())
            {
                return None;
            }
        }
    }
    Some(parent)
}

fn same_seed(row: &Value, src: &Value) -> bool {
    row["forkSession"] == true
        && row["initialSessionId"] == src["sessionId"]
        && row["initialHarness"] == src["harness"]
        && row["initialModel"] == src["model"]
}

fn accepted(child: &Value, tabs: &[Value], source: &Value, position: u64) -> bool {
    same_seed(child, source)
        && child["position"] == position + 1
        && child["workspaceId"] == chat::PRIMARY
        && child["label"] == "Forked chat"
        && !tabs.iter().any(|tab| tab["id"] == child["id"])
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 65536 {
        return None;
    }
    let mut input: Value = serde_json::from_str(encoded).ok()?;
    if input.as_object()?.len() != 6
        || !matches!(
            input["status"].as_str()?,
            "idle" | "working" | "needs_attention"
        )
        || !chat::uuid(input["turnId"].as_str()?)
    {
        return None;
    }
    let capacity = input["capacity"].as_bool()?;
    let mut child = input.get_mut("child")?.take();
    tab_shape(&mut child)?;
    let mut rows = input.get_mut("tabs")?.take();
    let tabs = rows.as_array_mut()?;
    if !(1..=8).contains(&tabs.len()) {
        return None;
    }
    for row in tabs.iter_mut() {
        tab_shape(row)?;
    }
    let mut history = input.get_mut("turns")?.take();
    let turns = history.as_array_mut()?;
    if turns.len() > 32 {
        return None;
    }
    let source = check_turns(tabs, turns)?.map(|i| &turns[i]);
    let mut normalized = tabs.clone();
    for tab in &mut normalized {
        if tab["forkSession"] == true {
            if !same_seed(tab, source?) {
                return None;
            }
            tab["forkSession"] = json!(false);
            for key in ["initialHarness", "initialSessionId", "initialModel"] {
                tab[key] = Value::Null;
            }
        }
    }
    if !valid_membership(&normalized) {
        return None;
    }
    let idle = input["status"] == "idle" && !turns.iter().any(|t| t["status"] == "streaming");
    let position = tabs.last()?["position"].as_u64()?;
    let example = idle
        && position <= MAX - 2
        && ordinary_example_eligible(tabs.len(), source.is_some(), capacity);
    let eligible = source.filter(|s| {
        let cleared = !s["stamp"].is_null();
        idle && position < MAX
            && s["id"] == input["turnId"]
            && ordinary_fork_eligible(tabs.len(), cleared, s["contextId"].is_null())
    });
    let seed = eligible.map(|s| json!([s["sessionId"], s["harness"], s["model"], true]));
    let append = eligible.is_some_and(|s| accepted(&child, tabs, s, position));
    if append {
        tabs.push(child);
    }
    let retained = turns.iter().map(|t| &t["id"]).collect::<Vec<_>>();
    let visible = turns
        .iter()
        .filter(|t| t["stamp"].is_null() && !t["contextId"].is_null())
        .collect::<Vec<_>>();
    let visible_ids = visible.iter().map(|t| &t["id"]).collect::<Vec<_>>();
    let mut histories = Vec::new();
    let mut starts = Vec::new();
    let mut pending = Vec::new();
    for tab in tabs.iter() {
        let fork = tab["forkSession"] == true;
        let selected = visible
            .iter()
            .filter(|t| t["contextId"] == tab["id"])
            .map(|t| &t["id"])
            .collect::<Vec<_>>();
        histories.push(selected);
        let active = source.is_some_and(|s| s["contextId"] == tab["id"] && s["stamp"].is_null());
        starts.push(!ordinary_fork_blocks_start(fork, active));
        if fork {
            pending.push(&tab["id"]);
        }
    }
    Some(
        json!([
            example,
            eligible.is_some(),
            seed,
            append,
            retained,
            visible_ids,
            histories,
            starts,
            pending
        ])
        .to_string(),
    )
}
