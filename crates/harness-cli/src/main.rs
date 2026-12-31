mod batch;
mod chat;
mod control;
use control::{Operation, Question, Session, Task};
mod workspace;
use clap::{Parser, Subcommand};
use harness_protocol::{Failure, Method, Request, VERSION};
use serde_json::{Value, json};
use std::{env, process::ExitCode, time::Duration};
use uuid::Uuid;

#[derive(Parser)]
#[command(name = "harness", version, about = "Control Harness Desktop")]
struct Args {
    /// Desktop profile name, isolated from other profiles
    #[arg(long, global = true, default_value = "default")]
    profile: String,
    /// Do not start Desktop when disconnected
    #[arg(long, global = true)]
    no_start: bool,
    /// Print a single machine-readable response
    #[arg(long, global = true, conflicts_with = "jsonl")]
    json: bool,
    /// Print one compact JSON line per result
    #[arg(long, global = true)]
    jsonl: bool,
    /// Stable ID for idempotent retries of the same operation
    #[arg(long, global = true)]
    request_id: Option<String>,
    /// Maximum seconds (watch until detached, wait 600, create/clone 660, pair 300, otherwise 30)
    #[arg(long, global = true, value_parser = clap::value_parser!(u64).range(1..=3600))]
    timeout: Option<u64>,
    #[command(subcommand)]
    action: Action,
}
#[derive(Subcommand)]
enum Action {
    /// Serve approved Harness tools over MCP stdio. Pair separately with harness pair.
    Mcp,
    /// Check Desktop connectivity and pairing
    Doctor {
        /// Show scoped MCP tools and noninteractive Codex approval guidance
        #[arg(long)]
        automation: bool,
    },
    /// Request access. Compare the code on stderr with Desktop before approving.
    Pair {
        #[arg(long, default_value = "Harness CLI")]
        label: String,
        #[arg(long = "scope", default_value = "metadata", value_parser = ["metadata", "register", "remove","workspace","setup","archive","chat","history","submit","observe","stop","finish","questions","answer","tasks","run","orchestrate","scripts"])]
        scopes: Vec<String>,
        #[arg(long = "project")]
        projects: Vec<String>,
        #[arg(long, default_value_t = 86400, value_parser = clap::value_parser!(u64).range(60..=2592000))]
        expires_in: u64,
    },
    /// Manage projects with Desktop approval
    #[command(subcommand)]
    Project(Project),
    /// Manage workspaces in a granted project
    #[command(subcommand)]
    Workspace(workspace::Workspace),
    /// Discover and control saved workspace scripts
    #[command(subcommand)]
    Script(Script),
    /// Manage manual chats and send instructions
    #[command(subcommand)]
    Chat(chat::Chat),
    /// Inspect agent turns
    #[command(subcommand)]
    Session(Session),
    /// Observe changes to a granted workspace
    Watch {
        #[arg(long)]
        workspace: String,
        #[arg(long)]
        cursor: Option<String>,
    },
    /// Observe workspace creation by request ID
    #[command(subcommand)]
    Operation(Operation),
    /// Inspect or answer pending questions
    #[command(subcommand)]
    Question(Question),
    /// Inspect and run saved tasks
    #[command(subcommand)]
    Task(Task),
    /// Plan and manage bounded multi-workspace runs
    #[command(subcommand)]
    Run(batch::Run),
}
#[derive(Subcommand)]
enum Script {
    List(Target),
    Executions(Target),
    Start {
        #[command(flatten)]
        target: Target,
        #[arg(long)]
        action: String,
    },
    Stop {
        #[command(flatten)]
        target: Target,
        #[arg(long)]
        execution: String,
    },
    StopAll(Target),
}
#[derive(clap::Args)]
struct Target {
    #[arg(long)]
    project: String,
    #[arg(long)]
    workspace: String,
}
impl Script {
    fn params(self) -> (Method, Value) {
        let (method, target, mut params) = match self {
            Self::List(t) => (Method::ScriptList, t, json!({})),
            Self::Executions(t) => (Method::ScriptExecutions, t, json!({})),
            Self::Start { target, action } => {
                (Method::ScriptStart, target, json!({"actionId":action}))
            }
            Self::Stop { target, execution } => {
                (Method::ScriptStop, target, json!({"executionId":execution}))
            }
            Self::StopAll(t) => (Method::ScriptStopAll, t, json!({})),
        };
        params["projectId"] = json!(target.project);
        params["workspaceId"] = json!(target.workspace);
        (method, params)
    }
}
#[derive(Subcommand)]
enum Project {
    /// List projects included in the grant
    List,
    /// Read project metadata by ID
    Get { id: String },
    /// Register an existing Git repository
    Add { path: String },
    /// Clone a remote repository into a new directory
    Clone { url: String, path: String },
    /// Remove the registration without deleting repository files
    Remove { id: String },
}

fn path_arg(path: String) -> Result<String, Failure> {
    std::path::absolute(path)
        .ok()
        .and_then(|p| p.into_os_string().into_string().ok())
        .ok_or_else(|| Failure {
            active_turn_id: None,
            code: "invalid_request".into(),
            message: "Invalid project path".into(),
            retryable: false,
        })
}
impl Action {
    fn params(self) -> Result<(Method, Value), Failure> {
        Ok(match self {
            Self::Mcp => unreachable!("MCP owns stdio and does not issue a CLI request"),
            Self::Doctor { automation } => (
                Method::Doctor,
                if automation {
                    json!({"includeScopes":true})
                } else {
                    json!({})
                },
            ),
            Self::Pair {
                label,
                scopes,
                projects,
                expires_in,
            } => {
                let code = format!("{:06}", Uuid::new_v4().as_u128() % 1_000_000);
                eprintln!("Approve in Harness only if the pairing code matches {code}.");
                (
                    Method::Pair,
                    json!({"label":label,"code":code,"scopes":scopes,"projectIds":projects,"expiresIn":expires_in}),
                )
            }
            Self::Chat(command) => command.params()?,
            Self::Session(Session::Wait { turn, cursor }) => {
                control::watch(Method::SessionWait, "turnId", turn, cursor)
            }
            Self::Session(Session::Watch { turn, cursor }) => {
                control::watch(Method::SessionWatch, "turnId", turn, cursor)
            }
            Self::Watch { workspace, cursor } => {
                control::watch(Method::WorkspaceWatch, "workspaceId", workspace, cursor)
            }
            Self::Operation(Operation::Watch { operation, cursor }) => {
                control::watch(Method::OperationWatch, "operationId", operation, cursor)
            }
            Self::Session(Session::Stop { turn }) => (Method::SessionStop, json!({"turnId":turn})),
            Self::Session(Session::Finish { turn }) => {
                (Method::SessionFinish, json!({"turnId":turn}))
            }
            Self::Task(Task::List { workspace }) => {
                (Method::TaskList, json!({"workspaceId":workspace}))
            }
            Self::Task(Task::Status { task }) => (Method::TaskStatus, json!({"taskId":task})),
            Self::Task(Task::Run { task }) => (Method::TaskRun, json!({"taskId":task})),
            Self::Run(command) => command.params()?,
            Self::Question(command) => command.params()?,
            Self::Session(Session::Status { turn }) => {
                (Method::SessionStatus, json!({"turnId":turn}))
            }
            Self::Script(command) => command.params(),
            Self::Workspace(command) => command.params(),
            Self::Project(project) => match project {
                Project::List => (Method::ProjectList, json!({})),
                Project::Get { id } => (Method::ProjectGet, json!({"projectId":id})),
                Project::Add { path } => (Method::ProjectAdd, json!({"path":path_arg(path)?})),
                Project::Clone { url, path } => (
                    Method::ProjectClone,
                    json!({"url":url,"path":path_arg(path)?}),
                ),
                Project::Remove { id } => (Method::ProjectRemove, json!({"projectId":id})),
            },
        })
    }
}

async fn run(args: Args, id: &str) -> Result<Value, Failure> {
    let automation = matches!(args.action, Action::Doctor { automation: true });
    let (method, params) = args.action.params()?;
    let request = Request {
        version: VERSION,
        request_id: id.to_owned(),
        method,
        params,
        token: None,
    };
    if matches!(
        method,
        Method::SessionWatch
            | Method::SessionWait
            | Method::WorkspaceWatch
            | Method::OperationWatch
    ) {
        let timeout = args.timeout.map(Duration::from_secs);
        return control::observe(&args.profile, !args.no_start, timeout, request, args.json).await;
    }
    if method == Method::RunWait {
        return harness_client::wait_run(
            &args.profile,
            !args.no_start,
            Duration::from_secs(args.timeout.unwrap_or(600)),
            request,
        )
        .await;
    }
    let mut data = harness_client::call(
        &args.profile,
        !args.no_start,
        Duration::from_secs(args.timeout.unwrap_or(
            if matches!(method, Method::ProjectClone | Method::WorkspaceCreate) {
                660
            } else if method == Method::Pair {
                300
            } else {
                30
            },
        )),
        request,
        |message| {
            if args.jsonl {
                println!(
                    "{}",
                    json!({"version":VERSION,"requestId":id,"progress":message})
                );
            } else if !args.json {
                eprintln!("{message}");
            }
        },
    )
    .await?;
    if method == Method::Doctor {
        if automation {
            let doctor = serde_json::from_value(data.clone()).map_err(|_| Failure {
                code: "incompatible".into(),
                message: "Invalid Desktop response".into(),
                retryable: false,
                active_turn_id: None,
            })?;
            data["automation"] = harness_mcp::automation_report(&doctor);
        }
        data["cliVersion"] = json!(env!("CARGO_PKG_VERSION"));
        data["executable"] = json!(
            env::current_exe()
                .ok()
                .and_then(|p| p.into_os_string().into_string().ok())
        );
    }
    Ok(data)
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> ExitCode {
    let mut args = Args::try_parse().unwrap_or_else(|err| {
        let machine=env::args_os().any(|arg|arg=="--json"||arg=="--jsonl");
        if machine && err.exit_code()==2 {
            // Clap diagnostics can echo invalid arguments, including secret-looking values.
            println!("{}", json!({"version":VERSION,"ok":false,"requestId":Uuid::new_v4().to_string(),"error":{"code":"invalid_request","message":"Invalid arguments. See harness --help.","retryable":false}}));
            std::process::exit(2);
        }
        err.exit()
    });
    if matches!(args.action, Action::Mcp) {
        return match harness_mcp::serve(args.profile, !args.no_start).await {
            Ok(()) => ExitCode::SUCCESS,
            Err(reason) => {
                eprintln!("Harness MCP: {reason}");
                ExitCode::FAILURE
            }
        };
    }
    let machine = args.json || args.jsonl;
    let id = args
        .request_id
        .take()
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    match run(args, &id).await {
        Ok(data) => {
            if data.is_null() {
                return ExitCode::SUCCESS;
            }
            if machine {
                println!(
                    "{}",
                    json!({"version":VERSION,"ok":true,"requestId":id,"data":data})
                )
            } else if let Some(workspaces) = data["workspaces"].as_array() {
                for w in workspaces {
                    println!("{}\t{}\t{}", w["workspaceId"], w["status"], w["name"])
                }
            } else if let Some(projects) = data["projects"].as_array() {
                for p in projects {
                    println!("{}\t{}", p["projectId"], p["name"])
                }
            } else {
                println!("{data:#}")
            }
            ExitCode::SUCCESS
        }
        Err(err) => {
            let exit = match err.code.as_str() {
                "invalid_request" | "frame_too_large" => 2,
                "denied" | "pairing_required" => 3,
                "not_found" => 4,
                "conflict" => 5,
                "timeout" => 6,
                "unavailable" | "incompatible" | "unsupported_capability" => 7,
                _ => 1,
            };
            if machine {
                println!(
                    "{}",
                    json!({"version":VERSION,"ok":false,"requestId":id,"error":err})
                )
            } else {
                eprintln!(
                    "Harness: {} (request {})",
                    err.message.escape_default(),
                    id.escape_default()
                )
            }
            if !machine && let Some(turn) = err.active_turn_id {
                eprintln!("Active turn {}", turn.escape_default());
            }
            ExitCode::from(exit)
        }
    }
}
