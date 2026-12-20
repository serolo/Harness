//! Verification only. native.rs holds the exact live slot, lineage, marker
//! and final status functions. Model the Node-only checks and UI reducer here.
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
// Only the fields consumed by the extracted native predicates.
struct ChildTurn {
    id: String,
    owner: String,
    detached: bool,
    captured: bool,
    cleared_at: Option<u64>,
}
struct Snapshot {
    children: Vec<ChildTurn>,
}
struct Start {
    context: String,
    observed: Option<String>,
}
struct Run {
    start: Start,
    predecessor: Option<String>,
}
include!("native.rs");

const SIBLING: &str = "01923456-aaaa-7abc-8bcd-000000000002";
const CHILD: &str = "01923456-aaaa-7abc-8bcd-000000000001";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Sample {
    first: String,
    mode: String,
    lineage: String,
    peer: String,
    intent: String,
    generation: u32,
    feed: u32,
    revision: u32,
    crossed: bool,
    retained: usize,
    padding: usize,
    pending: bool,
}

impl Sample {
    fn valid(&self) -> bool {
        matches!(self.first.as_str(), "left" | "right")
            && matches!(
                self.mode.as_str(),
                "first" | "second" | "together" | "stop" | "force"
            )
            && matches!(
                self.lineage.as_str(),
                "own"
                    | "missing"
                    | "older"
                    | "foreign"
                    | "projected"
                    | "exchanged"
                    | "duplicate"
                    | "pending"
                    | "cleared"
                    | "detached"
                    | "parent"
                    | "spent"
                    | "interrupted"
                    | "sourceClosed"
                    | "sourceCleared"
            )
            && matches!(
                self.peer.as_str(),
                "ordinary"
                    | "child"
                    | "stale"
                    | "uncaptured"
                    | "unverified"
                    | "exclusive"
                    | "foreign"
                    | "full"
                    | "same"
                    | "settling"
                    | "none"
            )
            && matches!(self.intent.as_str(), "send" | "resume")
            && self.generation <= 100
            && self.feed <= 100
            && self.revision <= 100
            && self.retained <= 32
            && self.padding <= 65536
    }

    fn lineage(&self) -> Option<&'static str> {
        let tag = self.lineage.as_str();
        let visible = !matches!(
            tag,
            "cleared" | "detached" | "spent" | "pending" | "projected"
        );
        let marker = match tag {
            "foreign" | "exchanged" => json!(child_marker("other")),
            "parent" => json!("parent"),
            "missing" | "older" | "projected" => Value::Null,
            _ => json!(child_marker(CHILD)),
        };
        if !child_session_valid(CHILD, &marker) || tag == "duplicate" {
            return None;
        }
        if mixed_eligible(
            tag != "pending",
            visible,
            !marker.is_null(),
            tag == "pending",
        ) {
            Some("established")
        } else if visible && marker.is_null() {
            Some("missing")
        } else {
            None
        }
    }

    fn room(&self, established: bool) -> bool {
        let paired = !matches!(self.peer.as_str(), "ordinary" | "none");
        let occupied = match self.peer.as_str() {
            "none" => 0,
            "full" => 2,
            _ => 1,
        };
        established
            && fork_pair_slot(
                occupied,
                !matches!(self.peer.as_str(), "exclusive" | "foreign"),
                self.peer == "same",
                self.peer == "settling",
                paired,
                true,
                self.peer != "unverified",
            )
    }

    // A valid peer may have an uncommitted handle on its newest row.
    // Recover ownership from the actual native predecessor predicate.
    fn can_continue(&self) -> bool {
        if matches!(self.peer.as_str(), "none" | "ordinary") {
            return true;
        }
        let sibling = |id: &str, captured| ChildTurn {
            id: id.to_owned(),
            owner: owner_tag(SIBLING),
            detached: false,
            captured,
            cleared_at: None,
        };
        let saved = Snapshot {
            children: vec![
                sibling("prior", true),
                sibling("active", self.peer != "uncaptured"),
            ],
        };
        saved.owns_predecessor(&Run {
            start: Start {
                context: SIBLING.to_owned(),
                observed: Some("active".to_owned()),
            },
            predecessor: Some(
                if self.peer == "stale" {
                    "older"
                } else {
                    "prior"
                }
                .to_owned(),
            ),
        })
    }

    fn capacity(&self) -> bool {
        let retained = json!({"id":"0".repeat(36),"contextId":"0".repeat(36),"status":"completed","events":[null,null,null,null,null,null]});
        let mut turns = vec![retained; self.retained];
        turns.push(json!({"workspaceId":"dev-workspace","contextId":CHILD,"sessionId":child_marker(CHILD),"harness":"codex","model":"offline-example-v1","status":"streaming","events":[null],"padding":"x".repeat(self.padding)}));
        if self.peer == "uncaptured" {
            turns.push(json!({"workspaceId":"dev-workspace","contextId":SIBLING,"sessionId":child_marker(SIBLING),"harness":"codex","model":"offline-example-v1","status":"streaming","events":[null],"padding":""}));
        }
        let jobs = 1 + usize::from(self.pending);
        let bytes = json!({"turns":turns}).to_string().len()
            + 128
            + 320 * 5 * (1 + usize::from(self.peer == "uncaptured"))
            + jobs * (2560 + 6);
        turns.len() + jobs <= 32 && 6 * (turns.len() + jobs) <= 128 && bytes <= 65536
    }

    fn trace(&self) -> Value {
        let roles = [
            &self.first[..],
            if self.first == "left" {
                "right"
            } else {
                "left"
            },
            &self.first[..],
        ];
        let interrupted = matches!(self.mode.as_str(), "stop" | "force");
        let mut text = [String::new(), String::new(), String::new()];
        for (target, from, part) in [
            (0, 0, "a"),
            (1, 1, "b"),
            (0, 0, "1"),
            (1, 1, "2"),
            (0, 1, "crossed"),
            (2, 2, "resumed"),
        ] {
            if roles[target] == roles[from] {
                text[target].push_str(part)
            }
        }
        let mut stops = Vec::new();
        let mut edges = vec!["working"];
        let mut rows = vec![Value::Null; 2 + usize::from(interrupted)];
        let order = match self.mode.as_str() {
            "second" => vec![1, 0],
            "stop" | "force" => vec![0, 2, 1],
            _ => vec![0, 1],
        };
        let mut active = 2;
        for i in order {
            if i == 2 {
                active += 1;
            }
            let status = if i == 0 && interrupted {
                stops.push(format!("{}-{}", self.mode, roles[i]));
                "interrupted"
            } else {
                "completed"
            };
            let session = format!("{}-session", roles[i]);
            rows[i] = json!([roles[i], session, status, text[i]]);
            active -= 1;
            let next = ordinary_terminal_status(active > 0);
            if edges.last() != Some(&next) {
                edges.push(next);
            }
        }
        json!({"edges":edges,"rows":rows,"stops":stops})
    }
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.encode_utf16().count() > 2048 {
        return None;
    }
    let mut input: Value = serde_json::from_str(encoded).ok()?;
    // Match Number.isSafeInteger for JSON decimal encodings of integers.
    for field in ["generation", "feed", "revision", "retained", "padding"] {
        let value = input.get_mut(field)?;
        let n = value.as_f64()?;
        if !(0.0..=65536.0).contains(&n) || n.fract() != 0.0 {
            return None;
        }
        *value = json!(n as u32);
    }
    let s: Sample = serde_json::from_value(input).ok()?;
    if !s.valid() {
        return None;
    }
    let lineage = s.lineage();
    let room = s.room(lineage == Some("established"));
    let bound = s.generation == 1 && s.feed == 1 && s.revision == 2;
    let eligible = s.intent == "send" || s.lineage == "interrupted";
    let session = (bound && room && s.can_continue() && eligible).then(|| child_marker(CHILD));
    let phase = if s.crossed {
        "running"
    } else if s.mode == "force" {
        "forced"
    } else {
        "stopping"
    };
    let indices = match s.lineage.as_str() {
        "spent" | "cleared" | "detached" | "pending" => vec![],
        "older" => vec![1, 2],
        _ => vec![1],
    };
    Some(
        json!([
            lineage,
            room,
            session,
            bound,
            phase,
            ordinary_terminal_status(s.peer != "none"),
            s.capacity(),
            indices,
            s.trace()
        ])
        .to_string(),
    )
}
