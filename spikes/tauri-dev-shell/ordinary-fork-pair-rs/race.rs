//! Verification only. Supply the fields needed by the extracted reserve_run.
//! No tokens or persisted provider sessions are used in this comparison.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

struct Start {
    context: String,
}
struct Run {
    start: Start,
}
struct Grant {
    context: String,
    paired: bool,
    action: &'static str,
}
#[derive(Default)]
struct Read {
    sends: Vec<Grant>,
    resume: Vec<(String, String, String)>,
    children: Vec<Grant>,
    closes: Vec<Grant>,
    clear: Vec<String>,
    example: Option<String>,
    fork: Option<String>,
}
struct Ledger {
    ready: Option<Read>,
    runs: Vec<Run>,
}
include!("spending.rs");

pub(super) fn race(first: &str) -> Option<Value> {
    let second = if first == "left" { "right" } else { "left" };
    let children = [first, second, "exclusive"]
        .into_iter()
        .flat_map(|owner| {
            ["send", "resume"].map(|action| Grant {
                context: owner.to_owned(),
                paired: owner != "exclusive",
                action,
            })
        })
        .collect();
    let mut ledger = Ledger {
        ready: Some(Read {
            children,
            clear: vec![first.to_owned()],
            ..Read::default()
        }),
        runs: Vec::new(),
    };
    let mut spending = Vec::new();
    for owner in [first, second] {
        ledger.reserve_run(Run {
            start: Start {
                context: owner.to_owned(),
            },
        });
        spending.push(match &ledger.ready {
            None => Value::Null,
            Some(read) => {
                if !read.clear.is_empty() {
                    return None;
                }
                let mut keys = Vec::new();
                for grant in &read.children {
                    if grant.context != second {
                        return None;
                    }
                    keys.push(grant.action);
                }
                json!([[second, keys]])
            }
        });
    }
    let captures = [[first, second], [second, first]].map(|owners| {
        owners.map(|owner| {
            let peer = if owner == first { second } else { first };
            let own = json!(child_marker(owner));
            json!([
                owner,
                child_session_valid(owner, &own).then_some(own),
                !child_session_valid(owner, &json!(child_marker(peer)))
            ])
        })
    });
    let mut replacements = Vec::new();
    for child in [false, true] {
        for next in [false, true] {
            let fits = |same, settling| {
                super::native::fork_pair_slot(1, true, same, settling, child, next, child && next)
            };
            replacements.push([fits(false, false), fits(true, false), fits(false, true)]);
        }
    }
    Some(json!({"spending":spending,"captures":captures,"replacements":replacements}))
}
