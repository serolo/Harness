//! Verification only. native.rs holds the exact live slot, lineage, marker
//! and final status functions. Model the Node-only checks and UI reducer here.
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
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
    grant: String,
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
                "pending"
                    | "sourceCleared"
                    | "sourceClosed"
                    | "spent"
                    | "duplicate"
                    | "foreign"
                    | "wrongModel"
                    | "wrongOwner"
                    | "tamper"
                    | "noWinner"
                    | "beforeClaim"
                    | "afterClaim"
                    | "beforeCapture"
                    | "revoked"
                    | "alias"
                    | "exchanged"
            )
            && matches!(
                self.peer.as_str(),
                "captured"
                    | "full"
                    | "same"
                    | "foreign"
                    | "settling"
                    | "stale"
                    | "reserved"
                    | "claimed"
                    | "uncaptured"
                    | "unverified"
            )
            && matches!(
                self.grant.as_str(),
                "narrow" | "combined" | "legacy" | "unilateral" | "substituted"
            )
            && self.generation <= 100
            && self.feed <= 100
            && self.revision <= 100
            && self.retained <= 32
            && self.padding <= 65536
    }

    // The input symbols represent disjoint faults in private SQLite state.
    // Eligibility is independent of availability and one-use authority.

    fn reciprocal(&self) -> bool {
        first_pair_slot(
            self.peer != "same",
            self.lineage != "wrongOwner" && self.peer != "unverified",
            !matches!(self.grant.as_str(), "legacy" | "unilateral"),
            self.grant != "substituted",
        ) && self.peer != "foreign"
    }

    fn eligible(&self) -> bool {
        self.reciprocal()
            && self.peer != "stale"
            && matches!(
                self.lineage.as_str(),
                "pending"
                    | "beforeClaim"
                    | "afterClaim"
                    | "beforeCapture"
                    | "alias"
                    | "noWinner"
                    | "revoked"
                    | "exchanged"
            )
    }

    fn room(&self) -> bool {
        ordinary_slot(
            if self.peer == "full" { 2 } else { 1 },
            self.peer != "foreign",
            self.peer == "same",
            self.peer == "settling",
        ) && self.reciprocal()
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

    let (peer, child) = if s.first == "left" {
        (CHILD, SIBLING)
    } else {
        (SIBLING, CHILD)
    };
    let eligible = s.eligible();
    let room = s.room();
    let bound = s.generation == 1 && s.feed == 1 && s.revision == 2 && s.lineage != "revoked";
    let won = bound
        && room
        && eligible
        && s.capacity()
        && !matches!(s.lineage.as_str(), "noWinner" | "beforeClaim" | "exchanged");
    let inserted = won && s.lineage != "afterClaim";
    let selected = won.then(|| {
        let captured = inserted && !matches!(s.lineage.as_str(), "beforeCapture" | "alias");
        let own = captured.then(|| child_marker(child));
        let state = if !inserted {
            "spent"
        } else if captured {
            "established"
        } else {
            "missing"
        };
        json!([1, "codex", "offline-example-v1", own, state, false])
    });
    let phase = if s.crossed {
        "running"
    } else if s.mode == "force" {
        "forced"
    } else {
        "stopping"
    };
    let idle = matches!(s.peer.as_str(), "reserved" | "claimed");
    // No row ever contributed a working edge in the claim-only case.
    let status = if idle && !inserted {
        "idle"
    } else {
        ordinary_terminal_status(!idle)
    };
    let indices = if inserted {
        vec![if idle { 1 } else { 2 }]
    } else {
        vec![]
    };
    Some(
        json!([
            eligible,
            room,
            selected,
            bound,
            phase,
            status,
            s.capacity(),
            indices,
            s.trace(),
            (won && !idle && s.peer != "uncaptured").then(|| child_marker(peer))
        ])
        .to_string(),
    )
}
