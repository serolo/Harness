#![forbid(unsafe_code)]
use serde_json::{Value, json};

fn token(value: &Value) -> bool {
    value.as_str().is_some_and(|s| {
        (1..=64).contains(&s.len())
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    })
}

fn ordinal(value: &Value) -> bool {
    value
        .as_f64()
        .is_some_and(|n| n.fract() == 0. && (0.0..=9_007_199_254_740_991.).contains(&n))
}

fn shape(v: &Value, n: usize) -> bool {
    v.as_object().is_some_and(|obj| obj.len() == n)
}

fn valid_tab(t: &Value) -> bool {
    shape(t, 3) && token(&t["id"]) && token(&t["workspaceId"]) && ordinal(&t["position"])
}
fn valid_turn(t: &Value) -> bool {
    shape(t, 11)
        && token(&t["id"])
        && token(&t["workspaceId"])
        && token(&t["status"])
        && ordinal(&t["idx"])
        && t.get("revertedAt")
            .is_some_and(|n| n.is_null() || ordinal(n))
        && ["contextId", "harness", "mode", "sessionId", "model"]
            .iter()
            .all(|k| t.get(*k).is_some_and(|v| v.is_null() || token(v)))
        && t["text"].as_str().is_some_and(|s| s.len() <= 4096)
}

// Match ECMAScript whitespace, including BOM but excluding NEXT LINE.
fn blank(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

fn decision(action: &Value, provider: &str, tabs: &[Value], turns: &[Value]) -> Option<Value> {
    let workspace = &action["workspaceId"];
    if !matches!(workspace.as_str(), Some("dev-workspace" | "dev-empty")) {
        return None;
    }
    let local: Vec<_> = tabs
        .iter()
        .filter(|tab| tab["workspaceId"] == *workspace)
        .collect();
    let member = |id: &Value| local.iter().any(|tab| tab["id"] == *id);
    let mut current: Vec<_> = turns
        .iter()
        .filter(|t| t["workspaceId"] == *workspace && t["revertedAt"].is_null())
        .collect();
    current.sort_by_key(|t| t["idx"].as_f64().unwrap() as u64);
    let visible: Vec<_> = current.iter().filter(|t| member(&t["contextId"])).collect();
    let mut affected = Vec::new();
    let mut fork = Value::Null;
    if action["kind"] == "fork" {
        let t = visible.iter().find(|t| t["id"] == action["turnId"])?;
        let (session, model) = if provider == "codex" {
            ("fixture-only-codex", json!("fixture-model"))
        } else {
            ("fixture-only-claude", Value::Null)
        };
        if local.len() >= 8
            || t["status"] != "completed"
            || t["mode"] == "plan"
            || t["text"].as_str()?.chars().all(blank)
            || t["sessionId"] != session
            || t["harness"] != provider
            || t["model"] != model
            || visible.iter().any(|other| {
                other["contextId"] == t["contextId"] && other["idx"].as_f64() > t["idx"].as_f64()
            })
        {
            return None;
        }
        let next = local
            .iter()
            .map(|tab| tab["position"].as_f64().unwrap() as u64)
            .max()?
            + 1;
        fork = json!({"turnId":t["id"],"initialSessionId":t["sessionId"],"initialHarness":provider,"initialModel":model,"position":next});
    } else {
        let all = action["kind"] == "workspace";
        if !all && !member(&action["contextId"]) {
            return None;
        }
        for row in current.iter() {
            if all || row["contextId"] == action["contextId"] {
                if row["status"] == "streaming" {
                    return None;
                }
                affected.push(&row["id"]);
            }
        }
    }
    let surviving: Vec<_> = visible
        .iter()
        .map(|t| &t["id"])
        .filter(|id| !affected.contains(id))
        .collect();
    Some(json!({"affected":affected,"fork":fork,"visible":surviving}))
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 65536 {
        return None;
    }
    let raw: Value = serde_json::from_str(encoded).ok()?;
    let provider = raw["provider"].as_str()?;
    let action = &raw["action"];
    let tabs = raw["tabs"].as_array()?;
    let turns = raw["turns"].as_array()?;
    if !shape(&raw, 4)
        || !matches!(provider, "codex" | "claude_code")
        || !token(&action["workspaceId"])
        || !match action["kind"].as_str()? {
            "fork" => shape(action, 3) && token(&action["turnId"]),
            "context" => shape(action, 3) && token(&action["contextId"]),
            "workspace" => shape(action, 2),
            _ => false,
        }
        || tabs.len() > 16
        || !tabs.iter().all(valid_tab)
        || turns.len() > 32
        || !turns.iter().all(valid_turn)
    {
        return None;
    }
    // A well-formed denial has a JSON null result, unlike malformed probes.
    serde_json::to_string(&decision(action, provider, tabs, turns)).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn separates_denials_from_invalid() {
        let mut raw = json!({"provider":"codex","action":{"kind":"fork","workspaceId":"dev-empty","turnId":"missing"},"tabs":[],"turns":[]});
        assert_eq!(replay(&raw.to_string()).as_deref(), Some("null"));
        raw["action"]["contextId"] = json!("extra");
        assert!(replay(&raw.to_string()).is_none());
        assert!(replay("{}").is_none());
    }
    #[test]
    fn distinguishes_whitespace() {
        assert!(blank('\u{feff}'));
        assert!(!blank('\u{85}'));
    }
    #[test]
    fn detached_turns_only_clear_at_workspace_scope() {
        let tabs = [json!({"workspaceId":"dev-empty","id":"tab","position":3})];
        let turns = [
            json!({"workspaceId":"dev-empty","id":"turn","idx":0,"contextId":null,"status":"interrupted","revertedAt":null}),
        ];
        let check = |kind: &str| {
            decision(
                &json!({"kind":kind,"workspaceId":"dev-empty","contextId":"tab"}),
                "codex",
                &tabs,
                &turns,
            )
            .unwrap()
        };
        assert_eq!(check("context")["affected"], json!([]));
        assert_eq!(check("workspace")["affected"], json!(["turn"]));
    }
}
