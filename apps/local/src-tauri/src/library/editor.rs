use super::{new_id, Library};
use crate::repo::Edit;

const STALE: &str = "Reopen the file to start a new edit.";

pub(super) struct ActiveEdit {
    token: String,
    id: String,
    workspace: String,
    path: String,
    edit: Edit,
}

impl Library {
    pub fn is_editing(&self) -> bool {
        self.editor.is_some()
    }

    fn check_target(&self, id: &str, workspace: &str, path: &str) -> Result<(), String> {
        if path.is_empty() || self.active_workspace(id, workspace)?.file != path {
            return Err(STALE.into());
        }
        Ok(())
    }

    pub fn begin_edit(
        &mut self,
        id: &str,
        workspace: &str,
        path: &str,
        expected: &str,
    ) -> Result<String, String> {
        if self.is_editing() {
            return Err("Finish editing first.".into());
        }
        self.check_target(id, workspace, path)?;
        let edit = self.checkout(id, workspace)?.begin_edit(path, expected)?;
        let token = new_id();
        self.editor = Some(ActiveEdit {
            token: token.clone(),
            id: id.into(),
            workspace: workspace.into(),
            path: path.into(),
            edit,
        });
        Ok(token)
    }

    fn session(&self, token: &str) -> Result<&ActiveEdit, String> {
        self.editor
            .as_ref()
            .filter(|e| e.token == token)
            .ok_or_else(|| STALE.into())
    }

    pub fn save_edit(&mut self, token: &str, contents: &str) -> Result<(), String> {
        let active = self.session(token)?;
        self.check_target(&active.id, &active.workspace, &active.path)?;
        let repo = self.checkout(&active.id, &active.workspace)?;
        self.editor
            .as_mut()
            .ok_or(STALE)?
            .edit
            .save(&repo, contents)
    }

    pub fn end_edit(&mut self, token: &str) -> Result<(), String> {
        self.session(token)?;
        self.reset_editor();
        Ok(())
    }

    pub fn reset_editor(&mut self) {
        self.editor = None;
    }
}

#[cfg(test)]
mod tests {
    use super::Library;
    use std::fs;

    #[test]
    fn edits_are_bound_to_the_current_selection_and_revoked_on_close_or_reload() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap().join("checkout");
        fs::create_dir_all(root.join(".git/refs/heads")).unwrap();
        fs::create_dir(root.join(".git/objects")).unwrap();
        fs::write(root.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::write(root.join("notes"), "first").unwrap();
        let profile = temp.path().join("projects.json");
        let mut lib = Library::load(profile.clone()).unwrap();
        let id = lib.add(&root).unwrap();
        let ws = lib.saved.projects[0].active_workspace.clone();
        assert!(lib.begin_edit(&id, &ws, "notes", "first").is_err());
        lib.navigate(&id, &ws, "", "notes").unwrap();
        assert!(lib.begin_edit(&id, "another", "notes", "first").is_err());
        let token = lib.begin_edit(&id, &ws, "notes", "first").unwrap();
        assert!(lib.begin_edit(&id, &ws, "notes", "first").is_err());
        assert!(lib.end_edit("invalid").is_err());
        assert!(lib.save_edit("invalid", "wrong").is_err());
        lib.save_edit(&token, "second").unwrap();
        lib.save_edit(&token, "third").unwrap();
        lib.end_edit(&token).unwrap();
        let second = lib.begin_edit(&id, &ws, "notes", "third").unwrap();
        assert!(lib.save_edit(&token, "fourth").is_err());
        lib.reset_editor();
        assert!(lib.save_edit(&second, "fourth").is_err());
        assert_eq!(fs::read_to_string(root.join("notes")).unwrap(), "third");
        assert!(!fs::read_to_string(profile).unwrap().contains("third"));
    }
}
