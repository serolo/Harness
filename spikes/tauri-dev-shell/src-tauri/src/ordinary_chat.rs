//! An ordered read grants one exclusive action or up to two distinct
//! Send/Resume actions. Only verified sibling progress may coexist.
#[path = "ordinary_concurrency.rs"]
mod concurrency;
#[path = "ordinary_fork_first.rs"]
mod fork_first;
#[path = "ordinary_fork_first_established.rs"]
mod fork_first_established;
#[path = "ordinary_fork_first_pair.rs"]
mod fork_first_pair;
#[path = "ordinary_fork_pair.rs"]
mod fork_pair;
#[path = "ordinary_mixed.rs"]
mod mixed;
use crate::{chat, chat_actions, chat_edit, chat_stream, diff::Scope};
use concurrency::{Grant, Run};
use rand::RngCore;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub const SCRIPT: [&str; 4] = ["Development ", "offline ", "reply ", "ready."];

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Ticket {
    pub scope: Scope,
    pub route: &'static str,
    pub example: bool,
    sequence: u64,
}

struct Ready {
    scope: Scope,
    edit_token: String,
    example: Option<String>,
    fork: Option<String>,
    resume: Vec<(String, String, String)>,
    clear: Vec<(Option<String>, String)>,
    children: Vec<ChildGrant>,
    sends: Vec<Grant>,
    closes: Vec<Grant>,
}

struct ChildGrant {
    context: String,
    intent: &'static str,
    latest: Option<String>,
    key: String,
    revision: u64,
    paired: bool,
    ordinary_only: bool,
    first_with_established: bool,
    first_read: Option<fork_first_pair::FirstRead>,
}

fn child_marker(context: &str) -> String {
    let digest = Sha256::digest(format!("harness/offline49/{context}"));
    format!("child49-{digest:x}")
}

fn child_session_valid(context: &str, session: &Value) -> bool {
    session.is_null() || *session == child_marker(context)
}

// Keep the original owner across authorized detachment. The wire owner
// becomes null but the association in this launch cannot ever move.
#[derive(Clone)]
struct ChildTurn {
    id: String,
    owner: String,
    digest: String,
    cleared_at: Option<u64>,
    detached: bool,
    captured: bool,
}

impl ChildTurn {
    fn from_turn(turn: &Value) -> Option<Self> {
        let id = turn["id"].as_str()?;
        let context = turn["contextId"].as_str()?;
        if turn["harness"] != "codex"
            || turn["model"] != EXAMPLE_MODEL
            || !child_session_valid(context, turn.get("sessionId")?)
        {
            return None;
        }
        let events = turn["events"]
            .as_array()?
            .iter()
            .map(|e| {
                let text = match e["kind"].as_str() {
                    Some("user_message") => &e["event"]["text"],
                    Some("text") => &e["event"]["delta"],
                    _ => &Value::Null,
                };
                json!([e["id"], e["turnId"], e["ts"], e["kind"], text])
            })
            .collect::<Vec<_>>();
        let immutable = json!([
            id,
            turn["workspaceId"],
            turn["idx"],
            turn["startedAt"],
            turn["endedAt"],
            turn["sessionId"],
            turn["harness"],
            turn["model"],
            turn["mode"],
            turn["status"],
            events
        ]);
        Some(Self {
            id: id.to_owned(),
            owner: owner_tag(context),
            captured: !turn["sessionId"].is_null(),
            digest: format!("{:x}", Sha256::digest(serde_json::to_vec(&immutable).ok()?)),
            cleared_at: None,
            detached: false,
        })
    }

    fn visible_in(&self, context: &str) -> bool {
        !self.detached && self.cleared_at.is_none() && self.owner == owner_tag(context)
    }

    fn witness(&self) -> Value {
        json!({"id":self.id,"owner":(!self.detached).then_some(&self.owner),
            "digest":self.digest,"clearedAt":self.cleared_at})
    }
}

fn token() -> Option<String> {
    let mut random = [0; 16];
    rand::rngs::OsRng.try_fill_bytes(&mut random).ok()?;
    Some(format!("{:032x}", u128::from_be_bytes(random)))
}

fn valid_membership(rows: &[Value]) -> bool {
    (1..=8).contains(&rows.len())
        && rows.iter().enumerate().all(|(i, row)| {
            chat_edit::valid_tab(row, chat::PRIMARY, false)
                && !rows[..i].iter().any(|prior| prior["id"] == row["id"])
                && (i == 0 || rows[i - 1]["position"].as_u64() < row["position"].as_u64())
        })
}

pub(crate) fn clear_route(route: &str) -> bool {
    matches!(route, chat_actions::CONTEXT | chat_actions::WORKSPACE)
}

// The workspace target is explicit. Missing IDs on context requests must
// fail parsing before reaching either predicate. Only unreverted rows count.
fn ordinary_clear_eligible(context: Option<&str>, visible: &[&str], detached: bool) -> bool {
    match context {
        Some(id) => visible.contains(&id),
        None => detached || !visible.is_empty(),
    }
}

fn ordinary_clear_hides(target: Option<&str>, context: Option<&str>) -> bool {
    target.is_none() || target == context
}

// A normal Create and an explicit example use the same frozen route. Carry
// their envelope distinction all the way to the locked reservation.
pub(crate) enum Binding<'a> {
    Regular(Option<&'a str>),
    Example(&'a str),
}

impl<'a> From<Option<&'a String>> for Binding<'a> {
    fn from(key: Option<&'a String>) -> Self {
        Self::Regular(key.map(String::as_str))
    }
}

pub(crate) fn write(route: &str) -> bool {
    chat_edit::write(route) || clear_route(route) || route == chat_actions::FORK
}

fn ordinary_example_eligible(live_tabs: usize, retained: bool, available: bool) -> bool {
    (1..=6).contains(&live_tabs) && !retained && available
}

fn ordinary_fork_eligible(live_tabs: usize, cleared: bool, detached: bool) -> bool {
    (1..=7).contains(&live_tabs) && !cleared && !detached
}

fn ordinary_fork_blocks_start(pending: bool, visible_source: bool) -> bool {
    pending || visible_source
}

const EXAMPLE_LABEL: &str = "Offline fork example";
const EXAMPLE_PROMPT: &str = "Show an offline fork example.";
const EXAMPLE_MODEL: &str = "offline-example-v1";

fn marker(turn: &str) -> String {
    let bytes = Sha256::digest(format!("harness/offline48/{turn}"));
    format!("offline48-{bytes:x}")
}

fn fingerprint(id: &str) -> [u8; 32] {
    Sha256::digest(id).into()
}

// The immutable event digest cannot prove ownership after clearing. Keep
// the original owner independently pinned until an admitted close detaches it.
fn owner_tag(context: &str) -> String {
    format!("{:x}", Sha256::digest(context))
}

#[derive(Clone, PartialEq, Eq)]
struct Example {
    turn_id: String,
    owner: String,
    session: String,
    digest: String,
    cleared: bool,
    detached: bool,
}

impl Example {
    fn from_turn(turn: &Value) -> Option<Self> {
        let id = turn["id"].as_str()?;
        let events = turn["events"].as_array()?;
        if !chat::uuid(id)
            || turn["sessionId"] != marker(id)
            || turn["harness"] != "codex"
            || turn["model"] != EXAMPLE_MODEL
            || turn["status"] != "completed"
            || turn["startedAt"] != turn["endedAt"]
            || events.iter().any(|e| e["ts"] != turn["startedAt"])
            || events.first()?["event"]["text"] != EXAMPLE_PROMPT
            || events.len() != SCRIPT.len() + 1
        {
            return None;
        }
        let payload = events
            .iter()
            .enumerate()
            .map(|(index, event)| {
                let field = if index == 0 { "text" } else { "delta" };
                json!([
                    event["id"],
                    event["turnId"],
                    event["ts"],
                    event["kind"],
                    event["event"][field]
                ])
            })
            .collect::<Vec<_>>();
        let immutable = json!([
            id,
            turn["workspaceId"],
            turn["idx"],
            turn["startedAt"],
            turn["endedAt"],
            turn["sessionId"],
            turn["harness"],
            turn["model"],
            turn["mode"],
            turn["status"],
            payload
        ]);
        Some(Self {
            turn_id: id.to_owned(),
            owner: owner_tag(turn["contextId"].as_str()?),
            session: marker(id),
            digest: format!("{:x}", Sha256::digest(serde_json::to_vec(&immutable).ok()?)),
            cleared: false,
            detached: false,
        })
    }

    fn visible_in(&self, id: &str) -> bool {
        !self.cleared && !self.detached && self.owner == owner_tag(id)
    }

    fn witness(&self) -> Value {
        json!({
            "digest": self.digest,
            "owner": (!self.detached).then_some(&self.owner),
            "cleared": self.cleared,
            "detached": self.detached
        })
    }

    fn child(&self, row: &Value) -> bool {
        row["forkSession"] == true
            && row["initialSessionId"] == self.session
            && row["initialModel"] == EXAMPLE_MODEL
            && row["initialHarness"] == "codex"
    }
}

// Normalize only tuples which were independently checked against the source.
// The existing validators still check every key, event, ID, order and bound.
fn verified_tabs(rows: &[Value], source: Option<&Example>) -> bool {
    if rows.len() > 8 {
        return false;
    }
    let mut normalized = rows.to_vec();
    for row in &mut normalized {
        if row["forkSession"] == true {
            if !source.is_some_and(|example| example.child(row)) {
                return false;
            }
            row["forkSession"] = json!(false);
            row["initialSessionId"] = Value::Null;
            row["initialHarness"] = Value::Null;
            row["initialModel"] = Value::Null;
        }
    }
    valid_membership(&normalized)
}

fn verified_history(ids: &[String], v: &Value, source: Option<&Example>) -> Option<()> {
    let mut normalized = v.clone();
    let mut found = false;
    for turn in normalized.get_mut("turns")?.as_array_mut()? {
        if !turn["sessionId"].is_null() {
            let expected = source?;
            let actual = Example::from_turn(turn)?;
            if found
                || !expected.visible_in(turn["contextId"].as_str()?)
                || expected.digest != actual.digest
            {
                return None;
            }
            found = true;
            turn["sessionId"] = Value::Null;
            turn["harness"] = Value::Null;
            turn["model"] = Value::Null;
        }
    }
    (found == source.is_some_and(|s| !s.cleared && !s.detached)
        && chat_stream::ordinary_history(ids, &normalized))
    .then_some(())
}

// Keep only per-row fingerprints and context IDs across generations. A restart
// can confirm one in-flight operation but cannot invent a title, turn or tab.
#[derive(Default, Clone)]
struct Snapshot {
    tabs: Vec<Value>,
    turns: Vec<(String, [u8; 32])>,
    detached: bool,
    next_index: u64,
    used: std::collections::HashSet<[u8; 32]>,
    example: Option<Example>,
    children: Vec<ChildTurn>,
}

// These are lower bounds, retained even if the feed or writer disappears.
// A missing acknowledgement permits only outcomes consistent with them.
#[derive(Default, Clone)]
struct Start {
    context: String,
    prompt: String,
    child: bool,
    first: bool,
    claimed: bool,
    admitted: bool,
    // Insertion is visible before capture and before the first frame.
    // Pin its identity separately from delivery of that frame.
    observed: Option<String>,
    turn: Option<String>,
    deltas: usize,
    ended_with_error: Option<bool>,
}

impl Start {
    fn after_claim(&self, previous: &[Value]) -> Option<Vec<Value>> {
        let mut rows = previous.to_vec();
        if self.first {
            let tab = rows.iter_mut().find(|r| r["id"] == self.context)?;
            if tab["forkSession"] != true {
                // A verified claim-only read may already have advanced
                // the saved tabs before the admission receipt arrives.
                return (self.claimed
                    && tab["forkSession"] == false
                    && tab["initialSessionId"].is_null()
                    && tab["initialHarness"].is_null()
                    && tab["initialModel"].is_null())
                .then_some(rows);
            }
            tab["forkSession"] = json!(false);
            for key in ["initialSessionId", "initialHarness", "initialModel"] {
                tab[key] = Value::Null;
            }
        }
        Some(rows)
    }

    fn after_append(&self, previous: &Snapshot) -> Option<Vec<Value>> {
        let mut rows = self.after_claim(&previous.tabs)?;
        let target = rows.iter_mut().find(|r| r["id"] == self.context)?;
        if target["label"] == "Untitled" && !previous.turns.iter().any(|(c, _)| *c == self.context)
        {
            target["label"] = json!(first_title(&self.prompt));
        }
        Some(rows)
    }

    fn allows_tabs(&self, previous: &Snapshot, rows: &[Value]) -> bool {
        (!self.admitted
            && ((!self.claimed && previous.tabs == rows)
                || self
                    .after_claim(&previous.tabs)
                    .is_some_and(|expected| expected == rows)))
            || self
                .after_append(previous)
                .is_some_and(|expected| expected == rows)
    }

    fn matches(&self, turn: &Value) -> bool {
        let Some(events) = turn["events"].as_array() else {
            return false;
        };
        let error = turn["status"] == "error";
        let Some(deltas) = events.len().checked_sub(1 + usize::from(error)) else {
            return false;
        };
        turn["contextId"] == self.context
            && turn["events"][0]["event"]["text"] == self.prompt
            && self.turn.as_ref().is_none_or(|id| turn["id"] == *id)
            && deltas >= self.deltas
            && self
                .ended_with_error
                .is_none_or(|expected| expected == error && deltas == self.deltas)
    }
}

enum Transition {
    Example {
        reply: Option<Value>,
    },
    Fork {
        reply: Option<Value>,
    },
    Edit(chat_edit::Change),
    Start(Start),
    Clear {
        target: Option<String>,
        acknowledged: bool,
    },
}

impl Snapshot {
    fn append_matches(&self, row: &Value, fork: bool) -> bool {
        let Some(position) = self.tabs.last().and_then(|r| r["position"].as_u64()) else {
            return false;
        };
        let mut candidate = self.tabs.clone();
        candidate.push(row.clone());
        row["position"] == position + 1
            && row["label"] == if fork { "Forked chat" } else { EXAMPLE_LABEL }
            && row["forkSession"] == fork
            && row["id"]
                .as_str()
                .is_some_and(|id| !self.used.contains(&fingerprint(id)))
            && verified_tabs(&candidate, self.example.as_ref())
    }

    // Retain bounded hashes even for removed tabs and invisible turns. Reusing
    // a closed ID must never transfer a draft or a source association.
    fn remember_ids(
        &self,
        tabs: &[Value],
        turns: &[Value],
    ) -> Option<std::collections::HashSet<[u8; 32]>> {
        let mut used = self.used.clone();
        let added = tabs
            .iter()
            .filter(|r| !self.tabs.iter().any(|prev| prev["id"] == r["id"]));
        for row in
            added.chain(turns.iter().skip(self.turns.len()).flat_map(|t| {
                std::iter::once(t).chain(t["events"].as_array().into_iter().flatten())
            }))
        {
            if used.len() >= 4096 || !used.insert(fingerprint(row["id"].as_str()?)) {
                return None;
            }
        }
        Some(used)
    }

    fn reconcile_example(
        &self,
        tabs: &[Value],
        turns: &[Value],
        change: Option<&Transition>,
        clear_committed: bool,
    ) -> Option<Option<Example>> {
        if matches!(change, Some(Transition::Example { .. })) && tabs != self.tabs {
            let turn = turns.last()?;
            if self.example.is_some() || turn["contextId"] != tabs.last()?["id"] {
                return None;
            }
            return Some(Some(Example::from_turn(turn)?));
        }
        let mut source = self.example.clone();
        if let Some(example) = &mut source {
            if let Some(Transition::Clear { target, .. }) = change {
                if clear_committed
                    && target
                        .as_deref()
                        .is_none_or(|id| owner_tag(id) == example.owner)
                {
                    example.cleared = true;
                }
            }
            example.detached |= !tabs.iter().any(|tab| {
                tab["id"]
                    .as_str()
                    .is_some_and(|id| owner_tag(id) == example.owner)
            });
        }
        Some(source)
    }

    fn allows_tabs(&self, rows: &[Value], change: Option<&Transition>) -> bool {
        if !verified_tabs(rows, self.example.as_ref()) {
            return false;
        }
        if self.tabs.is_empty() {
            return rows.len() == 1 && rows[0]["position"] == 0;
        }
        match change {
            Some(Transition::Example { reply } | Transition::Fork { reply }) => {
                if self.tabs == rows {
                    return reply.is_none();
                }
                let Some(last) = rows.last() else {
                    return false;
                };
                rows.len() == self.tabs.len() + 1
                    && rows.starts_with(&self.tabs)
                    && reply.as_ref().is_none_or(|ack| ack == last)
                    && self.append_matches(last, matches!(change, Some(Transition::Fork { .. })))
            }
            Some(Transition::Edit(edit)) => edit.matches(&self.tabs, rows),
            Some(Transition::Start(start)) => start.allows_tabs(self, rows),
            _ => self.tabs == rows,
        }
    }

    fn confirm(
        &self,
        tabs: Vec<Value>,
        turns: &[Value],
        detached: bool,
        change: Option<&Transition>,
        witnesses: &[Value],
    ) -> Option<Self> {
        let visible = turns
            .iter()
            .map(|turn| {
                let id = turn["contextId"].as_str()?.to_owned();
                let hash = Sha256::digest(serde_json::to_vec(turn).ok()?).into();
                Some((id, hash))
            })
            .collect::<Option<Vec<_>>>()?;
        let mut next_index = self.next_index;
        let mut clear_committed = false;
        // A confirmed close is the only way visible rows become detached.
        // A workspace clear is the only way to lose detached availability.
        let expected_detached = self.detached
            || self
                .turns
                .iter()
                .any(|(id, _)| !tabs.iter().any(|t| t["id"] == *id));
        if !matches!(change, Some(Transition::Clear { .. })) && detached != expected_detached {
            return None;
        }
        if self.tabs.is_empty() {
            let expected = match turns.first() {
                Some(turn) => first_title(turn["events"][0]["event"]["text"].as_str()?),
                None => "Untitled".into(),
            };
            if tabs[0]["label"] != expected || turns.iter().enumerate().any(|(i, t)| t["idx"] != i)
            {
                return None;
            }
            next_index = turns.len() as u64;
        } else if let Some(Transition::Clear {
            target,
            acknowledged,
        }) = change
        {
            // A lost acknowledgement permits the old snapshot or the complete
            // result, never a mixture, even if the writer generation changed.
            let unchanged = !acknowledged && self.detached == detached && self.turns == visible;
            let committed = detached
                == (self.detached && !ordinary_clear_hides(target.as_deref(), None))
                && self
                    .turns
                    .iter()
                    .filter(|(id, _)| !ordinary_clear_hides(target.as_deref(), Some(id)))
                    .eq(&visible);
            if !unchanged && !committed {
                return None;
            }
            clear_committed = committed;
        } else if matches!(change, Some(Transition::Example { .. })) && self.tabs != tabs {
            if visible.len() != self.turns.len() + 1
                || !visible.starts_with(&self.turns)
                || turns.last()?["idx"] != self.next_index
            {
                return None;
            }
            next_index += 1;
        } else if let Some(Transition::Start(start)) = change {
            if visible == self.turns {
                if start.admitted
                    || ((start.claimed || tabs != self.tabs)
                        && tabs != start.after_claim(&self.tabs)?)
                {
                    return None;
                }
            } else {
                let last = turns.last()?;
                if visible.len() != self.turns.len() + 1
                    || !visible.starts_with(&self.turns)
                    || last["idx"] != next_index
                    || !start.matches(last)
                    || tabs != start.after_append(self)?
                {
                    return None;
                }
                next_index += 1;
            }
        } else if !self
            .turns
            .iter()
            .filter(|(id, _)| tabs.iter().any(|t| t["id"] == *id))
            .eq(&visible)
        {
            return None;
        }
        let mut children = self.children.clone();
        if matches!(change, Some(Transition::Start(start)) if start.child)
            && next_index > self.next_index
        {
            children.push(ChildTurn::from_turn(turns.last()?)?);
        }
        if children.len() != witnesses.len() {
            return None;
        }
        let mut stamp = None;
        for (child, witness) in children.iter_mut().zip(witnesses) {
            child.detached |= !tabs.iter().any(|tab| {
                tab["id"]
                    .as_str()
                    .is_some_and(|id| owner_tag(id) == child.owner)
            });
            if let Some(Transition::Clear { target, .. }) = change {
                if clear_committed
                    && child.cleared_at.is_none()
                    && target
                        .as_deref()
                        .is_none_or(|id| owner_tag(id) == child.owner)
                {
                    let time = witness["clearedAt"]
                        .as_u64()
                        .filter(|v| (1..=9_007_199_254_740_991).contains(v))?;
                    if stamp.replace(time).is_some_and(|prior| prior != time) {
                        return None;
                    }
                    child.cleared_at = Some(time);
                }
            }
            if child.witness() != *witness {
                return None;
            }
        }
        Some(Self {
            children,
            example: self.reconcile_example(&tabs, turns, change, clear_committed)?,
            used: self.remember_ids(&tabs, turns)?,
            tabs,
            turns: visible,
            detached,
            next_index,
        })
    }
}

// Called only after ordinary_history has validated every saved event, identity
// and timestamp. An older interruption can never outlive a newer final turn.
fn ordinary_resume_source<'a>(turns: &'a [Value], context: &str) -> Option<&'a str> {
    let latest = turns.last()?;
    let prompt = &latest["events"][0]["event"];
    if context.is_empty()
        || context.starts_with("task:")
        || turns.iter().any(|t| {
            t["contextId"] != context
                || t["workspaceId"] != "dev-workspace"
                || t["status"] == "streaming"
                || t["mode"] != "default"
                || t.get("sessionId") != Some(&Value::Null)
                || !t["harness"].is_null()
                || !t["model"].is_null()
        })
        || latest["status"] != "interrupted"
        || prompt["kind"] != "user_message"
        || prompt["text"]
            .as_str()?
            .trim_matches(|c: char| (c.is_whitespace() && c != '\u{0085}') || c == '\u{feff}')
            .is_empty()
    {
        return None;
    }
    latest["id"].as_str().filter(|id| !id.is_empty())
}

#[derive(Default)]
pub struct Ledger {
    sequence: u64,
    pending: Option<Ticket>,
    history_request: Option<String>,
    saved: Snapshot,
    change: Option<Transition>,
    listed: Option<(Scope, Vec<Value>)>,
    ready: Option<Ready>,
    // Continuity only. A confirm read must still come from the document and
    // writer that owned the original stream, even if readback is identical.
    continuity: Option<(Scope, String)>,
    child_revision: Option<(u64, u64)>,
    revision: Option<(u64, u64)>,
    runs: Vec<Run>,
    close_turn: Option<String>,
    // Native verification observes the real renderer's reads. Never grant
    // Send by fabricating an extra read from a test driver.
    #[cfg(feature = "workflow-comparison")]
    tabs: Option<Value>,
    #[cfg(feature = "workflow-comparison")]
    history: Option<Value>,
}

impl Ledger {
    pub fn retire(&mut self, owner: impl Fn(Scope) -> bool) {
        self.retire_runs(&owner);
        self.revoke_grants(owner);
    }

    // Unlike feed retirement, checkout loss keeps the exact pending stream
    // receipts bound until the sidecar commits its private interruption.
    pub fn revoke_grants(&mut self, owner: impl Fn(Scope) -> bool) {
        if self
            .continuity
            .as_ref()
            .is_some_and(|(scope, _)| owner(*scope))
        {
            self.continuity = None;
        }
        if self.pending.is_some_and(|t| owner(t.scope)) {
            self.pending = None;
            self.history_request = None;
        }
        if self.listed.as_ref().is_some_and(|(scope, _)| owner(*scope)) {
            self.listed = None;
        }
        if self.ready.as_ref().is_some_and(|r| owner(r.scope)) {
            self.ready = None;
        }
    }

    pub fn admit_example(
        &mut self,
        scope: Scope,
        route: &str,
        arg: &Value,
        key: &str,
    ) -> Option<Ticket> {
        let ready = self.ready.as_ref()?;
        if !self.runs.is_empty()
            || scope != ready.scope
            || route != chat_edit::CREATE
            || chat::selector(arg) != Some(chat::PRIMARY)
            || ready.example.as_deref() != Some(key)
        {
            return None;
        }
        self.change = Some(Transition::Example { reply: None });
        self.issue(scope, chat_edit::CREATE)
    }

    pub fn admit(
        &mut self,
        scope: Scope,
        route: &str,
        arg: &Value,
        key: Option<&str>,
    ) -> Option<Ticket> {
        self.close_turn = None;
        if !self.runs.is_empty() && write(route) {
            let ready = self.ready.as_ref().filter(|r| r.scope == scope)?;
            if route != chat_edit::CLOSE || !chat_edit::permits(route, arg) {
                return None;
            }
            let key = key?;
            let target = ready
                .closes
                .iter()
                .find(|grant| grant.key == key && arg["contextId"] == grant.context)?;
            self.close_turn = Some(target.latest.clone()?);
            self.change = Some(Transition::Edit(chat_edit::Change::ordinary(route, arg)));
            return self.issue(scope, chat_edit::CLOSE);
        }
        if route == chat_actions::FORK {
            let ready = self.ready.as_ref()?;
            let source = self.saved.example.as_ref()?;
            if scope != ready.scope
                || arg["workspaceId"] != chat::PRIMARY
                || !chat_actions::permits(route, arg)
                || ready.fork.as_deref()? != key?
                || source.session != marker(arg["turnId"].as_str()?)
                || !ordinary_fork_eligible(self.saved.tabs.len(), source.cleared, source.detached)
            {
                return None;
            }
            self.change = Some(Transition::Fork { reply: None });
            return self.issue(scope, chat_actions::FORK);
        }
        if clear_route(route) {
            let ready = self.ready.as_ref()?;
            if scope != ready.scope
                || arg["workspaceId"] != chat::PRIMARY
                || !chat_actions::permits(route, arg)
            {
                return None;
            }
            let (route, target) = match route {
                chat_actions::CONTEXT => (chat_actions::CONTEXT, Some(arg["contextId"].as_str()?)),
                chat_actions::WORKSPACE => (chat_actions::WORKSPACE, None),
                _ => return None,
            };
            let key = key?;
            if !ready
                .clear
                .iter()
                .any(|(id, k)| id.as_deref() == target && k == key)
            {
                return None;
            }
            self.change = Some(Transition::Clear {
                target: target.map(str::to_owned),
                acknowledged: false,
            });
            return self.issue(scope, route);
        }
        if !chat_edit::write(route) {
            if key.is_some() {
                return None;
            }
            return self.begin(scope, route, arg);
        }
        let ready = self.ready.as_ref()?;
        if ready.scope != scope || ready.edit_token != key? || !chat_edit::permits(route, arg) {
            return None;
        }
        let rows = &self.saved.tabs;
        let owned = rows.iter().any(|t| t["id"] == arg["contextId"]);
        let route = match route {
            chat_edit::CREATE if arg["workspaceId"] == chat::PRIMARY && rows.len() < 8 => {
                chat_edit::CREATE
            }
            chat_edit::RENAME if owned => chat_edit::RENAME,
            chat_edit::CLOSE if owned => chat_edit::CLOSE,
            _ => return None,
        };
        self.change = Some(Transition::Edit(chat_edit::Change::ordinary(route, arg)));
        self.issue(scope, route)
    }

    pub fn begin(&mut self, scope: Scope, route: &str, arg: &Value) -> Option<Ticket> {
        if self.pending.is_some_and(|t| write(t.route))
            || chat::selector(arg) != Some(chat::PRIMARY)
        {
            return None;
        }
        let route = match route {
            chat::TABS => {
                // Only contexts idle at both observations may receive a grant.
                for run in &mut self.runs {
                    // Only a stream bound under the supervisor lock can
                    // actually be live. An unbound first reservation has
                    // no private pipe and must reconcile on its next read.
                    if run.start.first && run.request.is_empty() {
                        run.released = true;
                    }
                    run.active_on_list = !run.released;
                }
                self.listed = None;
                chat::TABS
            }
            chat::HISTORY if self.listed.as_ref()?.0 == scope => chat::HISTORY,
            _ => return None,
        };
        self.issue(scope, route)
    }

    fn issue(&mut self, scope: Scope, route: &'static str) -> Option<Ticket> {
        if self
            .continuity
            .as_ref()
            .is_some_and(|(prior, _)| *prior != scope)
        {
            self.continuity = None;
        }
        self.ready = None;
        self.history_request = None;
        self.sequence = self.sequence.checked_add(1)?;
        let ticket = Ticket {
            scope,
            route,
            example: route == chat_edit::CREATE
                && matches!(self.change, Some(Transition::Example { .. })),
            sequence: self.sequence,
        };
        self.pending = Some(ticket);
        Some(ticket)
    }

    pub fn current(&self, ticket: Ticket) -> bool {
        self.pending == Some(ticket)
    }

    pub fn bind(&mut self, ticket: Ticket, request: &str) -> bool {
        if self.pending != Some(ticket) {
            return false;
        }
        if ticket.route == chat::HISTORY {
            for run in &mut self.runs {
                run.capture();
            }
            self.history_request = Some(request.to_owned());
        }
        true
    }

    pub fn viewed(&mut self, scope: Scope, request: &str) -> bool {
        if self.pending.is_some_and(|t| t.scope == scope)
            && self.history_request.as_deref() == Some(request)
        {
            self.history_request = None;
            return true;
        }
        false
    }

    pub fn finish(&mut self, t: Ticket, result: Option<Value>) -> Option<Value> {
        if self.pending != Some(t) {
            return None;
        }
        self.pending = None;
        self.history_request = None;
        if clear_route(t.route) {
            let value = result.filter(Value::is_null)?;
            let Transition::Clear { acknowledged, .. } = self.change.as_mut()? else {
                return None;
            };
            *acknowledged = true;
            return Some(value);
        }
        if t.example || t.route == chat_actions::FORK {
            let value = result?;
            let reply = match self.change.as_mut()? {
                Transition::Example { reply } if t.example => reply,
                Transition::Fork { reply } if t.route == chat_actions::FORK => reply,
                _ => return None,
            };
            if !self.saved.append_matches(&value, !t.example) {
                return None;
            }
            *reply = Some(value.clone());
            return Some(value);
        }
        if chat_edit::write(t.route) {
            let value = result?;
            let Transition::Edit(edit) = self.change.as_mut()? else {
                return None;
            };
            return edit.acknowledge(&self.saved.tabs, &value).then_some(value);
        }
        if t.route == chat::TABS {
            let v = result?;
            let rows = v.as_array()?;
            if !self.runs.is_empty() && self.change.is_none() {
                if !concurrency::titles(&self.saved, rows, &self.runs) {
                    return None;
                }
            } else if !self.saved.allows_tabs(rows, self.change.as_ref()) {
                return None;
            }
            if let Some(Transition::Start(start)) = &mut self.change {
                // Even a list without its subsequent history response can prove
                // the claim or an automatic title change. Never go backwards.
                if start.first && *rows != self.saved.tabs {
                    start.claimed = true;
                }
                if *rows != self.saved.tabs && *rows != start.after_claim(&self.saved.tabs)? {
                    start.admitted = true;
                }
            }
            // A witnessed automatic title makes a later missing turn invalid.
            for run in &mut self.runs {
                let target = |t: &&Value| t["id"] == run.start.context;
                if rows.iter().find(target) != self.saved.tabs.iter().find(target) {
                    if run.start.first {
                        run.start.claimed = true;
                        let spent = run.start.after_claim(&self.saved.tabs)?;
                        if rows.iter().find(target) == spent.iter().find(target) {
                            continue;
                        }
                    }
                    run.start.admitted = true;
                }
            }
            self.listed = Some((t.scope, rows.clone()));
            return Some(v);
        }
        let (scope, tabs) = self.listed.take()?;
        let ids = tabs
            .iter()
            .map(|r| r["id"].as_str().map(str::to_owned))
            .collect::<Option<Vec<_>>>()?;
        let mut v = result?;
        let detached = match v.as_object_mut()?.remove("ordinaryDetached") {
            None => false,
            Some(Value::Bool(true)) => true,
            _ => return None,
        };
        let available = match v.as_object_mut()?.remove("ordinaryExampleAvailable") {
            None => false,
            Some(Value::Bool(true)) => true,
            _ => return None,
        };
        let witness = v.as_object_mut()?.remove("ordinaryExampleWitness");
        let read_revision = match v.as_object_mut()?.remove("ordinaryRevision") {
            None if self.revision.is_none() => None,
            Some(value) => {
                let revision = value
                    .as_u64()
                    .filter(|n| (1..=9_007_199_254_740_991).contains(n))?;
                if self
                    .revision
                    .is_some_and(|(g, old)| scope.1 < g || (scope.1 == g && revision <= old))
                {
                    return None;
                }
                Some(revision)
            }
            _ => return None,
        };
        let child_revision = v.as_object_mut()?.remove("ordinaryChildRevision");
        let child_witnesses = v.as_object_mut()?.remove("ordinaryChildWitnesses");
        let witnesses = match &child_witnesses {
            Some(value) => value.as_array()?.as_slice(),
            None => &[],
        };
        if scope != t.scope || !serde_json::to_vec(&v).is_ok_and(|b| b.len() <= 65536) {
            return None;
        }
        let turns = v["turns"].as_array()?;
        if turns.len() > 32 {
            return None;
        }
        let mut runs = self.runs.clone();
        let checkpoint = concurrency::advance(&self.saved, &tabs, turns, &mut runs)?;
        if !runs.is_empty() && self.change.is_none() && tabs != checkpoint.tabs {
            return None;
        }
        let saved = checkpoint.confirm(tabs, turns, detached, self.change.as_ref(), witnesses)?;
        let needs_revision =
            !saved.children.is_empty() || saved.tabs.iter().any(|tab| tab["forkSession"] == true);
        if needs_revision != child_revision.is_some() || needs_revision != child_witnesses.is_some()
        {
            return None;
        }
        let revision = if let Some(value) = child_revision {
            let n = value
                .as_u64()
                .filter(|v| (1..=9_007_199_254_740_991).contains(v))?;
            if self.child_revision.is_some_and(|(generation, prior)| {
                scope.1 < generation || scope.1 == generation && n <= prior
            }) {
                return None;
            }
            Some(n)
        } else {
            None
        };

        // Check the raw append (or the exact pinned prefix) before exposing a
        // null tuple. The projected row cannot authorize a generic Send.
        for turn in v["turns"].as_array_mut()? {
            if saved.children.iter().any(|c| turn["id"] == c.id) {
                for field in ["sessionId", "harness", "model"] {
                    turn[field] = Value::Null;
                }
            }
        }
        verified_history(&ids, &v, saved.example.as_ref())?;
        let turns = v["turns"].as_array()?;
        if witness != saved.example.as_ref().map(Example::witness) {
            return None;
        }
        let mut ready = Ready {
            example: None,
            fork: None,
            scope,
            edit_token: token()?,
            resume: Vec::new(),
            clear: Vec::new(),
            children: Vec::new(),
            sends: Vec::new(),
            closes: Vec::new(),
        };
        if read_revision.is_some() && revision.is_some() && read_revision != revision {
            return None;
        }
        // A close confirmation may outlive its target. Only the exact
        // interrupted turn can authorize detachment while a sibling runs.
        let active_on_list = runs
            .iter()
            .filter(|run| run.active_on_list)
            .map(|run| run.start.context.clone())
            .collect::<Vec<_>>();
        // A reserved peer still needs its original sibling attached until
        // insertion. Let an early confirmation expire with the released run.
        let can_detach = runs.iter().all(Run::verified_insertion);
        for run in &runs {
            if can_detach
                && !run.active_on_list
                && run.released
                && run.scope == scope
                && run.start.ended_with_error.is_some()
            {
                let latest = run.start.turn.as_ref()?;
                if turns
                    .iter()
                    .rfind(|t| t["contextId"] == run.start.context)
                    .is_some_and(|t| t["id"] == *latest && t["status"] == "interrupted")
                {
                    ready.closes.push(Grant {
                        context: run.start.context.clone(),
                        latest: Some(latest.clone()),
                        key: token()?,
                    });
                }
            }
        }
        runs.retain(|run| {
            !run.released
                || turns
                    .iter()
                    .any(|t| t["contextId"] == run.start.context && t["status"] == "streaming")
        });
        let busy = !runs.is_empty() || !active_on_list.is_empty();
        for (context, tab) in ids.iter().zip(&saved.tabs) {
            let partition = turns
                .iter()
                .filter(|t| t["contextId"] == *context)
                .cloned()
                .collect::<Vec<_>>();
            if active_on_list.contains(context)
                || runs.len() == 2
                || runs.iter().any(|run| run.start.context == *context)
            {
                continue;
            }
            let resume = ordinary_resume_source(&partition, context);
            let mut grant = |intent, latest: Option<&str>| {
                let paired =
                    read_revision.is_some() && latest.is_some_and(|id| saved.established(tab, id));
                let ordinary_only = read_revision.is_some() && intent == "first";
                if busy && !paired && !ordinary_only {
                    return Some(());
                }
                ready.children.push(ChildGrant {
                    context: context.clone(),
                    intent,
                    latest: latest.map(str::to_owned),
                    key: token()?,
                    revision: revision?,
                    paired,
                    ordinary_only,
                    first_with_established: false,
                    first_read: None,
                });
                Some(())
            };
            if tab["forkSession"] == true {
                if !partition.is_empty() {
                    return None;
                }
                if saved
                    .example
                    .as_ref()
                    .is_some_and(|s| !s.cleared && !s.detached && s.child(tab))
                {
                    grant("first", None)?;
                }
            } else if saved.children.iter().any(|c| c.visible_in(context)) {
                grant("send", Some(partition.last()?["id"].as_str()?))?;
                if resume.is_some() {
                    grant("resume", resume)?;
                }
            } else if !saved
                .example
                .as_ref()
                .is_some_and(|source| source.visible_in(context))
            {
                if let Some(source) = resume {
                    ready
                        .resume
                        .push((context.clone(), source.to_owned(), token()?));
                }
                if read_revision.is_some() {
                    ready.sends.push(Grant {
                        context: context.clone(),
                        latest: partition
                            .last()
                            .and_then(|turn| turn["id"].as_str().map(String::from)),
                        key: token()?,
                    });
                }
            }
        }
        saved.pin_first_pairs(&mut ready, &runs);
        saved.authorize_children(&mut ready, &runs);
        // Private preconditions stay out of Node, the frozen reply and the
        // raw proof. Legacy single-context Resume keeps its original shape.
        if self.continuity.is_none() {
            self.continuity = Some((scope, token()?));
        }
        let visible = saved
            .turns
            .iter()
            .map(|(id, _)| id.as_str())
            .collect::<Vec<_>>();
        let mut keys = std::collections::HashSet::from([ready.edit_token.clone()]);
        if !ready
            .sends
            .iter()
            .chain(&ready.closes)
            .all(|g| keys.insert(g.key.clone()))
            || !keys.insert(self.continuity.as_ref()?.1.clone())
            || !ready.resume.iter().all(|(_, _, k)| keys.insert(k.clone()))
            || ready.children.len() > 14
            || !ready
                .children
                .iter()
                .all(|grant| keys.insert(grant.key.clone()))
        {
            return None;
        }
        for target in ids.iter().map(Some).chain([None]) {
            if ordinary_clear_eligible(target.map(String::as_str), &visible, detached) {
                let key = token()?;
                if !keys.insert(key.clone()) {
                    return None;
                }
                ready.clear.push((target.cloned(), key));
            }
        }
        if available {
            if !ordinary_example_eligible(ids.len(), saved.example.is_some(), available)
                || saved.next_index >= 32
            {
                return None;
            }
            let grant = token()?;
            if !keys.insert(grant.clone()) {
                return None;
            }
            ready.example = Some(grant);
        } else if saved.example.as_ref().is_some_and(|source| {
            ordinary_fork_eligible(ids.len(), source.cleared, source.detached)
        }) {
            let grant = token()?;
            if !keys.insert(grant.clone()) {
                return None;
            }
            ready.fork = Some(grant);
        }
        #[cfg(feature = "workflow-comparison")]
        {
            self.tabs = Some(Value::Array(saved.tabs.clone()));
            self.history = Some(v.clone());
        }
        if let Some(n) = read_revision {
            self.revision = Some((scope.1, n));
            v["ordinarySendTokens"] = Value::Array(
                ready
                    .sends
                    .iter()
                    .map(|grant| json!({"contextId":grant.context,"token":grant.key}))
                    .collect(),
            );
        }
        if busy {
            ready.example = None;
            ready.fork = None;
            ready.clear.clear();
            if !ready.closes.is_empty() {
                v["ordinaryCloseTokens"]=Value::Array(ready.closes.iter().map(|grant|json!({"contextId":grant.context,"turnId":grant.latest,"token":grant.key})).collect());
            }
        }
        if let Some(key) = &ready.example {
            v["ordinaryExampleToken"] = json!(key);
        }
        if let Some(revision) = revision {
            self.child_revision = Some((scope.1, revision));
        }
        if !ready.children.is_empty() {
            v["ordinaryChildTokens"] =
                Value::Array(ready.children.iter().map(ChildGrant::wire).collect());
        }
        if let Some(key) = &ready.fork {
            v["ordinaryForkToken"] = json!(key);
        }
        v["ordinaryClearTokens"] = Value::Array(
            ready
                .clear
                .iter()
                .map(|(id, key)| json!({"contextId":id, "token":key}))
                .collect(),
        );
        v["ordinaryScopeToken"] = json!(self.continuity.as_ref()?.1);
        if !busy {
            v["ordinaryEditToken"] = json!(ready.edit_token);
        }
        self.runs = runs;
        if ids.len() == 1 && !busy {
            if let Some((_, _, key)) = ready.resume.first() {
                v["ordinaryResumeToken"] = json!(key);
            }
        } else {
            v["ordinaryResumeTokens"]=Value::Array(ready.resume.iter().map(|(context,source,key)|json!({"contextId":context,"sourceTurnId":source,"token":key})).collect());
        }
        self.saved = saved;
        self.change = None;
        self.ready = Some(ready);
        Some(v)
    }

    pub fn consume_if(
        &mut self,
        scope: Scope,
        context: &str,
        source: Option<&str>,
        token: Option<&str>,
        prompt: &str,
        reserve: impl FnOnce() -> bool,
    ) -> bool {
        let Some(ready) = &self.ready else {
            return false;
        };
        let Some(tab) = self.saved.tabs.iter().find(|r| r["id"] == context) else {
            return false;
        };
        if ready.scope != scope
            || self.saved.children.iter().any(|c| c.visible_in(context))
            || ordinary_fork_blocks_start(
                tab["forkSession"] == true,
                self.saved
                    .example
                    .as_ref()
                    .is_some_and(|s| s.visible_in(context)),
            )
        {
            return false;
        }
        if let Some((_, revision)) = self.revision {
            let Some(grant) = ready.sends.iter().find(|grant| grant.context == context) else {
                return false;
            };
            let eligible = match (source, token) {
                (None, Some(key)) => grant.key == key,
                (Some(id), Some(key)) => {
                    prompt == crate::chat_resume::PROMPT
                        && ready
                            .resume
                            .iter()
                            .any(|(c, s, k)| c == context && id == s && key == k)
                }
                _ => false,
            };
            if !eligible || !self.slot(scope, context, false) || !reserve() {
                return false;
            }
            self.reserve_with_established(Run::new(
                scope,
                context,
                prompt,
                false,
                revision,
                grant.latest.clone(),
                if source.is_some() { "resume" } else { "send" },
            ));
            return true;
        }
        match (source, token) {
            (None, None) => {}
            (Some(id), Some(key))
                if ready
                    .resume
                    .iter()
                    .any(|(c, s, k)| c == context && s == id && k == key) => {}
            _ => return false,
        }
        // Reserve only after the whole read matches. Both ledgers stay locked
        // so a stale click spends no ID and an ID conflict burns no fresh read.
        if !reserve() {
            return false;
        }
        self.change = Some(Transition::Start(Start {
            context: context.to_owned(),
            prompt: prompt.to_owned(),
            ..Default::default()
        }));
        self.ready = None;
        true
    }

    pub fn consume_child_if(
        &mut self,
        scope: Scope,
        context: &str,
        source: Option<&str>,
        key: &str,
        prompt: &str,
        reserve: impl FnOnce() -> bool,
    ) -> Option<Value> {
        let ready = self.ready.as_ref().filter(|r| r.scope == scope)?;
        let grant = ready
            .children
            .iter()
            .find(|g| g.key == key && g.context == context)?;
        let first = grant.intent == "first";
        let resume = grant.intent == "resume";
        if grant.paired {
            let tab = self.saved.tabs.iter().find(|tab| tab["id"] == context)?;
            if first || !self.saved.established(tab, grant.latest.as_deref()?) {
                return None;
            }
        }
        // A running first has no established predecessor. Only the
        // dedicated pair proof may authorize this exception to slot().
        if !self.saved.child_compatible(scope, &self.runs, grant)
            || (!self.runs.iter().any(|peer| peer.start.first) && !self.slot(scope, context, true))
            || source.is_some() != resume
            || (resume
                && (source != grant.latest.as_deref() || prompt != crate::chat_resume::PROMPT))
        {
            return None;
        }
        let parent = if first {
            Some(self.first_source(context)?)
        } else {
            None
        };
        let precondition = json!({"intent":grant.intent,"contextId":context,"expectedLatestTurnId":grant.latest,
            "sourceTurnId":parent,"feed":scope.0,"generation":scope.1,"revision":grant.revision});
        if !reserve() {
            return None;
        }
        if grant.shareable() {
            let mut run = Run::new(
                scope,
                context,
                prompt,
                true,
                grant.revision,
                grant.latest.clone(),
                grant.intent,
            );
            if grant.first_with_established {
                run.first_pair_source = parent.map(str::to_owned);
            }
            run.first_read.clone_from(&grant.first_read);
            self.reserve_with_first_pair(run);
            return Some(precondition);
        }
        self.change = Some(Transition::Start(Start {
            context: context.to_owned(),
            prompt: prompt.to_owned(),
            first,
            child: true,
            ..Default::default()
        }));
        self.ready = None;
        Some(precondition)
    }

    pub fn working(&mut self) {
        if let Some(Transition::Start(start)) = &mut self.change {
            start.admitted = true;
        }
    }

    // Called only after the stream job checked the exact frame and order
    // while its stream ID and feed remain locked.
    pub fn observe(&mut self, context: &str, frame: &Value) -> bool {
        // A peer's started frame can arrive before either row is in the
        // verified snapshot and therefore before its ID is in saved.used.
        if frame["kind"] == "started"
            && self.runs.iter().any(|run| {
                run.start.context != context
                    && run
                        .start
                        .turn
                        .as_deref()
                        .is_some_and(|id| frame["turnId"] == id)
            })
        {
            return false;
        }
        let start = if let Some(Transition::Start(start)) = &mut self.change {
            start
        } else if let Some(run) = self
            .runs
            .iter_mut()
            .find(|r| r.start.context == context && !r.released)
        {
            &mut run.start
        } else {
            return false;
        };
        if start.context != context || start.ended_with_error.is_some() {
            return false;
        }
        if frame["kind"] == "started" {
            let Some(id) = frame["turnId"].as_str() else {
                return false;
            };
            if start.turn.is_some()
                || match &start.observed {
                    Some(observed) => observed != id,
                    None => self.saved.used.contains(&fingerprint(id)),
                }
            {
                return false;
            }
            start.turn = Some(id.to_owned());
        } else if start.turn.is_none() {
            return false;
        } else if frame["event"]["kind"] == "text" {
            start.deltas += 1;
        } else {
            start.ended_with_error = Some(frame["event"]["kind"] == "error");
        }
        start.admitted = true;
        true
    }

    #[cfg(feature = "workflow-comparison")]
    pub fn proof(&self, scope: Scope) -> Option<(Value, Value)> {
        if self.ready.as_ref()?.scope != scope {
            return None;
        }
        Some((self.tabs.clone()?, self.history.clone()?))
    }
}

// JS slices by UTF-16 code unit. Round a split surrogate down before
// looking for a word boundary and never retain an incomplete scalar.
fn first_title(prompt: &str) -> String {
    let compact = prompt
        .split(|c: char| c.is_whitespace() || c == '\u{feff}')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if compact.encode_utf16().count() <= 40 {
        return compact;
    }
    let mut units = 0;
    let prefix = compact
        .chars()
        .take_while(|c| {
            units += c.len_utf16();
            units <= 39
        })
        .collect::<String>();
    let trimmed = prefix.trim_end();
    let head = trimmed
        .rsplit_once(' ')
        .filter(|(s, _)| s.encode_utf16().count() >= 24)
        .map_or(trimmed, |(s, _)| s);
    format!("{head}…")
}

#[cfg(test)]
mod tests {
    use super::*;
    include!("ordinary_concurrency_tests.rs");
    include!("ordinary_mixed_tests.rs");
    include!("ordinary_fork_pair_tests.rs");
    include!("ordinary_fork_first_tests.rs");
    include!("ordinary_fork_first_established_tests.rs");
    include!("ordinary_fork_first_pair_tests.rs");
    const TAB: &str = "00000000-0000-7000-8000-000000000001";
    const SCOPE: Scope = (1, 1);

    fn tabs() -> Value {
        json!([{"id":TAB,"workspaceId":"dev-workspace","position":0,"label":"Untitled","createdAt":1,"forkSession":false,"initialSessionId":null,"initialHarness":null,"initialModel":null}])
    }

    const SOURCE: &str = "00000000-0000-7000-8000-000000000002";
    fn interruption() -> Value {
        json!({"turns":[{
            "id":SOURCE, "workspaceId":"dev-workspace", "contextId":TAB,
            "idx":0, "status":"interrupted", "startedAt":1, "endedAt":2,
            "mode":"default", "sessionId":null, "harness":null, "model":null,
            "inputTokens":null, "outputTokens":null, "cachedInputTokens":null,
            "pricingKey":null, "costMicros":null,
            "events":[{
                "id":"00000000-0000-7000-8000-000000000003", "ts":1,
                "turnId":SOURCE, "kind":"user_message",
                "event":{"kind":"user_message", "text":"Untitled"}
            }]
        }]})
    }

    fn read(ledger: &mut Ledger, scope: Scope) -> String {
        let arg = json!({"workspaceId":"dev-workspace"});
        let list = ledger.begin(scope, chat::TABS, &arg).unwrap();
        ledger.finish(list, Some(tabs())).unwrap();
        let ticket = ledger.begin(scope, chat::HISTORY, &arg).unwrap();
        let mut v = ledger.finish(ticket, Some(interruption())).unwrap();
        let token = v
            .as_object_mut()
            .unwrap()
            .remove("ordinaryResumeToken")
            .unwrap();
        assert!(v
            .as_object_mut()
            .unwrap()
            .remove("ordinaryEditToken")
            .is_some());
        assert!(v
            .as_object_mut()
            .unwrap()
            .remove("ordinaryScopeToken")
            .is_some());
        assert_eq!(
            v.as_object_mut()
                .unwrap()
                .remove("ordinaryClearTokens")
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            2
        );
        assert_eq!(v, interruption());
        #[cfg(feature = "workflow-comparison")]
        assert_eq!(ledger.proof(scope).unwrap(), (tabs(), interruption()));
        token.as_str().unwrap().to_owned()
    }

    #[test]
    fn scope_continuity_survives_confirmation_but_not_feed_or_writer_loss() {
        let mut ledger = Ledger::default();
        let before = refresh(&mut ledger, SCOPE, tabs(), interruption()).unwrap();
        let scope = &before["ordinaryScopeToken"];
        assert!(scope.as_str().is_some_and(|s| s.len() == 32
            && s.bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())));
        assert!(ledger.consume_if(SCOPE, TAB, None, None, "next", || true));
        ledger.retire(|s| s.0 != SCOPE.0);
        let same = refresh(&mut ledger, SCOPE, tabs(), interruption()).unwrap();
        assert!(same["ordinaryScopeToken"] == *scope);
        assert!(same["ordinaryEditToken"] != before["ordinaryEditToken"]);
        assert!(ledger
            .admit(
                SCOPE,
                chat_edit::CLOSE,
                &json!({"contextId":TAB}),
                scope.as_str()
            )
            .is_none());

        let mut previous = same;
        for (next, retired) in [((1, 2), false), ((2, 2), false), ((2, 2), true)] {
            if retired {
                ledger.retire(|s| s == next);
            }
            let replacement = refresh(&mut ledger, next, tabs(), interruption()).unwrap();
            assert!(replacement["ordinaryScopeToken"].is_string());
            assert!(replacement["ordinaryScopeToken"] != previous["ordinaryScopeToken"]);
            previous = replacement;
        }
    }

    #[test]
    fn stale_resume_spends_no_stream_id_and_failed_reservation_preserves_read() {
        let mut ledger = Ledger::default();
        let old = read(&mut ledger, SCOPE);
        let fresh = read(&mut ledger, SCOPE);
        let mut streams = chat_stream::Ledger::default();
        let id = "00000000-0000-4000-8000-000000000001";
        let used = "00000000-0000-4000-8000-000000000002";
        assert!(streams.reserve_id(used));
        let mut start = |source: &str, token: &str, stream: &str| {
            ledger.consume_if(SCOPE, TAB, Some(source), Some(token), "Untitled", || {
                streams.reserve_id(stream)
            })
        };
        assert!(!start(SOURCE, &old, id));
        assert!(!start(TAB, &fresh, id));
        assert!(!start(SOURCE, &fresh, used));
        assert!(start(SOURCE, &fresh, id));
        assert!(!start(SOURCE, &fresh, id));
    }

    #[test]
    fn resume_binds_the_exact_read_and_races_send_for_one_start() {
        let mut ledger = Ledger::default();
        let old = read(&mut ledger, SCOPE);
        let current = read(&mut ledger, SCOPE);
        assert_ne!(old, current);
        let key = Some(current.as_str());
        let source = Some(SOURCE);
        assert!(!ledger.consume_if(SCOPE, TAB, source, Some(&old), "Untitled", || true));
        assert!(!ledger.consume_if((1, 2), TAB, source, key, "Untitled", || true));
        assert!(!ledger.consume_if((2, 1), TAB, source, key, "Untitled", || true));
        assert!(!ledger.consume_if(SCOPE, SOURCE, source, key, "Untitled", || true));
        assert!(!ledger.consume_if(SCOPE, TAB, Some(TAB), key, "Untitled", || true));
        assert!(!ledger.consume_if(SCOPE, TAB, source, None, "Untitled", || true));
        assert!(!ledger.consume_if(SCOPE, TAB, None, key, "Untitled", || true));
        assert!(ledger.consume_if(SCOPE, TAB, source, key, "Untitled", || true));
        assert!(!ledger.consume_if(SCOPE, TAB, source, key, "Untitled", || true));
        assert!(!ledger.consume_if(SCOPE, TAB, None, None, "Untitled", || true));
        let next = read(&mut ledger, SCOPE);
        assert!(ledger.consume_if(SCOPE, TAB, None, None, "Untitled", || true));
        assert!(!ledger.consume_if(SCOPE, TAB, source, Some(&next), "Untitled", || true));
    }

    #[test]
    fn retired_or_failed_reads_never_authorize_the_same_interruption_again() {
        let mut ledger = Ledger::default();
        let old = read(&mut ledger, SCOPE);
        ledger.retire(|s| s == SCOPE);
        assert!(!ledger.consume_if(SCOPE, TAB, Some(SOURCE), Some(&old), "Untitled", || true));
        let next = (2, 2);
        let fresh = read(&mut ledger, next);
        assert!(!ledger.consume_if(next, TAB, Some(SOURCE), Some(&old), "Untitled", || true));
        let arg = json!({"workspaceId":"dev-workspace"});
        let list = ledger.begin(next, chat::TABS, &arg).unwrap();
        ledger.finish(list, Some(tabs())).unwrap();
        let ticket = ledger.begin(next, chat::HISTORY, &arg).unwrap();
        let mut bad = interruption();
        bad["turns"][0]["sessionId"] = json!("fixture-only-codex");
        assert!(ledger.finish(ticket, Some(bad)).is_none());
        assert!(!ledger.consume_if(next, TAB, Some(SOURCE), Some(&fresh), "Untitled", || true));
        assert!(!ledger.consume_if(next, TAB, None, None, "Untitled", || true));
    }

    #[test]
    fn requires_fresh_list_and_history_for_every_message() {
        let mut ledger = Ledger::default();
        let arg = json!({"workspaceId":"dev-workspace"});
        for bad in [
            json!({"workspaceId":"dev-empty"}),
            json!({"workspaceId":"dev-workspace","all":true}),
        ] {
            assert!(ledger.begin(SCOPE, chat::TABS, &bad).is_none());
        }
        assert!(ledger.begin(SCOPE, chat::HISTORY, &arg).is_none());
        let stale = ledger.begin(SCOPE, chat::TABS, &arg).unwrap();
        let latest = ledger.begin(SCOPE, chat::TABS, &arg).unwrap();
        assert!(ledger.finish(stale, Some(tabs())).is_none());
        ledger.finish(latest, Some(tabs())).unwrap();
        assert!(!ledger.consume_if(SCOPE, TAB, None, None, "Untitled", || true));
        assert!(ledger.begin((1, 2), chat::HISTORY, &arg).is_none());
        let read = ledger.begin(SCOPE, chat::HISTORY, &arg).unwrap();
        assert!(ledger.bind(read, "read"));
        assert!(!ledger.viewed((2, 1), "read"));
        assert!(ledger.viewed(SCOPE, "read"));
        assert!(!ledger.viewed(SCOPE, "read"));
        ledger.finish(read, Some(json!({"turns":[]}))).unwrap();
        assert!(!ledger.consume_if((1, 2), TAB, None, None, "Untitled", || true));
        assert!(!ledger.consume_if(SCOPE, "other", None, None, "Untitled", || true));
        assert!(ledger.consume_if(SCOPE, TAB, None, None, "Untitled", || true));
        assert!(!ledger.consume_if(SCOPE, TAB, None, None, "Untitled", || true));
        assert!(ledger.begin(SCOPE, chat::HISTORY, &arg).is_none());
        let pending = ledger.begin(SCOPE, chat::TABS, &arg).unwrap();
        ledger.retire(|s| s.0 == 1);
        assert!(ledger.finish(pending, Some(tabs())).is_none());
    }

    fn refresh(ledger: &mut Ledger, scope: Scope, rows: Value, history: Value) -> Option<Value> {
        let arg = json!({"workspaceId":chat::PRIMARY});
        let list = ledger.begin(scope, chat::TABS, &arg)?;
        ledger.finish(list, Some(rows))?;
        let read = ledger.begin(scope, chat::HISTORY, &arg)?;
        ledger.finish(read, Some(history))
    }

    const SECOND: &str = "00000000-0000-7000-8000-000000000004";

    fn turn(index: u64, context: &str) -> Value {
        let mut t = interruption()["turns"][0].clone();
        t["contextId"] = json!(context);
        t["idx"] = json!(index);
        t["id"] = json!(format!("00000000-0000-7000-8001-{index:012}"));
        t["events"][0]["turnId"] = t["id"].clone();
        t["events"][0]["id"] = json!(format!("00000000-0000-7000-8002-{index:012}"));
        t
    }

    const EXAMPLE_ID: &str = "01923456-aaaa-7abc-8bcd-0123456789ab";
    const CHILD: &str = "00000000-0000-7000-8000-000000000008";
    // Independent JSON.stringify/SHA-256 vectors. Neither value is a grant.
    const SESSION: &str =
        "offline48-117a5a039a2d0bb2a8a8e7a486bde4c50b211490d72b3cb49fb15d451f952a0d";
    const DIGEST: &str = "5bcc49623a28d150f4329fed7e2dc5a3367d7f77ba987c2c1cc8dcfdc256f175";
    const OWNER: &str = "955b20751dc1a87607683f190b749519a99c3c09aabc873234cdf75095ffc1bd";

    fn example_tabs(child: bool) -> Value {
        let mut rows = tabs();
        let mut source = rows[0].clone();
        source["label"] = json!("Offline fork example");
        source["id"] = json!(SECOND);
        source["position"] = json!(1);
        rows.as_array_mut().unwrap().push(source);
        if child {
            rows.as_array_mut().unwrap().push(json!({
                "workspaceId":chat::PRIMARY,"label":"Forked chat","id":CHILD,"position":2,
                "createdAt":2, "initialSessionId": SESSION,"initialHarness":"codex",
                "initialModel":"offline-example-v1","forkSession":true
            }));
        }
        rows
    }

    fn example_history() -> Value {
        let mut response = interruption();
        let turn = &mut response["turns"][0];
        turn["contextId"] = json!(SECOND);
        turn["id"] = json!(EXAMPLE_ID);
        turn["sessionId"] = json!(SESSION);
        turn["harness"] = json!("codex");
        turn["model"] = json!("offline-example-v1");
        turn["status"] = json!("completed");
        turn["endedAt"] = json!(1);
        turn["events"] = Value::Array(std::iter::once(EXAMPLE_PROMPT).chain(SCRIPT).enumerate()
            .map(|(i, text)| {
                let payload = if i==0 {json!({"kind":"user_message","text":text})}
                    else {json!({"kind":"text","delta":text})};
                json!({"id":format!("00000000-0000-7000-8003-{i:012}"),"ts":1,"turnId":EXAMPLE_ID,
                       "kind":payload["kind"],"event":payload})
            }).collect());
        response["ordinaryExampleWitness"] =
            json!({"digest":DIGEST,"owner":OWNER,"cleared":false,"detached":false});
        response
    }

    fn offer(ledger: &mut Ledger) -> Value {
        refresh(
            ledger,
            SCOPE,
            tabs(),
            json!({"turns":[],"ordinaryExampleAvailable":true}),
        )
        .unwrap()
    }

    fn create_example(ledger: &mut Ledger) -> Value {
        let arg = json!({"workspaceId":chat::PRIMARY});
        let read = offer(ledger);
        let key = read["ordinaryExampleToken"].as_str().unwrap();
        let ticket = ledger
            .admit_example(SCOPE, chat_edit::CREATE, &arg, key)
            .unwrap();
        assert!(ticket.example);
        ledger
            .finish(ticket, Some(example_tabs(false)[1].clone()))
            .unwrap();
        refresh(ledger, SCOPE, example_tabs(false), example_history()).unwrap()
    }

    fn request_fork(ledger: &mut Ledger, read: &Value) -> Option<Ticket> {
        ledger.admit(
            SCOPE,
            chat_actions::FORK,
            &json!({"workspaceId":chat::PRIMARY,"turnId":EXAMPLE_ID}),
            read["ordinaryForkToken"].as_str(),
        )
    }

    #[test]
    fn example_and_fork_bind_the_route_exact_read_and_unmodified_proof() {
        let mut ledger = Ledger::default();
        assert!(refresh(&mut ledger, SCOPE, example_tabs(false), example_history()).is_none());
        let arg = json!({"workspaceId":chat::PRIMARY});
        let old = offer(&mut ledger);
        let fresh = offer(&mut ledger);
        assert!(fresh.get("ordinaryExampleAvailable").is_none());
        let key = fresh["ordinaryExampleToken"].as_str().unwrap();
        for (scope, auth) in [
            (SCOPE, old["ordinaryExampleToken"].as_str().unwrap()),
            (SCOPE, fresh["ordinaryEditToken"].as_str().unwrap()),
            ((2, 1), key),
            ((1, 2), key),
        ] {
            assert!(ledger
                .admit_example(scope, chat_edit::CREATE, &arg, auth)
                .is_none());
        }
        assert!(ledger
            .admit(SCOPE, chat_edit::CREATE, &arg, Some(key))
            .is_none());
        let mut injected = arg.clone();
        injected["label"] = json!(EXAMPLE_LABEL);
        assert!(ledger
            .admit_example(SCOPE, chat_edit::CREATE, &injected, key)
            .is_none());

        let stale = create_example(&mut ledger);
        assert!(stale.get("ordinaryExampleWitness").is_none());
        assert!(stale.get("ordinaryExampleToken").is_none());
        assert_eq!(stale["ordinaryResumeTokens"], json!([]));
        let read = refresh(&mut ledger, SCOPE, example_tabs(false), example_history()).unwrap();
        #[cfg(feature = "workflow-comparison")]
        assert_eq!(
            ledger.proof(SCOPE).unwrap(),
            (
                example_tabs(false),
                json!({"turns":example_history()["turns"]})
            )
        );
        assert!(request_fork(&mut ledger, &stale).is_none());
        let key = read["ordinaryForkToken"].as_str();
        for arg in [
            json!({"workspaceId":chat::PRIMARY,"turnId":SOURCE}),
            json!({"workspaceId":chat::EMPTY,"turnId":EXAMPLE_ID}),
            json!({"workspaceId":chat::PRIMARY,"turnId":EXAMPLE_ID,"sessionId":SESSION}),
        ] {
            assert!(ledger.admit(SCOPE, chat_actions::FORK, &arg, key).is_none());
        }
        assert!(!ledger.consume_if(SCOPE, SECOND, None, None, "draft", || panic!()));
        let ticket = request_fork(&mut ledger, &read).unwrap();
        assert!(!ticket.example);
        assert!(request_fork(&mut ledger, &read).is_none());
        assert!(ledger.begin(SCOPE, chat::TABS, &arg).is_none());
        assert!(!ledger.consume_if(SCOPE, TAB, None, None, "race", || panic!()));
        let child = example_tabs(true)[2].clone();
        ledger.finish(ticket, Some(child)).unwrap();
        assert!(refresh(&mut ledger, SCOPE, example_tabs(false), example_history()).is_none());
        let mut rows = example_tabs(true);
        rows[2]["id"] = json!(SOURCE);
        assert!(refresh(&mut ledger, SCOPE, rows, pending_history(1)).is_none());
        let current = refresh(&mut ledger, SCOPE, example_tabs(true), pending_history(1)).unwrap();
        assert_eq!(current["turns"], read["turns"]);
        assert!(current["ordinaryForkToken"].is_string());
        assert!(!ledger.consume_if(SCOPE, CHILD, None, None, "draft", || panic!()));
        assert!(ledger.consume_if(SCOPE, TAB, None, None, "ordinary", || true));
        assert!(request_fork(&mut ledger, &current).is_none());
    }

    #[test]
    fn lost_example_requires_atomic_append_and_exact_witness() {
        for committed in [false, true] {
            let mut ledger = Ledger::default();
            let read = offer(&mut ledger);
            let ticket = ledger
                .admit_example(
                    SCOPE,
                    chat_edit::CREATE,
                    &json!({"workspaceId":chat::PRIMARY}),
                    read["ordinaryExampleToken"].as_str().unwrap(),
                )
                .unwrap();
            ledger.retire(|s| s == SCOPE);
            assert!(ledger
                .finish(ticket, Some(example_tabs(false)[1].clone()))
                .is_none());
            let next = (2, 2);
            let rows = example_tabs(false);
            assert!(refresh(&mut ledger, next, rows.clone(), json!({"turns":[]})).is_none());
            for (path, replacement) in [
                ("/turns/0/contextId", json!(TAB)),
                ("/turns/0/idx", json!(1)),
                ("/turns/0/endedAt", json!(2)),
                ("/turns/0/status", json!("interrupted")),
                ("/turns/0/model", Value::Null),
                ("/turns/0/sessionId", json!(marker(TAB))),
                ("/turns/0/events/4/event/delta", json!("other.")),
                ("/ordinaryExampleWitness/cleared", json!(true)),
                ("/ordinaryExampleWitness/digest", json!("0".repeat(64))),
            ] {
                let mut bad = example_history();
                *bad.pointer_mut(path).unwrap() = replacement;
                assert!(refresh(&mut ledger, next, rows.clone(), bad).is_none());
            }
            let before = json!({"turns":[],"ordinaryExampleAvailable":true});
            if committed {
                refresh(&mut ledger, next, rows, example_history()).unwrap();
                assert!(refresh(&mut ledger, next, tabs(), before).is_none());
            } else {
                refresh(&mut ledger, next, tabs(), before).unwrap();
                assert!(refresh(&mut ledger, next, rows, example_history()).is_none());
            }
        }
    }

    #[test]
    fn fork_recovery_checks_seed_and_siblings_before_and_after_ack() {
        for (ack, committed) in [(false, false), (false, true), (true, true)] {
            let mut ledger = Ledger::default();
            let read = create_example(&mut ledger);
            let ticket = request_fork(&mut ledger, &read).unwrap();
            if ack {
                ledger
                    .finish(ticket, Some(example_tabs(true)[2].clone()))
                    .unwrap();
            }
            ledger.retire(|s| s == SCOPE);
            let next = (1, 2);
            for (path, replacement) in [
                ("/2/initialSessionId", json!(marker(TAB))),
                ("/2/initialModel", Value::Null),
                ("/2/forkSession", json!(false)),
                ("/2/id", json!(EXAMPLE_ID)),
                ("/2/position", json!(3)),
                ("/0/label", json!("other")),
            ] {
                let mut bad = example_tabs(true);
                *bad.pointer_mut(path).unwrap() = replacement;
                assert!(refresh(&mut ledger, next, bad, pending_history(1)).is_none());
            }
            if ack {
                assert!(
                    refresh(&mut ledger, next, example_tabs(false), example_history()).is_none()
                );
            }
            refresh(
                &mut ledger,
                next,
                example_tabs(committed),
                if committed {
                    pending_history(1)
                } else {
                    example_history()
                },
            )
            .unwrap();
            assert!(refresh(
                &mut ledger,
                next,
                example_tabs(!committed),
                if committed {
                    example_history()
                } else {
                    pending_history(2)
                }
            )
            .is_none());
        }
    }

    #[test]
    fn cleared_example_requires_original_owner_on_reopen() {
        let mut ledger = Ledger::default();
        let read = create_example(&mut ledger);
        let clear = ledger
            .admit(
                SCOPE,
                chat_actions::CONTEXT,
                &json!({"workspaceId":chat::PRIMARY,"contextId":SECOND}),
                read["ordinaryClearTokens"][0]["token"].as_str(),
            )
            .unwrap();
        ledger.finish(clear, Some(Value::Null)).unwrap();
        ledger.retire(|scope| scope == SCOPE);
        let next = (2, 2);
        let rows = example_tabs(false);
        let mut hidden = json!({"turns":[], "ordinaryExampleWitness":{
            "digest":DIGEST,"cleared":true,"detached":false
        }});
        // A digest of the immutable events alone cannot distinguish two
        // empty live conversations after the source has been cleared.
        assert!(refresh(&mut ledger, next, rows.clone(), hidden.clone()).is_none());
        for owner in [Value::Null, json!(format!("{:x}", Sha256::digest(TAB)))] {
            hidden["ordinaryExampleWitness"]["owner"] = owner;
            assert!(refresh(&mut ledger, next, rows.clone(), hidden.clone()).is_none());
        }
        hidden["ordinaryExampleWitness"]["owner"] = json!(OWNER);
        let mut extra = hidden.clone();
        extra["ordinaryExampleWitness"]["unexpected"] = json!(true);
        assert!(refresh(&mut ledger, next, rows.clone(), extra).is_none());
        let confirmed = refresh(&mut ledger, next, rows, hidden).unwrap();
        assert!(confirmed.get("ordinaryExampleWitness").is_none());
        assert!(confirmed.get("ordinaryForkToken").is_none());
    }

    #[test]
    fn hidden_source_is_pinned_and_children_remain_inert() {
        for close in [false, true] {
            let mut ledger = Ledger::default();
            let source = create_example(&mut ledger);
            let fork = request_fork(&mut ledger, &source).unwrap();
            let mut rows = example_tabs(true);
            ledger.finish(fork, Some(rows[2].clone())).unwrap();
            let read = refresh(&mut ledger, SCOPE, rows.clone(), pending_history(1)).unwrap();
            let mut hidden = json!({"turns":[],"ordinaryChildRevision":2,"ordinaryChildWitnesses":[],"ordinaryExampleWitness":{
                "digest": DIGEST, "owner": (!close).then_some(OWNER),
                "cleared": !close, "detached": close
            }});
            let ticket = if close {
                hidden["ordinaryDetached"] = json!(true);
                rows.as_array_mut().unwrap().remove(1);
                ledger.admit(
                    SCOPE,
                    chat_edit::CLOSE,
                    &json!({"contextId":SECOND}),
                    read["ordinaryEditToken"].as_str(),
                )
            } else {
                ledger.admit(
                    SCOPE,
                    chat_actions::CONTEXT,
                    &json!({"workspaceId":chat::PRIMARY,"contextId":SECOND}),
                    read["ordinaryClearTokens"][0]["token"].as_str(),
                )
            }
            .unwrap();
            ledger.finish(ticket, Some(Value::Null)).unwrap();
            let next = (2, 2);
            let state = refresh(&mut ledger, next, rows.clone(), hidden.clone()).unwrap();
            for field in [
                "ordinaryChildTokens",
                "ordinaryForkToken",
                "ordinaryExampleToken",
                "ordinaryExampleWitness",
            ] {
                assert!(state.get(field).is_none());
            }
            assert!(!ledger.consume_if(next, CHILD, None, None, "draft", || panic!()));
            if !close {
                assert!(ledger.consume_if(next, SECOND, None, None, "Untitled", || true));
                hidden["turns"] = json!([turn(1, SECOND)]);
                hidden["ordinaryChildRevision"] = json!(3);
                refresh(&mut ledger, next, rows.clone(), hidden.clone()).unwrap();
            }
            hidden["ordinaryChildRevision"] = json!(4);
            for (field, value) in [
                ("digest", json!("a".repeat(64))),
                ("owner", json!(close.then_some(OWNER))),
                ("detached", json!(!close)),
                ("cleared", json!(close)),
            ] {
                let mut bad = hidden.clone();
                bad["ordinaryExampleWitness"][field] = value;
                assert!(refresh(&mut ledger, next, rows.clone(), bad).is_none());
            }
            hidden
                .as_object_mut()
                .unwrap()
                .remove("ordinaryExampleWitness");
            assert!(refresh(&mut ledger, next, rows.clone(), hidden).is_none());
            assert!(refresh(&mut ledger, next, rows, pending_history(5)).is_none());
        }
    }

    #[test]
    fn ordinary_chat_child_marker_vectors() {
        assert_eq!(
            child_marker("018f0000-0000-7000-8000-000000000001"),
            "child49-b28ff66a161e49467efff069bd82f6fa80f5b27b795d1bd472e2a7ea4c4bd9d5"
        );
        assert_eq!(
            child_marker("018f0000-0000-7000-8000-000000000002"),
            "child49-c04694ec5dc96a6ebbb976e03795e758f379bfc2166e3c01ab98a51409189747"
        );
    }

    fn pending_history(revision: u64) -> Value {
        let mut h = example_history();
        h["ordinaryChildRevision"] = json!(revision);
        h["ordinaryChildWitnesses"] = json!([]);
        h
    }

    #[test]
    fn ordinary_chat_first_send_requires_the_exact_pending_read() {
        let mut ledger = Ledger::default();
        let stale = prepare_child(&mut ledger);
        let read = refresh(&mut ledger, SCOPE, example_tabs(true), pending_history(2)).unwrap();
        let key = read["ordinaryChildTokens"][0]["token"].as_str().unwrap();
        assert_eq!(
            read["ordinaryChildTokens"],
            json!([{"contextId":CHILD,"intent":"first","expectedLatestTurnId":null,"token":key}])
        );
        assert!(!ledger.consume_if(SCOPE, CHILD, None, None, "Untitled", || panic!()));
        for (scope, context, source, token) in [
            ((2, 1), CHILD, None, key),
            ((1, 2), CHILD, None, key),
            (SCOPE, TAB, None, key),
            (SCOPE, SECOND, None, key),
            (SCOPE, CHILD, Some(EXAMPLE_ID), key),
            (SCOPE, CHILD, None, stale.as_str()),
            (
                SCOPE,
                CHILD,
                None,
                read["ordinaryForkToken"].as_str().unwrap(),
            ),
        ] {
            assert!(ledger
                .consume_child_if(scope, context, source, token, "Untitled", || panic!())
                .is_none());
        }
        assert!(ledger
            .consume_child_if(SCOPE, CHILD, None, key, "Untitled", || false)
            .is_none());
        let bound = ledger
            .consume_child_if(SCOPE, CHILD, None, key, "Untitled", || true)
            .unwrap();
        assert_eq!(
            bound,
            json!({"contextId":CHILD,"sourceTurnId":EXAMPLE_ID,"intent":"first","expectedLatestTurnId":null,"feed":1,"generation":1,"revision":2})
        );
        assert!(ledger
            .consume_child_if(SCOPE, CHILD, None, key, "Untitled", || panic!())
            .is_none());
        assert!(!ledger.consume_if(SCOPE, TAB, None, None, "Untitled", || panic!()));
    }

    fn prepare_child(ledger: &mut Ledger) -> String {
        let read = create_example(ledger);
        let fork = request_fork(ledger, &read).unwrap();
        ledger
            .finish(fork, Some(example_tabs(true)[2].clone()))
            .unwrap();
        let result = refresh(ledger, SCOPE, example_tabs(true), pending_history(1)).unwrap();
        assert!(result.get("ordinaryChildWitnesses").is_none());
        assert!(result.get("ordinaryChildRevision").is_none());
        result["ordinaryChildTokens"][0]["token"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    fn spent() -> Value {
        let mut tabs = example_tabs(true);
        for key in ["initialSessionId", "initialHarness", "initialModel"] {
            tabs[2][key] = Value::Null;
        }
        tabs[2]["forkSession"] = json!(false);
        tabs
    }

    fn launch_child() -> Ledger {
        let mut ledger = Ledger::default();
        let key = prepare_child(&mut ledger);
        ledger
            .consume_child_if(SCOPE, CHILD, None, &key, "Untitled", || true)
            .unwrap();
        ledger
    }

    fn executed(handle: bool) -> Value {
        let mut h = pending_history(2);
        let mut t = turn(1, CHILD);
        t["sessionId"] = json!(handle.then(|| child_marker(CHILD)));
        t["harness"] = json!("codex");
        t["model"] = json!(EXAMPLE_MODEL);
        h["ordinaryChildWitnesses"] = json!([ChildTurn::from_turn(&t).unwrap().witness()]);
        h["turns"].as_array_mut().unwrap().push(t);
        h
    }

    #[test]
    fn ordinary_chat_claim_has_only_three_reachable_outcomes_and_no_rollback() {
        let next = (2, 2);
        let mut ledger = launch_child();
        ledger.retire(|_| true);
        let fresh = refresh(&mut ledger, next, example_tabs(true), pending_history(1)).unwrap();
        assert_eq!(fresh["ordinaryChildTokens"][0]["intent"], "first");
        assert!(refresh(&mut ledger, next, spent(), example_history()).is_none());

        let mut ledger = launch_child();
        ledger.retire(|_| true);
        let mut changed = spent();
        changed[0]["label"] = json!("tampered");
        assert!(refresh(&mut ledger, next, changed, example_history()).is_none());
        // Observing the committed list establishes the lower bound even
        // when its history read fails. A previous seed can never reappear.
        assert!(refresh(&mut ledger, next, spent(), json!({})).is_none());
        assert!(refresh(&mut ledger, next, example_tabs(true), pending_history(1)).is_none());
        let empty = refresh(&mut ledger, next, spent(), example_history()).unwrap();
        assert!(empty.get("ordinaryChildTokens").is_none());
        assert!(ledger.consume_if(next, CHILD, None, None, "Untitled", || true));
        assert!(refresh(&mut ledger, next, spent(), executed(true)).is_none());
        let mut ordinary = example_history();
        ordinary["turns"]
            .as_array_mut()
            .unwrap()
            .push(turn(1, CHILD));
        refresh(&mut ledger, next, spent(), ordinary).unwrap();

        let mut ledger = launch_child();
        ledger.working();
        ledger.retire(|_| true);
        assert!(refresh(&mut ledger, next, example_tabs(true), pending_history(2)).is_none());
        assert!(refresh(&mut ledger, next, spent(), example_history()).is_none());
        refresh(&mut ledger, next, spent(), executed(false)).unwrap();
    }

    #[test]
    fn ordinary_chat_claim_checks_parent_sibling_witness_and_exact_started_identity() {
        let mut ledger = launch_child();
        let history = executed(true);
        assert!(ledger.observe(
            CHILD,
            &json!({"kind":"started","turnId":history["turns"][1]["id"]})
        ));
        ledger.retire(|_| true);
        let next = (2, 2);
        for (path, value) in [
            ("/turns/1/sessionId", json!(SESSION)),
            ("/turns/1/sessionId", json!(child_marker(TAB))),
            ("/turns/1/contextId", json!(TAB)),
            ("/turns/1/harness", Value::Null),
            ("/turns/1/model", Value::Null),
            ("/turns/1/events/0/event/text", json!("other")),
            ("/ordinaryChildWitnesses/0/owner", Value::Null),
            ("/ordinaryChildWitnesses/0/owner", json!(owner_tag(TAB))),
            ("/ordinaryChildWitnesses/0/clearedAt", json!(20)),
            ("/ordinaryChildWitnesses", json!([])),
            ("/ordinaryChildRevision", Value::Null),
        ] {
            let mut bad = history.clone();
            *bad.pointer_mut(path).unwrap() = value;
            assert!(refresh(&mut ledger, next, spent(), bad).is_none(), "{path}");
        }
        let mut bad = history.clone();
        bad["turns"][1]["id"] = json!(SOURCE);
        bad["turns"][1]["events"][0]["turnId"] = json!(SOURCE);
        bad["ordinaryChildWitnesses"][0] =
            ChildTurn::from_turn(&bad["turns"][1]).unwrap().witness();
        assert!(refresh(&mut ledger, next, spent(), bad).is_none());
        assert!(refresh(&mut ledger, next, spent(), example_history()).is_none());
        refresh(&mut ledger, next, spent(), history.clone()).unwrap();
        assert!(refresh(&mut ledger, next, spent(), history).is_none());
    }

    #[test]
    fn ordinary_chat_observed_delta_and_terminal_survive_retirement() {
        let mut ledger = launch_child();
        let mut h = executed(true);
        let id = h["turns"][1]["id"].clone();
        assert!(ledger.observe(CHILD, &json!({"kind":"started","turnId":id})));
        assert!(ledger.observe(
            CHILD,
            &json!({"kind":"event","event":{"kind":"text","delta":SCRIPT[0]}})
        ));
        assert!(ledger.observe(CHILD, &json!({"kind":"event","event":{"kind":"turn_end"}})));
        ledger.retire(|_| true);
        let next = (2, 2);
        assert!(refresh(&mut ledger, next, spent(), h.clone()).is_none());
        for (i, delta) in SCRIPT.iter().take(2).enumerate() {
            h["turns"][1]["events"].as_array_mut().unwrap().push(json!({
                "id":format!("00000000-0000-7000-8100-{i:012}"),"turnId":id,"ts":2,"kind":"text",
                "event":{"kind":"text","delta":delta}
            }));
            h["ordinaryChildWitnesses"][0] =
                ChildTurn::from_turn(&h["turns"][1]).unwrap().witness();
            if i == 0 {
                continue;
            }
            assert!(refresh(&mut ledger, next, spent(), h.clone()).is_none());
        }
        h["turns"][1]["events"].as_array_mut().unwrap().pop();
        h["ordinaryChildWitnesses"][0] = ChildTurn::from_turn(&h["turns"][1]).unwrap().witness();
        refresh(&mut ledger, next, spent(), h).unwrap();
    }

    #[test]
    fn ordinary_chat_child_only_resume_has_no_unbound_fallback_even_without_handle() {
        for handle in [true, false] {
            let mut ledger = launch_child();
            let raw = executed(handle);
            let latest = raw["turns"][1]["id"].as_str().unwrap();
            let read = refresh(&mut ledger, SCOPE, spent(), raw.clone()).unwrap();
            for field in ["sessionId", "harness", "model"] {
                assert_eq!(read["turns"][1][field], Value::Null);
            }
            assert_eq!(read["ordinaryResumeTokens"], json!([]));
            assert_eq!(read["ordinaryChildTokens"].as_array().unwrap().len(), 2);
            let send = read["ordinaryChildTokens"][0]["token"].as_str().unwrap();
            let resume = read["ordinaryChildTokens"][1]["token"].as_str().unwrap();
            assert_ne!(resume, send);
            #[cfg(feature = "workflow-comparison")]
            assert_eq!(
                ledger.proof(SCOPE).unwrap().1,
                json!({"turns":read["turns"]})
            );
            assert!(!ledger.consume_if(SCOPE, CHILD, None, None, "Untitled", || panic!()));
            let prompt = crate::chat_resume::PROMPT;
            for (source, key, message) in [
                (Some(EXAMPLE_ID), resume, prompt),
                (None, resume, prompt),
                (Some(latest), send, prompt),
                (Some(latest), resume, "other"),
            ] {
                assert!(ledger
                    .consume_child_if(SCOPE, CHILD, source, key, message, || panic!())
                    .is_none());
            }
            let pre = ledger
                .consume_child_if(SCOPE, CHILD, Some(latest), resume, prompt, || true)
                .unwrap();
            assert_eq!(
                pre,
                json!({"intent":"resume","contextId":CHILD,"expectedLatestTurnId":latest,
                "sourceTurnId":null,"feed":1,"generation":1,"revision":2})
            );
            assert!(ledger
                .consume_child_if(SCOPE, CHILD, None, send, prompt, || panic!())
                .is_none());
        }
    }

    #[test]
    fn ordinary_chat_child_is_independent_of_source_and_stays_pinned_after_clear_and_detach() {
        let mut ledger = launch_child();
        let mut h = executed(true);
        let mut tabs = spent();
        let first = refresh(&mut ledger, SCOPE, tabs.clone(), h.clone()).unwrap();
        let close = ledger
            .admit(
                SCOPE,
                chat_edit::CLOSE,
                &json!({"contextId":SECOND}),
                first["ordinaryEditToken"].as_str(),
            )
            .unwrap();
        ledger.finish(close, Some(Value::Null)).unwrap();
        let next = (2, 2);
        tabs.as_array_mut().unwrap().remove(1);
        h["turns"].as_array_mut().unwrap().remove(0);
        h["ordinaryDetached"] = json!(true);
        h["ordinaryExampleWitness"]["owner"] = Value::Null;
        h["ordinaryExampleWitness"]["detached"] = json!(true);
        h["ordinaryChildRevision"] = json!(3);
        let later = refresh(&mut ledger, next, tabs.clone(), h.clone()).unwrap();
        let stale = first["ordinaryChildTokens"][0]["token"].as_str().unwrap();
        assert!(ledger
            .consume_child_if(next, CHILD, None, stale, "Untitled", || panic!())
            .is_none());
        let send = later["ordinaryChildTokens"][0]["token"].as_str().unwrap();
        let binding = ledger
            .consume_child_if(next, CHILD, None, send, "Untitled", || true)
            .unwrap();
        assert_eq!(binding["intent"], "send");
        assert_eq!(binding["sourceTurnId"], Value::Null);
        h["ordinaryChildRevision"] = json!(4);
        let read = refresh(&mut ledger, next, tabs.clone(), h.clone()).unwrap();
        let clear = ledger
            .admit(
                next,
                chat_actions::CONTEXT,
                &json!({"workspaceId":chat::PRIMARY,"contextId":CHILD}),
                read["ordinaryClearTokens"][0]["token"].as_str(),
            )
            .unwrap();
        ledger.finish(clear, Some(Value::Null)).unwrap();
        h["turns"] = json!([]);
        h["ordinaryChildRevision"] = json!(5);
        assert!(refresh(&mut ledger, next, tabs.clone(), h.clone()).is_none());
        h["ordinaryChildWitnesses"][0]["clearedAt"] = json!(3);
        for bad in [Value::Null, json!(owner_tag(TAB))] {
            let mut altered = h.clone();
            altered["ordinaryChildWitnesses"][0]["owner"] = bad;
            assert!(refresh(&mut ledger, next, tabs.clone(), altered).is_none());
        }
        let cleared = refresh(&mut ledger, next, tabs.clone(), h.clone()).unwrap();
        assert!(cleared.get("ordinaryChildTokens").is_none());
        assert!(ledger.consume_if(next, CHILD, None, None, "Untitled", || true));
        h["ordinaryChildRevision"] = json!(6);
        let read = refresh(&mut ledger, next, tabs.clone(), h.clone()).unwrap();
        let close = ledger
            .admit(
                next,
                chat_edit::CLOSE,
                &json!({"contextId":CHILD}),
                read["ordinaryEditToken"].as_str(),
            )
            .unwrap();
        ledger.finish(close, Some(Value::Null)).unwrap();
        tabs.as_array_mut().unwrap().pop();
        h["ordinaryChildRevision"] = json!(7);
        assert!(refresh(&mut ledger, next, tabs.clone(), h.clone()).is_none());
        h["ordinaryChildWitnesses"][0]["owner"] = Value::Null;
        for (field, replacement) in [
            ("clearedAt", json!(4)),
            ("digest", json!("b".repeat(64))),
            ("id", json!(SOURCE)),
        ] {
            let mut altered = h.clone();
            altered["ordinaryChildWitnesses"][0][field] = replacement;
            assert!(refresh(&mut ledger, next, tabs.clone(), altered).is_none());
        }
        refresh(&mut ledger, next, tabs, h).unwrap();
    }

    #[test]
    fn ordinary_chat_siblings_cannot_share_authority_or_handles_at_capacity() {
        let mut ledger = Ledger::default();
        prepare_child(&mut ledger);
        let mut rows = example_tabs(true);
        let mut read = refresh(&mut ledger, SCOPE, rows.clone(), pending_history(2)).unwrap();
        for i in 3..8 {
            let mut child = rows[2].clone();
            child["id"] = json!(format!("00000000-0000-7000-8100-{i:012}"));
            child["position"] = json!(i);
            let fork = request_fork(&mut ledger, &read).unwrap();
            ledger.finish(fork, Some(child.clone())).unwrap();
            rows.as_array_mut().unwrap().push(child);
            read = refresh(&mut ledger, SCOPE, rows.clone(), pending_history(i)).unwrap();
        }
        assert_eq!(read["ordinaryChildTokens"].as_array().unwrap().len(), 6);
        assert!(read.get("ordinaryForkToken").is_none());
        let sibling = rows[3]["id"].as_str().unwrap().to_owned();
        let key = read["ordinaryChildTokens"][0]["token"].as_str().unwrap();
        let wrong = read["ordinaryChildTokens"][1]["token"].as_str().unwrap();
        assert!(ledger
            .consume_child_if(SCOPE, CHILD, None, wrong, "Untitled", || panic!())
            .is_none());
        ledger
            .consume_child_if(SCOPE, CHILD, None, key, "Untitled", || true)
            .unwrap();
        assert!(ledger
            .consume_child_if(SCOPE, &sibling, None, wrong, "Untitled", || panic!())
            .is_none());
        rows[2] = spent()[2].clone();
        let mut h = executed(true);
        h["ordinaryChildRevision"] = json!(8);
        let fresh = refresh(&mut ledger, SCOPE, rows.clone(), h.clone()).unwrap();
        let next = fresh["ordinaryChildTokens"][2]["token"].as_str().unwrap();
        ledger
            .consume_child_if(SCOPE, &sibling, None, next, "Untitled", || true)
            .unwrap();
        let mut second = turn(2, &sibling);
        second["harness"] = json!("codex");
        second["model"] = json!(EXAMPLE_MODEL);
        second["sessionId"] = json!(child_marker(&sibling));
        rows[3] = spent()[2].clone();
        rows[3]["id"] = json!(sibling);
        rows[3]["position"] = json!(3);
        h["ordinaryChildRevision"] = json!(9);
        h["ordinaryChildWitnesses"]
            .as_array_mut()
            .unwrap()
            .push(ChildTurn::from_turn(&second).unwrap().witness());
        h["turns"].as_array_mut().unwrap().push(second);
        let mut duplicated = h.clone();
        duplicated["turns"][2]["sessionId"] = h["turns"][1]["sessionId"].clone();
        assert!(refresh(&mut ledger, SCOPE, rows.clone(), duplicated).is_none());
        refresh(&mut ledger, SCOPE, rows, h).unwrap();
    }

    #[test]
    fn clear_consumes_the_verified_read_once_and_only_for_its_scope() {
        let mut ledger = Ledger::default();
        let context = json!({"workspaceId":chat::PRIMARY,"contextId":TAB});
        let workspace = json!({"workspaceId":chat::PRIMARY});
        let old = refresh(&mut ledger, SCOPE, tabs(), interruption()).unwrap();
        let read = refresh(&mut ledger, SCOPE, tabs(), interruption()).unwrap();
        let keys = &read["ordinaryClearTokens"];
        let tab = keys[0]["token"].as_str();
        let all = keys[1]["token"].as_str();
        assert_ne!(tab, all);
        assert_eq!(keys[0]["contextId"], TAB);
        assert_eq!(keys[1]["contextId"], Value::Null);
        for (scope, key) in [
            (SCOPE, None),
            (SCOPE, all),
            (SCOPE, old["ordinaryClearTokens"][0]["token"].as_str()),
            (SCOPE, read["ordinaryEditToken"].as_str()),
            (SCOPE, read["ordinaryScopeToken"].as_str()),
            (SCOPE, read["ordinaryResumeToken"].as_str()),
            ((2, 1), tab),
            ((1, 2), tab),
        ] {
            assert!(ledger
                .admit(scope, chat_actions::CONTEXT, &context, key)
                .is_none());
        }
        for bad in [
            workspace.clone(),
            json!({"workspaceId":chat::PRIMARY,"contextId":null}),
            json!({"workspaceId":chat::PRIMARY,"contextId":"task:fake"}),
            json!({"workspaceId":chat::PRIMARY,"contextId":SECOND}),
            json!({"workspaceId":chat::EMPTY,"contextId":TAB}),
            json!({"workspaceId":chat::PRIMARY,"contextId":TAB,"all":true}),
        ] {
            assert!(ledger
                .admit(SCOPE, chat_actions::CONTEXT, &bad, tab)
                .is_none());
        }
        assert!(ledger
            .admit(SCOPE, chat_actions::WORKSPACE, &context, all)
            .is_none());
        assert!(ledger
            .admit(SCOPE, chat_actions::WORKSPACE, &workspace, tab)
            .is_none());
        assert!(ledger
            .admit(
                SCOPE,
                chat_actions::FORK,
                &json!({"workspaceId":chat::PRIMARY,"turnId":SOURCE}),
                tab
            )
            .is_none());
        let ticket = ledger
            .admit(SCOPE, chat_actions::CONTEXT, &context, tab)
            .unwrap();
        assert!(ledger
            .admit(SCOPE, chat_actions::CONTEXT, &context, tab)
            .is_none());
        assert!(ledger
            .admit(SCOPE, chat_actions::WORKSPACE, &workspace, all)
            .is_none());
        assert!(ledger
            .admit(
                SCOPE,
                chat_edit::CREATE,
                &workspace,
                read["ordinaryEditToken"].as_str()
            )
            .is_none());
        assert!(ledger.begin(SCOPE, chat::TABS, &workspace).is_none());
        assert!(!ledger.consume_if(SCOPE, TAB, None, None, "start", || panic!()));
        let resume = read["ordinaryResumeToken"].as_str();
        assert!(!ledger.consume_if(SCOPE, TAB, Some(SOURCE), resume, "resume", || panic!()));
        ledger.finish(ticket, Some(Value::Null)).unwrap();
        ledger.retire(|_| true);
        let next = (2, 2);
        assert!(refresh(&mut ledger, next, tabs(), interruption()).is_none());
        let fresh = refresh(&mut ledger, next, tabs(), json!({"turns":[]})).unwrap();
        assert_eq!(fresh["ordinaryClearTokens"], json!([]));
        assert!(fresh.get("ordinaryResumeToken").is_none());
        assert!(!ledger.consume_if(next, TAB, Some(SOURCE), resume, "resume", || panic!()));
        assert!(ledger
            .admit(next, chat_actions::CONTEXT, &context, tab)
            .is_none());
        assert!(ledger.consume_if(next, TAB, None, None, "Untitled", || true));
        assert!(refresh(&mut ledger, next, tabs(), interruption()).is_none());
        assert!(refresh(&mut ledger, next, tabs(), json!({"turns":[turn(1, TAB)]})).is_some());
        assert_eq!(ledger.saved.next_index, 2);
    }

    #[test]
    fn uncertain_clear_requires_complete_pre_or_post_state_with_exact_survivors() {
        let mut rows = tabs();
        let mut second = rows[0].clone();
        second["id"] = json!(SECOND);
        second["position"] = json!(1);
        rows.as_array_mut().unwrap().push(second);
        let before =
            json!({"turns":[turn(0, TAB),turn(1, SECOND),turn(2, TAB)],"ordinaryDetached":true});
        let after = json!({"turns":[turn(1, SECOND)],"ordinaryDetached":true});
        for committed in [false, true] {
            let mut ledger = Ledger::default();
            ledger.saved.tabs = rows.as_array().unwrap().clone();
            ledger.saved.next_index = 4;
            ledger.saved.detached = true;
            ledger.saved.turns = before["turns"]
                .as_array()
                .unwrap()
                .iter()
                .map(|t| {
                    (
                        t["contextId"].as_str().unwrap().to_owned(),
                        Sha256::digest(serde_json::to_vec(t).unwrap()).into(),
                    )
                })
                .collect();
            let read = refresh(&mut ledger, SCOPE, rows.clone(), before.clone()).unwrap();
            let grants = &read["ordinaryClearTokens"];
            assert_eq!(grants.as_array().unwrap().len(), 3);
            let target = json!({"workspaceId":chat::PRIMARY,"contextId":TAB});
            assert!(ledger
                .admit(
                    SCOPE,
                    chat_actions::CONTEXT,
                    &target,
                    grants[1]["token"].as_str()
                )
                .is_none());
            let ticket = ledger
                .admit(
                    SCOPE,
                    chat_actions::CONTEXT,
                    &target,
                    grants[0]["token"].as_str(),
                )
                .unwrap();
            assert!(ledger.finish(ticket, Some(json!({"ok":true}))).is_none());
            ledger.retire(|_| true);
            let next = (1, 2);
            let mut altered = after.clone();
            altered["turns"][0]["events"][0]["event"]["text"] = json!("wrong");
            for bad in [
                altered,
                json!({"turns":[turn(0,TAB),turn(1,SECOND)],"ordinaryDetached":true}),
                json!({"turns":[turn(1,SECOND)]}),
                json!({"turns":[],"ordinaryDetached":true}),
            ] {
                assert!(refresh(&mut ledger, next, rows.clone(), bad).is_none());
            }
            let expected = if committed { &after } else { &before };
            let mut renamed = rows.clone();
            renamed[0]["label"] = json!("wrong");
            assert!(refresh(&mut ledger, next, renamed, expected.clone()).is_none());
            let confirmed = refresh(&mut ledger, next, rows.clone(), expected.clone()).unwrap();
            assert_eq!(
                confirmed["ordinaryResumeTokens"].as_array().unwrap().len(),
                if committed { 1 } else { 2 }
            );
            assert!(confirmed.get("ordinaryDetached").is_none());
            #[cfg(feature = "workflow-comparison")]
            assert_eq!(
                ledger.proof(next).unwrap(),
                (rows.clone(), json!({"turns":expected["turns"]}))
            );
            assert_eq!(ledger.saved.next_index, 4);
            let stale = if committed { &before } else { &after };
            assert!(refresh(&mut ledger, next, rows.clone(), stale.clone()).is_none());
        }
    }

    #[test]
    fn detached_only_workspace_requires_exact_clear_even_at_eight_tabs() {
        let mut ledger = Ledger::default();
        let mut rows = tabs();
        for i in 1..8 {
            let mut extra = rows[0].clone();
            extra["id"] = json!(format!("00000000-0000-7000-8001-{i:012}"));
            extra["position"] = json!(i);
            rows.as_array_mut().unwrap().push(extra);
        }
        ledger.saved.tabs = rows.as_array().unwrap().clone();
        for invalid in [Value::Null, json!(false), json!(true), json!(1)] {
            assert!(refresh(
                &mut ledger,
                SCOPE,
                rows.clone(),
                json!({"turns":[], "ordinaryDetached":invalid})
            )
            .is_none());
        }
        ledger.saved.next_index = 32;
        ledger.saved.detached = true;
        let detached = json!({"turns":[],"ordinaryDetached":true});
        let before = refresh(&mut ledger, SCOPE, rows.clone(), detached.clone()).unwrap();
        let keys = &before["ordinaryClearTokens"];
        assert_eq!(keys.as_array().unwrap().len(), 1);
        assert_eq!(keys[0]["contextId"], Value::Null);
        let arg = json!({"workspaceId":chat::PRIMARY});
        let ticket = ledger
            .admit(
                SCOPE,
                chat_actions::WORKSPACE,
                &arg,
                keys[0]["token"].as_str(),
            )
            .unwrap();
        ledger.finish(ticket, Some(Value::Null)).unwrap();
        assert!(refresh(&mut ledger, SCOPE, rows.clone(), detached).is_none());
        let fresh = refresh(&mut ledger, SCOPE, rows, json!({"turns":[]})).unwrap();
        assert_eq!(fresh["ordinaryClearTokens"], json!([]));
        assert_eq!(ledger.saved.next_index, 32);
    }

    #[test]
    fn edit_requires_matching_read_and_is_exclusive_with_send_and_resume() {
        let mut ledger = Ledger::default();
        let old = refresh(&mut ledger, SCOPE, tabs(), interruption()).unwrap();
        let current = refresh(&mut ledger, SCOPE, tabs(), interruption()).unwrap();
        let key = current["ordinaryEditToken"].as_str();
        let create = json!({"workspaceId":chat::PRIMARY});
        for (scope, auth) in [
            (SCOPE, None),
            (SCOPE, old["ordinaryEditToken"].as_str()),
            ((1, 2), key),
            ((2, 1), key),
        ] {
            assert!(ledger
                .admit(scope, chat_edit::CREATE, &create, auth)
                .is_none());
        }
        for (route, arg) in [
            (chat::TABS, create.clone()),
            (chat_edit::CREATE, json!({"workspaceId":chat::EMPTY})),
            (
                chat_edit::CREATE,
                json!({"workspaceId":chat::PRIMARY,"initialSessionId":"provider"}),
            ),
            (chat_edit::CLOSE, json!({"contextId":SECOND})),
            (chat_edit::RENAME, json!({"contextId":TAB,"label":" "})),
            (
                chat_edit::RENAME,
                json!({"contextId":TAB,"label":"x".repeat(257)}),
            ),
        ] {
            assert!(ledger.admit(SCOPE, route, &arg, key).is_none());
        }
        let edit = ledger
            .admit(SCOPE, chat_edit::CREATE, &create, key)
            .unwrap();
        assert!(ledger
            .admit(SCOPE, chat_edit::CREATE, &create, key)
            .is_none());
        assert!(ledger.begin(SCOPE, chat::TABS, &create).is_none());
        assert!(!ledger.consume_if(SCOPE, TAB, None, None, "message", || panic!()));
        assert!(!ledger.consume_if(
            SCOPE,
            TAB,
            Some(SOURCE),
            current["ordinaryResumeToken"].as_str(),
            "resume",
            || panic!()
        ));
        let mut rows = tabs();
        let mut second = rows[0].clone();
        second["id"] = json!(SECOND);
        second["position"] = json!(1);
        ledger.finish(edit, Some(second.clone())).unwrap();
        rows.as_array_mut().unwrap().push(second);
        assert!(refresh(&mut ledger, SCOPE, tabs(), interruption()).is_none());
        let next = refresh(&mut ledger, SCOPE, rows.clone(), interruption()).unwrap();
        assert!(next.get("ordinaryResumeToken").is_none());
        let token = next["ordinaryResumeTokens"][0]["token"].as_str();
        assert!(!ledger.consume_if(SCOPE, SECOND, Some(SOURCE), token, "resume", || panic!()));
        assert!(ledger.consume_if(SCOPE, SECOND, None, None, "second", || true));
        assert!(ledger
            .admit(
                SCOPE,
                chat_edit::CREATE,
                &create,
                next["ordinaryEditToken"].as_str()
            )
            .is_none());

        // The newly committed turn can only change the title in its own tab.
        let mut pair = interruption();
        let mut reply = pair["turns"][0].clone();
        reply["id"] = json!("00000000-0000-7000-8000-000000000005");
        reply["contextId"] = json!(SECOND);
        reply["idx"] = json!(1);
        reply["events"][0]["turnId"] = reply["id"].clone();
        reply["events"][0]["id"] = json!("00000000-0000-7000-8000-000000000006");
        reply["events"][0]["event"]["text"] = json!("second");
        pair["turns"].as_array_mut().unwrap().push(reply);
        assert!(refresh(&mut ledger, SCOPE, rows.clone(), pair.clone()).is_none());
        rows[1]["label"] = json!("second");
        let next = refresh(&mut ledger, SCOPE, rows.clone(), pair.clone()).unwrap();
        let grants = &next["ordinaryResumeTokens"];
        assert_eq!(grants.as_array().unwrap().len(), 2);
        assert!(!ledger.consume_if(
            SCOPE,
            TAB,
            Some(SOURCE),
            grants[1]["token"].as_str(),
            "resume",
            || panic!()
        ));
        assert!(ledger.consume_if(
            SCOPE,
            TAB,
            Some(SOURCE),
            grants[0]["token"].as_str(),
            "resume",
            || true
        ));

        // A failed start leaves the old state intact. A close may commit before
        // the writer exits without sending its acknowledgement.
        let read = refresh(&mut ledger, SCOPE, rows.clone(), pair.clone()).unwrap();
        let ticket = ledger
            .admit(
                SCOPE,
                chat_edit::CLOSE,
                &json!({"contextId":TAB}),
                read["ordinaryEditToken"].as_str(),
            )
            .unwrap();
        ledger.retire(|_| true);
        assert!(ledger.finish(ticket, Some(Value::Null)).is_none());
        rows.as_array_mut().unwrap().remove(0);
        assert!(refresh(&mut ledger, (2, 2), rows.clone(), pair.clone()).is_none());
        pair["turns"].as_array_mut().unwrap().remove(0);
        assert!(refresh(&mut ledger, (2, 2), rows.clone(), pair.clone()).is_none());
        pair["ordinaryDetached"] = json!(true);
        let mut reordered = pair.clone();
        reordered["turns"][0]["idx"] = json!(0);
        assert!(refresh(&mut ledger, (2, 2), rows.clone(), reordered).is_none());
        let read = refresh(&mut ledger, (2, 2), rows, pair).unwrap();
        assert!(read.get("ordinaryResumeToken").is_some());
        assert_eq!(ledger.saved.next_index, 2);
    }

    #[test]
    fn rename_and_last_replacement_must_reconcile_the_exact_tab() {
        let mut ledger = Ledger::default();
        let first = refresh(&mut ledger, SCOPE, tabs(), interruption()).unwrap();
        let name = "é".repeat(128);
        let ticket = ledger
            .admit(
                SCOPE,
                chat_edit::RENAME,
                &json!({"contextId":TAB,"label":name}),
                first["ordinaryEditToken"].as_str(),
            )
            .unwrap();
        ledger.finish(ticket, Some(Value::Null)).unwrap();
        let mut rows = tabs();
        rows[0]["label"] = json!("unexpected");
        assert!(refresh(&mut ledger, SCOPE, rows.clone(), interruption()).is_none());
        rows[0]["label"] = json!(name);
        let read = refresh(&mut ledger, SCOPE, rows.clone(), interruption()).unwrap();
        let ticket = ledger
            .admit(
                SCOPE,
                chat_edit::CLOSE,
                &json!({"contextId":TAB}),
                read["ordinaryEditToken"].as_str(),
            )
            .unwrap();
        ledger.finish(ticket, Some(Value::Null)).unwrap();
        let empty = json!({"turns":[]});
        assert!(refresh(&mut ledger, SCOPE, tabs(), empty.clone()).is_none());
        rows[0]["id"] = json!(SECOND);
        assert!(refresh(&mut ledger, SCOPE, rows.clone(), empty.clone()).is_none());
        rows[0]["label"] = json!("Untitled");
        assert!(refresh(&mut ledger, (1, 2), rows.clone(), empty).is_none());
        let next = refresh(
            &mut ledger,
            (1, 2),
            rows,
            json!({"turns":[], "ordinaryDetached":true}),
        )
        .unwrap();
        assert!(next.get("ordinaryResumeToken").is_none());
        assert!(!ledger.consume_if((1, 2), TAB, None, None, "stale", || panic!()));
        assert_eq!(ledger.saved.next_index, 1);
    }

    #[test]
    fn membership_limit_uses_live_ids_not_positions() {
        let mut tabs = (0..8)
            .map(|i| {
                let mut row = tabs()[0].clone();
                row["id"] = json!(format!("00000000-0000-7000-8000-{i:012}"));
                row["position"] = json!(10 + i * 2);
                row
            })
            .collect::<Vec<_>>();
        assert!(valid_membership(&tabs));
        let mut ledger = Ledger::default();
        ledger.saved.tabs = tabs.clone();
        let read = refresh(&mut ledger, SCOPE, json!(tabs), json!({"turns":[]})).unwrap();
        assert!(ledger
            .admit(
                SCOPE,
                chat_edit::CREATE,
                &json!({"workspaceId":chat::PRIMARY}),
                read["ordinaryEditToken"].as_str()
            )
            .is_none());
        tabs[1]["position"] = tabs[0]["position"].clone();
        assert!(!valid_membership(&tabs));
        tabs[1]["position"] = json!(12);
        tabs[1]["id"] = tabs[0]["id"].clone();
        assert!(!valid_membership(&tabs));
    }

    #[test]
    fn ordinary_reply_is_literal_and_independent_of_the_tab_title() {
        assert_eq!(first_title("  alpha\n  beta "), "alpha beta");
        assert_eq!(
            first_title(&format!("{}🦀x", "a".repeat(38))),
            format!("{}…", "a".repeat(38))
        );
        assert!(!chat_stream::prompt(&json!("\u{feff}")));
        let mut job = chat_stream::Job::ordinary(1, TAB);
        let delta = |text| json!({"kind":"event","event":{"kind":"text","delta":text}});
        assert!(job.step(&json!({"kind":"started","turnId":TAB,"sessionId":"","mode":"default"})));
        assert!(!job.step(&delta("Research ")));
        for d in ["Development ", "offline ", "reply ", "ready."] {
            assert!(job.step(&delta(d)));
        }
        assert!(job.step(&json!({"kind":"event","event":{"kind":"turn_end"}})));
        assert!(!job.step(&delta("ready.")));
    }
}
