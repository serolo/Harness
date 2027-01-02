//! Interactive sessions have fixed executables, no renderer-supplied arguments,
//! and the selected checkout as their initial working directory.
use super::{new_id, Library};
use crate::pty::Pty;
use serde::{Deserialize, Serialize};
use std::{
    env, fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::Command,
};

#[derive(Copy, Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Claude,
    Codex,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct AgentSession {
    id: String,
    workspace: String,
    provider: Provider,
    token: String,
}

pub(super) struct Agent {
    session: AgentSession,
    checkout: std::sync::Arc<crate::repo::Repo>,
    terminal: Pty,
}

const UNAVAILABLE: &str = "Session unavailable. Process status unknown.";
const CODEX_APP: &str =
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS";

// Finder launches do not source shell profiles. Never search the project,
// relative PATH entries, or a repository-local node_modules directory.
fn bin_dirs(home: &Path) -> Vec<PathBuf> {
    let mut dirs = vec![
        home.join(".local/bin"),
        "/opt/homebrew/bin".into(),
        "/usr/local/bin".into(),
        "/Applications/Codex.app/Contents/Resources".into(),
        CODEX_APP.into(),
    ];
    let mut versions = Vec::new();
    if let Ok(entries) = fs::read_dir(home.join(".nvm/versions/node")) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(version) = name.to_str().and_then(|v| v.strip_prefix('v')) else {
                continue;
            };
            let Ok(parts) = version
                .split('.')
                .map(str::parse::<u32>)
                .collect::<Result<Vec<_>, _>>()
            else {
                continue;
            };
            if parts.len() == 3 {
                versions.push((parts, entry.path().join("bin")));
            }
        }
    }
    versions.sort_unstable_by(|a, b| b.0.cmp(&a.0));
    dirs.extend(versions.into_iter().map(|(_, path)| path));
    dirs.extend(["/usr/bin", "/bin", "/usr/sbin", "/sbin"].map(PathBuf::from));
    dirs
}

impl Provider {
    fn command(self, home: &Path, root: &Path, source: &Path) -> Result<Command, String> {
        let name = match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
        };
        let dirs = bin_dirs(home);
        let executable = dirs.iter().map(|dir|dir.join(name)).find(|path| {
            path.metadata().is_ok_and(|m|m.is_file() && m.permissions().mode() & 0o111!=0)
                && path.canonicalize().is_ok_and(|p|!p.starts_with(root) && !p.starts_with(source))
        }).ok_or_else(|| {
            format!("Could not find {name}. Install the CLI in ~/.local/bin or a Homebrew bin directory, then try again.")
        })?;
        let mut cmd = Command::new(executable);
        // Request interactive permission policies for this launch only. A
        // user's standalone CLI may default to bypassing approvals.
        match self {
            Self::Codex => cmd.args([
                "--sandbox",
                "workspace-write",
                "--ask-for-approval",
                "on-request",
            ]),
            Self::Claude => cmd.args(["--permission-mode", "manual"]),
        };
        cmd.env(
            "PATH",
            env::join_paths(dirs).map_err(|_| "Invalid CLI search path.")?,
        )
        .env("PWD", root)
        .env("TERM", "xterm-256color")
        .env("COLORTERM", "truecolor")
        .env("TERM_PROGRAM", "Harness Local")
        .env_remove("CLAUDECODE")
        .env_remove("CODEX_THREAD_ID")
        .env_remove("CODEX_INTERNAL_ORIGINATOR_OVERRIDE");
        Ok(cmd)
    }
}

fn size(cols: u16, rows: u16) -> Result<(), String> {
    if !(2..=1000).contains(&cols) || !(1..=500).contains(&rows) {
        return Err("Unsupported terminal dimensions.".into());
    }
    Ok(())
}

impl Library {
    pub fn has_agents(&self) -> bool {
        !self.agents.is_empty()
    }

    pub fn start_agent(
        &mut self,
        id: &str,
        workspace: &str,
        provider: Provider,
        cols: u16,
        rows: u16,
    ) -> Result<AgentSession, String> {
        size(cols, rows)?;
        let repo = self.checkout(id, workspace)?;
        if self.agents.iter().any(|a| {
            a.session.id == id && a.session.workspace == workspace && a.session.provider == provider
        }) {
            return Err("This agent is already running.".into());
        }
        if self.agents.len() >= 2 {
            return Err(
                "Two sessions are already active. Stop one before starting another.".into(),
            );
        }
        let home = env::var_os("HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .ok_or("Home directory unavailable.")?;
        let cmd = provider.command(&home, repo.path(), self.active(id)?.path())?;
        let terminal = Pty::spawn(cmd, repo.agent_root()?, cols, rows)?;
        let session = AgentSession {
            id: id.into(),
            workspace: workspace.into(),
            provider,
            token: new_id(),
        };
        self.agents.push(Agent {
            session: session.clone(),
            checkout: repo,
            terminal,
        });
        Ok(session)
    }

    fn index(&self, session: &AgentSession) -> Result<usize, String> {
        self.agents
            .iter()
            .position(|a| &a.session == session)
            .ok_or_else(|| UNAVAILABLE.into())
    }

    pub fn read_agent(&mut self, session: &AgentSession) -> Result<(Vec<u8>, Option<i32>), String> {
        let index = self.index(session)?;
        let result = self.agents[index].terminal.read();
        if !matches!(&result, Ok((_, None))) {
            self.agents.swap_remove(index);
        }
        result
    }

    pub fn write_agent(&mut self, session: &AgentSession, data: &str) -> Result<(), String> {
        if data.len() > 65536 {
            return Err("Too much input at once.".into());
        }
        let index = self.index(session)?;
        // A view switch never changes the pinned launch directory. Keep
        // output and explicit Stop available even if that directory moved.
        self.agents[index].checkout.agent_root()?;
        self.agents[index].terminal.write(data.as_bytes())
    }

    pub fn resize_agent(
        &mut self,
        session: &AgentSession,
        cols: u16,
        rows: u16,
    ) -> Result<(), String> {
        size(cols, rows)?;
        let index = self.index(session)?;
        self.agents[index].terminal.resize(cols, rows)
    }

    pub fn stop_agent(&mut self, session: &AgentSession) -> Result<(), String> {
        let index = self.index(session)?;
        self.agents.swap_remove(index);
        Ok(())
    }

    pub fn stop_all(&mut self) {
        self.agents.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fixed_cli_discovery_ignores_project_executables_and_requests_permissions() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let root = home.join("repo");
        let bin = home.join(".local/bin");
        fs::create_dir(&root).unwrap();
        fs::create_dir_all(&bin).unwrap();
        for (name, provider) in [("claude", Provider::Claude), ("codex", Provider::Codex)] {
            for dir in [&root, &bin] {
                fs::copy("/bin/cat", dir.join(name)).unwrap();
            }
            let cmd = provider.command(&home, &root, &root).unwrap();
            assert_eq!(cmd.get_program(), bin.join(name));
            let expected: &[&str] = match provider {
                Provider::Codex => &[
                    "--sandbox",
                    "workspace-write",
                    "--ask-for-approval",
                    "on-request",
                ],
                Provider::Claude => &["--permission-mode", "manual"],
            };
            assert!(cmd.get_args().eq(expected.iter().copied()));
        }
    }
    #[test]
    fn rejects_stale_sessions_and_invalid_requests_before_launch() {
        let temp = tempfile::tempdir().unwrap();
        let mut lib = Library::load(temp.path().join("projects.json")).unwrap();
        assert!(lib
            .start_agent("missing", "w", Provider::Codex, 80, 24)
            .is_err());
        assert!(size(0, 24).is_err());
        assert!(size(80, 501).is_err());
        let stale = AgentSession {
            id: "r".into(),
            workspace: "w".into(),
            provider: Provider::Codex,
            token: "stale".into(),
        };
        assert!(lib.write_agent(&stale, "hello").is_err());
        assert!(lib.resize_agent(&stale, 80, 24).is_err());
        assert!(lib.read_agent(&stale).is_err());
        assert!(lib.stop_agent(&stale).is_err());
        assert!(!lib.has_agents());
    }
}
