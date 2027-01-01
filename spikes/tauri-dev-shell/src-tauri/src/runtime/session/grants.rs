//! Only collecting the successful reply can grant a list or archive preview.
use super::{Operation, State};
use crate::{diff, runtime::workspace};

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub(super) enum Access {
    #[default]
    None,
    Workspace,
    List(u64),
    File(u64),
    Preview,
    Archive,
    Mutation,
    Denied,
}

impl State {
    pub(super) fn classify(&self, op: &Operation) -> Access {
        let Operation::Service(name, p) = op else {
            return Access::None;
        };
        match *name {
            diff::QUERY | diff::FILE => {
                let Some(ticket) = p["ticket"]
                    .as_u64()
                    .filter(|v| *v > self.latest_diff && *v <= diff::MAX_SAFE)
                else {
                    return Access::Denied;
                };
                if p["feed"].as_u64() != Some(self.scope.feed) {
                    return Access::Denied;
                }
                if *name == diff::QUERY {
                    return Access::List(ticket);
                }
                match p["list"].as_u64() {
                    Some(list) if self.listed == Some(list) => Access::File(ticket),
                    _ => Access::Denied,
                }
            }
            "workspace:update" if p["renameBranch"] == true && p.get("name").is_some() => {
                Access::Mutation
            }
            "workspace:archivePreview" => Access::Preview,
            "workspace:create" | "workspace:restore" => Access::Mutation,
            "workspace:archive" => {
                if self.preview_ready {
                    Access::Archive
                } else {
                    Access::Denied
                }
            }
            route if workspace::accepts(route) => Access::Workspace,
            _ => Access::None,
        }
    }
    pub(super) fn admit(&mut self, access: Access) {
        match access {
            Access::List(ticket) => {
                self.latest_diff = ticket;
                self.listed = None;
            }
            Access::File(ticket) => self.latest_diff = ticket,
            Access::Archive | Access::Mutation => {
                self.preview_ready = false;
                self.listed = None;
            }
            Access::Preview => self.preview_ready = false,
            _ => return,
        }
        self.pending.retain(|_, item| {
            !matches!(
                (access, item.access),
                (
                    Access::List(_) | Access::Archive | Access::Mutation,
                    Access::File(_) | Access::List(_)
                ) | (Access::File(_), Access::File(_))
                    | (
                        Access::Preview | Access::Archive | Access::Mutation,
                        Access::Preview
                    )
            )
        });
    }
    pub(super) fn clear_grants(&mut self) {
        self.preview_ready = false;
        self.listed = None;
        self.latest_diff = 0;
    }
}
