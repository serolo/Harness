//! Mutable membership is confined to one live feed and generation. Retain the
//! seed identities and last confirmed rows across restarts to validate readback.
use crate::chat::{self, EMPTY, HISTORY, PRIMARY, TABS};
use crate::chat_actions::{self as actions, CONTEXT, FORK, WORKSPACE};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub const ENABLE: &str = "HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_EDIT";
pub const SMOKE: &str = "HARNESS_TAURI_DEV_SHELL_CHAT_EDIT_SMOKE";
pub const DISCOVER: &str = "__harness:fixtureChatEditEnabled";
pub const CREATE: &str = "chat:contexts:create";
pub const RENAME: &str = "chat:contexts:rename";
pub const CLOSE: &str = "chat:contexts:close";

pub fn write(route: &str) -> bool {
    matches!(route, CREATE | RENAME | CLOSE)
}
fn trimmed(s: &str) -> &str {
    // ECMAScript trim includes BOM. All C0/C1 controls are already excluded.
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}
fn label(value: &Value) -> Option<&str> {
    let s = value.as_str()?;
    (s.len() <= 256
        && !s
            .chars()
            .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}')))
    .then(|| trimmed(s))
}
pub fn permits(route: &str, p: &Value) -> bool {
    let Some(obj) = p.as_object() else {
        return false;
    };
    let id = || p["contextId"].as_str().is_some_and(chat::uuid);
    match route {
        TABS | HISTORY => chat::selector(p).is_some(),
        CREATE => {
            matches!(p["workspaceId"].as_str(), Some(PRIMARY | EMPTY))
                && obj
                    .keys()
                    .all(|k| matches!(k.as_str(), "workspaceId" | "label" | "initialSessionId"))
                && p["initialSessionId"].is_null()
                && (!obj.contains_key("label") || label(&p["label"]).is_some())
        }
        RENAME => obj.len() == 2 && id() && label(&p["label"]).is_some_and(|s| !s.is_empty()),
        CLOSE => obj.len() == 1 && id(),
        _ => false,
    }
}
pub(crate) fn valid_tab(row: &Value, workspace: &str, seeded: bool) -> bool {
    let Some(name) = label(&row["label"]) else {
        return false;
    };
    !name.is_empty()
        && row["label"] == name
        && row["id"].as_str().is_some_and(chat::uuid)
        && matches!(row["createdAt"].as_u64(), Some(1..=9_007_199_254_740_991))
        && matches!(row["position"].as_u64(), Some(0..=9_007_199_254_740_991))
        && *row
            == json!({"id":row["id"],"workspaceId":workspace,"label":name,
           "position":row["position"],"createdAt":row["createdAt"],"initialSessionId":seeded.then_some(actions::SESSION),
           "initialModel":seeded.then_some(actions::MODEL),"initialHarness":seeded.then_some("codex"),"forkSession":seeded})
}

#[derive(Default, Clone)]
pub struct Ledger {
    actions: Option<actions::History>,
    staged: Option<StagedList>,
    revision: u64,
    tabs: HashMap<String, Vec<Value>>,
    seeds: Vec<String>,
    active: Option<(usize, u64, String)>,
    pending: HashMap<String, Change>,
    closed: Option<String>,
}

#[derive(Clone)]
struct StagedList {
    scope: (usize, u64),
    workspace: String,
    rows: Value,
}

#[derive(Clone)]
pub(crate) struct Change {
    workspace: String,
    route: String,
    request: Value,
    // Missing after a lost acknowledgement. In that case readback can show
    // either the previous snapshot or exactly this one authorized change.
    reply: Option<Value>,
}

impl Change {
    pub(crate) fn ordinary(route: &str, request: &Value) -> Self {
        Self {
            workspace: PRIMARY.into(),
            route: route.to_owned(),
            request: request.clone(),
            reply: None,
        }
    }

    pub(crate) fn acknowledge(&mut self, old: &[Value], result: &Value) -> bool {
        if self.route == CREATE {
            let mut candidate = old.to_vec();
            candidate.push(result.clone());
            if !valid_tab(result, PRIMARY, false)
                || old.iter().any(|tab| tab["id"] == result["id"])
                || !self.matches(old, &candidate)
            {
                return false;
            }
        } else if !result.is_null() {
            return false;
        }
        self.reply = Some(result.clone());
        true
    }

    pub(crate) fn matches(&self, old: &[Value], next: &[Value]) -> bool {
        if self.reply.is_none() && old == next {
            return true;
        }
        let mut expected = old.to_vec();
        let p = &self.request;
        match self.route.as_str() {
            WORKSPACE | CONTEXT => return old == next,
            FORK | CREATE => {
                let Some(row) = next.last() else { return false };
                let name = label(&p["label"])
                    .filter(|s| !s.is_empty())
                    .unwrap_or("Untitled");
                if row["label"]
                    != if self.route == FORK {
                        "Forked chat"
                    } else {
                        name
                    }
                    || row["forkSession"] != (self.route == FORK)
                    || row["position"]
                        != old
                            .last()
                            .and_then(|v| v["position"].as_u64())
                            .map_or(0, |n| n + 1)
                    || self.reply.as_ref().is_some_and(|r| r != row)
                {
                    return false;
                }
                expected.push(row.clone());
            }
            RENAME => {
                let Some(row) = expected.iter_mut().find(|v| v["id"] == p["contextId"]) else {
                    return false;
                };
                row["label"] = json!(label(&p["label"]));
            }
            CLOSE => {
                expected.retain(|v| v["id"] != p["contextId"]);
                if expected.is_empty() {
                    return next.len() == 1
                        && next[0]["forkSession"] == false
                        && next[0]["position"] == 0
                        && next[0]["label"] == "Untitled"
                        && next[0]["id"] != p["contextId"];
                }
            }
            _ => return false,
        }
        expected == next
    }
}

impl Ledger {
    pub fn invalidate(&mut self) {
        self.staged = None;
        self.active = None;
        self.closed = None;
    }
    pub fn enable_actions(&mut self) {
        self.actions.get_or_insert_with(Default::default);
    }

    // A clear changes no tab. Keep the previous snapshot and pending write
    // until the history belonging to this list has also been checked.
    pub fn accepts_list(&mut self, scope: (usize, u64), workspace: &str, value: &Value) -> bool {
        if self.actions.is_none() {
            return self.apply_list(scope, workspace, value);
        }
        if !self.clone().apply_list(scope, workspace, value) {
            return false;
        }
        self.revision = self.revision.wrapping_add(1);
        self.active = None;
        self.staged = Some(StagedList {
            scope,
            workspace: workspace.to_owned(),
            rows: value.clone(),
        });
        true
    }

    fn apply_list(&mut self, scope: (usize, u64), workspace: &str, value: &Value) -> bool {
        let Some(rows) = value.as_array() else {
            return false;
        };
        let mut ids = HashSet::new();
        if !(1..=8).contains(&rows.len())
            || !matches!(workspace, PRIMARY | EMPTY)
            || rows.iter().any(|row| {
                !valid_tab(
                    row,
                    workspace,
                    self.actions.is_some() && workspace == PRIMARY && row["forkSession"] == true,
                ) || !ids.insert(&row["id"])
                    || self.tabs.iter().any(|(w, others)| {
                        w != workspace && others.iter().any(|t| t["id"] == row["id"])
                    })
            })
            || rows
                .windows(2)
                .any(|pair| pair[0]["position"].as_u64() >= pair[1]["position"].as_u64())
        {
            return false;
        }
        if let Some(h) = &mut self.actions {
            let previous = self.tabs.get(workspace).map_or(&[][..], Vec::as_slice);
            if !h.retire(previous, rows) {
                return false;
            }
        }
        let pending = self.pending.get(workspace);
        if let Some(old) = self.tabs.get(workspace) {
            if !pending.map_or_else(|| old == rows, |c| c.matches(old, rows)) {
                return false;
            }
            // A closed seeded ID can never be recycled, even by the other fixture.
            if rows.iter().any(|v| {
                self.seeds.iter().any(|id| v["id"] == *id)
                    && !old.iter().any(|o| o["id"] == v["id"])
            }) {
                return false;
            }
        } else {
            if !chat::Membership::default().accepts(TABS, workspace, value) {
                return false;
            }
            if workspace == PRIMARY {
                self.seeds = rows
                    .iter()
                    .map(|v| v["id"].as_str().unwrap_or_default().to_owned())
                    .collect();
            } else if self.seeds.iter().any(|id| rows[0]["id"] == *id) {
                return false;
            }
        }
        if self
            .active
            .as_ref()
            .is_none_or(|(f, g, w)| (*f, *g) != scope || w != workspace)
        {
            self.closed = None;
        }
        self.pending.remove(workspace);
        self.tabs.insert(workspace.to_owned(), rows.clone());
        self.active = Some((scope.0, scope.1, workspace.to_owned()));
        true
    }

    pub fn owns(&self, scope: (usize, u64), workspace: &str) -> bool {
        if self.actions.is_some() {
            return self
                .staged
                .as_ref()
                .is_some_and(|s| s.scope == scope && s.workspace == workspace);
        }
        self.active
            .as_ref()
            .is_some_and(|(f, g, w)| (*f, *g) == scope && w == workspace)
            && !self.pending.contains_key(workspace)
    }
    pub fn history(&mut self, scope: (usize, u64), workspace: &str, value: &Value) -> bool {
        if self.actions.is_some() {
            if !self.owns(scope, workspace) || value.as_object().is_none_or(|o| o.len() != 1) {
                return false;
            }
            let Some(turns) = value["turns"].as_array() else {
                return false;
            };
            let Some(staged) = self.staged.take() else {
                return false;
            };
            let mut candidate = self.clone();
            if !candidate.apply_list(scope, workspace, &staged.rows) {
                return false;
            }
            let clear = self
                .pending
                .get(workspace)
                .map(|c| (c.route.as_str(), &c.request, c.reply.is_none()));
            if workspace == PRIMARY {
                if !candidate.actions.as_mut().unwrap().validate(
                    turns,
                    &candidate.seeds,
                    &candidate.tabs[workspace],
                    clear,
                ) {
                    return false;
                }
            } else if !turns.is_empty() {
                return false;
            }
            *self = candidate;
            return true;
        }
        let Some((f, g, w)) = &self.active else {
            return false;
        };
        if (*f, *g) != scope || w != workspace || value.as_object().is_none_or(|o| o.len() != 1) {
            return false;
        }
        let Some(turns) = value["turns"].as_array() else {
            return false;
        };
        if w == EMPTY {
            return turns.is_empty();
        }
        let Some(tabs) = self.tabs.get(w) else {
            return false;
        };
        let indices: Vec<_> = (0..3)
            .filter(|i| tabs.iter().any(|t| t["id"] == self.seeds[i % 2]))
            .collect();
        chat::valid_history(turns, &indices)
            && turns
                .iter()
                .zip(indices)
                .all(|(t, i)| t["contextId"] == self.seeds[i % 2])
    }

    // Recheck this ticket after crossing the blocking queue. Neither a
    // successful refresh nor A -> B -> A may revive an earlier submission.
    pub fn ticket(&self, scope: (usize, u64), route: &str, p: &Value) -> Option<u64> {
        if self.actions.is_some() {
            if route == HISTORY {
                if !self.owns(scope, chat::selector(p)?) {
                    return None;
                }
            } else {
                self.target(scope, route, p)?;
            }
        }
        Some(self.revision)
    }

    fn target(&self, scope: (usize, u64), route: &str, p: &Value) -> Option<&str> {
        let (f, g, w) = self.active.as_ref()?;
        if (*f, *g) != scope
            || self.pending.contains_key(w)
            || !(write(route) && permits(route, p)
                || self.actions.is_some() && actions::permits(route, p))
        {
            return None;
        }
        let rows = self.tabs.get(w)?;
        if route == CLOSE && self.actions.as_ref().is_some_and(|h| !h.can_retire()) {
            return None;
        }
        if actions::permits(route, p) && p["workspaceId"] != *w {
            return None;
        }
        if route == FORK {
            if !self.actions.as_ref()?.eligible(p, &self.seeds, rows) {
                return None;
            }
        } else if route == CREATE {
            if p["workspaceId"] != *w || rows.len() >= 8 {
                return None;
            }
        } else if route != WORKSPACE
            && !rows.iter().any(|t| t["id"] == p["contextId"])
            && !(route == CLOSE && self.closed.as_deref() == p["contextId"].as_str())
        {
            return None;
        }
        Some(w)
    }
    pub fn begin(&mut self, scope: (usize, u64), route: &str, p: &Value) -> Option<String> {
        let w = self.target(scope, route, p)?.to_owned();
        self.pending.insert(
            w.clone(),
            Change {
                workspace: w.clone(),
                route: route.to_owned(),
                request: p.clone(),
                reply: None,
            },
        );
        Some(w)
    }

    pub fn acknowledge(&mut self, workspace: &str, result: &Value) -> bool {
        let Some(change) = self.pending.get_mut(workspace) else {
            return false;
        };
        if matches!(change.route.as_str(), CREATE | FORK) {
            if !valid_tab(result, &change.workspace, change.route == FORK) {
                return false;
            }
        } else if !result.is_null() {
            return false;
        }
        if change.route == CLOSE {
            self.closed = change.request["contextId"].as_str().map(str::to_owned);
        }
        change.reply = Some(result.clone());
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn row(n: usize, label: &str) -> Value {
        json!({"id":format!("00000000-0000-7000-8000-{n:012}"),"workspaceId":PRIMARY,"position":n,
         "label":label,"createdAt":1,"forkSession":false,"initialSessionId":null,"initialHarness":null,"initialModel":null})
    }
    #[test]
    fn lost_ack_does_not_block_other_workspace() {
        let mut ledger = Ledger::default();
        let mut first = json!([row(0, "Research"), row(1, "Delivery")]);
        assert!(ledger.accepts_list((1, 1), PRIMARY, &first));
        let rename = json!({"contextId":first[0]["id"],"label":"Changed"});
        assert!(ledger.begin((1, 1), RENAME, &rename).is_some());
        ledger.invalidate();
        let mut other = row(2, "Untitled");
        other["workspaceId"] = json!(EMPTY);
        other["position"] = json!(0);
        assert!(ledger.accepts_list((1, 2), EMPTY, &json!([other])));
        let second = json!({"contextId":other["id"],"label":"Other"});
        assert!(!ledger.owns((1, 2), PRIMARY));
        assert!(!ledger.owns((1, 1), EMPTY));
        assert!(ledger.owns((1, 2), EMPTY));
        assert!(ledger.begin((1, 2), RENAME, &second).is_some());
        assert!(ledger.acknowledge(EMPTY, &Value::Null));
        other["label"] = json!("Other");
        assert!(ledger.accepts_list((1, 2), EMPTY, &json!([other])));
        first[0]["label"] = json!("Changed");
        assert!(ledger.accepts_list((1, 2), PRIMARY, &first));
        assert!(ledger.begin((1, 1), RENAME, &rename).is_none());
    }
    #[test]
    fn narrow_grant() {
        assert!(permits(
            CREATE,
            &json!({"workspaceId":EMPTY,"label":"🌱".repeat(64),"initialSessionId":null})
        ));
        for v in [
            json!({"workspaceId":PRIMARY,"initialSessionId":"seed"}),
            json!({"workspaceId":PRIMARY,"extra":true}),
            json!({"workspaceId":PRIMARY,"label":"🌱".repeat(65)}),
        ] {
            assert!(!permits(CREATE, &v));
        }
        for s in ["\n", "\u{feff}", "a\u{85}b", "a\u{2028}b"] {
            assert!(!permits(
                RENAME,
                &json!({"contextId":row(0,"a")["id"],"label":s})
            ));
        }
    }
    #[test]
    fn pins_feed_generation_order_and_reconciles_only_one_lost_write() {
        let mut l = Ledger::default();
        let a = row(0, "Research");
        let b = row(1, "Delivery");
        let p = json!({"contextId":b["id"]});
        let before = json!([a, b]);
        assert!(l.accepts_list((1, 1), PRIMARY, &before));
        assert!(l.begin((2, 1), CLOSE, &p).is_none());
        assert!(l.begin((1, 2), CLOSE, &p).is_none());
        assert!(l.begin((1, 1), CLOSE, &p).is_some());
        l.invalidate();
        assert!(!l.accepts_list((2, 2), PRIMARY, &json!([row(0, "Other")])));
        assert!(l.accepts_list((2, 2), PRIMARY, &json!([a])));
        assert!(!l.accepts_list((2, 2), PRIMARY, &before));
        assert!(!l.history((2, 2), PRIMARY, &json!({"turns":[]})));
        assert!(l
            .begin((2, 2), CLOSE, &json!({"contextId":a["id"]}))
            .is_some());
        assert!(l.acknowledge(PRIMARY, &Value::Null));
        let mut replacement = row(3, "Untitled");
        replacement["position"] = json!(0);
        assert!(l.accepts_list((2, 2), PRIMARY, &json!([replacement])));
        assert!(l.history((2, 2), PRIMARY, &json!({"turns":[]})));
    }
}
