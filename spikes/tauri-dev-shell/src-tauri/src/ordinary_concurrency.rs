//! Private state for the two ordinary streams. Preserve a verified checkpoint
//! per live row, since its index may precede a completed sibling's row.
use super::*;
use std::collections::HashSet;

pub(super) fn ordinary_slot(
    occupied: usize,
    same_owner: bool,
    same_context: bool,
    settling: bool,
) -> bool {
    occupied == 0 || (occupied == 1 && same_owner && !same_context && !settling)
}

fn ordinary_terminal_status(sibling_streaming: bool) -> &'static str {
    if sibling_streaming {
        "working"
    } else {
        "needs_attention"
    }
}

pub(super) struct Grant {
    pub context: String,
    pub latest: Option<String>,
    pub key: String,
}

#[derive(Clone)]
pub(super) struct Run {
    pub start: Start,
    pub scope: Scope,
    pub request: String,
    pub released: bool,
    pub active_on_list: bool,
    pub predecessor: Option<String>,
    // Granted at reservation only. Later reads may never upgrade a first.
    pub first_pair_source: Option<String>,
    pub first_read: Option<fork_first_pair::FirstRead>,
    binding: Value,
    require_receipts: bool,
    commit_index: Option<u64>,
    settled: bool,
    captured: bool,
    // A split list may witness a spent tuple after retirement even if A's
    // receipt was lost. Only receipt of A permits an unacknowledged B.
    pub(super) claim_received: bool,
    pub(super) capture_received: bool,
    capture_floor: Option<bool>,
    terminal: Option<[u8; 32]>,
    // The sidecar's answer may be processed after a sibling delivered more
    // fragments. The lower bound is the last frame before dispatch, never a
    // newer frame from after the corresponding database transaction.
    floor: Option<(usize, Option<bool>, bool)>,
    prefix: Option<(u64, usize, [u8; 32])>,
}

impl Run {
    pub fn new(
        scope: Scope,
        context: &str,
        prompt: &str,
        child: bool,
        revision: u64,
        latest: Option<String>,
        intent: &'static str,
    ) -> Self {
        Self {
            start: Start {
                context: context.into(),
                prompt: prompt.into(),
                child,
                first: intent == "first",
                ..Start::default()
            },
            binding: json!({"contextId":context,"expectedLatestTurnId":latest,"intent":intent,
            "generation":scope.1,"feed":scope.0,"revision":revision}),
            predecessor: latest,
            first_pair_source: None,
            first_read: None,
            require_receipts: false,
            commit_index: None,
            settled: false,
            captured: false,
            claim_received: false,
            capture_received: false,
            capture_floor: None,
            scope,
            request: String::new(),
            released: false,
            active_on_list: false,
            terminal: None,
            floor: None,
            prefix: None,
        }
    }

    pub(super) fn owns_first(&self, scope: Scope, request: &str, context: &str) -> bool {
        self.start.first
            && self.scope == scope
            && self.require_receipts
            && !request.is_empty()
            && self.request == request
            && self.start.context == context
            && !self.released
            && !self.settled
    }

    pub fn capture(&mut self) {
        self.capture_floor = Some(self.capture_received);
        self.floor = Some((self.start.deltas, self.start.ended_with_error, self.settled));
    }

    pub fn settling(&self) -> bool {
        self.released
            || self.settled
            || self.terminal.is_some()
            || self.start.ended_with_error.is_some()
    }

    // A verified history prefix pins the row to its owner. A bound stream
    // also needs the insertion receipt for that exact SQLite index.
    pub(super) fn verified_insertion(&self) -> bool {
        self.prefix
            .is_some_and(|(idx, _, _)| !self.require_receipts || self.commit_index == Some(idx))
    }

    fn digest(turn: &Value, length: usize, before_capture: bool) -> Option<[u8; 32]> {
        let mut saved = turn.clone();
        saved["events"].as_array_mut()?.truncate(length);
        saved["endedAt"] = Value::Null;
        saved["status"] = json!("streaming");
        if before_capture {
            saved["sessionId"] = Value::Null;
        }
        Some(Sha256::digest(serde_json::to_vec(&saved).ok()?).into())
    }

    fn check(&mut self, turn: &Value, used: &mut HashSet<[u8; 32]>) -> Option<()> {
        let mut expected = self.start.clone();
        if let Some((count, error, _)) = self.floor {
            expected.deltas = count;
            expected.ended_with_error = error;
        }
        let active = turn["status"] == "streaming";
        if (self.require_receipts && (self.commit_index.is_none() || (!active && !self.settled)))
            || !expected.matches(turn)
            || expected
                .observed
                .as_ref()
                .is_some_and(|id| turn["id"] != *id)
            || self.commit_index.is_some_and(|idx| turn["idx"] != idx)
            || (active
                && (expected.ended_with_error.is_some()
                    || self.floor.map_or(self.settled, |(_, _, settled)| settled)))
        {
            return None;
        }
        if expected.child {
            // The only allowed metadata change is capture of this context's
            // own handle. A missing handle still belongs to the child.
            // advance validates and records the full raw tuple and witness.
            let has_handle = !turn.get("sessionId")?.is_null();
            if self.captured && !has_handle {
                return None;
            }
            if expected.first {
                // A crash may hide the next postcommit receipt, never
                // a chain of unverified commits. A history requested just
                // before C is still allowed to show the provisional row.
                if !expected.claimed
                    || (!self.request.is_empty() && !self.claim_received)
                    || (!has_handle && self.capture_floor.unwrap_or(self.capture_received))
                    || (has_handle
                        && !self.capture_received
                        && (self.require_receipts
                            || self.settled
                            || (!self.request.is_empty() && self.commit_index.is_none())))
                {
                    return None;
                }
            }
        } else if turn.get("sessionId")? != &Value::Null
            || !turn.get("harness")?.is_null()
            || !turn.get("model")?.is_null()
        {
            return None;
        }
        // A read may race the final frame. Once the committed terminal
        // appears even a valid-looking alternative is a rollback.
        if !active {
            let digest = Sha256::digest(serde_json::to_vec(turn).ok()?).into();
            if self
                .terminal
                .replace(digest)
                .is_some_and(|prior| prior != digest)
            {
                return None;
            }
        } else if self.terminal.is_some() {
            return None;
        }
        let events = turn["events"].as_array()?;
        let mut remember = |row: &Value| {
            (used.len() < 4096 && used.insert(fingerprint(row["id"].as_str()?))).then_some(())
        };
        let offset = if let Some((_, n, digest)) = self.prefix {
            if events.len() < n
                || Self::digest(turn, n, expected.child && !self.captured)? != digest
            {
                return None;
            }
            n
        } else {
            remember(turn)?;
            self.start.observed = Some(turn["id"].as_str()?.to_owned());
            self.start.admitted = true;
            0
        };
        for event in &events[offset..] {
            remember(event)?;
        }
        self.captured = !turn["sessionId"].is_null();
        self.prefix = Some((
            turn["idx"].as_u64()?,
            events.len(),
            Self::digest(turn, events.len(), false)?,
        ));
        Some(())
    }
}

// A concurrent read can change exactly the two authorized rows. Normalize
// those rows first, then run the same full snapshot verifier used at idle.
pub(super) fn advance(
    previous: &Snapshot,
    tabs: &[Value],
    turns: &[Value],
    runs: &mut [Run],
) -> Option<Snapshot> {
    let mut next = previous.clone();
    if runs.is_empty() {
        if turns.iter().any(|t| t["status"] == "streaming") {
            return None;
        }
        return Some(next);
    }
    let mut inserted = HashSet::new();
    // Commit receipts follow SQLite transaction order, which can differ
    // from both reservation order and the first visible stream frames.
    runs.sort_by_key(|r| r.commit_index.unwrap_or(u64::MAX));
    for run in runs.iter_mut() {
        let context = &run.start.context;
        let row = if let Some((index, _, _)) = run.prefix {
            turns.iter().find(|t| t["idx"] == index)?
        } else {
            let Some(row) = turns.iter().find(|t| {
                t["idx"]
                    .as_u64()
                    .is_some_and(|index| index >= previous.next_index)
                    && t["contextId"] == *context
            }) else {
                // A reservation may have failed before commit. It must not have
                // published a working status, a first title or any frame.
                if run.start.admitted || (!run.released && !run.require_receipts) {
                    return None;
                }
                if run.start.first && run.start.claimed {
                    next.tabs = run.start.after_claim(&next.tabs)?;
                }
                continue;
            };
            if row["idx"] != next.next_index || !inserted.insert(row["idx"].as_u64()?) {
                return None;
            }
            if run.start.first && !run.start.claimed {
                return None;
            }
            next.tabs = run.start.after_append(&next)?;
            next.next_index += 1;
            next.turns.push((context.clone(), [0; 32]));
            row
        };
        let index = next.turns.iter().rposition(|(id, _)| id == context)?;
        let new_row = run.prefix.is_none();
        run.check(row, &mut next.used)?;
        if run.start.child {
            // Update the exact live witness only after checking the previous
            // prefix. Snapshot::confirm compares every sidecar witness.
            let child = ChildTurn::from_turn(row)?;
            if new_row {
                next.children.push(child);
            } else {
                let prior = next.children.iter_mut().find(|c| c.id == child.id)?;
                if !prior.visible_in(&run.start.context) {
                    return None;
                }
                *prior = child;
            }
        }
        next.turns[index].1 = Sha256::digest(serde_json::to_vec(row).ok()?).into();
    }
    // A closed or substituted context must not acquire a live row.
    if turns.iter().any(|row| {
        row["status"] == "streaming"
            && !runs.iter().any(|r| {
                r.prefix.is_some_and(|(idx, _, _)| row["idx"] == idx)
                    && tabs.iter().any(|tab| tab["id"] == r.start.context)
            })
    }) {
        return None;
    }
    Some(next)
}

pub(super) fn titles(snapshot: &Snapshot, rows: &[Value], runs: &[Run]) -> bool {
    if !verified_tabs(rows, snapshot.example.as_ref()) {
        return false;
    }
    let mut expected = snapshot.clone();
    for run in runs.iter().filter(|r| r.prefix.is_none()) {
        let target = |t: &&Value| t["id"] == run.start.context;
        let reported = rows.iter().find(target);
        let changed = reported != snapshot.tabs.iter().find(target);
        if run.start.first && (changed || run.start.claimed) && !run.start.admitted {
            // A alone clears the tuple. It never applies the first title.
            // Only a retired request can lose its claim receipt.
            if !run.start.claimed && run.require_receipts {
                return false;
            }
            let Some(claimed) = run.start.after_claim(&expected.tabs) else {
                return false;
            };
            if reported == claimed.iter().find(target) {
                expected.tabs = claimed;
                continue;
            }
            if run.require_receipts {
                return false;
            }
        }
        if run.start.admitted || changed {
            let Some(next) = run.start.after_append(&expected) else {
                return false;
            };
            expected.tabs = next;
        }
    }
    rows == expected.tabs
}

impl Ledger {
    // Receipts travel on the authenticated sidecar pipe even when the
    // corresponding renderer stream was cancelled before its first frame.
    pub fn commit(
        &mut self,
        scope: Scope,
        request: &str,
        context: &str,
        turn: &str,
        admit: bool,
    ) -> bool {
        if request.is_empty() || !chat::uuid(turn) {
            return false;
        }
        let next = self.saved.next_index;
        let pending = self
            .runs
            .iter()
            .filter(|r| r.commit_index.is_some_and(|idx| idx >= next))
            .count();
        if admit
            && (self.saved.used.contains(&fingerprint(turn))
                || self.runs.iter().any(|r| {
                    r.start.observed.as_deref() == Some(turn)
                        || r.start.turn.as_deref() == Some(turn)
                }))
        {
            return false;
        }
        let Some(run) = self.runs.iter_mut().find(|r| {
            r.scope == scope
                && r.request == request
                && r.start.context == context
                && !r.released
                && !r.settled
        }) else {
            return false;
        };
        if admit {
            if run.commit_index.is_some()
                || run.start.admitted
                || (run.start.first && !run.claim_received)
            {
                return false;
            }
            let Some(index) = next.checked_add(pending as u64) else {
                return false;
            };
            run.commit_index = Some(index);
            run.start.observed = Some(turn.to_owned());
            run.start.admitted = true;
        } else {
            if run.commit_index.is_none() || run.start.observed.as_deref() != Some(turn) {
                return false;
            }
            run.settled = true;
            self.ready = None;
        }
        true
    }

    pub fn observe_bound(&mut self, request: &str, context: &str, frame: &Value) -> bool {
        let terminal = frame["kind"] == "event" && frame["event"]["kind"] != "text";
        if self.ordinary_running()
            && !self.runs.iter().any(|r| {
                r.request == request
                    && r.start.context == context
                    && r.commit_index.is_some()
                    && r.settled == terminal
                    && !r.released
            })
        {
            return false;
        }
        self.observe(context, frame)
    }

    // Live bindings insist on the private commit order even if an entire
    // turn is already readable before its first public stream frame.
    pub fn bind_stream_run(&mut self, context: &str, request: &str) -> Option<Value> {
        let binding = self.bind_run(context, request)?;
        self.runs
            .iter_mut()
            .find(|r| r.request == request)?
            .require_receipts = true;
        Some(binding)
    }

    pub(super) fn bind_run(&mut self, context: &str, request: &str) -> Option<Value> {
        if request.is_empty() || self.runs.iter().any(|r| r.request == request) {
            return None;
        }
        let run = self
            .runs
            .iter_mut()
            .find(|r| r.start.context == context && !r.released && r.request.is_empty())?;
        run.request = request.to_owned();
        Some(run.binding.take())
    }

    pub fn can_release(&self, scope: Scope, request: &str) -> bool {
        !self.runs.iter().any(|r| {
            r.scope == scope && r.request == request && r.commit_index.is_some() && !r.settled
        })
    }

    pub(super) fn retire_runs(&mut self, owner: impl Fn(Scope) -> bool) {
        for run in self.runs.iter_mut().filter(|r| owner(r.scope)) {
            // A crashed process or retired document can lose a post-commit
            // receipt. Reconciliation still pins every received ID and index.
            run.released = true;
            run.require_receipts = false;
            run.capture_floor = None;
            run.floor = None;
        }
    }

    pub fn release(&mut self, generation: u64, request: &str) {
        if let Some(run) = self
            .runs
            .iter_mut()
            .find(|r| r.scope.1 == generation && r.request == request)
        {
            run.released = true;
            self.ready = None;
        }
    }

    pub fn begin_work(&mut self, request: &str) {
        if let Some(run) = self.runs.iter_mut().find(|r| r.request == request) {
            run.start.admitted = true;
        } else {
            self.working();
        }
    }

    pub fn pending_close(&self, t: Ticket) -> Option<&str> {
        if t.route == chat_edit::CLOSE && self.current(t) {
            return self.close_turn.as_deref();
        }
        None
    }

    pub fn multi(&self) -> bool {
        self.runs.len() == 2
    }
    pub fn ordinary_running(&self) -> bool {
        !self.runs.is_empty()
    }

    pub fn can_finish_status(&self, request: &str) -> bool {
        if self.ordinary_running()
            && !self.runs.iter().any(|r| {
                r.request == request && !r.released && (r.commit_index.is_none() || r.settled)
            })
        {
            return false;
        }
        let sibling_streaming = self.runs.iter().any(|r| {
            r.request != request
                && !r.settled
                && (r.commit_index.is_some()
                    || (!r.released && r.start.ended_with_error.is_none() && r.start.admitted))
        });
        ordinary_terminal_status(sibling_streaming) == "needs_attention"
    }
}
