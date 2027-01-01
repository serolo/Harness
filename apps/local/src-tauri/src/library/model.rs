//! Saved navigation is data only. Relative paths must still go through Repo
//! whenever used, including when the last workspace is restored.
use super::INVALID;
use crate::repo::{visible, MAX_DEPTH};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

pub(super) const PROJECT_LIMIT: usize = 32;
pub(super) const WORKSPACE_LIMIT: usize = 32;
const VERSION: u8 = 2;

pub(super) fn new_id() -> String {
    format!("{:032x}", rand::random::<u128>())
}

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Theme {
    Dark,
    Light,
    System,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    theme: Theme,
    #[serde(deserialize_with = "font_size")]
    font_size: u8,
    wrap: bool,
}

fn font_size<'de, D: serde::Deserializer<'de>>(input: D) -> Result<u8, D::Error> {
    match u8::deserialize(input)? {
        n @ 11..=22 => Ok(n),
        _ => Err(serde::de::Error::custom(
            "Choose a font size from 11 to 22.",
        )),
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: Theme::Dark,
            font_size: 13,
            wrap: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub(super) struct Workspace {
    pub id: String,
    pub name: String,
    pub folder: String,
    pub file: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree: Option<super::worktrees::Worktree>,
}

impl Workspace {
    pub fn new(name: String) -> Self {
        Self {
            id: new_id(),
            name,
            folder: String::new(),
            file: String::new(),
            worktree: None,
        }
    }

    pub fn valid_location(folder: &str, file: &str) -> bool {
        if folder.len() > libc::PATH_MAX as usize || file.len() > libc::PATH_MAX as usize {
            return false;
        }
        if !folder.is_empty()
            && (folder.split('/').count() > MAX_DEPTH || !folder.split('/').all(visible))
        {
            return false;
        }
        if file.is_empty() {
            return true;
        }
        let (parent, name) = file.rsplit_once('/').unwrap_or(("", file));
        !file.starts_with('/') && parent == folder && visible(name)
    }
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Project {
    pub id: String,
    pub path: PathBuf,
    pub identity: (u64, u64),
    pub workspaces: Vec<Workspace>,
    pub active_workspace: String,
}

impl Project {
    pub fn new(id: String, path: PathBuf, identity: (u64, u64)) -> Self {
        let first = Workspace::new("Main".into());
        Self {
            id,
            path,
            identity,
            active_workspace: first.id.clone(),
            workspaces: vec![first],
        }
    }

    pub fn workspace_index(&self, id: &str) -> Result<usize, String> {
        self.workspaces
            .iter()
            .position(|w| w.id == id)
            .ok_or_else(|| "This workspace is unavailable.".into())
    }

    pub fn checked_name(&self, name: &str, except: Option<&str>) -> Result<String, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() || name.chars().any(char::is_control) || trimmed.chars().count() > 64
        {
            return Err("Use a workspace name with 1 to 64 characters.".into());
        }
        let key = trimmed.to_lowercase();
        if self
            .workspaces
            .iter()
            .any(|w| Some(w.id.as_str()) != except && w.name.to_lowercase() == key)
        {
            return Err("This repository already has a workspace with that name.".into());
        }
        Ok(trimmed.into())
    }

    fn valid(&self) -> bool {
        self.path.is_absolute()
            && valid_id(&self.id)
            && self.workspaces.len() <= WORKSPACE_LIMIT
            && self
                .workspaces
                .iter()
                .any(|w| w.id == self.active_workspace && w.worktree.is_none())
            && self.workspaces.iter().enumerate().all(|(i, w)| {
                valid_id(&w.id)
                    && w.worktree
                        .as_ref()
                        .is_none_or(|tree| tree.valid() && w.folder.is_empty() && w.file.is_empty())
                    && !self.workspaces[..i].iter().any(|prev| prev.id == w.id)
                    && self.checked_name(&w.name, Some(&w.id)).as_ref() == Ok(&w.name)
                    && Workspace::valid_location(&w.folder, &w.file)
            })
    }
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub(super) struct Saved {
    version: u8,
    pub projects: Vec<Project>,
    pub selected: Option<String>,
    pub settings: Settings,
}

impl Default for Saved {
    fn default() -> Self {
        Self {
            version: VERSION,
            projects: Vec::new(),
            selected: None,
            settings: Settings::default(),
        }
    }
}

// Require either the complete new format or the exact original shape. A
// damaged versioned file must never be interpreted as an empty workspace.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LegacyProject {
    id: String,
    path: PathBuf,
    identity: (u64, u64),
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum OnDisk {
    Current(Saved),
    Legacy {
        projects: Vec<LegacyProject>,
        selected: Option<String>,
    },
}

impl Saved {
    pub fn load(input: impl std::io::Read) -> Result<Self, String> {
        let saved = match serde_json::from_reader(input).map_err(|_| INVALID)? {
            OnDisk::Current(saved) => saved,
            OnDisk::Legacy { projects, selected } => Self {
                projects: projects
                    .into_iter()
                    .map(|p| Project::new(p.id, p.path, p.identity))
                    .collect(),
                selected,
                ..Self::default()
            },
        };
        if saved.version != VERSION
            || saved.projects.len() > PROJECT_LIMIT
            || saved
                .selected
                .as_ref()
                .is_some_and(|id| !saved.projects.iter().any(|p| &p.id == id))
            || saved.projects.iter().enumerate().any(|(i, p)| {
                !p.valid()
                    || saved.projects[..i]
                        .iter()
                        .any(|prev| prev.id == p.id || prev.path == p.path)
            })
        {
            return Err(INVALID.into());
        }
        Ok(saved)
    }
}
