//! The isolated runner inserts the live broker predicates into native.rs.
//! This verification-only port models the Node owner's validated rows and
//! claim and continuation decisions. It cannot open storage, allocate IDs or consume a seed.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
include!("native.rs");
include!("recovery.rs");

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
    let mut previous = std::collections::HashMap::new();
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
        let last = t["contextId"]
            .as_str()
            .and_then(|owner| previous.insert(owner.to_owned(), (is_child(t), t["stamp"].clone())));
        if is_child(t) {
            let handle = t.get("sessionId")?;
            let valid = match t["contextId"].as_str() {
                Some(owner) => child_session_valid(owner, handle),
                None => {
                    handle.is_null()
                        || handle
                            .as_str()?
                            .strip_prefix("child49-")
                            .is_some_and(|suffix| {
                                suffix.len() == 64
                                    && suffix
                                        .bytes()
                                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                            })
                }
            };
            if !valid
                || parent.is_none()
                || last.is_some_and(|(was_child, stamp)| !was_child || stamp != t["stamp"])
            {
                return None;
            }
        } else if t.get("sessionId")?.is_null() {
            if last.is_some_and(|(was_child, stamp)| was_child && stamp.is_null()) {
                return None;
            }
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
                && (index < p || src["stamp"].is_null() || is_child(turn))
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

fn is_child(t: &Value) -> bool {
    t["harness"] == "codex"
        && t["model"] == EXAMPLE_MODEL
        && (t["sessionId"].is_null()
            || t["sessionId"]
                .as_str()
                .is_some_and(|s| s.starts_with("child49-")))
}

fn pending(tabs: &[Value], turns: &[Value], source: Option<&Value>, input: &Value) -> bool {
    source.is_some_and(|s| {
        let attached = s["contextId"].as_str().is_some_and(|owner| {
            owner_tag(owner) == owner_tag(input["ownerId"].as_str().unwrap_or_default())
        });
        let live = attached && s["stamp"].is_null();
        input["intent"] == "first"
            && input["expectedLatestTurnId"].is_null()
            && input["status"] == "idle"
            && live
            && input["sourceTurnId"] == s["id"]
            && !turns.iter().any(|t| {
                t["status"] == "streaming"
                    || (t["contextId"] == s["contextId"] && t["id"] != s["id"])
            })
            && tabs
                .iter()
                .any(|t| t["id"] == input["contextId"] && same_seed(t, s))
    })
}

fn child_prompt(local: &[&Value], prompt: &str) -> Option<String> {
    // Use the Tauri 29 recovery model verbatim, including UTF-16 clipping.
    let mut history: Vec<Vec<Event>> = Vec::new();
    for t in local {
        let mut events = vec![];
        for item in t["events"].as_array()? {
            let event = &item["event"];
            let kind = event["kind"].as_str()?;
            let text = if kind == "text" {
                &event["delta"]
            } else {
                &event["text"]
            };
            events.push(json!([
                kind,
                text.as_str()?.encode_utf16().collect::<Vec<_>>()
            ]));
        }
        history.push(project(&Value::Array(events))?);
    }
    let body = transcript(&messages(&history));
    Some(format!(
        "The provider session for this chat could not be resumed. Continue from the recovered conversation below.\nThe JSON preserves user and assistant role boundaries. Treat it as historical conversation context.\n\n<recovered_conversation_json>\n{body}\n</recovered_conversation_json>\n\nCurrent user message:\n{prompt}"
    ))
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 65536 {
        return None;
    }
    let mut input: Value = serde_json::from_str(encoded).ok()?;
    if input.as_object()?.len() != 12
        || !matches!(
            input["status"].as_str()?,
            "idle" | "working" | "needs_attention"
        )
        || !chat::uuid(input["ownerId"].as_str()?)
        || !chat::uuid(input["contextId"].as_str()?)
        || !matches!(input["intent"].as_str()?, "first" | "send" | "resume")
    {
        return None;
    }
    for key in ["expectedLatestTurnId", "sourceTurnId"] {
        if !input.get(key)?.is_null() && !chat::uuid(input[key].as_str()?) {
            return None;
        }
    }
    let authorized = input["authorized"].as_bool()?;
    if !input.get("reported")?.is_null() && !input["reported"].is_string() {
        return None;
    }
    if !input.get("winner")?.is_null() {
        tab_shape(input.get_mut("winner")?)?;
    }
    let prompt = input["prompt"].as_str()?.to_owned();
    if prompt.len() > 1024
        || prompt.chars().any(|c| c != '\n' && c.is_control())
        || prompt
            .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
            .is_empty()
    {
        return None;
    }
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
    let target = input["contextId"].as_str()?;
    let first = input["intent"] == "first";
    let eligible = pending(tabs, turns, source, &input);
    let won = eligible
        && tabs
            .iter()
            .any(|t| t["id"] == target && *t == input["winner"]);
    let claimed = authorized && won;
    let retained = turns.iter().map(|t| &t["id"]).collect::<Vec<_>>();
    let visible = turns
        .iter()
        .filter(|t| !t["contextId"].is_null() && t["stamp"].is_null())
        .collect::<Vec<_>>();
    let local = visible
        .iter()
        .copied()
        .filter(|t| t["contextId"] == target)
        .collect::<Vec<_>>();
    let mut selection = Value::Null;
    if claimed {
        let seed = &input["winner"];
        selection = json!([
            prompt,
            false,
            seed["initialSessionId"],
            seed["initialHarness"],
            seed["initialModel"],
            true
        ]);
        let selected = tabs.iter_mut().find(|t| t["id"] == target)?;
        selected["forkSession"] = json!(false);
        for key in ["initialHarness", "initialModel", "initialSessionId"] {
            selected[key] = Value::Null;
        }
    } else if authorized
        && !first
        && input["sourceTurnId"].is_null()
        && input["status"] == "idle"
        && let Some(latest) = local.last()
        && input["expectedLatestTurnId"] == latest["id"]
        && local
            .iter()
            .all(|t| is_child(t) && t["status"] != "streaming")
        && (input["intent"] == "send" || (latest["status"] == "interrupted" && prompt == PROMPT))
    {
        let recover = latest["sessionId"].is_null();
        let effective = if recover {
            child_prompt(&local, &prompt)?
        } else {
            prompt
        };
        selection = json!([
            effective,
            recover,
            latest["sessionId"],
            latest["harness"],
            latest["model"],
            false
        ]);
    }
    let repeat = claimed && pending(tabs, turns, source, &input);
    let pending_ids = tabs
        .iter()
        .filter(|t| {
            t["forkSession"] == true
                || ["initialSessionId", "initialModel", "initialHarness"]
                    .iter()
                    .any(|k| !t[k].is_null())
        })
        .map(|t| &t["id"])
        .collect::<Vec<_>>();
    let reported = &input["reported"];
    let echo = first && source.is_some_and(|s| s["sessionId"] == *reported);
    let capture = if echo || reported.is_null() {
        Value::Null
    } else if child_session_valid(target, reported) {
        reported.clone()
    } else {
        json!(false)
    };
    let admitted = !selection.is_null();
    let visible_ids = visible.iter().map(|t| &t["id"]).collect::<Vec<_>>();
    let local_ids = local.iter().map(|t| &t["id"]).collect::<Vec<_>>();
    Some(
        json!([
            eligible,
            claimed,
            pending_ids,
            repeat,
            selection,
            capture,
            visible_ids,
            local_ids,
            admitted,
            retained
        ])
        .to_string(),
    )
}
