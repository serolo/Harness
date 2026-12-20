//! This isolated binary reuses the real native admission and status
//! predicates and models the per-owner renderer reducer in Rust.
use serde::Deserialize;
use serde_json::{Value, json};
mod native {
    include!("../native.rs");
    pub(super) fn status(live: usize) -> &'static str {
        ordinary_terminal_status(live > 0)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Frame {
    target: String,
    owner: String,
    kind: String,
    delta: Option<String>,
}

#[derive(Default)]
struct Run {
    started: bool,
    finished: bool,
    text: String,
    count: usize,
}

fn project(frames: &[Frame]) -> Option<Value> {
    let mut jobs = [Run::default(), Run::default()];
    let mut finish = Vec::new();
    let mut statuses = Vec::new();
    let mut snapshots = Vec::new();
    let mut active_after_first = false;
    let mut live = 0;
    for frame in frames {
        let index = match frame.target.as_str() {
            "A" => 0,
            "B" => 1,
            _ => return None,
        };
        if frame.target == frame.owner {
            let job = &mut jobs[index];
            match frame.kind.as_str() {
                "started" if !job.started && native::ordinary_slot(live, true, false, false) => {
                    job.started = true;
                    live += 1;
                }
                "text" if job.started && !job.finished && job.count < 4 => {
                    job.text
                        .push_str(frame.delta.as_deref().filter(|s| !s.is_empty())?);
                    job.count += 1;
                }
                "turn_end" if job.started && !job.finished => {
                    job.finished = true;
                    live -= 1;
                    finish.push(&frame.target);
                    if finish.len() == 1 {
                        active_after_first = live == 1;
                    }
                }
                _ => return None,
            }
        }
        let status = native::status(live);
        if statuses.last() != Some(&status) {
            statuses.push(status);
        }
        snapshots.push(json!([jobs[0].text, jobs[1].text, status]));
    }
    Some(json!({
        "finish":finish,
        "statuses":statuses,
        "activeAfterFirst":active_after_first,
        "transcripts":{"A": jobs[0].text,"B":jobs[1].text},
        "snapshots":snapshots
    }))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let traces: Vec<Vec<Frame>> = serde_json::from_str(&std::fs::read_to_string("frames.json")?)?;
    let results = traces
        .iter()
        .map(|frames| project(frames))
        .collect::<Option<Vec<Value>>>()
        .ok_or("invalid trace")?;
    println!("{}", serde_json::to_string(&results)?);
    Ok(())
}
