//! The runner injects pinned predicates from the live broker and the exact
//! Tauri 26 selection implementation. The projection below uses indices so
//! gaps and detached rows remain observable without printing message content.
use serde_json::{Value, json};
#[path = "selection.rs"]
mod selection;
include!("native.rs");

fn checked_turns<'a>(data: &'a Value, ids: &[&str]) -> Option<&'a [Value]> {
    let turns = data["turns"].as_array()?;
    if turns.len() > 32 {
        return None;
    }
    let mut previous = None;
    for t in turns {
        let index = t["idx"].as_u64()?;
        let events = t["events"].as_array()?;
        if !chat::uuid(t["id"].as_str()?)
            || index >= 32
            || previous.is_some_and(|p| index <= p)
            || !(t.get("contextId") == Some(&Value::Null)
                || ids.contains(&t["contextId"].as_str()?))
            || events.len() != 1
            || events[0]["event"]["kind"] != "user_message"
            || !events[0]["event"]["text"].is_string()
        {
            return None;
        }
        previous = Some(index);
    }
    Some(turns)
}

// The TS reference serializes numeric fields through JSON.stringify before
// they reach native IPC. A held-out 3.0 must take the same path as 3.
fn wire_integer(value: &mut Value) -> Option<()> {
    let n = value.as_f64()?;
    if n.fract() != 0.0 || !(0.0..=9_007_199_254_740_991.0).contains(&n) {
        return None;
    }
    *value = json!(n as u64);
    Some(())
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 65536 {
        return None;
    }
    let mut data: Value = serde_json::from_str(encoded).ok()?;
    for tab in data.get_mut("tabs")?.as_array_mut()? {
        wire_integer(tab.get_mut("position")?)?;
        wire_integer(tab.get_mut("createdAt")?)?;
    }
    for turn in data.get_mut("turns")?.as_array_mut()? {
        wire_integer(turn.get_mut("idx")?)?;
    }
    let tabs = data["tabs"].as_array()?;
    if !valid_membership(tabs) {
        return None;
    }
    let ids = tabs
        .iter()
        .map(|t| t["id"].as_str())
        .collect::<Option<Vec<_>>>()?;
    let remembered = data.get("activeId")?;
    let draft = data["draft"].as_str()?;
    let prompt = data["prompt"].as_str()?;
    let close = data["closedId"].as_str()?;
    let fresh = data["createdId"].as_str()?;
    let source = data["source"].as_str()?;
    if ![close, fresh, source].iter().all(|s| chat::uuid(s))
        || ids.contains(&fresh)
        || (!remembered.is_null() && !chat::uuid(remembered.as_str()?))
        || chat_edit::label(&data["draft"]).is_none()
        || prompt.len() > 1024
        || prompt.chars().any(|c| c != '\n' && c.is_control())
        || first_title(prompt).is_empty()
    {
        return None;
    }
    let turns = checked_turns(&data, &ids)?;
    let active = remembered
        .as_str()
        .filter(|id| ids.contains(id))
        .unwrap_or(*ids.first()?);
    let row = tabs.iter().find(|t| t["id"] == active)?;
    let decisions = selection::replay(
        &json!({
          "ids":ids,"activeId":active,"remembered":remembered,"closedId":close,"createdId":fresh,
          "draft":draft.encode_utf16().collect::<Vec<_>>()
        })
        .to_string(),
    )?;
    let choices: Value = serde_json::from_str(&decisions).ok()?;
    let replace = ids.len() == 1 && ids[0] == close;
    let (next, remaining) = if replace {
        (json!(fresh), json!([fresh]))
    } else {
        (
            choices["closed"]["activeId"].clone(),
            choices["closed"]["ids"].clone(),
        )
    };
    let units: Vec<u16> = serde_json::from_value(choices["label"].clone()).ok()?;
    let label = String::from_utf16(&units).ok()?;
    let visible = turns
        .iter()
        .filter(|t| !t["contextId"].is_null())
        .collect::<Vec<_>>();
    let selected = turns
        .iter()
        .filter(|t| t["contextId"] == active)
        .cloned()
        .collect::<Vec<_>>();
    let title = if selected.is_empty() && row["label"] == "Untitled" {
        first_title(prompt)
    } else {
        row["label"].as_str()?.to_owned()
    };
    let offer = ordinary_resume_source(&selected, active);
    let accepted = offer.filter(|id| *id == source && data.get("session") == Some(&Value::Null));
    let create = ids.len() < 8 && tabs.last()?["position"].as_u64()? < 9_007_199_254_740_991;
    let visible_indices = visible.iter().map(|t| &t["idx"]).collect::<Vec<_>>();
    let selected_indices = selected.iter().map(|t| &t["idx"]).collect::<Vec<_>>();
    Some(
        json!([
            choices["restored"],
            next,
            remaining,
            label,
            create,
            ids.contains(&close),
            title,
            visible_indices,
            selected_indices,
            offer,
            accepted
        ])
        .to_string(),
    )
}
