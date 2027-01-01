//! Ordinary Settings only. Each panel owns one expiring proposal. Reads and
//! document retirement discard proposals without changing committed values.
mod store;
mod tests;

use super::{Error, Reply, Result};
use crate::{
    diff, offline_agents as agents, offline_environment as environment,
    offline_integrations as integrations,
};
use rand::{rngs::OsRng, RngCore};
use serde_json::{json, Value};
use std::{
    path::Path,
    sync::Arc,
    time::{Duration, Instant},
};
use store::Store;
pub(in crate::runtime) use store::Witness;

const PENDING_TIMEOUT: Duration = Duration::from_secs(120);

struct Lease {
    reply: Value,
    proposal: Option<environment::Snapshot>,
    issued: Instant,
}

impl Lease {
    fn matches(&self, request: &Value) -> bool {
        request["token"] == self.reply["token"]
            && request["revision"] == self.reply["revision"]
            && request["provider"] == self.reply["provider"]
            && (self.reply["pending"] != true || self.issued.elapsed() < PENDING_TIMEOUT)
    }
}

pub(super) struct Offline {
    store: Store,
    agents: Option<Lease>,
    integrations: Option<Lease>,
    environment: Option<Lease>,
}

impl Offline {
    pub(super) fn new(root: &Path) -> Result<Self> {
        Self::with_witness(root, Arc::default())
    }

    pub(super) fn with_witness(root: &Path, witness: Arc<Witness>) -> Result<Self> {
        Ok(Self {
            store: Store::new(root, witness)?,
            agents: None,
            integrations: None,
            environment: None,
        })
    }

    pub(super) fn retire(&mut self) {
        self.agents = None;
        self.integrations = None;
        self.environment = None;
    }

    pub(super) fn dispatch(
        &mut self,
        _db: &mut rusqlite::Connection,
        channel: &str,
        request: &Value,
        authorize: &dyn Fn() -> Result<()>,
    ) -> Result<Reply> {
        let started = Instant::now();
        let (panel, slot, initial) = match channel {
            agents::ROUTE => {
                let provider: agents::Provider =
                    agents::selector(&request["provider"]).ok_or(Error::Invalid)?;
                let action: agents::Action =
                    agents::selector(&request["action"]).ok_or(Error::Invalid)?;
                let valid = if action == agents::Action::Read {
                    diff::exact(request, &["action", "provider"])
                } else {
                    diff::exact(request, &["action", "provider", "token", "revision"])
                        && request["token"].as_str().is_some_and(agents::valid_token)
                        && request["revision"]
                            .as_u64()
                            .is_some_and(|n| n <= agents::MAX_REVISION)
                        && serde_json::to_vec(request)
                            .is_ok_and(|v| v.len() <= agents::MAX_REQUEST_BYTES)
                };
                if !valid {
                    return Err(Error::Invalid);
                }
                let slot = match provider {
                    agents::Provider::ClaudeCode => "claude.json",
                    agents::Provider::Codex => "codex.json",
                };
                (
                    &mut self.agents,
                    slot,
                    json!({"provider":request["provider"],"installed":true,"error":false,"cli":false,"configured":false,"authMethod":"none","authenticated":false}),
                )
            }
            integrations::ROUTE => {
                integrations::Action::parse(request).ok_or(Error::Invalid)?;
                (
                    &mut self.integrations,
                    "integrations.json",
                    json!({"version":1,"status":0}),
                )
            }
            environment::ROUTE => {
                validate_environment(request)?;
                (
                    &mut self.environment,
                    "environment.json",
                    json!({"version":1,"env":[],"mcp":[]}),
                )
            }
            _ => return Err(Error::Invalid),
        };
        let read = request["action"] == "read";
        if !read && !panel.as_ref().is_some_and(|lease| lease.matches(request)) {
            return Err(Error::Conflict);
        }
        if !read && channel != agents::ROUTE {
            let pending = matches!(
                request["action"].as_str(),
                Some("cancel" | "complete" | "commit")
            );
            if !panel
                .as_ref()
                .is_some_and(|lease| lease.reply["pending"] == pending)
            {
                return Err(Error::Conflict);
            }
        }
        // Consume once admitted. Even a lost acknowledgement requires a read.
        let prior = panel.take().filter(|_| !read);
        let mut initial = initial;
        initial["token"] = json!("0".repeat(32));
        initial["revision"] = json!(0);
        initial["pending"] = json!(false);
        let mut current = self.store.read(slot, initial)?;
        if let Some(lease) = &prior {
            current["token"] = lease.reply["token"].clone();
            current["pending"] = lease.reply["pending"].clone();
            if current != lease.reply {
                return Err(Error::Conflict);
            }
        }
        let mut reply = current.clone();
        let proposal = match channel {
            agents::ROUTE => {
                agent_transition(request, &mut reply)?;
                None
            }
            integrations::ROUTE => {
                let state = integrations::Snapshot::parse(&current).ok_or(Error::Conflict)?;
                let (next, pending) = state
                    .transition(current["pending"] == true, request)
                    .ok_or(Error::Conflict)?;
                reply["revision"] = json!(next.revision);
                reply["status"] = json!(next.status);
                reply["pending"] = json!(pending);
                None
            }
            environment::ROUTE => environment_transition(
                request,
                &mut reply,
                prior.as_ref().and_then(|l| l.proposal.as_ref()),
            )?,
            _ => return Err(Error::Invalid),
        };
        let mut bytes = [0; 16];
        OsRng
            .try_fill_bytes(&mut bytes)
            .map_err(|_| Error::Internal)?;
        reply["token"] = json!(format!("{:032x}", u128::from_be_bytes(bytes)));
        let superseded = std::cell::Cell::new(false);
        let check = || {
            if let Err(error) = authorize() {
                superseded.set(error == Error::Cancelled);
                return Err(error);
            }
            if started.elapsed() >= environment::REQUEST_TIMEOUT
                || prior.as_ref().is_some_and(|l| !l.matches(request))
            {
                return Err(Error::Conflict);
            }
            Ok(())
        };
        let outcome = if reply["revision"] != current["revision"] {
            self.store.publish(slot, &reply, &check)
        } else {
            check()
        };
        // A queued Cancel can supersede a held completion before publication.
        // Its matching pending lease still belongs to the active panel.
        if superseded.get() && matches!(request["action"].as_str(), Some("complete" | "commit")) {
            *panel = prior;
        }
        outcome?;
        *panel = Some(Lease {
            reply: reply.clone(),
            proposal,
            issued: Instant::now(),
        });
        Ok(Reply::new(reply))
    }
}

fn agent_transition(request: &Value, reply: &mut Value) -> Result<()> {
    if reply["provider"] != request["provider"] {
        return Err(Error::Conflict);
    }
    let state = agents::Snapshot::parse(reply).ok_or(Error::Conflict)?;
    let action = agents::selector(&request["action"]).ok_or(Error::Invalid)?;
    if action == agents::Action::Read {
        return Ok(());
    }
    let next = state.after(action).ok_or(Error::Conflict)?;
    // A configured sample key takes precedence without erasing CLI status.
    let method = if next.configured {
        "api_key"
    } else if next.cli {
        "cli"
    } else {
        "none"
    };
    *reply = json!({"provider":request["provider"],"revision":next.revision,"installed":next.installed,
        "cli":next.cli,"configured":next.configured,"pending":next.pending,"error":next.error,
        "authMethod":method,"authenticated":method!="none"});
    Ok(())
}

fn validate_environment(request: &Value) -> Result<()> {
    let action = environment::Action::parse(request).ok_or(Error::Invalid)?;
    if action == environment::Action::Read {
        return Ok(());
    }
    if request["revision"] == environment::MAX_REVISION {
        return Err(Error::Invalid);
    }
    if action == environment::Action::Prepare {
        let shape = |key| diff::exact(request, &["action", "revision", "token", key]);
        if !(shape("env") && environment::valid_env(&request["env"])
            || shape("mcp") && environment::valid_mcp(&request["mcp"])
            || shape("reset") && request["reset"] == true)
            || !serde_json::to_vec(request).is_ok_and(|v| v.len() <= environment::MAX_REQUEST_BYTES)
        {
            return Err(Error::Invalid);
        }
    }
    Ok(())
}

fn environment_transition(
    request: &Value,
    reply: &mut Value,
    proposal: Option<&environment::Snapshot>,
) -> Result<Option<environment::Snapshot>> {
    let state = environment::Snapshot::parse(reply).ok_or(Error::Conflict)?;
    match environment::Action::parse(request).ok_or(Error::Invalid)? {
        environment::Action::Read => {}
        environment::Action::Prepare if proposal.is_none() => {
            let next = state.prepare(request).ok_or(Error::Conflict)?;
            reply["pending"] = json!(true);
            return Ok(Some(next));
        }
        environment::Action::Commit => {
            let next = proposal.ok_or(Error::Conflict)?;
            reply["revision"] = json!(next.revision);
            reply["env"] = next.env.clone();
            reply["mcp"] = next.mcp.clone();
        }
        environment::Action::Cancel if proposal.is_some() => {}
        _ => return Err(Error::Conflict),
    }
    reply["pending"] = json!(false);
    Ok(None)
}
