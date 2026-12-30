use clap::{ArgGroup, Args, Subcommand};
use harness_protocol::{Failure, MAX_MESSAGE, Method};
use serde_json::{Value, json};
use std::io::Read;

#[derive(Subcommand)]
pub enum Chat {
    /// List manual chat contexts
    List {
        #[arg(long)]
        workspace: String,
    },
    /// Create an empty context without submitting instructions
    Create {
        #[arg(long)]
        workspace: String,
        #[arg(long)]
        name: Option<String>,
        #[command(flatten)]
        defaults: Defaults,
    },
    /// Inspect one context
    Get {
        #[arg(long)]
        chat: String,
    },
    Rename {
        #[arg(long)]
        chat: String,
        #[arg(long)]
        name: String,
    },
    /// Start a new context from a completed turn
    Fork {
        #[arg(long)]
        chat: String,
        #[arg(long)]
        turn: String,
        #[arg(long)]
        name: Option<String>,
    },
    /// Close an idle context
    Close {
        #[arg(long)]
        chat: String,
    },
    /// Submit plain text and return the accepted turn ID
    Send(Instruction),
    /// Read saved turns without marking them viewed
    History {
        #[arg(long)]
        chat: String,
        #[arg(long,default_value_t=10,value_parser=clap::value_parser!(u8).range(1..=100))]
        last: u8,
        #[arg(long)]
        cursor: Option<String>,
    },
}

#[derive(Args)]
pub struct Defaults {
    #[arg(long)]
    agent: Option<String>,
    #[arg(long)]
    model: Option<String>,
}

#[derive(Args)]
#[command(group(ArgGroup::new("input").required(true).args(["message","stdin"])))]
pub struct Instruction {
    #[arg(long)]
    chat: String,
    #[command(flatten)]
    defaults: Defaults,
    /// Prefer --stdin for sensitive or multiline input
    message: Option<String>,
    /// Read up to 64 KiB of UTF-8 text from standard input
    #[arg(long)]
    stdin: bool,
}

impl Chat {
    pub fn params(self) -> Result<(Method, Value), Failure> {
        let (method, mut params) = match self {
            Self::List { workspace } => (Method::ChatList, json!({"workspaceId":workspace})),
            Self::Create {
                workspace,
                name,
                defaults,
            } => (
                Method::ChatCreate,
                json!({"workspaceId":workspace,"name":name,"agent":defaults.agent,"model":defaults.model}),
            ),
            Self::Get { chat } => (Method::ChatGet, json!({"chatId":chat})),
            Self::Rename { chat, name } => (Method::ChatRename, json!({"chatId":chat,"name":name})),
            Self::Fork { chat, turn, name } => (
                Method::ChatFork,
                json!({"chatId":chat,"turnId":turn,"name":name}),
            ),
            Self::Close { chat } => (Method::ChatClose, json!({"chatId":chat})),
            Self::History { chat, last, cursor } => (
                Method::ChatHistory,
                json!({"chatId":chat,"last":last,"cursor":cursor}),
            ),
            Self::Send(input) => {
                let message = if let Some(text) = input.message {
                    text
                } else {
                    // Read one extra byte to detect overflow instead of truncating an instruction.
                    let mut text = String::new();
                    std::io::stdin()
                        .lock()
                        .take(MAX_MESSAGE as u64 + 1)
                        .read_to_string(&mut text)
                        .map_err(|_| invalid("Expected UTF-8 text on stdin."))?;
                    text
                };
                if message.trim_start().starts_with('/') {
                    return Err(invalid("Slash commands are unsupported. Send plain text."));
                }
                if !harness_protocol::valid_message(&message) {
                    return Err(invalid("Expected nonempty plain text up to 64 KiB."));
                }
                (
                    Method::ChatSend,
                    json!({"chatId":input.chat,"message":message,"agent":input.defaults.agent,"model":input.defaults.model}),
                )
            }
        };
        if let Some(object) = params.as_object_mut() {
            object.retain(|_, v| !v.is_null());
        }
        Ok((method, params))
    }
}
fn invalid(message: &str) -> Failure {
    Failure {
        active_turn_id: None,
        code: "invalid_request".into(),
        message: message.into(),
        retryable: false,
    }
}

#[derive(Subcommand)]
pub enum Session {
    /// Check a live or persisted turn
    Status {
        #[arg(long)]
        turn: String,
    },
}
