//! External socket contract. Never derive Debug for frames containing credentials.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use unicode_general_category::{GeneralCategory, get_general_category};
pub const VERSION: u8 = 1;
pub const MAX_FRAME: usize = 1024 * 1024;
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Method {
    Doctor,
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
            Method::Doctor | Method::ProjectList => p.is_empty(),
            Method::ProjectGet | Method::ProjectRemove => {
                p.len() == 1 && project_id(string("projectId"))
            }
            Method::ProjectAdd => p.len() == 1 && valid_text(string("path")),
            Method::ProjectClone => {
                p.len() == 2 && valid_text(string("path")) && valid_text(string("url"))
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
                        (1..=6).contains(&a.len())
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
