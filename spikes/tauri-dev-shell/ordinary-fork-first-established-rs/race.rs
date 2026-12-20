//! Verification only. Supply the fields needed by the extracted reserve_run.
//! No tokens or persisted provider sessions are used in this comparison.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

struct Start {
    context: String,
    first: bool,
    child: bool,
}
struct Run {
    first_pair_source: Option<String>,
    start: Start,
}
#[derive(Clone)]
struct Grant {
    first_with_established: bool,
    context: String,
    paired: bool,
    ordinary_only: bool,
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
    let children = ["left", "right", "legacy", "exclusive"]
        .map(|id| Grant {
            context: id.into(),
            paired: id == "left",
            ordinary_only: id == "legacy",
            first_with_established: id == "right",
            action: if id == "left" { "send" } else { "first" },
        })
        .to_vec();
    // A T53 legacy grant cannot acquire an established continuation.
    let mut legacy = Ledger {
        runs: vec![],
        ready: Some(Read {
            children: children.clone(),
            ..Read::default()
        }),
    };
    legacy.reserve_with_established(Run {
        first_pair_source: None,
        start: Start {
            context: "legacy".into(),
            child: true,
            first: true,
        },
    });
    let remaining: Vec<_> = legacy
        .ready?
        .children
        .into_iter()
        .map(|g| g.context)
        .collect();
    let mut ledger = Ledger {
        runs: vec![],
        ready: Some(Read {
            children,
            clear: vec!["clear".into()],
            ..Read::default()
        }),
    };
    let mut spending = Vec::new();
    for owner in [first, second] {
        ledger.reserve_with_established(Run {
            first_pair_source: (owner == "right").then(|| "source".into()),
            start: Start {
                context: owner.into(),
                child: true,
                first: owner == "right",
            },
        });
        spending.push(match &ledger.ready {
            None => Value::Null,
            Some(read) => {
                if !read.clear.is_empty() {
                    return None;
                }
                let mut keys = Vec::new();
                for grant in &read.sends {
                    let mut actions = vec![grant.action];
                    if read.resume.iter().any(|(id, _, _)| *id == grant.context) {
                        actions.push("resume");
                    }
                    keys.push(json!([grant.context, actions]));
                }
                for grant in &read.children {
                    keys.push(json!([grant.context, [grant.action]]));
                }
                json!(keys)
            }
        });
    }
    let own = json!(child_marker(first));
    let captures = json!([
        child_session_valid(first, &own).then_some(own),
        null,
        !child_session_valid(first, &json!(child_marker(second)))
    ]);
    let mut replacements = Vec::new();
    for current in 0..3 {
        for next in 0..3 {
            let compatible =
                super::native::first_compatible(current > 0, current == 2, next > 0, next == 2);
            let fits = super::native::fork_pair_slot(
                1,
                true,
                false,
                false,
                current > 0,
                next > 0,
                current == 1 && next == 1,
            );
            let extra = super::native::first_established_pair(
                current == 2,
                current > 0,
                next == 2,
                next > 0,
                true,
            );
            replacements.push((compatible && fits) || extra);
        }
    }
    Some(
        json!({"spending":spending,"captures":captures,"replacements":replacements,"legacy":remaining}),
    )
}
