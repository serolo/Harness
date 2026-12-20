//! No provider routes. Only validated fixture tabs may run the fixed reply.
use crate::chat::{self, EMPTY, HISTORY, PRIMARY, TABS};
use crate::{chat_fork_stream, chat_resume};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub const ENABLE: &str = "HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_STREAM";
pub const SMOKE: &str = "HARNESS_TAURI_DEV_SHELL_CHAT_STREAM_SMOKE";
pub const DISCOVER: &str = "__harness:fixtureChatStreamEnabled";
pub const START: &str = "turn:start";
pub const STOP: &str = "turn:interruptContext";
pub const FORCE: &str = "turn:forceInterruptContext";
const TIMEOUT: &str = "Offline reply timed out.";
type Scope = (usize, u64);

pub fn prompt(v: &Value) -> bool {
    v.as_str().is_some_and(|s| {
        s.len() <= 1024
            && !s
                .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
                .is_empty()
            && s.chars().all(|c| c == '\n' || !c.is_control())
    })
}
pub fn selector(p: &Value, start: bool) -> Option<(&str, &str)> {
    let w = p["workspaceId"]
        .as_str()
        .filter(|w| matches!(*w, PRIMARY | EMPTY))?;
    let c = p["contextId"].as_str().filter(|c| chat::uuid(c))?;
    let exact = if start {
        if !prompt(&p["prompt"]) {
            return None;
        }
        json!({"workspaceId":w,"contextId":c,"prompt":p["prompt"],"attachments":[],"sessionId":null})
    } else {
        json!({"workspaceId":w,"contextId":c})
    };
    (*p == exact).then_some((w, c))
}

#[derive(Default)]
pub struct Ledger {
    membership: chat::Membership,
    pub resume: Option<chat_resume::Grants>,
    pub fork: Option<chat_fork_stream::Grants>,
    lists: HashMap<String, (Scope, Vec<String>, bool)>,
    used: HashSet<String>,
}
impl Ledger {
    pub fn begin_history(
        &self,
        scope: Scope,
        w: &str,
        busy: impl Fn(&str) -> bool,
    ) -> Option<chat_resume::Read> {
        let (_, tabs, _) = self.lists.get(w).filter(|(s, _, _)| *s == scope)?;
        Some(
            self.resume
                .as_ref()
                .map(|r| r.begin(tabs, busy))
                .unwrap_or_default(),
        )
    }
    pub fn accept(
        &mut self,
        scope: Scope,
        route: &str,
        w: &str,
        v: &Value,
        read: chat_resume::Read,
    ) -> bool {
        if !serde_json::to_vec(v).is_ok_and(|b| b.len() <= 65536) {
            return false;
        }
        if route == TABS && self.membership.accepts(TABS, w, v) {
            let ids = v
                .as_array()
                .unwrap()
                .iter()
                .map(|r| r["id"].as_str().unwrap().to_owned())
                .collect::<Vec<_>>();
            if self
                .lists
                .iter()
                .any(|(other, (_, tabs, _))| other != w && ids.iter().any(|id| tabs.contains(id)))
            {
                return false;
            }
            let ready = self.lists.get(w).is_some_and(|(s, _, r)| *s == scope && *r);
            self.lists.insert(w.to_owned(), (scope, ids, ready));
            return true;
        }
        if route != HISTORY {
            return false;
        }
        let Some((s, tabs, ready)) = self.lists.get_mut(w) else {
            return false;
        };
        if *s != scope {
            return false;
        }
        *ready = history(w, tabs, v, self.resume.is_some(), false);
        if *ready {
            if let Some(grants) = &mut self.resume {
                grants.observe(
                    scope,
                    read,
                    v["turns"].as_array().expect("validated history"),
                );
            }
        }
        *ready
    }
    pub fn tab(&self, scope: Scope, w: &str, c: &str) -> Option<usize> {
        let (s, tabs, ready) = self.lists.get(w)?;
        if *s != scope || !ready {
            return None;
        }
        tabs.iter().position(|t| t == c)
    }
    pub fn reserve_id(&mut self, id: &str) -> bool {
        crate::agent_sign_in::valid_stream_id(id) && self.reserve_transport_id(id)
    }
    pub fn reserve_transport_id(&mut self, id: &str) -> bool {
        self.used.len() < 512 && self.used.insert(id.to_owned())
    }
}
fn script(w: &str, tab: usize) -> [&'static str; 4] {
    [
        if w == EMPTY {
            "Untitled "
        } else if tab == 0 {
            "Research "
        } else if tab == 2 {
            "Forked chat "
        } else {
            "Delivery "
        },
        "offline ",
        "reply ",
        "ready.",
    ]
}

pub struct Job {
    pub feed: usize,
    pub workspace: String,
    pub context: String,
    deltas: [&'static str; 4],
    next: usize,
    pub terminal: bool,
    delivery: bool,
    fork_tab: Option<usize>,
}
impl Job {
    pub fn new(feed: usize, w: &str, c: &str, tab: usize, delivery: bool) -> Self {
        Self {
            feed,
            workspace: w.into(),
            context: c.into(),
            deltas: script(w, tab),
            next: 0,
            terminal: false,
            delivery,
            fork_tab: None,
        }
    }
    pub fn ordinary(feed: usize, c: &str) -> Self {
        let mut job = Self::new(feed, PRIMARY, c, 0, false);
        job.deltas = crate::ordinary_chat::SCRIPT;
        job
    }

    pub fn fork(feed: usize, c: &str, tab: usize) -> Self {
        let mut job = Self::new(feed, PRIMARY, c, tab, false);
        job.fork_tab = Some(tab);
        job
    }
    pub fn matches(&self, w: &str, c: &str) -> bool {
        self.workspace == w && self.context == c
    }
    pub fn step(&mut self, v: &Value) -> bool {
        if self.terminal {
            return false;
        }
        if self.next == 0 {
            let child = chat_fork_stream::child_session(&self.context);
            let (session, mode) = if let Some(tab) = self.fork_tab {
                match tab {
                    1 => (crate::chat_actions::SESSION, "default"),
                    2 if v["sessionId"] == "" => ("", "default"),
                    2 => (child.as_str(), "default"),
                    _ => return false,
                }
            } else if self.delivery {
                (crate::chat_actions::SESSION, "plan")
            } else {
                ("", "default")
            };
            if !v["turnId"].as_str().is_some_and(chat::uuid)
                || *v
                    != json!({"kind":"started","turnId":v["turnId"],"sessionId":session,"mode":mode})
            {
                return false;
            }
        } else if *v == json!({"kind":"event","event":{"kind":"turn_end"}})
            || *v == json!({"kind":"event","event":{"kind":"error","message":TIMEOUT}})
            || (self.fork_tab == Some(2)
                && self.next == 1
                && *v
                    == json!({"kind":"event","event":{"kind":"error","message":chat_fork_stream::FAILURE}}))
        {
            self.terminal = true
        } else if !self.deltas.get(self.next - 1).is_some_and(|delta| {
            *v == json!({"kind":"event","event":{"kind":"text","delta":delta}})
        }) {
            return false;
        }
        self.next += 1;
        true
    }
}

pub fn status(v: &Value) -> bool {
    matches!(v["workspaceId"].as_str(), Some(PRIMARY | EMPTY))
        && matches!(
            v["status"].as_str(),
            Some("working" | "idle" | "needs_attention")
        )
        && v.as_object().is_some_and(|o| o.len() == 2)
}

pub fn history(w: &str, tabs: &[String], v: &Value, resume: bool, fork: bool) -> bool {
    validate_history(w, tabs, v, resume, fork, false)
}

pub fn ordinary_history(tabs: &[String], v: &Value) -> bool {
    validate_history(PRIMARY, tabs, v, false, false, true)
}

fn validate_history(
    w: &str,
    tabs: &[String],
    v: &Value,
    resume: bool,
    fork: bool,
    ordinary: bool,
) -> bool {
    let Some(rows) = v["turns"].as_array() else {
        return false;
    };
    let base = if w == PRIMARY && !ordinary { 3 } else { 0 };
    if v.as_object().is_none_or(|o| o.len() != 1) || rows.len() > 32 || rows.len() < base {
        return false;
    }
    if base == 3 {
        let valid_seed = if fork {
            chat::fixture_history(&rows[..3], &[0, 1, 2], true)
        } else if resume {
            chat_resume::seed(&rows[..3])
        } else {
            chat::valid_history(&rows[..3], &[0, 1, 2])
        };
        if !valid_seed
            || (tabs.len() != 2 && !(fork && tabs.len() == 3))
            || (0..3).any(|i| rows[i]["contextId"] != tabs[i % 2])
        {
            return false;
        }
    }
    let mut ids = HashSet::new();
    if fork || ordinary {
        ids.extend(tabs.iter().map(String::as_str));
    }
    let mut count = 0;
    let mut active = HashSet::new();
    for (i, t) in rows.iter().enumerate() {
        let Some(events) = t["events"].as_array() else {
            return false;
        };
        count += events.len();
        if count > 128
            || std::iter::once(t).chain(events).any(|r| {
                !r["id"]
                    .as_str()
                    .is_some_and(|id| chat::uuid(id) && ids.insert(id))
            })
        {
            return false;
        }
        if i < base {
            continue;
        }
        let Some(tab) = tabs.iter().position(|id| t["contextId"] == *id) else {
            return false;
        };
        let Some(start) = t["startedAt"]
            .as_u64()
            .filter(|t| (1..=9_007_199_254_740_991).contains(t))
        else {
            return false;
        };
        let status = t["status"].as_str().unwrap_or_default();
        let mut expected = json!({"id":t["id"],"workspaceId":w,"contextId":tabs[tab],"idx":i,"status":status,"startedAt":start,"endedAt":t["endedAt"],"events":events,"mode":"default","sessionId":null,"harness":null,"model":null,"inputTokens":null,"outputTokens":null,"cachedInputTokens":null,"pricingKey":null,"costMicros":null});
        if ordinary {
            // Closing a tab detaches its turns. Indices remain workspace-global.
            let Some(idx) = t["idx"].as_u64().filter(|idx| *idx < 32) else {
                return false;
            };
            if i > 0 && rows[i - 1]["idx"].as_u64().is_none_or(|prev| prev >= idx) {
                return false;
            }
            expected["idx"] = json!(idx);
        } else if fork {
            if !chat_fork_stream::metadata(&rows[..i], tab, t, &mut expected) {
                return false;
            }
        } else if resume && !t["sessionId"].is_null() {
            if !chat_resume::continues_delivery(&rows[..i], t) {
                return false;
            }
            chat_resume::apply_delivery_metadata(&mut expected);
        }
        if active.contains(&tab)
            || !matches!(status, "completed" | "interrupted" | "streaming" | "error")
            || (if status == "streaming" {
                !t["endedAt"].is_null()
            } else {
                !t["endedAt"]
                    .as_u64()
                    .is_some_and(|end| (start..=9_007_199_254_740_991).contains(&end))
            })
            || *t != expected
        {
            return false;
        }
        if status == "streaming" {
            active.insert(tab);
        }
        let fragments = if ordinary {
            crate::ordinary_chat::SCRIPT
        } else {
            script(w, tab)
        };
        let mut prev = (start, "");
        if events.is_empty()
            || !prompt(&events[0]["event"]["text"])
            || (status == "completed" && events.len() != 5)
            || (status == "error" && events.len() < 2)
        {
            return false;
        }
        for (j, e) in events.iter().enumerate() {
            let Some(ts) = e["ts"]
                .as_u64()
                .filter(|ts| *ts <= t["endedAt"].as_u64().unwrap_or(9_007_199_254_740_991))
            else {
                return false;
            };
            let order = (ts, e["id"].as_str().unwrap_or_default());
            if order <= prev {
                return false;
            }
            prev = order;
            let payload = if j == 0 {
                json!({"kind":"user_message","text":e["event"]["text"]})
            } else if j == events.len() - 1 && status == "error" {
                if fork
                    && tab == 2
                    && j == 1
                    && e["event"]["message"] == chat_fork_stream::FAILURE
                    && t["sessionId"].is_null()
                {
                    json!({"kind":"error","message":chat_fork_stream::FAILURE})
                } else {
                    json!({"kind":"error","message":TIMEOUT})
                }
            } else if let Some(delta) = fragments.get(j - 1) {
                json!({"kind":"text","delta":delta})
            } else {
                return false;
            };
            if *e
                != json!({"id":e["id"],"ts":ts,"turnId":t["id"],"kind":payload["kind"],"event":payload})
            {
                return false;
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    const ID: &str = "00000000-0000-7000-8000-000000000001";
    #[test]
    fn exact_turn_payload() {
        let mut p = json!({"workspaceId":PRIMARY,"contextId":ID,"prompt":"a\nb","attachments":[],"sessionId":null});
        assert!(selector(&p, true).is_some());
        p["forkSession"] = json!(false);
        assert!(selector(&p, true).is_none());
        assert!(!prompt(&json!("x\t")));
        assert!(!prompt(&json!("é".repeat(513))));
    }
    #[test]
    fn ordered_prefix_and_single_terminal() {
        let mut j = Job::new(1, PRIMARY, ID, 1, false);
        let started = json!({"kind":"started","turnId":ID,"mode":"default","sessionId":""});
        let end = json!({"kind":"event","event":{"kind":"turn_end"}});
        assert!(!j.step(&end));
        assert!(j.step(&started));
        assert!(!j.step(&started));
        for (delta, ok) in [
            ("Research ", false),
            ("offline ", false),
            ("Delivery ", true),
            ("Delivery ", false),
        ] {
            assert_eq!(
                j.step(&json!({"kind":"event","event":{"kind":"text","delta":delta}})),
                ok
            )
        }
        assert!(j.step(&end));
        assert!(!j.step(&end));
    }
    #[test]
    fn feed_and_generation_scope() {
        let mut l = Ledger::default();
        let tabs = json!([{"id":ID,"workspaceId":EMPTY,"position":0,"label":"Untitled","createdAt":1,"forkSession":false,"initialSessionId":null,"initialHarness":null,"initialModel":null}]);
        assert!(l.accept((1, 1), TABS, EMPTY, &tabs, vec![]));
        assert!(l.tab((1, 1), EMPTY, ID).is_none());
        assert!(l.accept((1, 1), HISTORY, EMPTY, &json!({"turns":[]}), vec![]));
        assert_eq!(l.tab((1, 1), EMPTY, ID), Some(0));
        assert!(l.tab((2, 1), EMPTY, ID).is_none());
        assert!(l.tab((1, 2), EMPTY, ID).is_none());
    }
}
