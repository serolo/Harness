use clap::Subcommand;
use harness_protocol::{Failure, MAX_FRAME, Method, Request, valid_answers};
use serde_json::{Value, json};
use std::{
    io::{Read, Write},
    time::Duration,
};
use tokio::time::{sleep, timeout};

#[derive(Subcommand)]
pub enum Session {
    /// Inspect a chat or task turn. Pending chat questions return needs_input and questionId
    Status {
        #[arg(long)]
        turn: String,
    },
    /// Wait for a chat or task turnId to finish or return needs_input
    Wait {
        #[arg(long)]
        turn: String,
        #[arg(long)]
        cursor: Option<String>,
    },
    /// Stream chat or task turn metadata until terminal status
    Watch {
        #[arg(long)]
        turn: String,
        #[arg(long)]
        cursor: Option<String>,
    },
    /// Request cancellation of exactly this turn
    Stop {
        #[arg(long)]
        turn: String,
    },
    /// Keep the visible answer and finish, subject to Desktop approval
    Finish {
        #[arg(long)]
        turn: String,
    },
}
#[derive(Subcommand)]
pub enum Operation {
    /// Pass a Setup operation ID or the workspace creation request ID
    Watch {
        #[arg(long, alias = "request")]
        operation: String,
        #[arg(long)]
        cursor: Option<String>,
    },
}
#[derive(Subcommand)]
pub enum Task {
    /// List saved task metadata
    List {
        #[arg(long)]
        workspace: String,
    },
    /// Show a saved task and its run identity
    Status {
        #[arg(long)]
        task: String,
    },
    /// Run after Desktop approval. Pass the returned turnId to session wait or watch when present
    Run {
        #[arg(long)]
        task: String,
    },
}
#[derive(Subcommand)]
pub enum Question {
    /// List pending structured questions
    List {
        #[arg(long)]
        chat: String,
        #[arg(long)]
        include_inferred: bool,
    },
    /// Read an ordered JSON array of {choices:[0]} or {text:"..."} from stdin
    Answer {
        #[arg(long)]
        question: String,
        #[arg(long, required = true)]
        stdin: bool,
        #[arg(long)]
        include_inferred: bool,
    },
}

fn invalid() -> Failure {
    Failure {
        code: "invalid_request".into(),
        message: "Expected an ordered JSON array of choices or text answers on stdin.".into(),
        retryable: false,
        active_turn_id: None,
    }
}
impl Question {
    pub fn params(self) -> Result<(Method, Value), Failure> {
        let (method, mut params, inferred) = match self {
            Self::List {
                chat,
                include_inferred,
            } => (
                Method::QuestionList,
                json!({"chatId":chat}),
                include_inferred,
            ),
            Self::Answer {
                question,
                include_inferred,
                ..
            } => {
                let mut bytes = Vec::new();
                std::io::stdin()
                    .lock()
                    .take(MAX_FRAME as u64 + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|_| invalid())?;
                if bytes.len() > MAX_FRAME {
                    return Err(invalid());
                }
                let answers: Value = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
                if !valid_answers(&answers) {
                    return Err(invalid());
                }
                (
                    Method::QuestionAnswer,
                    json!({"questionId":question,"answers":answers}),
                    include_inferred,
                )
            }
        };
        if inferred {
            params["includeInferred"] = json!(true);
        }
        Ok((method, params))
    }
}

pub fn watch(method: Method, key: &str, id: String, cursor: Option<String>) -> (Method, Value) {
    let mut params = json!({(key):id});
    if let Some(c) = cursor {
        params["cursor"] = json!(c);
    }
    (method, params)
}

// Poll bounded pages so a stalled stdout pipe never stalls Desktop. Dropping
// the read future (timeout or process exit) cannot send a cancellation RPC.
pub async fn observe(
    profile: &str,
    start: bool,
    limit: Option<Duration>,
    mut request: Request,
    json: bool,
) -> Result<Value, Failure> {
    let wait = request.method == Method::SessionWait;
    let deadline = limit.or_else(|| wait.then_some(Duration::from_secs(600)));
    let read = async {
        let mut first = true;
        // Refuse duplicate delivery on a replayed page. A resync may start
        // from the same cursor as an earlier event and must still be emitted.
        let mut previous = request.params.get("cursor").cloned();
        loop {
            let next = Request {
                method: request.method,
                version: request.version,
                request_id: request.request_id.clone(),
                params: request.params.clone(),
                token: None,
            };
            let page = harness_client::call(
                profile,
                start && first,
                Duration::from_secs(30),
                next,
                |_| {},
            )
            .await?;
            first = false;
            let events = page["events"].as_array().expect("validated watch page");
            if wait {
                if page["done"] == true {
                    if let Some(event) = events
                        .iter()
                        .rev()
                        .find(|e| e["type"] == "terminal" && e["status"].is_string())
                    {
                        return Ok(event.clone());
                    }
                    if request.params.get("cursor").is_none() {
                        return Err(Failure {
                            code: "incompatible".into(),
                            message: "Missing final status.".into(),
                            retryable: false,
                            active_turn_id: None,
                        });
                    }
                    request.params.as_object_mut().unwrap().remove("cursor");
                    continue;
                }
            } else {
                if json {
                    return Ok(page);
                }
                let mut out = std::io::stdout().lock();
                for event in events {
                    if previous.as_ref() == Some(&event["cursor"])
                        && event["type"] != "resync_required"
                    {
                        continue;
                    }
                    previous = Some(event["cursor"].clone());
                    if writeln!(out, "{event}").and_then(|_| out.flush()).is_err() {
                        return Ok(Value::Null);
                    }
                }
                if page["done"] == true {
                    return Ok(Value::Null);
                }
            }
            request.params["cursor"] = page["cursor"].clone();
            sleep(Duration::from_millis(500)).await;
        }
    };
    if let Some(duration) = deadline {
        timeout(duration, read).await.map_err(|_| Failure {
            code: "timeout".into(),
            message: "Observation timed out. Desktop continues independently.".into(),
            retryable: true,
            active_turn_id: None,
        })?
    } else {
        read.await
    }
}
