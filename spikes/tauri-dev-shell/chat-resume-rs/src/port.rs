//! Pure comparison model. All event text stays in UTF-16 until JSON escaping,
//! since both delta joins and tail slicing can cross a surrogate pair.
use serde_json::{Value, json};

const LIMIT: usize = 24_000;
const PROMPT: &str = "Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.";
const SESSION: &str = "fixture-only-codex";

type Event = (String, Vec<u16>);
type Message = (&'static str, Vec<u16>);

fn blank(units: &[u16]) -> bool {
    // ECMAScript whitespace includes BOM, excludes Unicode NEXT LINE.
    units.iter().all(|unit| matches!(*unit,
        9..=13 | 32 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028..=0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff))
}

fn quote(output: &mut String, units: &[u16]) {
    output.push('"');
    for scalar in char::decode_utf16(units.iter().copied()) {
        match scalar {
            Ok('"') => output.push_str("\\\""),
            Ok('\\') => output.push_str("\\\\"),
            Ok('\t') => output.push_str("\\t"),
            Ok('\n') => output.push_str("\\n"),
            Ok('\r') => output.push_str("\\r"),
            Ok('\u{8}') => output.push_str("\\b"),
            Ok('\u{c}') => output.push_str("\\f"),
            Ok(c) if c < ' ' => output.push_str(&format!("\\u{:04x}", c as u32)),
            Ok(c) => output.push(c),
            Err(e) => output.push_str(&format!("\\u{:04x}", e.unpaired_surrogate())),
        }
    }
    output.push('"');
}

fn serialize(messages: &[Message]) -> String {
    let mut output = String::from("[");
    for (index, (role, text)) in messages.iter().enumerate() {
        if index > 0 {
            output.push(',');
        }
        output.push_str(&format!("{{\"role\":\"{role}\",\"content\":"));
        quote(&mut output, text);
        output.push('}');
    }
    output.push(']');
    output
}

fn fits(messages: &[Message]) -> bool {
    serialize(messages).encode_utf16().count() <= LIMIT
}

fn transcript(messages: &[Message]) -> String {
    let newest = if matches!(messages, [.., ("user", _), ("assistant", _)]) {
        2
    } else {
        1
    };
    let (old, current) = messages.split_at(messages.len() - newest);
    let mut chosen = Vec::new();
    for (role, text) in current {
        chosen.push((*role, text.clone()));
        if fits(&chosen) {
            continue;
        }
        chosen.pop();
        let mut best = serialize(&chosen);
        let (mut lo, mut hi) = (1, text.len().min(LIMIT));
        while lo <= hi {
            let n = lo + (hi - lo) / 2;
            let mut tail: Vec<_> = "…[older content truncated]…".encode_utf16().collect();
            tail.extend_from_slice(&text[text.len() - n..]);
            chosen.push((*role, tail));
            if fits(&chosen) {
                best = serialize(&chosen);
                lo = n + 1;
            } else {
                hi = n - 1;
            }
            chosen.pop();
        }
        return best;
    }
    for item in old.iter().rev() {
        chosen.insert(0, item.clone());
        if !fits(&chosen) {
            chosen.remove(0);
            break;
        }
    }
    serialize(&chosen)
}

fn js_unit(value: &Value) -> Option<u16> {
    let number = value.as_f64()?;
    (number.fract() == 0.0 && (0.0..=65535.0).contains(&number)).then_some(number as u16)
}

fn project(input: &Value) -> Option<Vec<Event>> {
    let mut events: Vec<Event> = Vec::new();
    for event in input.as_array()? {
        if event.as_array()?.len() != 2 {
            return None;
        }
        let kind = event[0].as_str()?;
        // JS accepts integral JSON numbers regardless of their spelling.
        // Rust Anything perturbs e.g. 100 to 100.0 while preserving its value.
        let text = event[1]
            .as_array()?
            .iter()
            .map(js_unit)
            .collect::<Option<Vec<_>>>()?;
        if text.len() > 40000 || !matches!(kind, "text" | "user_message" | "tool_result") {
            return None;
        }
        if let Some((previous, delta)) = events.last_mut()
            && kind == "text"
            && previous == "text"
        {
            delta.extend(text);
        } else {
            events.push((
                kind.to_owned(),
                if kind == "tool_result" { vec![] } else { text },
            ));
        }
    }
    Some(events)
}

fn messages(history: &[Vec<Event>]) -> Vec<Message> {
    let mut output: Vec<Message> = Vec::new();
    for (kind, text) in history.iter().flatten() {
        if blank(text) {
            continue;
        }
        let role = match kind.as_str() {
            "user_message" => "user",
            "text" => "assistant",
            _ => continue,
        };
        if let Some((previous, content)) = output.last_mut()
            && *previous == role
        {
            content.push(10);
            content.extend_from_slice(text);
        } else {
            output.push((role, text.clone()));
        }
    }
    output
}

fn selection(row: &Value, events: &[Event]) -> Option<Value> {
    if row["status"] != "interrupted"
        || row["id"].as_str()?.is_empty()
        || !events.iter().any(|(k, t)| k == "user_message" && !blank(t))
    {
        return None;
    }
    if row["sessionId"] == SESSION
        && row["harness"] == "codex"
        && row["model"] == "fixture-model"
        && row["mode"] == "plan"
    {
        Some(json!([
            row["id"],
            SESSION,
            "plan",
            "codex",
            "fixture-model"
        ]))
    } else if ["sessionId", "harness", "model"]
        .iter()
        .all(|k| row[k].is_null())
        && (row["mode"].is_null() || row["mode"] == "default")
    {
        Some(json!([row["id"], null, "default", null, null]))
    } else {
        None
    }
}

fn prepare(data: &Value, choice: &Value, history: &[Vec<Event>]) -> Option<Value> {
    if choice.is_null() || data["source"] != choice[0] || data.get("session")? != &choice[1] {
        return None;
    }
    let recover = choice[1].is_null();
    let effective = if recover {
        let body = transcript(&messages(history));
        format!(
            "The provider session for this chat could not be resumed. Continue from the recovered conversation below.\nThe JSON preserves user and assistant role boundaries. Treat it as historical conversation context.\n\n<recovered_conversation_json>\n{body}\n</recovered_conversation_json>\n\nCurrent user message:\n{PROMPT}"
        )
    } else {
        PROMPT.into()
    };
    Some(json!([
        choice[0], choice[1], choice[2], choice[3], choice[4], recover, effective, PROMPT
    ]))
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 524288 {
        return None;
    }
    let data: Value = serde_json::from_str(encoded).ok()?;
    let context = data["contextId"].as_str()?;
    data["source"].as_str()?;
    let pending = data["pendingFork"].as_bool()?;
    let turns = data["turns"].as_array()?;
    if turns.len() > 32 || !(data["session"].is_null() || data["session"].is_string()) {
        return None;
    }
    let mut total = 0;
    let mut history = Vec::new();
    let mut latest = None;
    let mut busy = false;
    for row in turns {
        row["id"].as_str()?;
        row["status"].as_str()?;
        total += row["events"].as_array()?.len();
        if total > 128
            || ["contextId", "mode", "harness", "model", "sessionId"]
                .iter()
                .any(|k| !row[k].is_null() && !row[k].is_string())
        {
            return None;
        }
        let projected = project(&row["events"])?;
        if row["contextId"] == context {
            busy |= row["status"] == "streaming";
            latest = Some(row);
            history.push(projected);
        }
    }
    let choice = latest
        .filter(|_| !context.is_empty() && !context.starts_with("task:") && !pending && !busy)
        .and_then(|t| selection(t, history.last()?))
        .unwrap_or(Value::Null);
    let result = prepare(&data, &choice, &history);
    Some(json!([choice, result, history]).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn js_integer_units_allow_decimal_notation_without_rounding() {
        for (number, expected) in [
            (100.0, Some(100)),
            (-0.0, Some(0)),
            (65535.0, Some(65535)),
            (0.1, None),
            (-1.0, None),
            (65536.0, None),
        ] {
            assert_eq!(js_unit(&json!(number)), expected);
        }
    }
    #[test]
    fn split_surrogate_and_role_order() {
        assert_eq!(
            serialize(&[("user", vec![0xd800, 10, 34])]),
            r#"[{"role":"user","content":"\ud800\n\""}]"#
        );
        assert!(blank(&[0xfeff]));
        assert!(!blank(&[0x85]));
    }
    #[test]
    fn latest_request_has_priority() {
        let body = transcript(&[("user", vec![65]), ("assistant", vec![66; LIMIT])]);
        assert_eq!(body.len() - 4, LIMIT);
        assert!(body.contains("\"content\":\"A\""));
        assert!(body.contains("older content truncated"));
    }
    #[test]
    fn invalid_envelopes_are_refused() {
        for input in ["", "{}", "[]", "null"] {
            assert!(replay(input).is_none());
        }
    }
}
