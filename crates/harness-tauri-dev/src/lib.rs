//! Migration adapter for disposable fixtures only. Never supply production projects.
//! This handler has no desktop dependencies, database access, credentials or mutation API.
use harness_protocol::{Method, Project, Request, VERSION, Workspace};
use serde_json::{Value, json};

/// The caller must pass only the synthetic records in the current fixture grant.
pub fn respond(request: &Request, granted: &[Project]) -> Value {
    respond_with_workspaces(request, granted, &[])
}

pub fn respond_with_workspaces(
    request: &Request,
    granted: &[Project],
    workspaces: &[Workspace],
) -> Value {
    let failure = |code: &str| json!({"version":VERSION,"requestId":request.request_id,"ok":false,"error":{"code":code,"message":"Unsupported fixture request","retryable":false}});
    if !request.validate() {
        return failure("invalid_request");
    }
    if request.token.is_some() {
        return failure("denied");
    }
    let data = match request.method {
        Method::Doctor => {
            json!({"host":"tauri","instanceId":"disposable","version":"1","paired":false,"features":["doctor","project.list","workspace.list","workspace.get"]})
        }
        Method::ProjectList => json!({"projects":granted}),
        Method::WorkspaceList | Method::WorkspaceGet => {
            let project = &request.params["projectId"];
            if !granted.iter().any(|p| project == p.project_id.as_str()) {
                return failure("denied");
            }
            let mut rows = workspaces
                .iter()
                .filter(|w| project == w.project_id.as_str());
            if request.method == Method::WorkspaceList {
                json!({"workspaces":rows.collect::<Vec<_>>()})
            } else if let Some(w) = rows.find(|w| request.params["workspaceId"] == w.workspace_id) {
                json!(w)
            } else {
                return failure("not_found");
            }
        }
        _ => return failure("unsupported_capability"),
    };
    json!({"version":VERSION,"requestId":request.request_id,"ok":true,"data":data})
}
