use serde_json::{Map, Value};

pub(crate) const ROUTES: [&str; 7] = [
    "settings:getEffective",
    "settings:getProvenance",
    "settings:getIssues",
    "settings:set",
    "settings:getProject",
    "settings:setProject",
    "settings:setProjectLayer",
];

/// Carry the scoped grant from admission to reply validation. Only a request
/// selecting the seed can use the fixture's additional project preferences.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Scope {
    Ordinary,
    Registration,
    Knowledge,
}

impl Scope {
    pub(crate) fn for_request(registration: bool, knowledge: bool, payload: &Value) -> Self {
        if registration {
            Self::Registration
        } else if knowledge && payload["projectId"] == "dev-project" {
            Self::Knowledge
        } else {
            Self::Ordinary
        }
    }
}

fn exact<'a>(value: &'a Value, keys: &[&str]) -> Option<&'a Map<String, Value>> {
    let object = value.as_object()?;
    (object.len() == keys.len() && keys.iter().all(|key| object.contains_key(*key)))
        .then_some(object)
}

fn one_of(value: &Value, allowed: &[&str]) -> bool {
    value.as_str().is_some_and(|text| allowed.contains(&text))
}

fn integer(value: &Value, min: u64, max: u64) -> bool {
    value
        .as_u64()
        .is_some_and(|number| (min..=max).contains(&number))
}

fn text(value: &Value, max: usize) -> bool {
    value.as_str().is_some_and(|text| {
        !text.trim().is_empty()
            && text.encode_utf16().count() <= max
            && !text.bytes().any(|byte| byte <= 0x1f || byte == 0x7f)
    })
}

fn list(value: &Value, max: usize, valid: impl Fn(&Value) -> bool) -> bool {
    value
        .as_array()
        .is_some_and(|items| items.len() <= max && items.iter().all(valid))
}

fn branch_prefix(value: &Value) -> bool {
    let Some(prefix) = value.as_str() else {
        return false;
    };
    (1..=32).contains(&prefix.len())
        && prefix.as_bytes()[0].is_ascii_alphanumeric()
        && prefix
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

fn optional_watchdog(key: &str) -> bool {
    matches!(
        key,
        "agent.claudeCodeIdleWatchdogMinutes" | "agent.codexIdleWatchdogMinutes"
    )
}

fn user_leaf(key: &str, value: Option<&Value>) -> bool {
    let Some(value) = value else {
        return optional_watchdog(key);
    };
    match key {
        "appearance.theme" => one_of(value, &["dark", "light"]),
        "git.branchPrefix" => branch_prefix(value),
        "git.mergeStrategy" => one_of(value, &["merge", "squash", "rebase"]),
        "git.deleteWorktreeOnArchive" => value.is_boolean(),
        "notifications.completionSound" => one_of(
            value,
            &["none", "glass", "hero", "ping", "pop", "submarine"],
        ),
        "notifications.enabled"
        | "notifications.onTurnComplete"
        | "notifications.onError"
        | "notifications.onNeedsAttention" => value.is_boolean(),
        "agent.defaultHarness" => one_of(value, &["claude_code", "codex", "cursor"]),
        "agent.mode" => one_of(value, &["plan", "default"]),
        "agent.claudeAutoCompactWindow" => one_of(value, &["inherit", "200k", "400k", "1m"]),
        "agent.idleWatchdogMinutes" | "agent.planTurnWatchdogMinutes" => integer(value, 1, 1440),
        key if optional_watchdog(key) => integer(value, 1, 1440),
        _ => false,
    }
}

fn local_leaf(key: &str, value: &Value) -> bool {
    match key {
        "delegation.bulkReader.minLines" => integer(value, 201, 100_000),
        "delegation.bulkReader.provider" | "delegation.codeWriter.provider" => {
            one_of(value, &["gemini", "kimi"])
        }
        _ => false,
    }
}

fn shared_leaf(key: &str, value: &Value) -> bool {
    if local_leaf(key, value) {
        return true;
    }
    match key {
        "scripts.run_mode" => one_of(value, &["single", "concurrent"]),
        "knowledge.inject_context" | "knowledge.extract_after_turn" => value.is_boolean(),
        "knowledge.search.max_results" => integer(value, 1, 100),
        "jira.projectKeys" => list(value, 20, |entry| {
            entry.as_str().is_some_and(|key| {
                (2..=20).contains(&key.len())
                    && key.as_bytes()[0].is_ascii_uppercase()
                    && key
                        .bytes()
                        .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit())
            })
        }),
        "jira.statusColors" => list(value, 50, |entry| {
            exact(entry, &["status", "color"]).is_some_and(|rule| {
                text(&rule["status"], 120)
                    && one_of(
                        &rule["color"],
                        &[
                            "gray", "blue", "purple", "orange", "teal", "red", "green", "pink",
                        ],
                    )
            })
        }),
        "jira.customFields" => list(value, 40, |entry| {
            exact(entry, &["fieldId", "label", "section"]).is_some_and(|rule| {
                rule["fieldId"]
                    .as_str()
                    .and_then(|value| value.strip_prefix("customfield_"))
                    .is_some_and(|digits| {
                        (1..=10).contains(&digits.len())
                            && !digits.starts_with('0')
                            && digits.bytes().all(|byte| byte.is_ascii_digit())
                    })
                    && text(&rule["label"], 80)
                    && one_of(&rule["section"], &["key-details", "details"])
            })
        }),
        _ => false,
    }
}

fn project_leaf(scope: Scope, layer: &str, key: &str, value: &Value) -> bool {
    let ordinary = match layer {
        "project-shared" => shared_leaf(key, value),
        "project-local" => local_leaf(key, value),
        _ => return false,
    };
    ordinary
        || scope == Scope::Knowledge
            && match key {
                "knowledge.enabled" | "knowledge.search.enabled" => value.is_boolean(),
                "knowledge.search.provider" => one_of(value, &["basic", "none"]),
                "knowledge.search.max_results" => integer(value, 1, 100),
                _ => false,
            }
}

fn project_selector(value: &Value, scope: Scope) -> bool {
    if value == "dev-project" {
        return true;
    }
    scope == Scope::Registration
        && value.as_str().is_some_and(|id| {
            let bytes = id.as_bytes();
            bytes.len() == 36
                && bytes[14] == b'7'
                && matches!(bytes[19], b'8' | b'9' | b'a' | b'b')
                && bytes.iter().copied().enumerate().all(|(index, byte)| {
                    if matches!(index, 8 | 13 | 18 | 23) {
                        byte == b'-'
                    } else {
                        byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)
                    }
                })
        })
}

pub(crate) fn allows_request(
    mode: &str,
    owner: &str,
    scope: Scope,
    route: &str,
    payload: &Value,
) -> bool {
    if mode != "synthetic" || owner != "main" {
        return false;
    }
    match route {
        "settings:getEffective" | "settings:getProvenance" | "settings:getIssues" => {
            payload.is_null()
        }
        "settings:set" => exact(payload, &["layer", "keyPath", "value"])
            .or_else(|| exact(payload, &["layer", "keyPath"]))
            .is_some_and(|object| {
                object["layer"] == "user"
                    && object["keyPath"]
                        .as_str()
                        .is_some_and(|key| user_leaf(key, object.get("value")))
            }),
        "settings:getProject" => exact(payload, &["projectId"])
            .is_some_and(|object| project_selector(&object["projectId"], scope)),
        "settings:setProject" => {
            exact(payload, &["projectId", "keyPath", "value"]).is_some_and(|object| {
                project_selector(&object["projectId"], scope)
                    && object["keyPath"].as_str().is_some_and(|key| {
                        project_leaf(scope, "project-shared", key, &object["value"])
                    })
            })
        }
        "settings:setProjectLayer" => exact(payload, &["projectId", "layer", "keyPath", "value"])
            .is_some_and(|object| {
                project_selector(&object["projectId"], scope)
                    && object["keyPath"].as_str().is_some_and(|key| {
                        object["layer"]
                            .as_str()
                            .is_some_and(|layer| project_leaf(scope, layer, key, &object["value"]))
                    })
            }),
        _ => false,
    }
}

pub(crate) fn valid_error(value: &Value) -> bool {
    exact(value, &["__appError", "code", "message"]).is_some_and(|error| {
        error["__appError"] == true
            && matches!(
                (error["code"].as_str(), error["message"].as_str()),
                (
                    Some("invalid_input"),
                    Some("Invalid disposable settings request.")
                ) | (
                    Some("conflict"),
                    Some("Disposable settings are unavailable.")
                ) | (
                    Some("not_found"),
                    Some("Synthetic settings project is unavailable.")
                ) | (
                    Some("settings"),
                    Some("The disposable settings layer is invalid.")
                ) | (
                    Some("internal"),
                    Some("Disposable settings operation failed.")
                )
            )
    })
}

fn issues(value: &Value) -> bool {
    list(value, 3, |entry| {
        exact(entry, &["file", "message"]).is_some_and(|issue| {
            one_of(
                &issue["file"],
                &[
                    "/synthetic/settings/User",
                    "/synthetic/settings/Project shared",
                    "/synthetic/settings/Project local",
                ],
            ) && issue["message"] == "The disposable settings layer is invalid."
        })
    })
}

fn provenance(value: &Value, scope: Scope) -> bool {
    value.as_object().is_some_and(|entries| {
        entries.len() <= 48
            && entries.contains_key("agent.claudeAutoCompactWindow")
            && entries.iter().all(|(key, layer)| match key.as_str() {
                "appearance.theme"
                | "git.branchPrefix"
                | "git.mergeStrategy"
                | "git.deleteWorktreeOnArchive"
                | "notifications.completionSound"
                | "notifications.enabled"
                | "notifications.onTurnComplete"
                | "notifications.onError"
                | "notifications.onNeedsAttention"
                | "agent.defaultHarness"
                | "agent.mode"
                | "agent.claudeAutoCompactWindow"
                | "agent.idleWatchdogMinutes"
                | "agent.planTurnWatchdogMinutes"
                | "agent.claudeCodeIdleWatchdogMinutes"
                | "agent.codexIdleWatchdogMinutes" => one_of(layer, &["default", "user"]),
                "delegation.bulkReader.minLines"
                | "delegation.bulkReader.provider"
                | "delegation.codeWriter.provider" => {
                    one_of(layer, &["default", "project-shared", "project-local"])
                }
                "knowledge.enabled"
                | "knowledge.search.enabled"
                | "knowledge.search.provider"
                | "knowledge.search.max_results"
                    if scope == Scope::Knowledge =>
                {
                    one_of(layer, &["default", "project-shared", "project-local"])
                }
                "scripts.run_mode"
                | "knowledge.inject_context"
                | "knowledge.extract_after_turn"
                | "knowledge.search.max_results"
                | "jira.projectKeys"
                | "jira.statusColors"
                | "jira.customFields" => one_of(layer, &["default", "project-shared"]),
                "scripts.run"
                | "mcp"
                | "agent.harnessImpl"
                | "agent.claudeChromeEnabled"
                | "agent.reviewPrompt"
                | "agent.prPrompt"
                | "knowledge.enabled"
                | "knowledge.storage"
                | "knowledge.proposal_mode"
                | "knowledge.show_notifications"
                | "knowledge.search.enabled"
                | "knowledge.search.provider"
                | "knowledge.search.max_context_tokens"
                | "knowledge.search.index_sources"
                | "knowledge.search.rerank"
                | "delegation.bulkReader.enabled"
                | "delegation.codeWriter.enabled" => *layer == "default",
                _ => false,
            })
    })
}

fn effective(value: &Value, scope: Scope) -> bool {
    let Some(root) = exact(
        value,
        &[
            "scripts",
            "env",
            "agent",
            "git",
            "mcp",
            "notifications",
            "appearance",
            "knowledge",
            "jira",
            "delegation",
        ],
    ) else {
        return false;
    };
    let Some(agent) = root["agent"].as_object() else {
        return false;
    };
    let agent_fields = [
        "defaultHarness",
        "mode",
        "permissionPolicy",
        "prompts",
        "reviewPrompt",
        "prPrompt",
        "harnessImpl",
        "idleWatchdogMinutes",
        "planTurnWatchdogMinutes",
        "claudeChromeEnabled",
        "claudeAutoCompactWindow",
    ];
    let agent_valid = agent_fields.iter().all(|key| agent.contains_key(*key))
        && agent.iter().all(|(key, value)| match key.as_str() {
            "permissionPolicy" | "prompts" => exact(value, &[]).is_some(),
            "reviewPrompt" | "prPrompt" => text(value, 512),
            "harnessImpl" => *value == "auto",
            "claudeChromeEnabled" => *value == false,
            key => user_leaf(&format!("agent.{key}"), Some(value)),
        });
    agent_valid
        && exact(&root["env"], &[]).is_some()
        && list(&root["mcp"], 0, |_| false)
        && exact(&root["scripts"], &["run", "run_mode"]).is_some_and(|scripts| {
            list(&scripts["run"], 0, |_| false)
                && shared_leaf("scripts.run_mode", &scripts["run_mode"])
        })
        && exact(
            &root["git"],
            &["branchPrefix", "mergeStrategy", "deleteWorktreeOnArchive"],
        )
        .is_some_and(|git| {
            user_leaf(
                "git.deleteWorktreeOnArchive",
                git.get("deleteWorktreeOnArchive"),
            ) && user_leaf("git.branchPrefix", git.get("branchPrefix"))
                && user_leaf("git.mergeStrategy", git.get("mergeStrategy"))
        })
        && exact(&root["appearance"], &["theme"])
            .is_some_and(|appearance| user_leaf("appearance.theme", appearance.get("theme")))
        && exact(
            &root["notifications"],
            &[
                "enabled",
                "onTurnComplete",
                "onError",
                "onNeedsAttention",
                "completionSound",
            ],
        )
        .is_some_and(|items| {
            items
                .iter()
                .all(|(key, value)| user_leaf(&format!("notifications.{key}"), Some(value)))
        })
        && exact(
            &root["jira"],
            &["projectKeys", "statusColors", "customFields"],
        )
        .is_some_and(|items| {
            items
                .iter()
                .all(|(key, value)| shared_leaf(&format!("jira.{key}"), value))
        })
        && exact(&root["delegation"], &["bulkReader", "codeWriter"]).is_some_and(|items| {
            exact(&items["bulkReader"], &["enabled", "provider", "minLines"]).is_some_and(
                |reader| {
                    reader["enabled"] == false
                        && local_leaf("delegation.bulkReader.provider", &reader["provider"])
                        && local_leaf("delegation.bulkReader.minLines", &reader["minLines"])
                },
            ) && exact(&items["codeWriter"], &["enabled", "provider"]).is_some_and(|writer| {
                writer["enabled"] == false
                    && local_leaf("delegation.codeWriter.provider", &writer["provider"])
            })
        })
        && exact(
            &root["knowledge"],
            &[
                "enabled",
                "storage",
                "proposal_mode",
                "inject_context",
                "extract_after_turn",
                "show_notifications",
                "search",
            ],
        )
        .is_some_and(|items| {
            (items["enabled"] == false
                || (scope == Scope::Knowledge && items["enabled"].is_boolean()))
                && items["storage"] == "local"
                && items["proposal_mode"] == "review_required"
                && items["inject_context"].is_boolean()
                && items["extract_after_turn"].is_boolean()
                && items["show_notifications"] == true
                && exact(
                    &items["search"],
                    &[
                        "enabled",
                        "provider",
                        "max_results",
                        "max_context_tokens",
                        "index_sources",
                        "rerank",
                    ],
                )
                .is_some_and(|search| {
                    (search["enabled"] == true
                        || (scope == Scope::Knowledge && search["enabled"].is_boolean()))
                        && (search["provider"] == "basic"
                            || (scope == Scope::Knowledge && search["provider"] == "none"))
                        && search["index_sources"] == false
                        && search["max_context_tokens"] == 4000
                        && search["rerank"] == true
                        && shared_leaf("knowledge.search.max_results", &search["max_results"])
                })
        })
}

// A missing source or a non-default value claiming to come from defaults
// must never be presented as a committed fixture preference.
fn settings_sources(settings: &Value, sources: &Value) -> bool {
    let wiki = &settings["knowledge"];
    let search = &wiki["search"];
    [
        (
            "agent.claudeAutoCompactWindow",
            settings["agent"]["claudeAutoCompactWindow"] == "inherit",
        ),
        ("knowledge.enabled", wiki["enabled"] == false),
        ("knowledge.search.enabled", search["enabled"] == true),
        ("knowledge.search.provider", search["provider"] == "basic"),
        ("knowledge.search.max_results", search["max_results"] == 12),
    ]
    .iter()
    .all(|(key, is_default)| {
        sources[*key].is_string() && (*is_default || sources[*key] != "default")
    })
}

pub(crate) fn valid_response(scope: Scope, route: &str, value: &Value) -> bool {
    match route {
        "settings:getEffective" | "settings:set" => {
            effective(value, Scope::Ordinary) && value["knowledge"]["search"]["max_results"] == 12
        }
        "settings:getIssues" => issues(value),
        "settings:getProvenance" => {
            provenance(value, Scope::Ordinary) && value["knowledge.search.max_results"] == "default"
        }
        "settings:getProject" | "settings:setProject" | "settings:setProjectLayer" => {
            exact(value, &["settings", "provenance", "issues"]).is_some_and(|snapshot| {
                effective(&snapshot["settings"], scope)
                    && provenance(&snapshot["provenance"], scope)
                    && settings_sources(&snapshot["settings"], &snapshot["provenance"])
                    && issues(&snapshot["issues"])
            })
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn allows_ordinary_request(mode: &str, owner: &str, route: &str, payload: &Value) -> bool {
        allows_request(mode, owner, Scope::Ordinary, route, payload)
    }

    #[test]
    fn knowledge_settings_require_the_granted_seed_and_exact_project_layers() {
        let route = "settings:setProjectLayer";
        let allowed =
            |scope, payload: &Value| allows_request("synthetic", "main", scope, route, payload);
        for (key, value) in [
            ("knowledge.enabled", json!(true)),
            ("knowledge.search.enabled", json!(false)),
            ("knowledge.search.provider", json!("none")),
            ("knowledge.search.provider", json!("basic")),
            ("knowledge.search.max_results", json!(1)),
            ("knowledge.search.max_results", json!(100)),
        ] {
            let mut edit = json!({"projectId":"dev-project","keyPath":key,"value":value});
            assert!(allows_request(
                "synthetic",
                "main",
                Scope::Knowledge,
                "settings:setProject",
                &edit
            ));
            assert!(!allows_request(
                "synthetic",
                "main",
                Scope::Knowledge,
                "settings:set",
                &json!({"layer":"user","keyPath":key,"value":value})
            ));
            for layer in ["project-shared", "project-local"] {
                edit["layer"] = json!(layer);
                assert!(allowed(Scope::for_request(false, true, &edit), &edit));
                assert!(!allows_request(
                    "synthetic",
                    "other",
                    Scope::Knowledge,
                    route,
                    &edit
                ));
                assert!(!allows_request(
                    "imported-read-only",
                    "main",
                    Scope::Knowledge,
                    route,
                    &edit
                ));
                let legacy_limit =
                    key == "knowledge.search.max_results" && layer == "project-shared";
                assert_eq!(
                    allowed(Scope::for_request(false, false, &edit), &edit),
                    legacy_limit
                );
                let mut registered = edit.clone();
                registered["projectId"] = json!("01909344-2345-7890-8123-123456789abc");
                assert!(!allowed(
                    Scope::for_request(false, true, &registered),
                    &registered
                ));
                assert_eq!(
                    allowed(Scope::for_request(true, true, &registered), &registered),
                    legacy_limit
                );
            }
            edit["layer"] = json!("user");
            assert!(!allowed(Scope::Knowledge, &edit));
            edit["layer"] = json!("project-local");
            edit["value"] = Value::Null;
            assert!(!allowed(Scope::Knowledge, &edit));
            edit.as_object_mut().unwrap().remove("value");
            assert!(!allowed(Scope::Knowledge, &edit));
        }
        for (key, value) in [
            ("knowledge.enabled", json!("true")),
            ("knowledge.search.enabled", json!(1)),
            ("knowledge.search.provider", json!("qmd")),
            ("knowledge.search.max_results", json!(0)),
            ("knowledge.search.max_results", json!(101)),
            ("knowledge.search.max_results", json!(1.1)),
            ("knowledge.search.max_results", json!("1")),
            ("knowledge.search.rerank", json!(true)),
            ("knowledge.inject_context", json!(true)),
        ] {
            let edit = json!({"projectId":"dev-project","layer":"project-local","keyPath":key,"value":value});
            assert!(!allowed(Scope::Knowledge, &edit));
        }
    }

    fn knowledge_snapshot() -> Value {
        json!({
            "settings":{
                "agent":{"defaultHarness":"codex","mode":"plan","permissionPolicy":{},"prompts":{},
                    "reviewPrompt":"Review","prPrompt":"PR","harnessImpl":"auto","idleWatchdogMinutes":1,
                    "planTurnWatchdogMinutes":1,"claudeChromeEnabled":false,
                    "claudeAutoCompactWindow":"inherit"},
                "scripts":{"run":[],"run_mode":"single"},"env":{},"mcp":[],
                "git":{"branchPrefix":"dev","mergeStrategy":"merge","deleteWorktreeOnArchive":true},
                "notifications":{"enabled":true,"onTurnComplete":true,"onError":true,
                    "onNeedsAttention":true,"completionSound":"none"},
                "appearance":{"theme":"dark"},
                "jira":{"projectKeys":[],"statusColors":[],"customFields":[]},
                "delegation":{"bulkReader":{"enabled":false,"provider":"gemini","minLines":500},
                    "codeWriter":{"enabled":false,"provider":"kimi"}},
                "knowledge":{"enabled":true,"storage":"local","proposal_mode":"review_required",
                    "inject_context":true,"extract_after_turn":true,"show_notifications":true,
                    "search":{"enabled":false,"provider":"none","max_results":2,
                        "max_context_tokens":4000,"index_sources":false,"rerank":true}}
            },
            "provenance":{"agent.claudeAutoCompactWindow":"default",
                "knowledge.enabled":"project-shared","knowledge.search.enabled":"project-local",
                "knowledge.search.provider":"project-shared","knowledge.search.max_results":"project-local"},
            "issues":[]
        })
    }

    #[test]
    fn claude_auto_compact_window_is_required_and_user_only() {
        let key = "agent.claudeAutoCompactWindow";
        let mut snapshot = knowledge_snapshot();
        let valid = |value: &Value| valid_response(Scope::Knowledge, "settings:getProject", value);
        let allowed = |value: Value| {
            allows_ordinary_request(
                "synthetic",
                "main",
                "settings:set",
                &json!({"layer":"user", "keyPath":key, "value":value}),
            )
        };
        for value in ["inherit", "200k", "400k", "1m"] {
            assert!(allowed(json!(value)));
            snapshot["settings"]["agent"]["claudeAutoCompactWindow"] = json!(value);
            snapshot["provenance"][key] = json!("user");
            assert!(valid(&snapshot));
        }
        for layer in ["project-shared", "project-local"] {
            assert!(!allows_ordinary_request(
                "synthetic",
                "main",
                "settings:setProjectLayer",
                &json!({"projectId":"dev-project","layer":layer,"keyPath":key,"value":"400k"}),
            ));
            snapshot["provenance"][key] = json!(layer);
            assert!(!valid(&snapshot));
        }
        snapshot["provenance"].as_object_mut().unwrap().remove(key);
        assert!(!valid(&snapshot));
        snapshot["provenance"][key] = json!("default");
        assert!(!valid(&snapshot));
        snapshot["settings"]["agent"]["claudeAutoCompactWindow"] = json!("inherit");
        assert!(valid(&snapshot));
        for value in [json!("400K"), json!(400000), Value::Null] {
            assert!(!allowed(value.clone()));
            snapshot["settings"]["agent"]["claudeAutoCompactWindow"] = value;
            assert!(!valid(&snapshot));
        }
        snapshot["settings"]["agent"]
            .as_object_mut()
            .unwrap()
            .remove("claudeAutoCompactWindow");
        assert!(!valid(&snapshot));
    }

    #[test]
    fn knowledge_settings_snapshots_never_expand_global_or_ordinary_access() {
        let mut snapshot = knowledge_snapshot();
        let valid = |scope, value: &Value| valid_response(scope, "settings:getProject", value);
        assert!(valid(Scope::Knowledge, &snapshot));
        assert!(!valid(Scope::Registration, &snapshot));
        assert!(!valid(Scope::Ordinary, &snapshot));
        assert!(!valid_response(
            Scope::Knowledge,
            "settings:getEffective",
            &snapshot["settings"]
        ));
        assert!(!valid_response(
            Scope::Knowledge,
            "settings:getProvenance",
            &snapshot["provenance"]
        ));
        for key in [
            "knowledge.enabled",
            "knowledge.search.enabled",
            "knowledge.search.provider",
            "knowledge.search.max_results",
        ] {
            let mut invalid = snapshot.clone();
            for layer in ["default", "user"] {
                invalid["provenance"][key] = json!(layer);
                assert!(!valid(Scope::Knowledge, &invalid));
            }
            invalid["provenance"].as_object_mut().unwrap().remove(key);
            assert!(!valid(Scope::Knowledge, &invalid));
        }
        let search = &mut snapshot["settings"]["knowledge"]["search"];
        search["provider"] = json!("qmd");
        assert!(!valid(Scope::Knowledge, &snapshot));
        snapshot["settings"]["knowledge"]["enabled"] = json!(false);
        snapshot["settings"]["knowledge"]["search"]["provider"] = json!("basic");
        snapshot["settings"]["knowledge"]["search"]["enabled"] = json!(true);
        assert!(!valid(Scope::Ordinary, &snapshot));
        snapshot["provenance"] = json!({"agent.claudeAutoCompactWindow":"default",
            "knowledge.enabled":"default","knowledge.search.enabled":"default",
            "knowledge.search.provider":"default","knowledge.search.max_results":"project-shared"});
        assert!(valid(Scope::Ordinary, &snapshot));
        assert!(valid(Scope::Registration, &snapshot));
        assert!(!valid_response(
            Scope::Knowledge,
            "settings:getEffective",
            &snapshot["settings"]
        ));
        assert!(!valid_response(
            Scope::Knowledge,
            "settings:getProvenance",
            &snapshot["provenance"]
        ));
    }

    #[test]
    fn registered_settings_require_exact_uuidv7_main_owner_and_positive_opt_in() {
        let route = "settings:getProject";
        let payload = json!({"projectId":"01909344-2345-7890-8123-123456789abc"});
        assert!(allows_request(
            "synthetic",
            "main",
            Scope::Registration,
            route,
            &payload
        ));
        assert!(!allows_request(
            "synthetic",
            "main",
            Scope::Ordinary,
            route,
            &payload
        ));
        assert!(!allows_request(
            "synthetic",
            "other",
            Scope::Registration,
            route,
            &payload
        ));
        assert!(!allows_request(
            "imported-read-only",
            "main",
            Scope::Registration,
            route,
            &payload
        ));
        for id in [
            "01909344-2345-4890-8123-123456789abc",
            "01909344-2345-7890-1123-123456789abc",
            "/tmp/project",
        ] {
            assert!(!allows_request(
                "synthetic",
                "main",
                Scope::Registration,
                route,
                &json!({"projectId":id})
            ));
        }
    }

    #[test]
    fn settings_are_scoped_to_main_and_exact_synthetic_requests() {
        let commands = [
            ("settings:getEffective", Value::Null),
            ("settings:getProvenance", Value::Null),
            ("settings:getIssues", Value::Null),
            (
                "settings:set",
                json!({"layer":"user","keyPath":"appearance.theme","value":"light"}),
            ),
            ("settings:getProject", json!({"projectId":"dev-project"})),
            (
                "settings:setProject",
                json!({"projectId":"dev-project","keyPath":"scripts.run_mode","value":"concurrent"}),
            ),
            (
                "settings:setProjectLayer",
                json!({"projectId":"dev-project","layer":"project-local","keyPath":"delegation.bulkReader.minLines","value":500}),
            ),
        ];
        for (route, payload) in commands {
            assert!(allows_ordinary_request(
                "synthetic",
                "main",
                route,
                &payload
            ));
            assert!(!allows_ordinary_request(
                "synthetic",
                "other",
                route,
                &payload
            ));
            for imported in ["imported-read-only", "imported-repository-read-only"] {
                assert!(!allows_ordinary_request(imported, "main", route, &payload));
            }
        }
        assert!(allows_ordinary_request(
            "synthetic",
            "main",
            "settings:set",
            &json!({
                "layer":"user", "keyPath":"agent.codexIdleWatchdogMinutes"
            })
        ));
    }

    #[test]
    fn settings_reject_dangerous_keys_cross_layer_values_and_unowned_projects() {
        for payload in [
            json!({"layer":"user","keyPath":"git.branchPrefix","value":"other/path"}),
            json!({"layer":"user","keyPath":"agent.mode","value":"auto_accept"}),
            json!({"layer":"user","keyPath":"env","value":{}}),
            json!({"layer":"user","keyPath":"appearance.theme"}),
            json!({"layer":"user","keyPath":"agent.codexIdleWatchdogMinutes","value":null}),
            json!({"layer":"user","keyPath":"appearance.theme","value":"dark","path":"extra"}),
            json!({"layer":"project-local","keyPath":"appearance.theme","value":"dark"}),
        ] {
            assert!(!allows_ordinary_request(
                "synthetic",
                "main",
                "settings:set",
                &payload
            ));
        }
        for payload in [
            json!({"projectId":"other","layer":"project-shared","keyPath":"scripts.run_mode","value":"single"}),
            json!({"projectId":"dev-project","layer":"project-local","keyPath":"jira.projectKeys","value":[]}),
            json!({"projectId":"dev-project","layer":"project-shared","keyPath":"scripts.setup","value":"text"}),
            json!({"projectId":"dev-project","layer":"project-shared","keyPath":"jira.statusColors","value":[{"status":"Open","color":"gray","extra":0}]}),
        ] {
            assert!(!allows_ordinary_request(
                "synthetic",
                "main",
                "settings:setProjectLayer",
                &payload
            ));
        }
    }
}
