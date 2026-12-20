#![forbid(unsafe_code)]
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

// JS accepts integer-valued JSON numbers regardless of decimal spelling.
// Reject fractional values and values outside Number.isSafeInteger's range.
#[derive(Deserialize, Serialize)]
#[serde(try_from = "f64")]
struct SafeInteger(i64);

impl TryFrom<f64> for SafeInteger {
    type Error = &'static str;
    fn try_from(value: f64) -> Result<Self, Self::Error> {
        if value.abs() <= 9_007_199_254_740_991.0 && value.fract() == 0.0 {
            Ok(Self(value as i64))
        } else {
            Err("not a safe integer")
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Batch {
    context_id: String,
    turns: Vec<Turn>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Turn {
    id: String,
    status: String,
    context_id: Option<String>,
    started_at: SafeInteger,
    ended_at: Option<SafeInteger>,
    mode: Option<String>,
    model: Option<String>,
    harness: Option<String>,
    session_id: Option<String>,
    cost_micros: Option<SafeInteger>,
    pricing_key: Option<String>,
    input_tokens: Option<SafeInteger>,
    output_tokens: Option<SafeInteger>,
    cached_input_tokens: Option<SafeInteger>,
    events: Vec<Event>,
}

// Work in UTF-16 units to preserve incomplete surrogate pairs at event
// boundaries, including pairs that become whole only after coalescing.
#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Event {
    Text { delta: Vec<SafeInteger> },
    UserMessage { text: Vec<SafeInteger> },
}

fn merge_events(events: Vec<Event>) -> Option<Vec<Event>> {
    let mut merged = Vec::new();
    for event in events {
        let units = match &event {
            Event::Text { delta } => delta,
            Event::UserMessage { text } => text,
        };
        if units.len() > 4096 || units.iter().any(|n| u16::try_from(n.0).is_err()) {
            return None;
        }
        match (merged.last_mut(), event) {
            (Some(Event::Text { delta }), Event::Text { delta: next }) => delta.extend(next),
            (_, event) => merged.push(event),
        }
    }
    Some(merged)
}

// JSON.stringify drops undefined fields. Remove only null optionals,
// preserving zero costs, zero tokens and an empty event sequence.
fn omit_absent(mut row: Value) -> Option<Value> {
    row.as_object_mut()?.retain(|_, value| !value.is_null());
    Some(row)
}

fn project(turn: Turn) -> Option<Value> {
    if turn.session_id.is_some() {
        return None;
    }
    let usage = if turn.input_tokens.is_some() || turn.output_tokens.is_some() {
        omit_absent(json!({
            "inputTokens":turn.input_tokens,
            "outputTokens":turn.output_tokens,
            "cachedInputTokens":turn.cached_input_tokens,
        }))?
    } else {
        Value::Null
    };
    let events = merge_events(turn.events)?;
    omit_absent(json!({
        "turnId":turn.id,
        "status":turn.status,
        "contextId":turn.context_id,
        "startedAt":turn.started_at,
        "endedAt":turn.ended_at,
        "mode":turn.mode,
        "harness":turn.harness,
        "model":turn.model,
        "costMicros":turn.cost_micros,
        "pricingKey":turn.pricing_key,
        "events":events,
        "usage":usage
    }))
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 524_288 {
        return None;
    }
    let batch: Batch = serde_json::from_str(encoded).ok()?;
    if batch.context_id.is_empty()
        || batch.turns.len() > 32
        || batch
            .turns
            .iter()
            .map(|turn| turn.events.len())
            .sum::<usize>()
            > 128
    {
        return None;
    }
    let all = batch
        .turns
        .into_iter()
        .map(project)
        .collect::<Option<Vec<_>>>()?;
    let selected = all
        .iter()
        .filter(|row| row["contextId"] == batch.context_id)
        .collect::<Vec<_>>();
    serde_json::to_string(&json!({"all":all,"selected":selected})).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keeps_breaks_and_merges_surrogates() {
        let input = json!({"contextId":"a","turns":[
            {"id":"orphan","status":"completed","startedAt":0,"contextId":null,"events":[]},
            {"id":"visible","status":"interrupted","startedAt":1,"contextId":"a","inputTokens":0,
              "events":[{"kind":"text","delta":[55357]},{"kind":"text","delta":[56960]},
                  {"kind":"user_message","text":[65]},{"kind":"text","delta":[66]}]}
        ]});
        let output: Value =
            serde_json::from_str(&replay(&input.to_string()).expect("valid batch")).expect("JSON");
        assert_eq!(output["selected"], json!([output["all"][1]]));
        assert_eq!(
            output["selected"][0]["events"],
            json!([{"kind":"text","delta":[55357,56960]},
            {"kind":"user_message","text":[65]},{"kind":"text","delta":[66]}])
        );
        assert_eq!(output["selected"][0]["usage"], json!({"inputTokens":0}));
        assert!(output["all"][0].get("contextId").is_none());
    }
    #[test]
    fn accepts_decimal_integer_spelling_but_rejects_bad_metadata_and_units() {
        let mut input = json!({"contextId":"a","turns":[
            {"id":"x","status":"completed","startedAt":1.0,"contextId":"a","inputTokens":0.0,
                "events":[{"kind":"text","delta":[0.0,65535.0]}]}
        ]});
        let output: Value =
            serde_json::from_str(&replay(&input.to_string()).expect("valid batch")).expect("JSON");
        assert_eq!(output["all"][0]["usage"]["inputTokens"], 0);
        assert_eq!(output["all"][0]["events"][0]["delta"], json!([0, 65535]));
        input["turns"][0]["inputTokens"] = json!([]);
        assert!(replay(&input.to_string()).is_none());
        input["turns"][0]["inputTokens"] = Value::Null;
        for unit in [-1.0, 0.5, 65536.0] {
            input["turns"][0]["events"][0]["delta"] = json!([unit]);
            assert!(replay(&input.to_string()).is_none());
        }
    }
    #[test]
    fn rejects_bad_batches_and_provider_sessions() {
        for bad in [
            "",
            "{}",
            "[]",
            r#"{"contextId":"a","turns":[{"id":"x","status":"completed","startedAt":1,"sessionId":"restricted","events":[]}]}"#,
        ] {
            assert!(replay(bad).is_none());
        }
    }
}
