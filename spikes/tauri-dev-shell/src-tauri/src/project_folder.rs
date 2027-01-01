// Project-folder lifecycle uses the same public channels as managed worktrees.
// The private owner is the event registration, so a new document cannot spend
// its predecessor's preview lease or receive its committed events.
use super::{
    exact_object, valid_bound_workspace_sentinel, valid_stream_chunk, valid_workspace,
    valid_workspace_fields, EventTarget, ManagedDevShell, RendererActivity, StreamKind,
};
use crate::chat;
use serde_json::Value;
use tauri::AppHandle;

fn attached_branch(branch: &str) -> bool {
    let alnum = |c: u8| c.is_ascii_alphanumeric();
    branch != "HEAD"
        && branch.len() <= 128
        && branch.bytes().next().is_some_and(alnum)
        && !branch.ends_with('.')
        && !branch.contains("..")
        && branch
            .bytes()
            .all(|c| alnum(c) || matches!(c, b'/' | b'_' | b'-' | b'.'))
        && branch
            .split('/')
            .all(|s| !s.is_empty() && !s.starts_with('.') && !s.ends_with(".lock"))
}

fn project_row(row: &Value) -> bool {
    row["location"] == "project"
        && valid_workspace_fields(row)
        && row["id"].as_str().is_some_and(chat::uuid)
        && row["worktreePath"].is_string()
        && row["branch"].as_str().is_some_and(attached_branch)
        && row["name"].as_str().is_some_and(|n| n.trim() == n)
        && row.get("jiraIssue").is_some_and(Value::is_null)
        && row["baseBranch"] == "main"
        && row["sourceKind"] == "branch"
        && row["sourceRef"].is_null()
        && row["prNumber"].is_null()
        && row["isUnread"] == false
        && row["isPinned"] == false
        && row["port"]
            .as_u64()
            .is_some_and(|n| (3000..=3999).contains(&n))
        && match row["status"].as_str() {
            Some("idle") => row["archivedAt"].is_null(),
            Some("archived") => row["archivedAt"].is_u64(),
            _ => false,
        }
}

pub(super) fn valid_response(route: &str, request: &Value, result: &Value) -> bool {
    let valid = |row: &Value| {
        if row["location"] == "project" {
            project_row(row)
        } else {
            // The private chat switch probe has a second display-only project.
            super::valid_workspace_response("workspace:get", row["id"].as_str(), row)
                && row["location"] == "worktree"
        }
    };
    match route {
        "workspace:get" => result.is_null() || (valid(result) && result["id"] == request["id"]),
        "workspace:list" => result.as_array().is_some_and(|rows| {
            let mut ids = std::collections::HashSet::new();
            let mut occupied = false;
            rows.iter().all(|row| {
                valid(row)
                    && row["projectId"] == request["projectId"]
                    && ids.insert(&row["id"])
                    && (request["includeArchived"] == true || row["status"] != "archived")
                    && (row["location"] != "project"
                        || row["status"] == "archived"
                        || !std::mem::replace(&mut occupied, true))
            })
        }),
        "workspace:restore" => {
            result["id"] == request["id"]
                && result["status"] == "idle"
                && (project_row(result) || valid_workspace(result))
        }
        "workspace:archivePreview" => {
            exact_object(
                result,
                &[
                    "willDeleteWorktree",
                    "hasUncommittedChanges",
                    "changedFileCount",
                ],
            )
            .is_some()
                && result["willDeleteWorktree"].is_boolean()
                && result["changedFileCount"]
                    .as_u64()
                    .is_some_and(|n| result["hasUncommittedChanges"] == (n > 0))
        }
        "workspace:archive" => result.is_null(),
        _ => false,
    }
}

impl ManagedDevShell {
    pub(crate) fn ordinary_workspace_request(
        &self,
        app: &AppHandle,
        feed: usize,
        generation: Option<u64>,
        route: &str,
        request: Value,
    ) -> Result<Value, String> {
        let denied = "workspace unavailable";
        if !self.workspace_review_open() || self.chat_feed("main") != Some(feed) {
            return Err(denied.into());
        }
        // Listing can bootstrap a replacement process. No old write or
        // confirmation may be redirected onto the new generation.
        let (process, request_id) = if route == "workspace:list" {
            self.process_and_request_id(app)?
        } else {
            self.with_request_id(self.current_process().ok_or(denied)?)?
        };
        let live = || {
            self.chat_feed("main") == Some(feed)
                && self.edit_generation() == Some(process.sender.generation)
                && (route == "workspace:list" || generation == Some(process.sender.generation))
        };
        if !live() {
            return Err(denied.into());
        }
        let scoped = format!("main:{feed}");
        let result =
            self.request_on_process(&process, &request_id, &scoped, route, request.clone());
        if !live() {
            return Err(denied.into());
        }
        let value = result?;
        if !valid_response(route, &request, &value) {
            return Err(denied.into());
        }
        if route == "workspace:list" {
            self.renderer_activity
                .workspace_list
                .store(true, super::Ordering::Release);
        } else if route == "workspace:get" && value.is_object() {
            self.renderer_activity
                .workspace_detail
                .store(true, super::Ordering::Release);
        }
        Ok(value)
    }
}

enum Action {
    Create(Option<String>),
    Worktree,
    ArchiveStream(String),
    Archive(String),
    Restore(String),
}

pub(super) struct Operation {
    pub(super) feed: usize,
    action: Action,
    event: Option<Value>,
    finished: bool,
    managed: bool,
}

impl Operation {
    pub(super) fn new(feed: usize, route: &str, arg: &Value) -> Option<Self> {
        let id = || arg["id"].as_str().map(str::to_owned);
        let action = match route {
            "workspace:create" if arg["location"] == "project" => {
                Action::Create(arg["name"].as_str().map(|s| s.trim().to_owned()))
            }
            "workspace:create" => Action::Worktree,
            "workspace:archiveStream" => Action::ArchiveStream(id()?),
            "workspace:archive" => Action::Archive(id()?),
            "workspace:restore" => Action::Restore(id()?),
            _ => return None,
        };
        Some(Self {
            feed,
            action,
            event: None,
            finished: false,
            managed: false,
        })
    }

    pub(super) fn owner(&self) -> String {
        format!("main:{}", self.feed)
    }

    // A retired command can still have a committed reply in flight. Correlate
    // its event even after navigation so the reply can drain without killing
    // the reader. Only the original live registration can see or count it.
    pub(super) fn deliver(
        &mut self,
        frame: &Value,
        main: Option<&EventTarget>,
        activity: &RendererActivity,
    ) -> bool {
        let Some(event) = frame["event"].as_str() else {
            return false;
        };
        let payload = &frame["payload"];
        let current = main.filter(|target| target.registration == self.feed);
        if frame["owner"] != self.owner() || !self.accept(event, payload, current.map(|_| activity))
        {
            return false;
        }
        current.is_none_or(|target| {
            target
                .channel
                .send(serde_json::json!({"t":"event","event":event,"payload":payload}))
                .is_ok()
        })
    }

    fn accept(
        &mut self,
        event: &str,
        payload: &Value,
        activity: Option<&RendererActivity>,
    ) -> bool {
        if self.event.is_some() || self.finished || self.managed {
            return false;
        }
        let row = &payload["workspace"];
        match &self.action {
            Action::Create(name)
                if event == "workspace:created"
                    && exact_object(payload, &["workspace"]).is_some()
                    && project_row(row)
                    && row["status"] == "idle"
                    && name
                        .as_ref()
                        .is_none_or(|n| row["name"].as_str() == Some(n)) =>
            {
                #[cfg(feature = "workflow-comparison")]
                if let Some(activity) = activity {
                    activity.project_step(&row["id"], 0, name.as_deref() == Some("Project sample"));
                }
            }
            Action::Archive(id) | Action::ArchiveStream(id)
                if event == "workspace:archived"
                    && exact_object(payload, &["workspaceId", "worktreePath"]).is_some()
                    && payload["workspaceId"].as_str() == Some(id)
                    && chat::uuid(id)
                    && valid_bound_workspace_sentinel(&payload["worktreePath"], id) =>
            {
                if let Some(activity) =
                    activity.filter(|_| matches!(self.action, Action::ArchiveStream(_)))
                {
                    activity.project_step(&payload["workspaceId"], 2, true);
                }
            }
            Action::Restore(id)
                if event == "workspace:status"
                    && exact_object(payload, &["workspaceId", "status"]).is_some()
                    && payload["workspaceId"].as_str() == Some(id)
                    && chat::uuid(id)
                    && payload["status"] == "idle" =>
            {
                if let Some(activity) = activity {
                    activity.project_step(&payload["workspaceId"], 4, true);
                }
            }
            _ => return false,
        }
        self.event = Some(payload.clone());
        true
    }

    pub(super) fn chunk(
        &mut self,
        kind: &StreamKind,
        payload: &Value,
        activity: &RendererActivity,
    ) -> bool {
        if self.finished {
            return false;
        }
        match &self.action {
            Action::Create(_) => {
                if exact_object(payload, &["kind", "workspace"]).is_none()
                    || payload["kind"] != "created"
                    || !self
                        .event
                        .as_ref()
                        .is_some_and(|p| p["workspace"] == payload["workspace"])
                {
                    return false;
                }
                self.finished = true;
                activity.project_step(&payload["workspace"]["id"], 1, true);
            }
            Action::ArchiveStream(_) if self.event.is_some() => {
                if !valid_stream_chunk(kind, payload) || payload["phase"] != "complete" {
                    return false;
                }
                self.finished = true;
                if let Some(p) = &self.event {
                    activity.project_step(&p["workspaceId"], 3, true);
                }
            }
            Action::Worktree | Action::ArchiveStream(_) => {
                if !valid_stream_chunk(kind, payload) {
                    return false;
                }
                // A managed archive always starts by fencing its terminals.
                if matches!(self.action, Action::ArchiveStream(_))
                    && !self.managed
                    && payload["phase"] != "stopping"
                {
                    return false;
                }
                self.managed = true;
                self.finished = payload["phase"] == "complete" || payload["kind"] == "created";
            }
            _ => return false,
        }
        true
    }

    pub(super) fn complete(&self) -> bool {
        self.finished
    }

    pub(super) fn response(
        &self,
        payload: &Value,
        main: Option<&EventTarget>,
        activity: &RendererActivity,
    ) -> bool {
        if let Action::Restore(id) = &self.action {
            if payload["location"] == "project" {
                if self.event.is_none()
                    || !project_row(payload)
                    || payload["status"] != "idle"
                    || payload["id"].as_str() != Some(id)
                {
                    return false;
                }
                if main.is_some_and(|target| target.registration == self.feed) {
                    activity.project_step(&payload["id"], 5, true);
                }
            } else if self.event.is_some() {
                return false;
            }
        }
        true
    }
}

#[cfg(feature = "workflow-comparison")]
#[derive(Default)]
pub(super) struct Evidence {
    id: Option<String>,
    steps: [usize; 6],
    invalid: bool,
}

impl RendererActivity {
    // The ordered evidence exists only in the paired binary. Counters never
    // influence admission or response delivery, including private fault runs.
    #[cfg(feature = "workflow-comparison")]
    fn project_step(&self, id: &Value, index: usize, matches_name: bool) {
        if let Ok(mut evidence) = self.project_folder.lock() {
            if index == 0 && evidence.id.is_none() {
                evidence.id = id.as_str().map(str::to_owned);
            }
            if !matches_name
                || evidence.id.as_deref() != id.as_str()
                || evidence.steps[index] != 0
                || evidence.steps[..index].contains(&0)
            {
                evidence.invalid = true;
            }
            evidence.steps[index] += 1;
        }
    }
    #[cfg(not(feature = "workflow-comparison"))]
    fn project_step(&self, _: &Value, _: usize, _: bool) {}
}

#[cfg(feature = "workflow-comparison")]
impl ManagedDevShell {
    pub(crate) fn project_folder_evidence(&self, id: &str) -> Option<[usize; 6]> {
        let evidence = self.renderer_activity.project_folder.lock().ok()?;
        (!evidence.invalid && evidence.id.as_deref().is_none_or(|original| original == id))
            .then_some(evidence.steps)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const ID: &str = "00112233-4455-7677-8899-aabbccddeeff";
    const OTHER: &str = "00112233-4455-7677-8899-aabbccddeeee";

    fn row(id: &str) -> Value {
        json!({"id":id,"projectId":"dev-project","name":"Project sample","branch":"main",
           "baseBranch":"main","worktreePath":format!("synthetic://dev-shell/workspace/{id}"),
           "location":"project","status":"idle","sourceKind":"branch","sourceRef":null,
           "isPinned":false,"isUnread":false,"jiraIssue":null,"harness":"codex",
           "prNumber":null,"port":3000,"createdAt":1700000000000_u64,"archivedAt":null})
    }

    #[test]
    fn only_ordinary_reads_accept_bound_project_rows() {
        let request = json!({"id":ID});
        assert!(valid_response("workspace:get", &request, &row(ID)));
        assert!(!super::super::valid_workspace_response(
            "workspace:get",
            Some(ID),
            &row(ID)
        ));
        assert!(!valid_response("workspace:get", &request, &row(OTHER)));
        assert!(!project_row(&row("dev-workspace")));
        let list = json!({"projectId":"dev-project","includeArchived":true});
        let mut archived = row(OTHER);
        archived["status"] = json!("archived");
        archived["archivedAt"] = json!(1700000000999_u64);
        assert!(valid_response(
            "workspace:list",
            &list,
            &json!([row(ID), archived])
        ));
        assert!(!valid_response(
            "workspace:list",
            &list,
            &json!([row(ID), row(OTHER)])
        ));
        assert!(!valid_response(
            "workspace:list",
            &list,
            &json!([archived, archived])
        ));
        archived["worktreePath"] = Value::Null;
        assert!(!project_row(&archived));
        for (key, value) in [
            ("branch", json!("HEAD")),
            ("branch", json!("../main")),
            ("id", json!("dev-workspace")),
            ("projectId", json!("other")),
            ("status", json!("working")),
            ("status", json!("archived")),
            ("archivedAt", json!(1)),
            ("worktreePath", json!("/tmp/checkout")),
            ("worktreePath", row(OTHER)["worktreePath"].clone()),
            ("port", Value::Null),
            ("sourceRef", json!("main")),
            ("sourceKind", json!("pr")),
            ("isPinned", json!(true)),
            ("unexpected", json!(true)),
        ] {
            let mut changed = row(ID);
            changed[key] = value;
            assert!(
                !valid_response("workspace:get", &request, &changed),
                "{key}"
            );
        }
    }

    #[test]
    fn create_requires_one_committed_event_then_identical_chunk() {
        let activity = RendererActivity::default();
        let mut op = Operation::new(
            1,
            "workspace:create",
            &json!({"location":"project","name":"Project sample"}),
        )
        .unwrap();
        assert_eq!(op.owner(), "main:1");
        let kind = StreamKind::WorkspaceCreate;
        let chunk = json!({"kind":"created","workspace":row(ID)});
        let event = json!({"workspace":row(ID)});
        assert!(!op.chunk(&kind, &chunk, &activity));
        assert!(!op.accept("workspace:updated", &event, Some(&activity)));
        assert!(!op.accept(
            "workspace:created",
            &json!({"workspace":row(ID),"extra":0}),
            Some(&activity)
        ));
        assert!(op.accept("workspace:created", &event, Some(&activity)));
        assert!(!op.accept("workspace:created", &event, Some(&activity)));
        assert!(!op.chunk(
            &kind,
            &json!({"kind":"created","workspace":row(OTHER)}),
            &activity
        ));
        assert!(!op.complete());
        assert!(op.chunk(&kind, &chunk, &activity));
        assert!(op.complete());
        assert!(!op.chunk(&kind, &chunk, &activity));
    }

    #[test]
    fn archive_and_restore_require_scoped_events_for_the_admitted_row() {
        let activity = RendererActivity::default();
        let req = json!({"id":ID});
        let mut archive = Operation::new(2, "workspace:archiveStream", &req).unwrap();
        assert_eq!(archive.owner(), "main:2");
        let kind = StreamKind::WorkspaceArchive;
        let complete = json!({"kind":"phase","phase":"complete","message":"Workspace archived"});
        assert!(!archive.chunk(&kind, &complete, &activity));
        for id in [ID, OTHER] {
            let event = json!({"workspaceId":id,"worktreePath":row(OTHER)["worktreePath"]});
            assert!(!archive.accept("workspace:archived", &event, Some(&activity)));
        }
        let event = json!({"workspaceId":ID,"worktreePath":row(ID)["worktreePath"]});
        assert!(archive.accept("workspace:archived", &event, Some(&activity)));
        assert!(archive.chunk(&kind, &complete, &activity));
        assert!(!archive.chunk(&kind, &complete, &activity));
        let mut restore = Operation::new(3, "workspace:restore", &req).unwrap();
        assert!(!restore.response(&row(ID), None, &activity));
        assert!(!restore.accept(
            "workspace:status",
            &json!({"workspaceId":OTHER,"status":"idle"}),
            Some(&activity)
        ));
        assert!(restore.accept(
            "workspace:status",
            &json!({"workspaceId":ID,"status":"idle"}),
            Some(&activity)
        ));
        assert!(!restore.response(&row(OTHER), None, &activity));
        assert!(restore.response(&row(ID), None, &activity));
    }

    #[test]
    fn feed_replacement_drains_committed_restore_without_delivery_or_evidence() {
        use std::sync::Arc;
        use tauri::ipc::Channel;
        let state = ManagedDevShell::default();
        let (_temp, grant) = super::super::workspace_review::tests::marker("hello\n");
        assert!(state.workspace_review.set(Arc::new(grant)).is_ok());
        let register = |id| {
            state.register_event_feed(
                "main",
                id,
                Channel::new(|_| panic!("stale restore delivered")),
            )
        };
        register("first").unwrap();
        let feed = state.chat_feed("main").unwrap();
        let mut restore = Operation::new(feed, "workspace:restore", &json!({"id":ID})).unwrap();
        let event = json!({"owner":restore.owner(),"event":"workspace:status","payload":{"workspaceId":ID,"status":"idle"}});
        let committed = row(ID);
        register("second").unwrap();
        assert!(state.require_chat_feed("main", feed).is_err());
        let feeds = state.event_feeds.lock().unwrap();
        let main = feeds.get("main");
        let activity = &state.renderer_activity;
        let mut forged = event.clone();
        forged["owner"] = json!(format!("main:{}", main.unwrap().registration));
        assert!(!restore.deliver(&forged, main, activity));
        assert!(!restore.response(&committed, main, activity));
        assert!(restore.deliver(&event, main, activity));
        assert!(!restore.deliver(&event, main, activity));
        assert!(!restore.response(&row(OTHER), main, activity));
        assert!(restore.response(&committed, main, activity));
        #[cfg(feature = "workflow-comparison")]
        assert_eq!(state.project_folder_evidence(ID), Some([0; 6]));
    }
}
