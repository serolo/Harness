//! The fixture accepts only two workspace selectors. Never expose a generic
//! transcript reader or allow provider/session data through this boundary.
use serde_json::{json, Value};
use std::{collections::HashSet, sync::OnceLock};

pub(crate) const ENABLE: &str = "HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT";
pub(crate) const SMOKE: &str = "HARNESS_TAURI_DEV_SHELL_CHAT_SMOKE";
pub(crate) const DISCOVER: &str = "__harness:fixtureChatEnabled";
pub(crate) const TABS: &str = "chat:contexts:list";
pub(crate) const HISTORY: &str = "chat:history";
pub(crate) const PRIMARY: &str = "dev-workspace";
pub(crate) const EMPTY: &str = "dev-empty";

pub(crate) fn selector(payload: &Value) -> Option<&str> {
    if payload.as_object()?.len() != 1 {
        return None;
    }
    payload["workspaceId"]
        .as_str()
        .filter(|id| matches!(*id, PRIMARY | EMPTY))
}

pub(crate) fn permits(route: &str, payload: &Value) -> bool {
    match route {
        TABS | HISTORY => selector(payload).is_some(),
        "app:ping" | "project:list" | "settings:getEffective" => payload.is_null(),
        "workspace:list" => payload["projectId"] == "dev-project",
        "workspace:get" => matches!(payload["id"].as_str(), Some(PRIMARY | EMPTY)),
        _ => false,
    }
}

pub(crate) fn uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => c == b'-',
            14 => c == b'7',
            19 => matches!(c, b'8' | b'9' | b'a' | b'b'),
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(&c),
        })
}

// List and history may arrive in either order. Pin their ordered context IDs
// across reloads and process generations, without retaining any transcript.
#[derive(Default)]
pub(crate) struct Membership {
    tabs: OnceLock<[String; 2]>,
    empty: OnceLock<String>,
}
impl Membership {
    pub(crate) fn accepts(&self, route: &str, workspace: &str, value: &Value) -> bool {
        if !matches!(workspace, PRIMARY | EMPTY) {
            return false;
        }
        if route == TABS {
            let Some(rows) = value.as_array() else {
                return false;
            };
            let labels: &[&str] = if workspace == PRIMARY {
                &["Research", "Delivery"]
            } else {
                &["Untitled"]
            };
            if rows.len()!=labels.len() || !rows.iter().enumerate().all(|(i,row)|{
                row["id"].as_str().is_some_and(uuid)
                && matches!(row["createdAt"].as_u64(),Some(1..=9_007_199_254_740_991))
                && *row==json!({"id":row["id"],"workspaceId":workspace,"position":i,"label":labels[i],"createdAt":row["createdAt"],"forkSession":false,"initialSessionId":null,"initialHarness":null,"initialModel":null})
            }){return false;}
            let first = rows[0]["id"].as_str().unwrap_or_default();
            if workspace == EMPTY {
                return self.empty.get_or_init(|| first.to_owned()) == first;
            }
            return self.pin(first, rows[1]["id"].as_str().unwrap_or_default());
        }
        if route != HISTORY || value.as_object().is_none_or(|v| v.len() != 1) {
            return false;
        }
        let Some(rows) = value["turns"].as_array() else {
            return false;
        };
        if workspace == EMPTY {
            return rows.is_empty();
        }
        if !valid_history(rows, &[0, 1, 2]) {
            return false;
        }
        rows[0]["contextId"] == rows[2]["contextId"]
            && self.pin(
                rows[0]["contextId"].as_str().unwrap_or_default(),
                rows[1]["contextId"].as_str().unwrap_or_default(),
            )
    }
    fn pin(&self, a: &str, b: &str) -> bool {
        if !uuid(a) || !uuid(b) || a == b {
            return false;
        }
        let pinned = self.tabs.get_or_init(|| [a.to_owned(), b.to_owned()]);
        pinned[0] == a && pinned[1] == b
    }
}

// Detached turns retain their original ordinals. Both chat modes enforce the
// same exact synthetic payloads, even when only a subset remains visible.
pub(crate) fn valid_history(rows: &[Value], indices: &[usize]) -> bool {
    fixture_history(rows, indices, false)
}

pub(crate) fn fixture_history(rows: &[Value], indices: &[usize], actions: bool) -> bool {
    let expected = [
        ("Review the design.", vec!["The queue ", "is ready."]),
        ("Check delivery.", vec!["Parcel dispatched."]),
        ("Inspect the retry.", vec!["Waiting for a reply."]),
    ];
    let mut ids = HashSet::new();
    if rows.len() != indices.len() {
        return false;
    }
    for (turn, &idx) in rows.iter().zip(indices) {
        let Some(id) = turn["id"].as_str() else {
            return false;
        };
        let start = 1000 + idx * 100;
        let status = if idx == 2 { "interrupted" } else { "completed" };
        let Some(events) = turn["events"].as_array() else {
            return false;
        };
        let Some((prompt, fragments)) = expected.get(idx) else {
            return false;
        };
        let delivery = actions && idx == 1;
        if !uuid(id)
            || !ids.insert(id)
            || events.len() != fragments.len() + 1
            || *turn
                != json!({"id":id,"contextId":turn["contextId"],"workspaceId":PRIMARY,
                "idx":idx,"status":status,"startedAt":start,"endedAt":start+1,"events":events,
                "mode":null,"sessionId":delivery.then_some(crate::chat_actions::SESSION),"harness":delivery.then_some("codex"),"model":delivery.then_some(crate::chat_actions::MODEL),"inputTokens":null,
                "outputTokens":null,"cachedInputTokens":null,"costMicros":null,"pricingKey":null})
        {
            return false;
        }
        let mut previous = "";
        for (i, event) in events.iter().enumerate() {
            let Some(event_id) = event["id"].as_str() else {
                return false;
            };
            let payload = if i == 0 {
                json!({"kind":"user_message","text":prompt})
            } else {
                json!({"kind":"text","delta":fragments[i-1]})
            };
            if !uuid(event_id)
                || !ids.insert(event_id)
                || event_id <= previous
                || *event
                    != json!({"id":event_id,"turnId":id,"ts":start+1,"kind":payload["kind"],"event":payload})
            {
                return false;
            }
            previous = event_id;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selectors_reject_extra_authority() {
        for route in [HISTORY, TABS] {
            assert!(permits(route, &json!({"workspaceId":PRIMARY})));
            for payload in [
                Value::Null,
                json!({"workspaceId":"foreign"}),
                json!({"workspaceId":PRIMARY,"contextId":"extra"}),
            ] {
                assert!(!permits(route, &payload));
            }
        }
        for route in [
            "chat:clear",
            "chat:contexts:create",
            "turn:start",
            "workspace:update",
            "pty:open",
        ] {
            assert!(!permits(route, &json!({"workspaceId":PRIMARY})));
        }
    }
    #[test]
    fn rejects_session_metadata_and_replaced_tabs() {
        let membership = Membership::default();
        let mut tabs = json!([{"id":"00000000-0000-7000-8000-000000000001","workspaceId":EMPTY,"position":0,"label":"Untitled","createdAt":1,"forkSession":false,"initialSessionId":null,"initialHarness":null,"initialModel":null}]);
        assert!(membership.accepts(TABS, EMPTY, &tabs));
        tabs[0]["initialSessionId"] = json!("forbidden");
        assert!(!membership.accepts(TABS, EMPTY, &tabs));
        tabs[0]["initialSessionId"] = Value::Null;
        tabs[0]["id"] = json!("00000000-0000-7000-8000-000000000002");
        assert!(!membership.accepts(TABS, EMPTY, &tabs));
        assert!(!membership.accepts(HISTORY, PRIMARY, &json!({"turns":[]})));
        assert!(!membership.accepts(HISTORY, EMPTY, &json!({"turns":[],"extra":1})));
    }
}
