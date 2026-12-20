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
    start: Start,
}
#[derive(Clone)]
struct Grant {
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
    let second = if first == "ordinary" {
        "child"
    } else {
        "ordinary"
    };
    let children = ["child", "exclusive"]
        .map(|id| Grant {
            context: id.into(),
            paired: false,
            ordinary_only: id == "child",
            action: "first",
        })
        .to_vec();
    let mut ledger = Ledger {
        runs: vec![],
        ready: Some(Read {
            sends: vec![Grant {
                context: "ordinary".into(),
                paired: false,
                ordinary_only: false,
                action: "send",
            }],
            resume: vec![("ordinary".into(), "resume".into(), "".into())],
            children,
            clear: vec!["clear".into()],
            ..Read::default()
        }),
    };
    let mut spending = Vec::new();
    for owner in [first, second] {
        ledger.reserve_with_first(Run {
            start: Start {
                context: owner.into(),
                child: owner == "child",
                first: owner == "child",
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
    let own = json!(child_marker("child"));
    let captures = json!([
        child_session_valid("child", &own).then_some(own),
        null,
        !child_session_valid("child", &json!(child_marker("other")))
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
            replacements.push(compatible && fits);
        }
    }
    Some(json!({"spending":spending,"captures":captures,"replacements":replacements}))
}
