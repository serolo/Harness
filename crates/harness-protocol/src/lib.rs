//! External socket contract. Never derive Debug for frames containing credentials.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use unicode_general_category::{GeneralCategory, get_general_category};
pub mod batch;
pub const VERSION: u8 = 1;
pub const MAX_FRAME: usize = 1024 * 1024;
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Method {
    Doctor,
    #[serde(rename = "script.list")]
    ScriptList,
    #[serde(rename = "script.executions")]
    ScriptExecutions,
    #[serde(rename = "script.start")]
    ScriptStart,
    #[serde(rename = "script.stop")]
    ScriptStop,
    #[serde(rename = "script.stopAll")]
    ScriptStopAll,

    Pair,
    #[serde(rename = "project.list")]
    ProjectList,
    #[serde(rename = "project.get")]
    ProjectGet,
    #[serde(rename = "project.add")]
    ProjectAdd,
    #[serde(rename = "project.clone")]
    ProjectClone,
    #[serde(rename = "project.remove")]
    ProjectRemove,
    #[serde(rename = "workspace.list")]
    WorkspaceList,
    #[serde(rename = "workspace.get")]
    WorkspaceGet,
    #[serde(rename = "workspace.create")]
    WorkspaceCreate,
    #[serde(rename = "workspace.open")]
    WorkspaceOpen,
    #[serde(rename = "workspace.archive")]
    WorkspaceArchive,
    #[serde(rename = "chat.list")]
    ChatList,
    #[serde(rename = "chat.create")]
    ChatCreate,
    #[serde(rename = "chat.get")]
    ChatGet,
    #[serde(rename = "chat.rename")]
    ChatRename,
    #[serde(rename = "chat.fork")]
    ChatFork,
    #[serde(rename = "chat.close")]
    ChatClose,
    #[serde(rename = "chat.send")]
    ChatSend,
    #[serde(rename = "chat.history")]
    ChatHistory,
    #[serde(rename = "session.status")]
    SessionStatus,
    #[serde(rename = "session.wait")]
    SessionWait,
    #[serde(rename = "session.watch")]
    SessionWatch,
    #[serde(rename = "workspace.watch")]
    WorkspaceWatch,
    #[serde(rename = "operation.watch")]
    OperationWatch,
    #[serde(rename = "session.stop")]
    SessionStop,
    #[serde(rename = "session.finish")]
    SessionFinish,
    #[serde(rename = "task.list")]
    TaskList,
    #[serde(rename = "task.status")]
    TaskStatus,
    #[serde(rename = "task.run")]
    TaskRun,
    #[serde(rename = "question.list")]
    QuestionList,
    #[serde(rename = "question.answer")]
    QuestionAnswer,
    #[serde(rename = "run.plan")]
    RunPlan,
    #[serde(rename = "run.start")]
    RunStart,
    #[serde(rename = "run.status")]
    RunStatus,
    #[serde(rename = "run.wait")]
    RunWait,
    #[serde(rename = "run.cancel")]
    RunCancel,
    #[serde(rename = "run.resume")]
    RunResume,
    #[serde(rename = "run.retry")]
    RunRetry,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub version: u8,
    pub request_id: String,
    pub method: Method,
    pub params: Value,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null_token"
    )]
    pub token: Option<String>,
}
fn non_null_token<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    String::deserialize(d).map(Some)
}
pub fn valid_request_id(s: &str) -> bool {
    (1..=128).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._:-".contains(&c))
}
pub fn valid_text(s: &str) -> bool {
    !s.trim().is_empty()
        && s.encode_utf16().count() <= 4096
        && !s.chars().any(|c| {
            matches!(
                get_general_category(c),
                GeneralCategory::Format | GeneralCategory::Control
            )
        })
}

pub const MAX_MESSAGE: usize = 64 * 1024;
pub fn valid_message(s: &str) -> bool {
    s.len() <= MAX_MESSAGE
        && !s.trim().is_empty()
        && !s.trim_start().starts_with('/')
        && !s
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\t' | '\r' | '\n'))
}

impl Request {
    pub fn validate(&self) -> bool {
        if self.version != VERSION
            || !valid_request_id(&self.request_id)
            || self
                .token
                .as_ref()
                .is_some_and(|s| s.is_empty() || s.encode_utf16().count() > 256)
        {
            return false;
        }
        let Some(p) = self.params.as_object() else {
            return false;
        };
        let string = |k: &str| p.get(k).and_then(Value::as_str).unwrap_or_default();
        let project_id = |s: &str| valid_text(s) && s.encode_utf16().count() <= 128;
        match self.method {
            Method::Doctor => {
                p.is_empty() || (p.len() == 1 && p.get("includeScopes") == Some(&Value::Bool(true)))
            }
            Method::RunPlan => p.len() == 1 && p.get("manifest").is_some_and(batch::valid_manifest),
            Method::RunStart => p.len() == 1 && valid_request_id(string("planId")),
            Method::RunStatus
            | Method::RunWait
            | Method::RunCancel
            | Method::RunResume
            | Method::RunRetry => p.len() == 1 && valid_request_id(string("runId")),
            Method::ProjectList => p.is_empty(),
            Method::ProjectGet | Method::ProjectRemove => {
                p.len() == 1 && project_id(string("projectId"))
            }
            Method::ProjectAdd => p.len() == 1 && valid_text(string("path")),
            Method::ProjectClone => {
                p.len() == 2 && valid_text(string("path")) && valid_text(string("url"))
            }
            Method::ScriptList
            | Method::ScriptExecutions
            | Method::ScriptStopAll
            | Method::ScriptStart
            | Method::ScriptStop => {
                project_id(string("projectId"))
                    && project_id(string("workspaceId"))
                    && match self.method {
                        Method::ScriptStart => {
                            p.len() == 3
                                && valid_text(string("actionId"))
                                && string("actionId").encode_utf16().count() <= 512
                        }
                        Method::ScriptStop => {
                            p.len() == 3 && valid_execution_id(string("executionId"))
                        }
                        _ => p.len() == 2,
                    }
            }
            Method::WorkspaceList => p.len() == 1 && project_id(string("projectId")),
            Method::WorkspaceGet | Method::WorkspaceOpen | Method::WorkspaceArchive => {
                p.len() == 2 && project_id(string("projectId")) && project_id(string("workspaceId"))
            }
            Method::WorkspaceCreate => {
                let sources = ["base", "jira", "pr", "current"];
                project_id(string("projectId"))
                    && sources.iter().filter(|k| p.contains_key(**k)).count() == 1
                    && p.iter().all(|(key, v)| match key.as_str() {
                        "projectId" => true,
                        "name" | "base" | "jira" => valid_text(string(key)),
                        "branch" => p.contains_key("base") && valid_text(string(key)),
                        "current" => v.as_bool() == Some(true),
                        "pr" => v.as_u64().is_some_and(|n| (1..=2147483647).contains(&n)),
                        "readyPort" => {
                            v.as_u64().is_some_and(|n| (1024..=65535).contains(&n))
                                && p.get("setup")
                                    .and_then(Value::as_array)
                                    .is_some_and(|a| !a.is_empty())
                        }
                        "setup" => v.as_array().is_some_and(|steps| {
                            steps.len() <= 12
                                && steps.iter().all(|x| x.as_str().is_some_and(project_id))
                        }),
                        _ => false,
                    })
            }
            Method::SessionWait
            | Method::SessionWatch
            | Method::WorkspaceWatch
            | Method::OperationWatch => {
                let key = match self.method {
                    Method::OperationWatch => "operationId",
                    Method::WorkspaceWatch => "workspaceId",
                    _ => "turnId",
                };
                project_id(string(key))
                    && p.keys().all(|k| {
                        k == key
                            || (k == "cursor" && valid_text(string(k)) && string(k).len() <= 80)
                    })
            }
            Method::TaskRun | Method::TaskStatus => p.len() == 1 && project_id(string("taskId")),
            Method::QuestionList | Method::QuestionAnswer => {
                let answer = self.method == Method::QuestionAnswer;
                let target = if answer { "questionId" } else { "chatId" };
                let bounded = if answer {
                    valid_question_id(string(target))
                } else {
                    project_id(string(target))
                };
                bounded
                    && (!answer || p.get("answers").is_some_and(valid_answers))
                    && p.iter().all(|(k, v)| {
                        k == target
                            || (k == "includeInferred" && v.is_boolean())
                            || (answer && k == "answers")
                    })
            }
            Method::TaskList | Method::ChatList => {
                p.len() == 1 && project_id(string("workspaceId"))
            }
            Method::SessionStop | Method::SessionFinish | Method::SessionStatus => {
                p.len() == 1 && project_id(string("turnId"))
            }
            Method::ChatGet | Method::ChatClose => p.len() == 1 && project_id(string("chatId")),
            Method::ChatCreate
            | Method::ChatSend
            | Method::ChatRename
            | Method::ChatFork
            | Method::ChatHistory => {
                let target = if self.method == Method::ChatCreate {
                    "workspaceId"
                } else {
                    "chatId"
                };
                let required = match self.method {
                    Method::ChatSend => p.contains_key("message"),
                    Method::ChatRename => p.contains_key("name"),
                    Method::ChatFork => p.contains_key("turnId"),
                    Method::ChatHistory => p.contains_key("last"),
                    _ => true,
                };
                let bounded =
                    |k: &str, n| valid_text(string(k)) && string(k).encode_utf16().count() <= n;
                required
                    && project_id(string(target))
                    && p.iter().all(|(k, v)| match (self.method, k.as_str()) {
                        (_, key) if key == target => true,
                        (Method::ChatCreate | Method::ChatRename | Method::ChatFork, "name") => {
                            bounded(k, 120)
                        }
                        (Method::ChatCreate | Method::ChatSend, "agent" | "model") => {
                            bounded(k, 200)
                        }
                        (Method::ChatSend, "message") => valid_message(string(k)),
                        (Method::ChatFork, "turnId") => project_id(string(k)),
                        (Method::ChatHistory, "last") => {
                            v.as_u64().is_some_and(|n| (1..=100).contains(&n))
                        }
                        (Method::ChatHistory, "cursor") => bounded(k, 512),
                        _ => false,
                    })
            }
            Method::Pair => {
                p.len() == 5
                    && self.token.is_none()
                    && valid_text(string("label"))
                    && string("label").chars().count() <= 80
                    && string("code").len() == 6
                    && string("code").bytes().all(|b| b.is_ascii_digit())
                    && p.get("expiresIn")
                        .and_then(Value::as_u64)
                        .is_some_and(|s| (60..=2592000).contains(&s))
                    && p.get("scopes").and_then(Value::as_array).is_some_and(|a| {
                        (1..=18).contains(&a.len())
                            && a.iter().all(|x| {
                                matches!(
                                    x.as_str(),
                                    Some(
                                        "metadata"
                                            | "register"
                                            | "remove"
                                            | "workspace"
                                            | "setup"
                                            | "archive"
                                            | "chat"
                                            | "history"
                                            | "submit"
                                            | "observe"
                                            | "stop"
                                            | "finish"
                                            | "questions"
                                            | "answer"
                                            | "tasks"
                                            | "run"
                                            | "orchestrate"
                                            | "scripts"
                                    )
                                )
                            })
                    })
                    && p.get("projectIds")
                        .and_then(Value::as_array)
                        .is_some_and(|a| {
                            a.len() <= 50 && a.iter().all(|x| x.as_str().is_some_and(project_id))
                        })
            }
        }
    }
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Failure {
    pub code: String,
    pub message: String,
    pub retryable: bool,
    #[serde(rename = "activeTurnId", skip_serializing_if = "Option::is_none")]
    pub active_turn_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Response {
    pub version: u8,
    pub request_id: String,
    pub ok: bool,
    pub data: Option<Value>,
    pub error: Option<Failure>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Doctor {
    pub version: String,
    pub instance_id: String,
    pub host: String,
    pub features: Vec<String>,
    pub paired: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub scopes: Vec<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Project {
    pub project_id: String,
    pub name: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Projects {
    pub projects: Vec<Project>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Workspace {
    pub project_id: String,
    pub workspace_id: String,
    pub name: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remediation: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<Vec<String>>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Workspaces {
    pub workspaces: Vec<Workspace>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Progress {
    pub version: u8,
    pub request_id: String,
    pub progress: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Chat {
    pub chat_id: String,
    pub workspace_id: String,
    pub name: String,
    pub resumed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Chats {
    pub chats: Vec<Chat>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Accepted {
    pub turn_id: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionStatus {
    pub turn_id: String,
    // Scheduled turns belong to a workspace without a manual chat.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chat_id: Option<String>,
    pub workspace_id: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub question_id: Option<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HistoryTurn {
    pub turn_id: String,
    pub user: String,
    pub assistant: String,
    pub status: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct History {
    pub turns: Vec<HistoryTurn>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Task {
    pub task_id: String,
    pub workspace_id: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub turn_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Tasks {
    pub tasks: Vec<Task>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Questions {
    pub questions: Vec<QuestionGroup>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuestionGroup {
    pub question_id: String,
    pub turn_id: String,
    pub chat_id: String,
    pub inferred: bool,
    pub items: Vec<QuestionItem>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuestionItem {
    pub question: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub header: Option<String>,
    pub multi_select: bool,
    pub options: Vec<QuestionOption>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuestionOption {
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WatchPage {
    pub events: Vec<WatchEvent>,
    pub cursor: String,
    pub done: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Usage {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cached_input_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_write_input_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cost_micros: Option<u64>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WatchEvent {
    pub version: u8,
    pub instance_id: String,
    pub cursor: String,
    pub sequence: u64,
    pub r#type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workspace_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chat_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub turn_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub operation_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub question_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub usage: Option<Usage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stage: Option<String>,
}

// The host validates option indices and multiplicity against the latest
// question. Reject malformed answers before opening any transport.
pub fn valid_answers(value: &Value) -> bool {
    value.as_array().is_some_and(|answers| {
        (1..=32).contains(&answers.len())
            && answers.iter().all(|item| {
                let Some(obj) = item.as_object().filter(|o| o.len() == 1) else {
                    return false;
                };
                if let Some(text) = obj.get("text").and_then(Value::as_str) {
                    return !text.trim().is_empty()
                        && text.encode_utf16().count() <= 4096
                        && !text
                            .chars()
                            .any(|ch| ch.is_control() && !matches!(ch, '\t' | '\r' | '\n'));
                }
                obj.get("choices")
                    .and_then(Value::as_array)
                    .is_some_and(|choices| {
                        (1..=32).contains(&choices.len())
                            && choices.iter().enumerate().all(|(i, c)| {
                                c.as_u64().is_some_and(|n| n < 32) && !choices[..i].contains(c)
                            })
                    })
            })
    })
}

pub fn valid_question_id(value: &str) -> bool {
    let Some((turn, digest)) = value.strip_prefix("q1.").and_then(|v| v.split_once('.')) else {
        return false;
    };
    valid_request_id(turn)
        && digest.len() == 32
        && digest
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn valid_execution_id(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit() && !b.is_ascii_uppercase()
            }
        })
}

pub fn valid_script_response(request: &Request, data: &Value) -> bool {
    let Some(root) = data.as_object() else {
        return false;
    };
    let text = |v: &Value| {
        v.as_str()
            .is_some_and(|s| valid_text(s) && s.encode_utf16().count() <= 512)
    };
    let action = |v: &Value, n| {
        v.as_object().is_some_and(|o| o.len() == n) && text(&v["actionId"]) && text(&v["name"])
    };
    let id = |v: &Value| v.as_str().is_some_and(valid_execution_id);
    match request.method {
        Method::ScriptList => {
            root.len() == 2
                && data["actions"]
                    .as_array()
                    .is_some_and(|a| a.iter().all(|v| action(v, 2)))
                && data["groups"].as_array().is_some_and(|a| {
                    a.iter().all(|v| {
                        action(v, 3) && v["members"].as_array().is_some_and(|m| m.iter().all(text))
                    })
                })
        }
        Method::ScriptExecutions => {
            root.len() == 1
                && data["executions"].as_array().is_some_and(|a| {
                    a.iter().all(|v| {
                        action(v, 5)
                            && id(&v["executionId"])
                            && matches!(
                                v["status"].as_str(),
                                Some("running" | "exited" | "failed" | "stopped")
                            )
                            && v.get("exitCode").is_some_and(|c| c.is_null() || c.is_i64())
                    })
                })
        }
        Method::ScriptStart | Method::ScriptStop | Method::ScriptStopAll => {
            root.len() == 1
                && data["executionIds"].as_array().is_some_and(|a| {
                    a.len() <= 16384
                        && a.iter().all(id)
                        && match request.method {
                            Method::ScriptStop => {
                                a.len() == 1 && a[0] == request.params["executionId"]
                            }
                            Method::ScriptStart => !a.is_empty(),
                            _ => true,
                        }
                })
        }
        _ => false,
    }
}

#[cfg(test)]
mod script_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn scripts_reject_command_overrides_and_mismatched_stops() {
        let mut request = Request {
            version: VERSION,
            request_id: "retry".into(),
            method: Method::ScriptStart,
            params: json!({"projectId":"p","workspaceId":"w","actionId":"group:dev"}),
            token: None,
        };
        assert!(request.validate());
        request.params["command"] = json!("no");
        assert!(!request.validate());
        request.method = Method::ScriptStop;
        let id = "01911111-1234-7000-8111-000000000001";
        request.params = json!({"projectId":"p","workspaceId":"w","executionId":id});
        assert!(request.validate());
        assert!(valid_script_response(
            &request,
            &json!({"executionIds":[id]})
        ));
        assert!(!valid_script_response(
            &request,
            &json!({"executionIds":["01911111-1234-7000-8111-000000000002"]})
        ));
        request.params["executionId"] = json!("1234");
        assert!(!request.validate());
    }
}
