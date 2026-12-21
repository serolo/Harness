//! Verification only. Supply the fields needed by the extracted reserve_run.
//! No tokens or persisted provider sessions are used in this comparison.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

struct Start {
    context: String,
    first: bool,
    child: bool,
}
type Example = String;
struct Snapshot {
    source: Example,
    tabs: Vec<Value>,
}
impl Snapshot {
    fn pending_source(&self, id: &str) -> Option<&Example> {
        self.tabs
            .iter()
            .any(|row| row["id"] == id)
            .then_some(&self.source)
    }
}
type ChildGrant = Grant;
struct Run {
    first_read: Option<FirstRead>,
    first_pair_source: Option<String>,
    start: Start,
}
#[derive(Clone)]
struct Grant {
    intent: &'static str,
    first_read: Option<FirstRead>,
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
    saved: Snapshot,
    ready: Option<Read>,
    runs: Vec<Run>,
}
include!("spending.rs");

pub(super) fn race(first: &str) -> Option<Value> {
    let second = if first == "left" { "right" } else { "left" };
    let tabs = vec![json!({"id":"left"}), json!({"id":"right"})];
    let snapshot = || Snapshot {
        source: "parent".into(),
        tabs: tabs.clone(),
    };
    let grant = || FirstRead {
        source: "parent".into(),
        pending: tabs.clone().into(),
    };
    let children = ["left", "right", "legacy", "exclusive", "established"]
        .map(|id| Grant {
            context: id.into(),
            paired: id == "established",
            first_read: matches!(id, "left" | "right").then(grant),
            intent: if id == "established" { "send" } else { "first" },
            ordinary_only: id == "legacy",
            first_with_established: false,
            action: if id == "established" { "send" } else { "first" },
        })
        .to_vec();
    // A T53 legacy grant cannot acquire an established continuation.
    let mut legacy = Ledger {
        runs: vec![],
        saved: snapshot(),
        ready: Some(Read {
            children: children.clone(),
            ..Read::default()
        }),
    };
    legacy.reserve_with_first_pair(Run {
        first_read: None,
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
        saved: snapshot(),
        ready: Some(Read {
            children,
            clear: vec!["clear".into()],
            ..Read::default()
        }),
    };
    let mut spending = Vec::new();
    for owner in [first, second] {
        ledger.reserve_with_first_pair(Run {
            first_read: Some(grant()),
            first_pair_source: None,
            start: Start {
                context: owner.into(),
                child: true,
                first: true,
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
            let pair =
                current == 2 && next == 2 && super::native::first_pair_slot(true, true, true, true);
            replacements.push((compatible && fits) || extra || pair);
        }
    }
    replacements.push(super::native::first_pair_slot(true, true, false, true));
    Some(
        json!({"spending":spending,"captures":captures,"replacements":replacements,"legacy":remaining}),
    )
}
