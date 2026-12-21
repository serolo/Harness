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
    Left,
    Right,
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
    first: bool,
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
                let first = events.iter().all(|(role, _)| role != owner);
                if !native::ordinary_slot(active.len(), true, active.contains_key(owner), false) {
                    return None;
                }
                if let Some(peer) = active.values().next() {
                    if first && peer.first {
                        if !native::first_pair_slot(true, true, true, true) {
                            return None;
                        }
                    } else if (first || peer.first)
                        && !native::first_established_pair(peer.first, true, first, true, true)
                    {
                        return None;
                    }
                }
                active.insert(
                    *owner,
                    Job {
                        first,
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
                    Role::Right => "right",
                    Role::Left => "left",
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
                for owner in &batch {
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
        Role::Left => "left",
        Role::Right => "right",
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
        .ok_or("invalid pair trace")?;
    println!("{}", serde_json::to_string(&results)?);
    Ok(())
}
