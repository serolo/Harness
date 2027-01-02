//! Only native selections create registrations. A saved path alone cannot
//! authorize a different checkout after a rename or replacement.
use crate::repo::{Head, Repo};
mod agents;
pub use agents::{AgentSession, Provider};
mod editor;
mod model;
mod worktrees;
pub use model::Settings;
use model::{new_id, Project, Saved, Workspace, PROJECT_LIMIT, WORKSPACE_LIMIT};
use serde_json::{json, Value};
use std::{
    fs::OpenOptions,
    io::{ErrorKind, Read},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    sync::Arc,
};
use tempfile::NamedTempFile;
pub use worktrees::Change;

const MAX_BYTES: u64 = 512 * 1024;
const INVALID: &str = "Cannot read the saved project list. The original has been preserved.";
const SAVE: &str = "Could not save your projects. Check available space and folder permissions.";
const MISSING: &str = "This repository is unavailable. Open the folder again to reconnect.";

impl Project {
    fn reopen(&self) -> Result<Repo, String> {
        let repo = Repo::open(&self.path)?;
        if repo.identity() != self.identity {
            return Err(MISSING.into());
        }
        Ok(repo)
    }
}

pub struct Library {
    file: PathBuf,
    saved: Saved,
    refresh_cursor: usize,
    index_cursors: [usize; PROJECT_LIMIT],
    repo: Option<Arc<Repo>>,
    editor: Option<editor::ActiveEdit>,
    agents: Vec<agents::Agent>,
}

impl Library {
    pub fn load(file: PathBuf) -> Result<Self, String> {
        let saved: Saved = match OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(&file)
        {
            Ok(input) => {
                let meta = input.metadata().map_err(|_| INVALID)?;
                if !meta.is_file() || meta.len() > MAX_BYTES {
                    return Err(INVALID.into());
                }
                Saved::load(input.take(MAX_BYTES + 1))?
            }
            Err(e) if e.kind() == ErrorKind::NotFound => Saved::default(),
            Err(_) => return Err(INVALID.into()),
        };
        let repo = saved
            .projects
            .iter()
            .find(|p| Some(&p.id) == saved.selected.as_ref())
            .and_then(|p| p.reopen().ok());
        Ok(Self {
            file,
            saved,
            refresh_cursor: 0,
            index_cursors: [0; PROJECT_LIMIT],
            repo: repo.map(Arc::new),
            editor: None,
            agents: Vec::new(),
        })
    }

    // Replace the file atomically before exposing changes to the renderer.
    fn save(&mut self, next: Saved) -> Result<(), String> {
        let mut temp = NamedTempFile::new_in(self.file.parent().ok_or(SAVE)?).map_err(|_| SAVE)?;
        serde_json::to_writer(&mut temp, &next).map_err(|_| SAVE)?;
        if temp.as_file().metadata().map_err(|_| SAVE)?.len() > MAX_BYTES {
            return Err(
                "The project list is full. Remove an unused workspace and try again.".into(),
            );
        }
        temp.as_file().sync_all().map_err(|_| SAVE)?;
        temp.persist(&self.file).map_err(|_| SAVE)?;
        self.saved = next;
        Ok(())
    }

    pub fn add(&mut self, path: &Path) -> Result<String, String> {
        let repo = Repo::open(path)?;
        let path = path.to_owned();
        let identity = repo.identity();
        let mut next = self.saved.clone();
        let previous = next
            .projects
            .iter()
            .position(|p| p.path == path)
            .map(|i| next.projects.remove(i));
        if next.projects.len() >= PROJECT_LIMIT {
            return Err("Forget a project before opening more than 32 repositories.".into());
        }
        // Selecting a replacement grants access but does not authorize
        // discarding workspaces attached to the previous checkout.
        let project = match previous {
            Some(p) if p.identity != identity => {
                return Err("A different repository now occupies this folder. Forget the old entry first if you want to remove its saved workspaces.".into());
            }
            Some(p) => p,
            None => Project::new(new_id(), path, identity),
        };
        let id = project.id.clone();
        next.projects.insert(0, project);
        next.selected = Some(id.clone());
        self.save(next)?;
        self.repo = Some(Arc::new(repo));
        Ok(id)
    }

    pub fn selected(&self) -> Option<&str> {
        self.saved.selected.as_deref()
    }

    pub fn select(&mut self, id: &str) -> Result<(), String> {
        let repo = self
            .saved
            .projects
            .iter()
            .find(|p| p.id == id)
            .ok_or(MISSING)?
            .reopen()?;
        if self.selected() != Some(id) {
            let mut next = self.saved.clone();
            next.selected = Some(id.into());
            self.save(next)?;
        }
        self.repo = Some(Arc::new(repo));
        Ok(())
    }

    pub fn active(&self, id: &str) -> Result<&Arc<Repo>, String> {
        if self.selected() != Some(id) {
            return Err(MISSING.into());
        }
        self.repo.as_ref().ok_or_else(|| MISSING.into())
    }

    pub fn forget(&mut self, id: &str) -> Result<(), String> {
        let mut next = self.saved.clone();
        let index = next
            .projects
            .iter()
            .position(|p| p.id == id)
            .ok_or(MISSING)?;
        next.projects.remove(index);
        let active = self.selected() == Some(id);
        if active {
            next.selected = None;
        }
        self.save(next)?;
        if active {
            self.repo = None;
        }
        Ok(())
    }

    fn update_project(
        &mut self,
        id: &str,
        change: impl FnOnce(&mut Project) -> Result<(), String>,
    ) -> Result<(), String> {
        let repo = self.active(id)?;
        let mut next = self.saved.clone();
        let project = next
            .projects
            .iter_mut()
            .find(|p| p.id == id)
            .ok_or(MISSING)?;
        if repo.head().is_none() {
            return Err(MISSING.into());
        }
        change(project)?;
        self.save(next)
    }

    pub fn create_workspace(&mut self, id: &str, name: &str) -> Result<(), String> {
        self.update_project(id, |project| {
            if project.workspaces.len() >= WORKSPACE_LIMIT {
                return Err(
                    "Remove a workspace before creating more than 32 in this repository.".into(),
                );
            }
            let workspace = Workspace::new(project.checked_name(name, None)?);
            project.active_workspace = workspace.id.clone();
            project.workspaces.push(workspace);
            Ok(())
        })
    }

    pub fn rename_workspace(
        &mut self,
        id: &str,
        workspace: &str,
        name: &str,
    ) -> Result<(), String> {
        self.update_project(id, |project| {
            let index = project.workspace_index(workspace)?;
            project.workspaces[index].name = project.checked_name(name, Some(workspace))?;
            Ok(())
        })
    }

    pub fn select_workspace(&mut self, id: &str, workspace: &str) -> Result<(), String> {
        let project = self
            .saved
            .projects
            .iter()
            .find(|p| p.id == id)
            .ok_or(MISSING)?;
        self.resolve_checkout(id, &project.workspaces[project.workspace_index(workspace)?])?;
        self.update_project(id, |project| {
            project.active_workspace = workspace.into();
            Ok(())
        })
    }

    pub fn remove_workspace(&mut self, id: &str, workspace: &str) -> Result<(), String> {
        self.update_project(id, |project| {
            let index = project.workspace_index(workspace)?;
            if project.workspaces[index].worktree.is_some() {
                return Err("Removing isolated worktrees is not supported.".into());
            }
            let remaining = project
                .workspaces
                .iter()
                .find(|w| w.worktree.is_none() && w.id != workspace)
                .ok_or("Keep at least one workspace in this repository.")?;
            if project.active_workspace == workspace {
                project.active_workspace = remaining.id.clone();
            }
            project.workspaces.remove(index);
            Ok(())
        })
    }

    fn active_workspace(&self, id: &str, workspace: &str) -> Result<&Workspace, String> {
        let project = self
            .saved
            .projects
            .iter()
            .find(|p| p.id == id)
            .ok_or(MISSING)?;
        if self.selected() != Some(id) || project.active_workspace != workspace {
            return Err("Select this workspace first.".into());
        }
        Ok(&project.workspaces[project.workspace_index(workspace)?])
    }

    pub fn checkout(&self, id: &str, workspace: &str) -> Result<Arc<Repo>, String> {
        self.resolve_checkout(id, self.active_workspace(id, workspace)?)
    }

    // Creation and navigation are separate. If persisting the new location
    // fails, the item already exists and Create must not be retried.
    pub fn create_entry(
        &self,
        id: &str,
        workspace: &str,
        folder: &str,
        name: &str,
        directory: bool,
    ) -> Result<(), String> {
        if self.active_workspace(id, workspace)?.folder != folder {
            return Err("Refresh the workspace before creating an item here.".into());
        }
        self.checkout(id, workspace)?
            .create_entry(folder, name, directory)
    }

    pub fn navigate(
        &mut self,
        id: &str,
        workspace: &str,
        folder: &str,
        file: &str,
    ) -> Result<(), String> {
        let repo = self.checkout(id, workspace)?;
        self.update_project(id, |project| {
            if !Workspace::valid_location(folder, file) {
                return Err("Choose an item in this folder.".into());
            }
            // Verify the path using the same pinned handle and checks as
            // the preview. Persist names only, never file contents.
            if file.is_empty() {
                repo.list(folder)?;
            } else {
                repo.read(file)?;
            }
            let index = project.workspace_index(workspace)?;
            let active = &mut project.workspaces[index];
            active.folder = folder.into();
            active.file = file.into();
            Ok(())
        })
    }

    pub fn settings(&mut self, settings: Settings) -> Result<(), String> {
        let mut next = self.saved.clone();
        next.settings = settings;
        self.save(next)
    }

    // Budget config, root, HEAD and ref queries plus one per linked index. Always fit
    // the selected project and at least one full background project. Rotate
    // whole projects so we can share their ref query without caching readiness.
    fn refresh_costs(&mut self) -> Vec<u32> {
        let projects = &self.saved.projects;
        let mut costs = vec![0; projects.len()];
        const PROJECT_QUERIES: usize = 4;
        const CAPACITY: usize = 2 * (WORKSPACE_LIMIT - 1 + PROJECT_QUERIES);
        let mut capacity = CAPACITY;
        let cost = |p: &Project| {
            let indexes = p.workspaces.iter().filter(|w| w.worktree.is_some()).count();
            if indexes == 0 {
                0
            } else {
                // Even small projects need time to finish all shared Git
                // queries before their first index can make progress.
                (indexes + PROJECT_QUERIES).max(CAPACITY / 4)
            }
        };
        if let Some(i) = projects
            .iter()
            .position(|p| Some(p.id.as_str()) == self.selected())
        {
            let selected = cost(&projects[i]);
            costs[i] = selected as u32;
            capacity -= selected;
        }
        for offset in 0..projects.len() {
            let i = (self.refresh_cursor + offset) % projects.len();
            if costs[i] != 0 {
                continue;
            }
            let next = cost(&projects[i]);
            if next > capacity {
                self.refresh_cursor = i;
                break;
            }
            costs[i] = next as u32;
            capacity -= next;
        }
        costs
    }

    pub fn state(&mut self) -> Value {
        let mut projects = Vec::new();
        let refresh_end = std::time::Instant::now() + std::time::Duration::from_secs(3);
        let costs = self.refresh_costs();
        let mut remaining: u32 = costs.iter().sum();
        for (i, (project, cost)) in self.saved.projects.iter().zip(costs).enumerate() {
            let repo = project.reopen().ok();
            let (branch, detached) = match repo.as_ref().and_then(Repo::head) {
                Some(Head::Branch(name)) => (Some(name), None),
                Some(Head::Detached(commit)) => (None, Some(commit)),
                None => (None, None),
            };
            let now = std::time::Instant::now();
            let deadline = if cost > 0 {
                let share = refresh_end.saturating_duration_since(now) * cost / remaining;
                remaining -= cost;
                now + share
            } else {
                now
            };
            let name = project
                .path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("Repository");
            let mut cursor = self.index_cursors[i];
            let workspaces = self.workspace_state(project, repo.as_ref(), deadline, &mut cursor);
            self.index_cursors[i] = cursor;
            projects.push(json!({
                "id": project.id,
                "name": name,
                "path": project.path,
                "available": repo.is_some(),
                "branch": branch,
                "detachedCommit": detached,
                "activeWorkspace": project.active_workspace,
                "workspaces": workspaces
            }));
            if self.selected() == Some(&project.id) {
                self.repo = repo.map(Arc::new);
            }
        }
        json!({"selected":self.selected(),"projects":projects,"settings":self.saved.settings})
    }
}

#[cfg(test)]
mod creation_tests {
    use super::Library;
    use std::fs;

    #[test]
    fn creates_only_in_the_current_workspace_folder_and_restores_the_new_file() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap().join("checkout");
        fs::create_dir_all(root.join(".git/refs/heads")).unwrap();
        fs::create_dir(root.join(".git/objects")).unwrap();
        fs::write(root.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        let profile = temp.path().join("projects.json");
        let mut lib = Library::load(profile.clone()).unwrap();
        let id = lib.add(&root).unwrap();
        let ws = lib.saved.projects[0].active_workspace.clone();
        lib.create_entry(&id, &ws, "", "docs", true).unwrap();
        lib.create_workspace(&id, "Review").unwrap();
        assert!(lib.create_entry(&id, &ws, "", "wrong", false).is_err());
        lib.select_workspace(&id, &ws).unwrap();
        lib.navigate(&id, &ws, "docs", "").unwrap();
        assert!(lib.create_entry(&id, &ws, "", "wrong", false).is_err());
        assert!(!root.join("wrong").exists());
        lib.create_entry(&id, &ws, "docs", "notes.md", false)
            .unwrap();
        lib.navigate(&id, &ws, "docs", "docs/notes.md").unwrap();
        let mut restored = Library::load(profile).unwrap();
        let token = restored.begin_edit(&id, &ws, "docs/notes.md", "").unwrap();
        restored.save_edit(&token, "new text").unwrap();
        assert_eq!(
            fs::read_to_string(root.join("docs/notes.md")).unwrap(),
            "new text"
        );
    }
}
