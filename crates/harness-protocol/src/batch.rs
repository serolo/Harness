//! Closed v1 batch shapes. Desktop additionally authorizes the project graph
//! and validates Git targets and dependencies before persisting a plan.
use super::{Method, Request, valid_message, valid_request_id, valid_text};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use unicode_general_category::{GeneralCategory, get_general_category};

pub const MAX_MANIFEST: usize = 128 * 1024;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Manifest {
    items: Vec<Item>,
    #[serde(default = "concurrency")]
    concurrency: u8,
    #[serde(default = "timeout_seconds")]
    timeout_seconds: u16,
    #[serde(default = "max_turns")]
    max_turns: u8,
    #[serde(default = "failure_policy")]
    failure_policy: String,
}
fn concurrency() -> u8 {
    2
}
fn timeout_seconds() -> u16 {
    600
}
fn max_turns() -> u8 {
    32
}
fn failure_policy() -> String {
    "continue".into()
}
fn access() -> String {
    "read-only".into()
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Item {
    id: String,
    project_id: String,
    source: Source,
    provider: String,
    instructions: String,
    #[serde(default)]
    depends_on: Vec<String>,
    #[serde(default = "access")]
    access: String,
}

#[derive(Deserialize, Serialize)]
#[serde(untagged, deny_unknown_fields)]
enum Source {
    Jira { jira: String },
    Branch { base: String, branch: String },
    Pull { pr: i32 },
}

fn item_id(s: &str) -> bool {
    (1..=48).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
}

fn git_ref(s: &str) -> bool {
    (1..=128).contains(&s.len())
        && s.as_bytes()[0].is_ascii_alphanumeric()
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._/-".contains(&c))
        && !s.contains("..")
        && !s.ends_with('.')
        && s.split('/')
            .all(|part| !part.is_empty() && !part.starts_with('.') && !part.ends_with(".lock"))
}

impl Source {
    fn valid(&self) -> bool {
        match self {
            Self::Pull { pr } => *pr > 0,
            Self::Branch { base, branch } => git_ref(base) && git_ref(branch),
            Self::Jira { jira } => jira.split_once('-').is_some_and(|(key, n)| {
                (1..=64).contains(&key.len())
                    && key.as_bytes()[0].is_ascii_alphabetic()
                    && key.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
                    && (1..=10).contains(&n.len())
                    && !n.starts_with('0')
                    && n.bytes().all(|c| c.is_ascii_digit())
            }),
        }
    }
}

impl Manifest {
    fn valid(&self) -> bool {
        (1..=16).contains(&self.items.len())
            && (1..=2).contains(&self.concurrency)
            && (10..=3600).contains(&self.timeout_seconds)
            && (self.items.len()..=64).contains(&usize::from(self.max_turns))
            && matches!(self.failure_policy.as_str(), "continue" | "fail-fast")
            && self.items.iter().enumerate().all(|(index, item)| {
                item_id(&item.id)
                    && !self.items[..index].iter().any(|prev| prev.id == item.id)
                    && valid_request_id(&item.project_id)
                    && item.source.valid()
                    && item.provider == "codex"
                    && matches!(item.access.as_str(), "read-only" | "workspace-write")
                    && item.depends_on.len() <= 8
                    && item.depends_on.iter().enumerate().all(|(i, id)| {
                        !item.depends_on[..i].contains(id)
                            && *id != item.id
                            && self.items.iter().any(|other| other.id == *id)
                    })
                    && valid_message(&item.instructions)
                    && item.instructions.encode_utf16().count() <= 4096
                    && !item
                        .instructions
                        .chars()
                        .any(|c| get_general_category(c) == GeneralCategory::Format)
            })
    }
}

pub fn valid_manifest(value: &Value) -> bool {
    value.to_string().len() <= MAX_MANIFEST && Manifest::deserialize(value).is_ok_and(|m| m.valid())
}

fn fields(value: &Value, allowed: &[&str]) -> bool {
    value
        .as_object()
        .is_some_and(|o| o.keys().all(|k| allowed.contains(&k.as_str())))
}
fn string<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

fn valid_plan(request: &Request, value: &Value) -> bool {
    let digest = string(value, "digest");
    // Never present a plan for different instructions or a different access level.
    let Ok(manifest) = Manifest::deserialize(&request.params["manifest"]) else {
        return false;
    };
    fields(
        value,
        &["planId", "manifest", "digest", "approvals", "setup"],
    ) && digest.len() == 64
        && digest
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        && value["setup"].as_array().is_some_and(Vec::is_empty)
        && value["approvals"]
            .as_array()
            .is_some_and(|a| a.len() <= 64 && a.iter().all(|s| s.as_str().is_some_and(valid_text)))
        && serde_json::to_value(manifest).is_ok_and(|normalized| normalized == value["manifest"])
}

fn valid_row(item: &Value) -> bool {
    fields(
        item,
        &[
            "id",
            "projectId",
            "status",
            "workspaceUrl",
            "remediation",
            "costIsEstimate",
            "attemptId",
            "workspaceId",
            "chatId",
            "turnId",
            "questionId",
            "costMicros",
            "error",
        ],
    ) && item.get("workspaceUrl").is_none_or(|url| {
        item.get("workspaceId").is_some()
            && url.as_str()
                == Some(format!("harness://workspace/{}", string(item, "workspaceId")).as_str())
    }) && item
        .get("costIsEstimate")
        .is_none_or(|estimate| estimate.as_bool() == Some(true) && item.get("costMicros").is_some())
        && item_id(string(item, "id"))
        && valid_request_id(string(item, "projectId"))
        && matches!(
            string(item, "status"),
            "pending"
                | "running"
                | "completed"
                | "failed"
                | "blocked"
                | "needs_input"
                | "cancelled"
                | "interrupted"
        )
        && ["attemptId", "workspaceId", "chatId", "turnId"]
            .iter()
            .all(|k| {
                item.get(*k)
                    .is_none_or(|v| v.as_str().is_some_and(valid_request_id))
            })
        && [("questionId", 180), ("error", 128), ("remediation", 256)]
            .iter()
            .all(|(key, max)| {
                item.get(*key).is_none_or(|v| {
                    v.as_str()
                        .is_some_and(|s| valid_text(s) && s.encode_utf16().count() <= *max)
                })
            })
        && item
            .get("costMicros")
            .is_none_or(|v| v.as_f64().is_some_and(|n| n >= 0.0))
}

pub fn valid_response(request: &Request, value: &Value) -> bool {
    if !valid_request_id(string(value, "planId")) {
        return false;
    }
    if request.method == Method::RunPlan {
        return valid_plan(request, value);
    }
    let target = if request.method == Method::RunStart {
        "planId"
    } else {
        "runId"
    };
    fields(value, &["runId", "planId", "status", "items"])
        && valid_request_id(string(value, "runId"))
        && request.params[target] == value[target]
        && matches!(
            string(value, "status"),
            "running" | "paused" | "completed" | "failed" | "cancelled" | "interrupted"
        )
        && value["items"]
            .as_array()
            .is_some_and(|a| (1..=16).contains(&a.len()) && a.iter().all(valid_row))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn manifest() -> Value {
        json!({"items":[{
            "id":"review","projectId":"p","source":{"pr":1},
            "provider":"codex","instructions":"Inspect\nthe changes."
        }]})
    }

    #[test]
    fn accepts_bounded_batch_diagnostics() {
        let mut row = json!({"id":"job","projectId":"p","status":"failed","error":"codex_project_config","remediation":"Review .codex/config.toml."});
        assert!(valid_row(&row));
        row["remediation"] = json!("x".repeat(257));
        assert!(!valid_row(&row));
    }

    #[test]
    fn plans_may_fill_defaults_but_must_preserve_requested_access() {
        let request = Request {
            version: crate::VERSION,
            request_id: "request".into(),
            method: Method::RunPlan,
            params: json!({"manifest":manifest()}),
            token: None,
        };
        assert!(request.validate());
        let mut preview = json!({
            "planId":"plan","digest":"a".repeat(64),"setup":[],"approvals":[],
            "manifest":{
                "concurrency":2,"failurePolicy":"continue","maxTurns":32,"timeoutSeconds":600,
                "items":[{
                    "id":"review","projectId":"p","source":{"pr":1},
                    "provider":"codex","instructions":"Inspect\nthe changes.",
                    "access":"read-only","dependsOn":[]
                }]
            }
        });
        assert!(valid_response(&request, &preview));
        preview["manifest"]["items"][0]["access"] = json!("workspace-write");
        assert!(!valid_response(&request, &preview));
    }

    #[test]
    fn rejects_unknown_options_ambiguous_sources_and_invalid_limits() {
        let mut value = manifest();
        value["concurrency"] = json!(3);
        assert!(!valid_manifest(&value));
        for (key, v) in [
            ("setup", json!(["script"])),
            ("source", json!({"pr":1,"jira":"PROJ-1"})),
            ("source", json!({"base":"main","branch":"bad/../name"})),
            ("instructions", json!("🙂".repeat(2049))),
            ("dependsOn", json!(["missing"])),
        ] {
            let mut value = manifest();
            value["items"][0][key] = v;
            assert!(!valid_manifest(&value));
        }
    }
}
