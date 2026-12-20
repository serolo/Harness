//! Supplemental verification only. Replay terminal batches against the live
//! native admission rule, modelling the per-owner renderer and finalization.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;

#[path = "../race.rs"]
mod race;
mod native {
    include!("../slots.rs");
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Role {
    Ordinary,
    Child,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
enum Frame {
    Start { owner: Role },
    Text { owner: Role, delta: String },
    Interrupt { owner: Role, mode: String },
    Release { owners: Vec<Role> },
}

#[derive(Default)]
struct Job {
    index: usize,
    interrupted: bool,
    terminal: bool,
}

fn project(frames: &[Frame]) -> Option<Value> {
    let mut active = HashMap::<Role, Job>::new();
    let mut events = Vec::<(Role, Vec<Value>)>::new();
    let mut stops = Vec::new();
    let mut releases = Vec::new();
    let mut settlements = Vec::new();
    for frame in frames {
        match frame {
            Frame::Start { owner } => {
                if !native::mixed_slot(
                    active.len(),
                    true,
                    active.contains_key(owner),
                    false,
                    active.contains_key(&Role::Child),
                    *owner == Role::Child,
                ) {
                    return None;
                }
                active.insert(
                    *owner,
                    Job {
                        index: events.len(),
                        ..Job::default()
                    },
                );
                events.push((*owner, Vec::new()));
            }
            Frame::Text { owner, delta } => {
                let log = &mut events[active.get(owner)?.index].1;
                if delta.is_empty() || log.len() >= 4 {
                    return None;
                }
                log.push(json!(["text", delta]));
            }
            Frame::Interrupt { owner, mode } => {
                let job = active.get_mut(owner)?;
                if job.interrupted || !matches!(mode.as_str(), "stop" | "force") {
                    return None;
                }
                job.interrupted = true;
                let label = match owner {
                    Role::Child => "child",
                    Role::Ordinary => "ordinary",
                };
                stops.push(format!("{mode}-{label}"));
            }
            Frame::Release { owners } => {
                if owners.is_empty() {
                    return None;
                }
                let mut batch = Vec::new();
                for owner in owners {
                    let job = active.get_mut(owner)?;
                    if job.terminal {
                        return None;
                    }
                    job.terminal = true;
                    let (role, log) = &mut events[job.index];
                    log.push(json!(["turn_end"]));
                    batch.push(*role);
                }
                let mut settled = Vec::new();
                // The established child has one outstanding session write
                // in the Electron fixture. Keep release order separately.
                let mut completion = batch.clone();
                completion.sort_by_key(|owner| *owner == Role::Child);
                for owner in &completion {
                    let job = active.remove(owner)?;
                    if !job.terminal {
                        return None;
                    }
                    settled.push(events[job.index].0);
                }
                releases.push(batch);
                settlements.push(settled);
            }
        }
    }
    if !active.is_empty() {
        return None;
    }
    let first = match events.first()?.0 {
        Role::Ordinary => "ordinary",
        Role::Child => "child",
    };
    Some(
        json!({"race":race::race(first)?,"events":events,"stops":stops,"releases":releases,"settlements":settlements}),
    )
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let traces: Vec<Vec<Frame>> = serde_json::from_slice(&std::fs::read("frames.json")?)?;
    let results = traces
        .iter()
        .map(|frames| project(frames))
        .collect::<Option<Vec<Value>>>()
        .ok_or("invalid mixed trace")?;
    println!("{}", serde_json::to_string(&results)?);
    Ok(())
}
