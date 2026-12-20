//! A trace is an ordered list of observations of the same Node and WebView owners.
//! All identifiers are local to one synthetic trace. No runtime access is required.
use serde_json::{Value, json};
use std::collections::HashMap;

#[derive(Default)]
struct Slot {
    phase: Option<&'static str>,
    id: Option<String>,
    text: String,
    deltas: usize,
    terminal: Option<&'static str>,
}

impl Slot {
    fn busy(&self) -> bool {
        matches!(
            self.phase,
            Some("reserved" | "running" | "stopping" | "forced" | "timeout")
        )
    }

    fn lifecycle(&mut self, op: &str, occupied: usize) {
        let state = self.phase;
        self.phase = match (state, op) {
            (None, "reserve") if occupied < 2 => Some("reserved"),
            (Some("reserved"), "begin") => Some("running"),
            (Some("reserved" | "running"), "stop") => Some("stopping"),
            (Some("stopping" | "forced"), "expire") => Some("forced"),
            (_, "force") if self.busy() => Some("forced"),
            (_, "expire") if self.busy() => Some("timeout"),
            (Some("stopping" | "forced"), "finish") => Some("interrupted"),
            (Some("timeout"), "finish") => Some("error"),
            (Some("running"), "finish") => Some("completed"),
            _ => state,
        };
    }

    fn frame(&mut self, op: &str, data: &str) -> bool {
        if self.terminal.is_some() {
            return false;
        }
        match (self.id.is_some(), op) {
            (false, "started") if !data.is_empty() => self.id = Some(data.to_owned()),
            (true, "text") if !data.is_empty() && self.deltas < 4 => {
                self.text.push_str(data);
                self.deltas += 1;
            }
            (true, "turn_end") => self.terminal = Some("turn_end"),
            (true, "error") => self.terminal = Some("error"),
            _ => return false,
        }
        true
    }
}

fn token(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 16384 {
        return None;
    }
    let input: Value = serde_json::from_str(encoded).ok()?;
    let steps = input.as_array()?;
    if !(1..=48).contains(&steps.len()) {
        return None;
    }
    let mut slots = HashMap::<&str, Slot>::new();
    let mut observations = Vec::new();
    for step in steps {
        let [a, b, c, d] = step.as_array()?.as_slice() else {
            return None;
        };
        let (owner, target, op, data) = (a.as_str()?, b.as_str()?, c.as_str()?, d.as_str()?);
        if !token(owner) || !token(target) {
            return None;
        }
        let frame = match op {
            "started" | "text" if data.len() <= 256 => true,
            "turn_end" | "error" if data.is_empty() => true,
            "reserve" | "begin" | "stop" | "force" | "expire" | "finish" if data.is_empty() => {
                false
            }
            _ => return None,
        };
        let occupied = slots.values().filter(|s| s.busy()).count();
        let slot = slots.entry(owner).or_default();
        let mut rejected = false;
        if owner == target {
            if frame {
                rejected = !slot.frame(op, data);
            } else {
                slot.lifecycle(op, occupied);
            }
        }
        let busy = slots.values().filter(|s| s.busy()).count();
        let ended = slots.values().filter(|s| s.terminal.is_some()).count();
        let current = &slots[owner];
        observations.push(json!([
            owner,
            current.phase,
            current.id,
            current.text,
            current.deltas,
            current.terminal,
            rejected,
            busy,
            ended
        ]));
    }
    serde_json::to_string(&observations).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_malformed_inputs() {
        for input in [
            "[]",
            "null",
            r#"[["a","a","begin","x"]]"#,
            r#"[["a","a","other",""]]"#,
        ] {
            assert!(replay(input).is_none());
        }
    }
    #[test]
    fn only_first_terminal_counts() {
        let steps = r#"[["a","a","started","one"],["a","a","text","hi"],["a","a","turn_end",""],["a","a","error",""]]"#;
        let result: Value = serde_json::from_str(&replay(steps).unwrap()).unwrap();
        assert_eq!(
            result[3],
            json!(["a", null, "one", "hi", 1, "turn_end", true, 0, 1])
        );
    }
    #[test]
    fn foreign_stop_preserves_active_owner() {
        let steps = r#"[["a","a","reserve",""],["a","a","begin",""],["a","b","stop",""],["a","a","finish",""]]"#;
        let result: Value = serde_json::from_str(&replay(steps).unwrap()).unwrap();
        assert_eq!(result[2][1], "running");
        assert_eq!(result[3][1], "completed");
    }
}
