use clap::Subcommand;
use harness_protocol::{Failure, Method, batch::MAX_MANIFEST};
use serde_json::{Value, json};
use std::{fs::File, io::Read, path::PathBuf};

#[derive(Subcommand)]
pub enum Run {
    /// Validate and save a JSON manifest without executing it
    Plan {
        /// Local JSON file up to 128 KiB, containing 1–16 Codex items
        #[arg(long)]
        file: PathBuf,
    },
    /// Start a reviewed plan with Desktop approval
    Start {
        #[arg(long)]
        plan: String,
    },
    /// Inspect the latest run and item statuses
    Status {
        #[arg(long)]
        run: String,
    },
    /// Poll until the run stops running or return its latest snapshot on timeout
    Wait {
        #[arg(long)]
        run: String,
    },
    /// Cancel remaining work
    Cancel {
        #[arg(long)]
        run: String,
    },
    /// Resume a paused or interrupted run
    Resume {
        #[arg(long)]
        run: String,
    },
    /// Retry eligible items
    Retry {
        #[arg(long)]
        run: String,
    },
}

fn invalid_file() -> Failure {
    Failure {
        active_turn_id: None,
        code: "invalid_request".into(),
        message: "Expected a readable JSON manifest file of at most 128 KiB.".into(),
        retryable: false,
    }
}

fn manifest(path: PathBuf) -> Result<Value, Failure> {
    if !path.is_file() {
        return Err(invalid_file());
    }
    let mut bytes = Vec::new();
    // Limit the actual read even if the manifest changes after opening.
    File::open(path)
        .and_then(|file| file.take(MAX_MANIFEST as u64 + 1).read_to_end(&mut bytes))
        .map_err(|_| invalid_file())?;
    if bytes.len() > MAX_MANIFEST {
        return Err(invalid_file());
    }
    serde_json::from_slice(&bytes).map_err(|_| invalid_file())
}

impl Run {
    pub fn params(self) -> Result<(Method, Value), Failure> {
        Ok(match self {
            Self::Plan { file } => (Method::RunPlan, json!({"manifest":manifest(file)?})),
            Self::Start { plan } => (Method::RunStart, json!({"planId":plan})),
            Self::Status { run } => (Method::RunStatus, json!({"runId":run})),
            Self::Wait { run } => (Method::RunWait, json!({"runId":run})),
            Self::Cancel { run } => (Method::RunCancel, json!({"runId":run})),
            Self::Resume { run } => (Method::RunResume, json!({"runId":run})),
            Self::Retry { run } => (Method::RunRetry, json!({"runId":run})),
        })
    }
}
