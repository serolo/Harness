use clap::{ArgGroup, Args, Subcommand};
use harness_protocol::Method;
use serde_json::{Value, json};

#[derive(Subcommand)]
pub enum Workspace {
    /// List workspaces in the specified project
    List {
        #[arg(long)]
        project: String,
    },
    /// Inspect one workspace without changing Desktop selection
    Get(Target),
    /// Create a workspace and wait for checkout and selected setup steps
    Create(Create),
    /// Run configured Setup in an existing workspace with Desktop approval
    #[command(alias = "run-setup")]
    Setup {
        #[command(flatten)]
        target: Target,
        #[arg(long, conflicts_with = "setup")]
        default: bool,
        /// Saved startup names in order after project Setup
        #[arg(long)]
        setup: Vec<String>,
        /// Wait for the last named step on IPv4 loopback
        #[arg(long, requires="setup", value_parser=clap::value_parser!(u16).range(1024..))]
        ready_port: Option<u16>,
    },
    /// Navigate Desktop to this workspace
    Open(Target),
    /// Ask Desktop to preview and confirm archival
    Archive(Target),
}

#[derive(Args)]
pub struct Target {
    #[arg(long)]
    project: String,
    workspace_id: String,
}

#[derive(Args)]
#[command(group(ArgGroup::new("source").required(true).args(["base","jira","pr","current"])))]
pub struct Create {
    #[arg(long)]
    project: String,
    /// Base ref for a new isolated checkout
    #[arg(long)]
    base: Option<String>,
    /// Override the generated branch name for a manual checkout
    #[arg(long, requires = "base")]
    branch: Option<String>,
    /// Jira issue key or URL to resolve in Desktop
    #[arg(long)]
    jira: Option<String>,
    /// GitHub pull request number
    #[arg(long,value_parser=clap::value_parser!(u32).range(1..=2147483647))]
    pr: Option<u32>,
    /// Use the project checkout instead of creating a worktree
    #[arg(long)]
    current: bool,
    /// Set a workspace display name
    #[arg(long)]
    name: Option<String>,
    /// Select a saved setup script by name. Repeat for multiple steps
    #[arg(long)]
    setup: Vec<String>,
    /// Wait for the final named script to listen on this loopback port
    #[arg(long, requires="setup", value_parser=clap::value_parser!(u16).range(1024..))]
    ready_port: Option<u16>,
    /// Explicitly select an empty list of setup steps
    #[arg(long, conflicts_with = "setup")]
    no_setup: bool,
    /// Wait for creation (the default for this protocol version)
    #[arg(long)]
    wait: bool,
}

impl Workspace {
    pub fn params(self) -> (Method, Value) {
        let target = |t: Target| json!({"projectId":t.project,"workspaceId":t.workspace_id});
        match self {
            Self::List { project } => (Method::WorkspaceList, json!({"projectId":project})),
            Self::Get(t) => (Method::WorkspaceGet, target(t)),
            Self::Open(t) => (Method::WorkspaceOpen, target(t)),
            Self::Archive(t) => (Method::WorkspaceArchive, target(t)),
            Self::Setup {
                target: t,
                default,
                setup,
                ready_port,
            } => {
                let mut p = target(t);
                if default {
                    p["default"] = json!(true);
                }
                if !setup.is_empty() {
                    p["setup"] = json!(setup);
                }
                if let Some(port) = ready_port {
                    p["readyPort"] = json!(port);
                }
                (Method::WorkspaceSetup, p)
            }
            Self::Create(c) => {
                let mut p = json!({"projectId":c.project});
                for (key, value) in [
                    ("base", c.base),
                    ("branch", c.branch),
                    ("jira", c.jira),
                    ("name", c.name),
                ] {
                    if let Some(s) = value {
                        p[key] = Value::String(s);
                    }
                }
                if let Some(pr) = c.pr {
                    p["pr"] = json!(pr);
                }
                if let Some(port) = c.ready_port {
                    p["readyPort"] = json!(port);
                }
                if c.current {
                    p["current"] = Value::Bool(true);
                }
                // An absent setup field preserves Desktop defaults. An empty array overrides them.
                if c.no_setup || !c.setup.is_empty() {
                    p["setup"] = json!(c.setup);
                }
                (Method::WorkspaceCreate, p)
            }
        }
    }
}
