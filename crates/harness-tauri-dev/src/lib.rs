//! Migration adapter for disposable fixtures only. Never supply production projects.
//! This handler has no desktop dependencies, database access, credentials or mutation API.
use harness_protocol::{Chat, Method, Project, Request, VERSION, Workspace};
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
    respond_with_chats(request, granted, workspaces, &[])
}

pub fn respond_with_chats(
    request: &Request,
    granted: &[Project],
    workspaces: &[Workspace],
    chats: &[Chat],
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
            // Only explicit MCP discovery sees the synthetic grant. The
            // ordinary credential-free handshake stays unpaired.
            let discover = request.params["includeScopes"] == true && !granted.is_empty();
            let mut info = json!({
                "host":"tauri", "instanceId":"disposable", "version":"1",
                "paired":discover,
                "features":["doctor","project.list","workspace.list","workspace.get","chat.list","chat.get"]
            });
            if discover {
                info["scopes"] = json!(["metadata"]);
            }
            info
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
        Method::ChatList | Method::ChatGet => {
            let visible = |id: &str| {
                workspaces.iter().any(|w| {
                    w.workspace_id == id && granted.iter().any(|p| p.project_id == w.project_id)
                })
            };
            if request.method == Method::ChatList {
                let id = request.params["workspaceId"].as_str().unwrap_or_default();
                if !visible(id) {
                    return failure("denied");
                }
                json!({"chats":chats.iter().filter(|c|c.workspace_id==id).collect::<Vec<_>>()})
            } else if let Some(c) = chats
                .iter()
                .find(|c| request.params["chatId"] == c.chat_id && visible(&c.workspace_id))
            {
                json!(c)
            } else {
                return failure("not_found");
            }
        }
        _ => return failure("unsupported_capability"),
    };
    json!({"version":VERSION,"requestId":request.request_id,"ok":true,"data":data})
}
