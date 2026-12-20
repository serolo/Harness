//! Verification only. The runner extracts the live native admission and
//! status predicates. The remaining decisions model the Node and UI helpers.
use serde::Deserialize;
use serde_json::{Value, json};
include!("native.rs");

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Sample {
    owners: Vec<String>,
    target: String,
    generation: u32,
    feed: u32,
    revision: u32,
    frames: String,
    phase: String,
    action: String,
    crossed: bool,
    turns: Vec<(String, usize, usize)>,
    pending: Vec<String>,
    prompt: String,
}
fn prompt(text: &str) -> bool {
    text.len() <= 1024
        && text.chars().any(|c| !c.is_whitespace() && c != '\u{feff}')
        && text.chars().all(|c| !c.is_control() || c == '\n')
}

impl Sample {
    fn valid(&self) -> bool {
        self.owners.len() <= 2
            && self.owners.iter().all(|s| {
                matches!(
                    s.as_str(),
                    "A" | "B" | "C" | "foreign" | "fork" | "settling"
                )
            })
            && matches!(self.target.as_str(), "A" | "B" | "C")
            && self.generation <= 100
            && self.feed <= 100
            && self.revision <= 100
            && self.frames.len() <= 16
            && self.frames.chars().all(|c| "SdEXx!".contains(c))
            && matches!(
                self.phase.as_str(),
                "reserved"
                    | "running"
                    | "stopping"
                    | "timeout"
                    | "forced"
                    | "completed"
                    | "interrupted"
                    | "error"
            )
            && matches!(self.action.as_str(), "stop" | "force" | "finish")
            && self.turns.len() <= 32
            && self.turns.iter().all(|(who, count, size)| {
                matches!(
                    who.as_str(),
                    "-" | "A" | "B" | "C" | "A*" | "B*" | "C*" | "A-" | "B-" | "C-"
                ) && (1..=6).contains(count)
                    && *size <= 65536
            })
            && self.pending.len() <= 1
            && self.pending.iter().all(|s| prompt(s))
            && prompt(&self.prompt)
    }

    fn order(&self) -> Option<Value> {
        let mut started = false;
        let mut deltas = 0;
        let mut terminal = None;
        for c in self.frames.chars() {
            match c {
                'x' => continue,
                _ if terminal.is_some() => return None,
                'S' if !started => started = true,
                'd' if started && deltas < 4 => deltas += 1,
                'E' if started => terminal = Some("turn_end"),
                'X' if started => terminal = Some("error"),
                _ => return None,
            }
        }
        Some(json!([started, deltas, terminal]))
    }

    fn interrupt(&self) -> &str {
        match (self.phase.as_str(), self.action.as_str()) {
            (p, _) if self.crossed => p,
            ("completed" | "interrupted" | "error", _) => &self.phase,
            ("reserved" | "running", "stop") => "stopping",
            (_, "force") => "forced",
            ("forced" | "stopping", "finish") => "interrupted",
            ("timeout", "finish") => "error",
            ("running", "finish") => "completed",
            _ => &self.phase,
        }
    }

    // A detached context retains its original 36-byte identifier charge.
    // Object keys are constant. Ordering changes no serialized byte lengths.
    fn capacity(&self) -> bool {
        let mut slots = 0;
        let mut events = 0;
        let mut rows = Vec::new();
        for (idx, (who, n, pad)) in self.turns.iter().enumerate() {
            events += n;
            let live = who.ends_with('*');
            if live {
                slots += 6 - n;
            }
            let status = if live { "streaming" } else { "completed" };
            rows.push(json!({
                "idx":idx,
                "id":"0".repeat(36),
                "contextId":"0".repeat(36),
                "status":status,
                "events":vec![Value::Null;*n],
                "padding":"x".repeat(*pad)
            }));
        }
        let reserved = 1 + self.pending.len();
        let bytes = json!({"turns":rows}).to_string().len()
            + 128
            + 320 * slots
            + reserved * 2560
            + self
                .pending
                .iter()
                .chain([&self.prompt])
                .map(|s| json!(s).to_string().len())
                .sum::<usize>();
        self.turns.len() + reserved <= 32 && events + slots + reserved * 6 <= 128 && bytes <= 65536
    }
}

// JSON.parse accepts 2.0 and 2e0 as the integer 2. Preserve that
// behavior without rounding fractions or saturating out-of-range inputs.
fn number(value: &mut Value) -> Option<()> {
    let n = value.as_f64()?;
    if !(0.0..=65536.0).contains(&n) || n.fract() != 0.0 {
        return None;
    }
    *value = json!(n as u32);
    Some(())
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.encode_utf16().count() > 16384 {
        return None;
    }
    let mut input: Value = serde_json::from_str(encoded).ok()?;
    for key in ["generation", "feed", "revision"] {
        number(input.get_mut(key)?)?;
    }
    for row in input.get_mut("turns")?.as_array_mut()? {
        number(row.get_mut(1)?)?;
        number(row.get_mut(2)?)?;
    }
    let s: Sample = serde_json::from_value(input).ok()?;
    if !s.valid() {
        return None;
    }
    let peer = s.owners.first().map(String::as_str);
    let slot = ordinary_slot(
        s.owners.len(),
        !matches!(peer, Some("foreign" | "fork")),
        peer == Some(&s.target),
        peer == Some("settling"),
    );
    let bound = s.generation == 1 && s.feed == 1 && s.revision == 2;
    let streaming = s.turns.iter().any(|(who, _, _)| who.ends_with('*'));
    let indices = s
        .turns
        .iter()
        .enumerate()
        .filter_map(|(i, (who, _, _))| (who.trim_end_matches('*') == s.target).then_some(i))
        .collect::<Vec<_>>();
    Some(
        json!([
            slot,
            bound,
            s.order(),
            s.interrupt(),
            ordinary_terminal_status(streaming),
            s.capacity(),
            indices
        ])
        .to_string(),
    )
}
