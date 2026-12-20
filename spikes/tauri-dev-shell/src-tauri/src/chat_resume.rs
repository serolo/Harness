//! Private preconditions for explicit synthetic Resume. The broker remembers
//! only identities and whether a validated source uses the inert session.
use crate::{
    chat::{self, PRIMARY},
    chat_actions::{MODEL, SESSION},
};
use serde::{Deserialize, Deserializer};
use serde_json::{json, Value};
use std::collections::HashMap;

pub const ENABLE: &str = "HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_RESUME";
pub const DISCOVER: &str = "__harness:fixtureChatResumeEnabled";
pub const PROMPT: &str = "Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.";

// Missing means ordinary Send. An explicit null must never downgrade to Send.
pub fn source<'de, D: Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    let id = String::deserialize(d)?;
    if !chat::uuid(&id) {
        return Err(serde::de::Error::custom("invalid source"));
    }
    Ok(Some(id))
}

pub fn selector(p: &Value) -> Option<(&str, &str)> {
    let w = p["workspaceId"]
        .as_str()
        .filter(|w| matches!(*w, PRIMARY | chat::EMPTY))?;
    let c = p["contextId"].as_str().filter(|c| chat::uuid(c))?;
    let session = &p["sessionId"];
    ((session.is_null() || session == SESSION)
        && *p == json!({"workspaceId":w,"contextId":c,"prompt":PROMPT,"attachments":[],"sessionId":session}))
        .then_some((w, c))
}

pub fn seed(rows: &[Value]) -> bool {
    // Reuse the actions fixture's exact metadata and event checks. The only
    // differences on Delivery are its interrupted status and plan mode.
    if rows.len() != 3 || rows[1]["status"] != "interrupted" || rows[1]["mode"] != "plan" {
        return false;
    }
    let mut seed = rows.to_vec();
    seed[1]["status"] = json!("completed");
    seed[1]["mode"] = Value::Null;
    chat::fixture_history(&seed, &[0, 1, 2], true)
}

pub fn continues_delivery(previous: &[Value], row: &Value) -> bool {
    row["workspaceId"] == PRIMARY
        && previous
            .get(1)
            .is_some_and(|seed| row["contextId"] == seed["contextId"])
        && row["events"][0]["event"]["text"] == PROMPT
        && previous
            .iter()
            .rev()
            .find(|t| t["contextId"] == row["contextId"])
            .is_some_and(|t| t["status"] == "interrupted" && t["sessionId"] == SESSION)
}

pub fn apply_delivery_metadata(row: &mut Value) {
    row["mode"] = json!("plan");
    row["harness"] = json!("codex");
    row["model"] = json!(MODEL);
    row["sessionId"] = json!(SESSION);
}

type Scope = (usize, u64);
struct Source {
    scope: Scope,
    id: String,
    delivery: bool,
}

#[derive(Default)]
pub struct Grants {
    latest: HashMap<String, Source>,
    // Each accepted start invalidates all outstanding reads of that tab,
    // including a read that returns after the job has already settled.
    revision: HashMap<String, usize>,
}
pub type Read = Vec<(String, usize)>;

impl Grants {
    pub fn begin(&self, tabs: &[String], busy: impl Fn(&str) -> bool) -> Read {
        tabs.iter()
            .filter(|c| !busy(c))
            .map(|c| (c.clone(), self.revision.get(c).copied().unwrap_or_default()))
            .collect()
    }
    pub fn observe(&mut self, scope: Scope, read: Read, rows: &[Value]) {
        for (context, revision) in read {
            if self.revision.get(&context).copied().unwrap_or_default() != revision {
                continue;
            }
            self.latest.remove(&context);
            // Called only after strict history validation, including a nonblank
            // user message and the complete allowed session tuple on every row.
            if let Some(t) = rows
                .iter()
                .rev()
                .find(|t| t["contextId"] == context)
                .filter(|t| t["status"] == "interrupted")
            {
                self.latest.insert(
                    context,
                    Source {
                        scope,
                        id: t["id"].as_str().unwrap_or_default().into(),
                        delivery: t["sessionId"] == SESSION,
                    },
                );
            }
        }
    }
    pub fn permits(&self, scope: Scope, context: &str, source: &str, session: &Value) -> bool {
        self.latest.get(context).is_some_and(|s| {
            s.scope == scope
                && s.id == source
                && if s.delivery {
                    session == SESSION
                } else {
                    session.is_null()
                }
        })
    }
    pub fn started(&mut self, context: &str) {
        self.latest.remove(context);
        // The shell admits at most 512 stream IDs over the fixture lifetime.
        *self.revision.entry(context.into()).or_default() += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{broker::DevShellStreamRequest, chat_stream::Job};

    const A: &str = "00000000-0000-7000-8000-000000000001";
    const B: &str = "00000000-0000-7000-8000-000000000002";

    #[test]
    fn missing_source_is_send_but_null_and_malformed_are_rejected() {
        let mut request = json!({"channel":"turn:start","id":"id","arg":null});
        let valid = |r: &Value| serde_json::from_value::<DevShellStreamRequest>(r.clone()).is_ok();
        assert!(valid(&request));
        for v in [Value::Null, json!(""), json!("bad"), json!([A])] {
            request["resumeSourceTurnId"] = v;
            assert!(!valid(&request));
        }
        request["resumeSourceTurnId"] = json!(A);
        assert!(valid(&request));
        request["scope"] = json!("other");
        assert!(!valid(&request));
    }

    #[test]
    fn exact_resume_selector_and_start_metadata() {
        let mut arg = json!({"workspaceId":PRIMARY,"contextId":A,"prompt":PROMPT,"attachments":[],"sessionId":SESSION});
        assert_eq!(selector(&arg), Some((PRIMARY, A)));
        assert!(crate::chat_stream::selector(&arg, true).is_none());
        for (k, v) in [
            ("mode", json!("plan")),
            ("displayPrompt", json!("x")),
            ("attachments", json!([1])),
            ("prompt", json!("x")),
            ("sessionId", json!("unknown")),
        ] {
            let mut bad = arg.clone();
            bad[k] = v;
            assert!(selector(&bad).is_none());
        }
        arg["sessionId"] = Value::Null;
        assert!(selector(&arg).is_some());
        arg.as_object_mut().unwrap().remove("sessionId");
        assert!(selector(&arg).is_none());
        let start = json!({"kind":"started","turnId":B,"sessionId":SESSION,"mode":"plan"});
        let mut job = Job::new(1, PRIMARY, A, 1, true);
        assert!(!Job::new(1, PRIMARY, A, 1, false).step(&start));
        assert!(!job.step(&json!({"kind":"started","turnId":B,"sessionId":"","mode":"default"})));
        assert!(job.step(&start));
    }

    #[test]
    fn only_current_interruption_is_eligible_and_old_reads_cannot_regrant_it() {
        let mut g = Grants::default();
        let tabs = vec![A.to_string(), B.to_string()];
        let scope = (1, 1);
        let session = json!(SESSION);
        let mut rows = vec![
            json!({"id":"older","contextId":A,"status":"interrupted","sessionId":SESSION}),
            json!({"id":"delivery","contextId":B,"status":"interrupted","sessionId":SESSION}),
            json!({"id":"latest","contextId":A,"status":"interrupted","sessionId":null}),
        ];
        let stale = g.begin(&tabs, |_| false);
        g.observe(scope, stale.clone(), &rows);
        assert!(g.permits(scope, A, "latest", &Value::Null));
        assert!(!g.permits(scope, A, "older", &session));
        assert!(!g.permits(scope, A, "latest", &session));
        assert!(!g.permits((2, 1), A, "latest", &Value::Null));
        assert!(!g.permits((1, 2), A, "latest", &Value::Null));
        g.started(A);
        g.observe(scope, stale, &rows);
        g.observe(scope, g.begin(&tabs, |c| c == A), &rows);
        assert!(!g.permits(scope, A, "latest", &Value::Null));
        assert!(g.permits(scope, B, "delivery", &session));
        rows.push(json!({"id":"next","contextId":A,"status":"interrupted","sessionId":null}));
        g.observe(scope, g.begin(&tabs, |_| false), &rows);
        assert!(!g.permits(scope, A, "latest", &Value::Null));
        assert!(g.permits(scope, A, "next", &Value::Null));
        for status in ["completed", "streaming", "error"] {
            rows[3]["status"] = json!(status);
            g.observe(scope, g.begin(&tabs, |_| false), &rows);
            assert!(!g.permits(scope, A, "next", &Value::Null));
        }
    }

    #[test]
    fn synthetic_metadata_requires_unbroken_delivery_lineage() {
        let mut previous = vec![
            json!({"contextId":A}),
            json!({"contextId":B,"status":"interrupted","sessionId":SESSION}),
        ];
        let mut next =
            json!({"contextId":B,"workspaceId":PRIMARY,"events":[{"event":{"text":PROMPT}}]});
        assert!(!continues_delivery(&[], &next));
        assert!(continues_delivery(&previous, &next));
        next["contextId"] = json!(A);
        assert!(!continues_delivery(&previous, &next));
        next["contextId"] = json!(B);
        previous.push(json!({"contextId":B,"sessionId":null,"status":"interrupted"}));
        assert!(!continues_delivery(&previous, &next));
    }
}
