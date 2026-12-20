//! Extra authority for one synthetic transcript. This retains identities and
//! visibility, never message content. Only Delivery has an inert fixture seed.
use crate::chat::{self, PRIMARY};
use serde_json::Value;
use std::collections::HashSet;

pub const ENABLE: &str = "HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_ACTIONS";
pub const SMOKE: &str = "HARNESS_TAURI_DEV_SHELL_CHAT_ACTIONS_SMOKE";
pub const DISCOVER: &str = "__harness:fixtureChatActionsEnabled";
pub const FORK: &str = "chat:contexts:fork";
pub const CONTEXT: &str = "chat:clearContext";
pub const WORKSPACE: &str = "chat:clear";
pub const SESSION: &str = "fixture-only-codex";
pub const MODEL: &str = "fixture-model";

pub fn permits(route: &str, p: &Value) -> bool {
    match route {
        WORKSPACE => chat::selector(p).is_some(),
        FORK | CONTEXT => {
            p.as_object().is_some_and(|o| o.len() == 2)
                && matches!(p["workspaceId"].as_str(), Some(PRIMARY | chat::EMPTY))
                && p[if route == FORK { "turnId" } else { "contextId" }]
                    .as_str()
                    .is_some_and(chat::uuid)
        }
        _ => false,
    }
}

pub fn smoke(phase: &str) -> bool {
    matches!(
        phase.split_once('-'),
        Some(("fork" | "context" | "workspace", "before" | "after"))
    )
}

#[derive(Default, Clone)]
pub struct History {
    // Index by original ordinal, even after detachment or clearing.
    ids: Vec<Vec<String>>,
    cleared: [bool; 3],
    retired: HashSet<String>,
}

impl History {
    pub fn can_retire(&self) -> bool {
        self.retired.len() < 4096
    }

    pub fn retire(&mut self, old: &[Value], rows: &[Value]) -> bool {
        if let Some(tab) = old
            .iter()
            .find(|t| !rows.iter().any(|r| r["id"] == t["id"]))
        {
            if !self.can_retire() {
                return false;
            }
            self.retired
                .insert(tab["id"].as_str().unwrap_or_default().to_owned());
        }
        rows.iter().all(|r| {
            r["id"].as_str().is_some_and(|id| {
                !self.retired.contains(id) && !self.ids.iter().flatten().any(|x| x == id)
            })
        })
    }

    pub fn eligible(&self, p: &Value, seeds: &[String], tabs: &[Value]) -> bool {
        p["workspaceId"] == PRIMARY
            && tabs.len() < 8
            && !self.cleared[1]
            && self
                .ids
                .get(1)
                .and_then(|ids| ids.first())
                .is_some_and(|id| p["turnId"] == *id)
            && seeds
                .get(1)
                .is_some_and(|seed| tabs.iter().any(|t| t["id"] == *seed))
    }

    pub fn validate(
        &mut self,
        turns: &[Value],
        seeds: &[String],
        tabs: &[Value],
        clear: Option<(&str, &Value, bool)>,
    ) -> bool {
        if seeds.len() != 2 {
            return false;
        }
        let mut after = self.cleared;
        let mut uncertain = false;
        if let Some((route, request, lost)) = clear {
            uncertain = lost;
            for (i, hidden) in after.iter_mut().enumerate() {
                *hidden |= route == WORKSPACE
                    || (route == CONTEXT && request["contextId"] == seeds[i % 2]);
            }
        }
        let valid = |mask: [bool; 3]| {
            let visible: Vec<_> = (0..3)
                .filter(|i| !mask[*i] && tabs.iter().any(|t| t["id"] == seeds[i % 2]))
                .collect();
            chat::fixture_history(turns, &visible, true)
                && turns
                    .iter()
                    .zip(visible)
                    .all(|(t, i)| t["contextId"] == seeds[i % 2])
        };
        if !valid(after) {
            if !uncertain || !valid(self.cleared) {
                return false;
            }
            after = self.cleared;
        }
        let first = self.ids.is_empty();
        if first && turns.len() != 3 {
            return false;
        }
        for t in turns {
            let ids: Vec<_> = std::iter::once(t)
                .chain(t["events"].as_array().unwrap())
                .map(|v| v["id"].as_str().unwrap().to_owned())
                .collect();
            if ids.iter().any(|id| tabs.iter().any(|r| r["id"] == *id)) {
                return false;
            }
            if first {
                self.ids.push(ids);
            } else if self.ids.get(t["idx"].as_u64().unwrap() as usize) != Some(&ids) {
                return false;
            }
        }
        self.cleared = after;
        true
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::chat_edit::Ledger;
    use serde_json::json;

    pub(crate) fn id(n: usize) -> String {
        format!("00000000-0000-7000-8000-{n:012}")
    }
    pub(crate) fn tab(i: usize, name: &str) -> Value {
        json!({"id":id(i),"workspaceId":PRIMARY,"position":i,"label":name,"createdAt":2,
        "initialSessionId":null,"initialHarness":null,"initialModel":null,"forkSession":false})
    }
    pub(crate) fn history() -> Value {
        let mut turns = vec![];
        for (i, (user, answer)) in [
            ("Review the design.", vec!["The queue ", "is ready."]),
            ("Check delivery.", vec!["Parcel dispatched."]),
            ("Inspect the retry.", vec!["Waiting for a reply."]),
        ]
        .into_iter()
        .enumerate()
        {
            let start = 1000 + 100 * i;
            let mut events = vec![];
            for (j, event) in std::iter::once(json!({"kind":"user_message","text":user}))
                .chain(
                    answer
                        .into_iter()
                        .map(|delta| json!({"kind":"text","delta":delta})),
                )
                .enumerate()
            {
                events.push(json!({"id":id(100+i*4+j),"ts":start+1,"turnId":id(10+i),"kind":event["kind"],"event":event}));
            }
            turns.push(json!({"id":id(10+i),"contextId":id(i%2),"workspaceId":PRIMARY,"idx":i,"startedAt":start,"endedAt":start+1,
              "status":if i==2{"interrupted"}else{"completed"},"events":events,"mode":null,
              "sessionId":(i==1).then_some(SESSION),"model":(i==1).then_some(MODEL),"harness":(i==1).then_some("codex"),
              "inputTokens":null,"outputTokens":null,"cachedInputTokens":null,"pricingKey":null,"costMicros":null}));
        }
        json!({"turns":turns})
    }
    const S: (usize, u64) = (12, 1);
    const NEW: (usize, u64) = (13, 2);
    fn open() -> (Ledger, Value, Value) {
        let mut l = Ledger::default();
        l.enable_actions();
        let tabs = json!([tab(0, "Research"), tab(1, "Delivery")]);
        let all = history();
        assert!(l.accepts_list(S, PRIMARY, &tabs));
        assert!(l
            .begin(S, WORKSPACE, &json!({"workspaceId":PRIMARY}))
            .is_none());
        assert!(l.history(S, PRIMARY, &all));
        (l, tabs, all)
    }

    #[test]
    fn clear_requires_exact_history_and_never_revives() {
        let (mut l, tabs, all) = open();
        let p = json!({"workspaceId":PRIMARY,"contextId":id(1)});
        assert!(l.begin(S, CONTEXT, &p).is_some());
        assert!(l.acknowledge(PRIMARY, &Value::Null));
        let filtered = json!({"turns":[all["turns"][0],all["turns"][2]]});
        for wrong in [
            all.clone(),
            json!({"turns":[]}),
            json!({"turns":[all["turns"][0]]}),
        ] {
            assert!(l.accepts_list(S, PRIMARY, &tabs));
            assert!(l.begin(S, CONTEXT, &p).is_none());
            assert!(!l.history(S, PRIMARY, &wrong));
        }
        assert!(l.accepts_list(S, PRIMARY, &tabs));
        assert!(l.history(S, PRIMARY, &filtered));
        assert!(l
            .begin(S, FORK, &json!({"workspaceId":PRIMARY,"turnId":id(11)}))
            .is_none());
        assert!(l.accepts_list(NEW, PRIMARY, &tabs));
        assert!(!l.history(NEW, PRIMARY, &all));
    }

    #[test]
    fn interrupted_clear_allows_only_whole_transition_or_prior_state() {
        let (mut l, tabs, all) = open();
        let p = json!({"workspaceId":PRIMARY});
        assert!(l.begin(S, WORKSPACE, &p).is_some());
        l.invalidate();
        for h in [all.clone(), json!({"turns":[]})] {
            let mut copy = l.clone();
            assert!(copy.accepts_list(NEW, PRIMARY, &tabs));
            assert!(!copy.history(S, PRIMARY, &h));
            assert!(copy.history(NEW, PRIMARY, &h));
            assert!(copy.begin(S, WORKSPACE, &p).is_none());
        }
        assert!(l.accepts_list(NEW, PRIMARY, &tabs));
        assert!(!l.history(NEW, PRIMARY, &json!({"turns":[all["turns"][1]]})));
    }

    #[test]
    fn refresh_cannot_reauthorize_a_queued_fork() {
        let (mut l, tabs, all) = open();
        let p = json!({"workspaceId":PRIMARY,"turnId":id(11)});
        let before = l.ticket(S, FORK, &p).unwrap();
        assert!(l.accepts_list(S, PRIMARY, &tabs));
        assert_eq!(l.ticket(S, FORK, &p), None);
        assert!(l.history(S, PRIMARY, &all));
        assert_ne!(l.ticket(S, FORK, &p).unwrap(), before);
        assert_eq!(l.ticket(NEW, FORK, &p), None);
    }

    #[test]
    fn fork_checks_source_seed_and_pinned_rows() {
        let (mut l, mut tabs, all) = open();
        for p in [
            json!({"workspaceId":PRIMARY,"turnId":id(10)}),
            json!({"workspaceId":PRIMARY,"turnId":id(12)}),
            json!({"workspaceId":chat::EMPTY,"turnId":id(11)}),
            json!({"workspaceId":PRIMARY,"turnId":id(11),"model":MODEL}),
        ] {
            assert!(l.begin(S, FORK, &p).is_none());
        }
        let p = json!({"workspaceId":PRIMARY,"turnId":id(11)});
        assert!(l.begin(S, FORK, &p).is_some());
        assert!(l.begin(S, FORK, &p).is_none());
        l.invalidate();
        let mut child = tab(2, "Forked chat");
        child["initialSessionId"] = json!(SESSION);
        child["initialModel"] = json!(MODEL);
        child["initialHarness"] = json!("codex");
        child["forkSession"] = json!(true);
        tabs.as_array_mut().unwrap().push(child);
        let mut forged = tabs.clone();
        forged[2]["initialSessionId"] = json!("invalid");
        assert!(!l.accepts_list(NEW, PRIMARY, &forged));
        let mut wrong = all.clone();
        wrong["turns"][1]["events"][1]["id"] = json!(id(900));
        assert!(l.accepts_list(NEW, PRIMARY, &tabs));
        assert!(!l.history(NEW, PRIMARY, &wrong));
        assert!(l.accepts_list(NEW, PRIMARY, &tabs));
        assert!(l.history(NEW, PRIMARY, &all));
        assert!(l.begin(NEW, FORK, &p).is_some());
        assert!(!l.acknowledge(PRIMARY, &tab(3, "Forked chat")));
    }
}
