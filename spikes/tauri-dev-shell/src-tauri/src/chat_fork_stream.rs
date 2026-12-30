//! Offline fork authority. The ledger stores identities and decisions, never prompts.
use crate::{
    chat::{self, HISTORY, PRIMARY, TABS},
    chat_actions::{self, FORK, MODEL, SESSION},
    chat_resume, chat_stream,
};
use serde::{Deserialize, Deserializer};
use serde_json::{json, Value};
use std::collections::HashMap;

pub const ENABLE: &str = "HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_FORK_STREAM";
pub const DISCOVER: &str = "__harness:fixtureChatForkStreamEnabled";
pub const FAILURE: &str = "Offline reply failed.";

pub fn phase(s: &str) -> bool {
    matches!(
        s,
        "workflow"
            | "fork-before"
            | "fork-after"
            | "claim-before"
            | "claim-after"
            | "admitted"
            | "captured"
            | "delta"
            | "terminal"
            | "missing"
            | "echo"
            | "failure"
            | "both"
    )
}

// Explicit null is malformed. Only omission means the old stream envelope.
pub fn envelope<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Value>, D::Error> {
    let v = Value::deserialize(d)?;
    let latest = &v["expectedLatestTurnId"];
    let has_id = latest.as_str().is_some_and(chat::uuid);
    let valid = match v["intent"].as_str() {
        Some("first") => latest.is_null(),
        Some("send") => latest.is_null() || has_id,
        Some("resume") => has_id,
        _ => false,
    };
    if !valid || v != json!({"intent":v["intent"],"expectedLatestTurnId":latest}) {
        return Err(serde::de::Error::custom("invalid fork precondition"));
    }
    Ok(Some(v))
}

pub fn child_session(c: &str) -> String {
    format!("fixture-child-{c}")
}
pub fn selector<'a>(p: &'a Value, precondition: &Value) -> Option<(&'a str, &'a str)> {
    let c = p["contextId"].as_str().filter(|c| chat::uuid(c))?;
    let session = &p["sessionId"];
    let prompt = &p["prompt"];
    (chat_stream::prompt(prompt)
        && (precondition["intent"]!="resume" || prompt==chat_resume::PROMPT)
        && (session.is_null() || session==SESSION || session==&child_session(c))
        && *p==json!({"workspaceId":PRIMARY,"contextId":c,"sessionId":session,"prompt":prompt,"attachments":[]}))
        .then_some((PRIMARY,c))
}

pub fn metadata(previous: &[Value], tab: usize, t: &Value, expected: &mut Value) -> bool {
    let last = previous
        .iter()
        .rev()
        .find(|p| p["contextId"] == t["contextId"]);
    let session = &t["sessionId"];
    let inherited = match tab {
        1 if session == SESSION => true,
        2 => {
            let inherited = last.unwrap_or(t)["harness"] == "codex";
            if !session.is_null()
                && (!inherited
                    || session != &child_session(t["contextId"].as_str().unwrap_or_default()))
            {
                return false;
            }
            inherited
        }
        _ => return false,
    };
    if inherited {
        expected["model"] = json!(MODEL);
        expected["harness"] = json!("codex");
        expected["sessionId"] = session.clone();
    }
    true
}

type Scope = (usize, u64);
#[derive(Clone, Copy)]
pub struct Ticket {
    pub scope: Scope,
    sequence: u64,
    idle: [bool; 3],
}
struct Grant {
    scope: Scope,
    latest: Value,
    session: Value,
    interrupted: bool,
    pending: bool,
}
#[derive(Default)]
pub struct Grants {
    tabs: Vec<Value>,
    original: chat_actions::History,
    latest: HashMap<String, Grant>,
    sequence: u64,
    list: Option<Ticket>,
    forking: bool,
    // An uncertain fork can resolve to the original list or a new pending tab.
    may_append: bool,
    may_consume: bool,
}
impl Grants {
    pub fn ticket(
        &mut self,
        scope: Scope,
        route: &str,
        p: &Value,
        busy: impl Fn(&str) -> bool,
    ) -> Option<Ticket> {
        if self.forking {
            return None;
        }
        let mut idle = [true; 3];
        for (i, row) in self.tabs.iter().enumerate() {
            idle[i] = !busy(row["id"].as_str()?);
        }
        match route {
            FORK if self.eligible(scope, p) && idle.iter().all(|b| *b) => {}
            TABS if chat::selector(p) == Some(PRIMARY) => {
                // A history queued while this list is outstanding must never
                // borrow a previous list from the same feed.
                self.list = None;
            }
            HISTORY if chat::selector(p) == Some(PRIMARY) => {
                let list = self.list.filter(|t| t.scope == scope)?;
                for (current, listed) in idle.iter_mut().zip(list.idle) {
                    *current &= listed;
                }
            }
            _ => return None,
        }
        self.sequence = self.sequence.checked_add(1)?;
        Some(Ticket {
            scope,
            sequence: self.sequence,
            idle,
        })
    }
    pub fn current(&self, t: Ticket) -> bool {
        self.sequence == t.sequence
    }
    fn eligible(&self, scope: Scope, p: &Value) -> bool {
        self.tabs.len() == 2
            && chat_actions::permits(FORK, p)
            && p["workspaceId"] == PRIMARY
            && self
                .latest
                .get(self.tabs[1]["id"].as_str().unwrap_or_default())
                .is_some_and(|g| {
                    g.scope == scope
                        && g.latest == p["turnId"]
                        && self.original.eligible(p, &self.ids(), &self.tabs)
                })
    }
    pub fn begin_fork(&mut self, t: Ticket, p: &Value) -> bool {
        if !self.current(t) || self.forking || !self.eligible(t.scope, p) {
            return false;
        }
        self.forking = true;
        self.may_append = true;
        self.latest.clear();
        self.list = None;
        true
    }
    pub fn lost_fork(&mut self) {
        self.forking = false;
        self.sequence += 1;
    }
    pub fn accept(&mut self, t: Ticket, route: &str, v: &Value) -> bool {
        if !self.current(t) {
            return false;
        }
        if route == FORK && self.forking {
            self.lost_fork();
            if !self.valid_child(v, true) {
                return false;
            }
            self.tabs.push(v.clone());
            self.may_append = false;
            return true;
        }
        if !serde_json::to_vec(v).is_ok_and(|b| b.len() <= 65536) {
            return false;
        }
        match route {
            TABS => {
                self.list = None;
                if !self.accept_list(v) {
                    return false;
                }
                self.list = Some(t);
                true
            }
            HISTORY if self.list.is_some_and(|l| l.scope == t.scope) => self.observe(t, v),
            _ => false,
        }
    }
    fn ids(&self) -> Vec<String> {
        self.tabs
            .iter()
            .map(|r| r["id"].as_str().unwrap_or_default().to_owned())
            .collect()
    }
    pub fn tab(&self, c: &str) -> Option<usize> {
        self.tabs
            .iter()
            .position(|r| r["id"] == c)
            .filter(|i| *i > 0)
    }
    fn valid_child(&self, row: &Value, pending: bool) -> bool {
        row["id"].as_str().is_some_and(chat::uuid)
            && matches!(row["createdAt"].as_u64(), Some(1..=9_007_199_254_740_991))
            && !self.tabs.iter().take(2).any(|r| r["id"] == row["id"])
            && *row
                == json!({"id":row["id"],"workspaceId":PRIMARY,"position":2,"label":"Forked chat","createdAt":row["createdAt"],
                "forkSession":pending,"initialSessionId":pending.then_some(SESSION),"initialHarness":pending.then_some("codex"),"initialModel":pending.then_some(MODEL)})
    }
    fn accept_list(&mut self, v: &Value) -> bool {
        let Some(rows) = v.as_array().filter(|a| (2..=3).contains(&a.len())) else {
            return false;
        };
        if !chat::Membership::default().accepts(TABS, PRIMARY, &json!(&rows[..2]))
            || (!self.tabs.is_empty() && self.tabs[..2] != rows[..2])
        {
            return false;
        }
        match (self.tabs.get(2), rows.get(2)) {
            (None, None) => {}
            (None, Some(row)) if self.may_append && self.valid_child(row, true) => {}
            (Some(old), Some(row))
                if old == row
                    || (self.may_consume
                        && old["id"] == row["id"]
                        && old["createdAt"] == row["createdAt"]
                        && self.valid_child(row, false)) => {}
            _ => return false,
        }
        self.may_append = false;
        if rows.get(2).is_some_and(|r| r["forkSession"] == false) {
            self.may_consume = false;
        }
        self.tabs = rows.clone();
        true
    }
    fn observe(&mut self, t: Ticket, v: &Value) -> bool {
        let ids = self.ids();
        if !chat_stream::history(PRIMARY, &ids, v, false, true) {
            return false;
        }
        let rows = v["turns"].as_array().expect("validated history");
        if !self
            .original
            .validate(&rows[..3], &ids[..2], &self.tabs, None)
        {
            return false;
        }
        let mut grants = HashMap::new();
        for (i, c) in ids.iter().enumerate().skip(1) {
            let last = rows.iter().rev().find(|r| r["contextId"] == *c);
            let pending = self.tabs[i]["forkSession"] == true;
            if pending && last.is_some() {
                return false;
            }
            if !t.idle[i] || last.is_some_and(|r| r["status"] == "streaming") {
                continue;
            }
            grants.insert(
                c.clone(),
                Grant {
                    scope: t.scope,
                    latest: last.map_or(Value::Null, |r| r["id"].clone()),
                    session: last.map_or(Value::Null, |r| r["sessionId"].clone()),
                    interrupted: last.is_some_and(|r| r["status"] == "interrupted"),
                    pending,
                },
            );
        }
        self.latest = grants;
        true
    }
    pub fn permits(&self, scope: Scope, c: &str, p: &Value, session: &Value) -> bool {
        self.latest.get(c).is_some_and(|g| {
            g.scope == scope
                && g.session == *session
                && p["expectedLatestTurnId"] == g.latest
                && match p["intent"].as_str() {
                    Some("first") => g.pending && g.latest.is_null(),
                    Some("send") => !g.pending,
                    Some("resume") => !g.pending && g.interrupted,
                    _ => false,
                }
        })
    }
    pub fn started(&mut self, c: &str) {
        // Invalidate outstanding list/history pairs, preserving the sibling's
        // already confirmed, immutable grant until it starts its own job.
        self.sequence += 1;
        self.list = None;
        if self.latest.remove(c).is_some_and(|g| g.pending) {
            self.may_consume = true;
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        broker::DevShellStreamRequest,
        chat_actions::tests::{history, id, tab},
    };
    const S: Scope = (1, 1);
    fn child(pending: bool) -> Value {
        let mut row = tab(2, "Forked chat");
        if pending {
            row["forkSession"] = json!(true);
            row["initialModel"] = json!(MODEL);
            row["initialSessionId"] = json!(SESSION);
            row["initialHarness"] = json!("codex");
        }
        row
    }
    fn source() -> Value {
        json!({"workspaceId":PRIMARY,"turnId":id(11)})
    }
    fn list(g: &mut Grants, extra: Option<Value>) -> bool {
        let mut tabs = json!([tab(0, "Research"), tab(1, "Delivery")]);
        if let Some(c) = extra {
            tabs.as_array_mut().unwrap().push(c);
        }
        let ticket = g
            .ticket(S, TABS, &json!({"workspaceId":PRIMARY}), |_| false)
            .unwrap();
        g.accept(ticket, TABS, &tabs)
    }
    fn read(g: &mut Grants) -> Ticket {
        g.ticket(S, HISTORY, &json!({"workspaceId":PRIMARY}), |_| false)
            .unwrap()
    }
    fn confirm(g: &mut Grants) {
        let t = read(g);
        assert!(g.accept(t, HISTORY, &history()));
    }
    fn open() -> Grants {
        let mut g = Grants::default();
        assert!(list(&mut g, None));
        confirm(&mut g);
        let ticket = g.ticket(S, FORK, &source(), |_| false).unwrap();
        assert!(g.begin_fork(ticket, &source()));
        assert!(!g.begin_fork(ticket, &source()));
        assert!(g.accept(ticket, FORK, &child(true)));
        assert!(list(&mut g, Some(child(true))));
        confirm(&mut g);
        g
    }
    #[test]
    fn rejects_ambiguous_envelope() {
        let mut request = json!({"channel":"turn:start","id":"id","arg":{}});
        for x in [
            Value::Null,
            json!({"intent":"send"}),
            json!({"intent":"first","expectedLatestTurnId":id(9)}),
            json!({"intent":"resume","expectedLatestTurnId":null}),
            json!({"intent":"first","expectedLatestTurnId":null,"seed":false}),
        ] {
            request["forkStream"] = x;
            assert!(serde_json::from_value::<DevShellStreamRequest>(request.clone()).is_err());
        }
        request["forkStream"] = json!({"intent":"first","expectedLatestTurnId":null});
        assert!(serde_json::from_value::<DevShellStreamRequest>(request).is_ok());
    }
    #[test]
    fn stale_first_cannot_rearm_claim_or_steal_parent_grant() {
        let mut g = open();
        let first = json!({"intent":"first","expectedLatestTurnId":null});
        let late = read(&mut g);
        assert!(g.permits(S, &id(2), &first, &Value::Null));
        assert!(!g.permits((1, 2), &id(2), &first, &Value::Null));
        assert!(!g.permits((2, 1), &id(2), &first, &Value::Null));
        assert!(!g.permits(S, &id(2), &first, &json!(SESSION)));
        g.started(&id(2));
        assert!(!g.accept(late, HISTORY, &history()));
        assert!(!g.permits(S, &id(2), &first, &Value::Null));
        assert!(g.permits(
            S,
            &id(1),
            &json!({"intent":"send","expectedLatestTurnId":id(11)}),
            &json!(SESSION)
        ));
        assert!(list(&mut g, Some(child(false))));
        confirm(&mut g);
        assert!(!g.permits(S, &id(2), &first, &Value::Null));
        assert!(g.permits(
            S,
            &id(2),
            &json!({"intent":"send","expectedLatestTurnId":null}),
            &Value::Null
        ));
        assert!(!list(&mut g, Some(child(true))));
    }
    #[test]
    fn pins_issued_child_and_rejects_late_list() {
        let mut g = open();
        let late = g
            .ticket(S, TABS, &json!({"workspaceId":PRIMARY}), |_| false)
            .unwrap();
        g.started(&id(2));
        assert!(!g.accept(
            late,
            TABS,
            &json!([tab(0, "Research"), tab(1, "Delivery"), child(true)])
        ));
        let mut forged = child(false);
        forged["id"] = json!(id(7));
        assert!(!list(&mut g, Some(forged)));
        assert!(!list(&mut g, None));
    }
    #[test]
    fn histories_need_matching_lists_and_exclude_busy_tabs() {
        let mut g = open();
        let p = json!({"workspaceId":PRIMARY});
        let t = g.ticket(S, TABS, &p, |c| c == id(2)).unwrap();
        assert!(g.ticket(S, HISTORY, &p, |_| false).is_none());
        assert!(g.accept(
            t,
            TABS,
            &json!([tab(0, "Research"), tab(1, "Delivery"), child(true)])
        ));
        assert!(g.ticket((1, 2), HISTORY, &p, |_| false).is_none());
        confirm(&mut g);
        assert!(!g.permits(
            S,
            &id(2),
            &json!({"intent":"first","expectedLatestTurnId":null}),
            &Value::Null
        ));
        let mut wrong = history();
        wrong["turns"][1]["id"] = json!(id(1000));
        for event in wrong["turns"][1]["events"].as_array_mut().unwrap() {
            event["turnId"] = json!(id(1000));
        }
        let t = read(&mut g);
        assert!(!g.accept(t, HISTORY, &wrong));
    }
    #[test]
    fn only_actor_bound_session_metadata_is_eligible() {
        let child_id = id(2);
        let mut turn = json!({"contextId":child_id,"harness":"codex","sessionId":SESSION});
        let mut result = json!({});
        assert!(!metadata(&[], 2, &turn, &mut result));
        turn["sessionId"] = json!(child_session(&child_id));
        assert!(metadata(&[], 2, &turn, &mut result));
        assert_eq!(result["sessionId"], turn["sessionId"]);
        assert!(!metadata(&[], 1, &turn, &mut result));
        let ordinary = json!({"contextId":child_id,"harness":null,"sessionId":null});
        assert!(!metadata(&[ordinary], 2, &turn, &mut result));
        let mut arg = json!({"workspaceId":PRIMARY,"contextId":child_id,"prompt":"x","sessionId":null,"attachments":[]});
        assert!(selector(&arg, &json!({"intent":"resume"})).is_none());
        arg["prompt"] = json!(chat_resume::PROMPT);
        assert!(selector(&arg, &json!({"intent":"resume"})).is_some());
        arg["forkSession"] = json!(true);
        assert!(selector(&arg, &json!({"intent":"resume"})).is_none());
    }
    #[test]
    fn fork_stream_accepts_only_context_bound_frames() {
        let mut job = chat_stream::Job::fork(1, &id(2), 2);
        let start =
            |s: &str| json!({"kind":"started","turnId":id(54),"mode":"default","sessionId":s});
        assert!(!job.step(&start(SESSION)));
        assert!(!job.step(&start(&child_session(&id(3)))));
        assert!(job.step(&start(&child_session(&id(2)))));
        let event = |s: &str| json!({"kind":"event","event":{"kind":"text","delta":s}});
        assert!(!job.step(&event("Delivery ")));
        assert!(job.step(&event("Forked chat ")));
    }
}
