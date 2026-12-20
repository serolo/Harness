//! The runner verifies and copies the original Tauri 28 and 29 modules,
//! and extracts only the live broker predicates into the scratch crate.
use serde_json::{Value, json};
#[path = "recovery.rs"]
mod recovery;
#[path = "stream.rs"]
mod stream;
include!("eligibility.rs");

fn compact(row: &mut Value) -> Option<()> {
    for item in row.get_mut("events")?.as_array_mut()? {
        let event = &item["event"];
        let kind = event["kind"].as_str()?;
        let content = match kind {
            "user_message" => event["text"].as_str()?,
            "text" => event["delta"].as_str()?,
            "tool_result" => "",
            _ => return None,
        };
        *item = json!([kind, content.encode_utf16().collect::<Vec<_>>()]);
    }
    Some(())
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 131072 {
        return None;
    }
    let mut data: Value = serde_json::from_str(encoded).ok()?;
    let states: Value = serde_json::from_str(&stream::replay(&data["trace"].to_string())?).ok()?;
    let context = data["contextId"].as_str()?;
    let turns = data["turns"].as_array()?;
    let selected = ordinary_resume_source(turns, context)
        .filter(|id| uuid(id) && data["pendingFork"] == false)
        .map(str::to_owned);
    let accepted = selected.as_ref().is_some_and(|id| data["source"] == *id)
        && data.get("session") == Some(&Value::Null);

    // Encode exactly the selected transcript and compare all UTF-16 units,
    // independently of the final prompt's truncation budget.
    for row in data.get_mut("turns")?.as_array_mut()? {
        compact(row)?;
    }
    let projected: Value = serde_json::from_str(&recovery::replay(&data.to_string())?).ok()?;
    let prepared = if accepted {
        let r = &projected[1];
        json!({"sourceTurnId":r[0],"sessionId":r[1],"mode":r[2],"harness":r[3],
            "model":r[4],"recovered":r[5],"prompt":r[6]})
    } else {
        Value::Null
    };
    Some(json!([selected, prepared, projected[2], states]).to_string())
}
