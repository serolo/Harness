//! User-only simulation. Node owns publication. Native admission predicts each
//! complete replacement and remembers both sides of a lost acknowledgement.
use crate::{
    diff::{self, Scope},
    workspace_review,
};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    fs::OpenOptions,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::Path,
    time::{Duration, Instant},
};

pub const ROUTE: &str = "__harness:offlineEnvironment";
pub const MAX_FRAME_BYTES: usize = 1024;
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(4);
const MAX_SLOT_BYTES: u64 = 1024;
const PENDING_TIMEOUT: Duration = Duration::from_secs(120);
#[cfg(feature = "workflow-comparison")]
const TRACE_LIMIT: usize = 64;

fn matches(path: &Path, pin: &Value, directory: bool) -> bool {
    let valid = |m: std::fs::Metadata| {
        // SAFETY: geteuid has no preconditions.
        m.uid() == unsafe { libc::geteuid() }
            && pin == &json!([m.dev(), m.ino()])
            && if directory {
                m.is_dir() && m.mode() & 0o7777 == 0o700
            } else {
                m.is_file()
                    && m.nlink() == 1
                    && m.mode() & 0o7777 == 0o600
                    && m.len() <= MAX_SLOT_BYTES
            }
    };
    path.symlink_metadata().is_ok_and(valid)
        && OpenOptions::new()
            .read(true)
            .custom_flags(workspace_review::NO_LINKS | libc::O_NONBLOCK)
            .open(path)
            .and_then(|file| file.metadata())
            .is_ok_and(valid)
        && path.symlink_metadata().is_ok_and(valid)
}

pub fn authorized(grant: &workspace_review::Grant) -> bool {
    let Some(marker) = grant.marker_document() else {
        return false;
    };
    let pins = &marker["offlineEnvironment"];
    let agents = &marker["offlineAgents"];
    let profile = grant.root.join("runtime-profile");
    diff::exact(pins, &["version", "profile", "a", "b"])
        && pins["version"] == 1
        && pins["profile"] == agents["profile"]
        && pins["a"] != pins["b"]
        && ["a", "b"]
            .iter()
            .all(|&k| pins[k] != agents["a"] && pins[k] != agents["b"])
        && matches(&profile, &pins["profile"], true)
        && matches(&profile.join(".tauri-environment-a"), &pins["a"], false)
        && matches(&profile.join(".tauri-environment-b"), &pins["b"], false)
}

pub(crate) const MAX_REQUEST_BYTES: usize = 512;
const MAX_REPLY_BYTES: usize = 512;
pub(crate) const MAX_REVISION: u64 = 1_000_000;
const MAX_ROWS: usize = 4;
const MAX_SERVERS: usize = 2;
const MAX_ARGS: usize = 4;

pub(crate) fn valid_env(value: &Value) -> bool {
    let mut seen = [false; MAX_ROWS];
    value.as_array().is_some_and(|rows| {
        rows.len() <= MAX_ROWS
            && rows.iter().all(|row| {
                let Some([key, sample]) = row.as_array().map(Vec::as_slice) else {
                    return false;
                };
                let Some(id @ 1..=4) = key.as_u64() else {
                    return false;
                };
                matches!(sample.as_u64(), Some(1..=3))
                    && !std::mem::replace(&mut seen[id as usize - 1], true)
            })
    })
}

pub(crate) fn valid_mcp(value: &Value) -> bool {
    value.as_array().is_some_and(|servers| {
        servers.len() <= MAX_SERVERS
            && servers.iter().all(|s| {
                diff::exact(s, &["server", "args", "env"])
                    && matches!(s["server"].as_u64(), Some(1..=2))
                    && s["args"].as_array().is_some_and(|a| {
                        a.len() <= MAX_ARGS && a.iter().all(|id| matches!(id.as_u64(), Some(0..=3)))
                    })
                    && valid_env(&s["env"])
            })
    })
}

fn valid_token(value: &Value) -> bool {
    value.as_str().is_some_and(|s| {
        s.len() == 32
            && s.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Read,
    Prepare,
    Commit,
    Cancel,
}

impl Action {
    pub(crate) fn parse(value: &Value) -> Option<Self> {
        let action = match value["action"].as_str()? {
            "read" if diff::exact(value, &["action"]) => return Some(Self::Read),
            "prepare" => Self::Prepare,
            "commit" if diff::exact(value, &["action", "revision", "token"]) => Self::Commit,
            "cancel" if diff::exact(value, &["action", "revision", "token"]) => Self::Cancel,
            _ => return None,
        };
        (valid_token(&value["token"]) && value["revision"].as_u64()? <= MAX_REVISION)
            .then_some(action)
    }
}

#[derive(Clone, PartialEq, Eq)]
pub struct Snapshot {
    pub revision: u64,
    pub env: Value,
    pub mcp: Value,
}

impl Default for Snapshot {
    fn default() -> Self {
        Self {
            revision: 0,
            env: Value::Array(vec![]),
            mcp: Value::Array(vec![]),
        }
    }
}

impl Snapshot {
    pub(crate) fn parse(value: &Value) -> Option<Self> {
        if !diff::exact(
            value,
            &["version", "revision", "token", "pending", "env", "mcp"],
        ) || value["version"] != 1
            || !value["pending"].is_boolean()
            || !valid_token(&value["token"])
            || !valid_env(&value["env"])
            || !valid_mcp(&value["mcp"])
            || serde_json::to_vec(value).ok()?.len() > MAX_REPLY_BYTES
        {
            return None;
        }
        let state = Self {
            revision: value["revision"].as_u64()?,
            env: value["env"].clone(),
            mcp: value["mcp"].clone(),
        };
        (state.revision <= MAX_REVISION && (state.revision != 0 || state == Self::default()))
            .then_some(state)
    }

    // Predict the durable successor, including the unchanged sibling. Prepare
    // itself must acknowledge the original state, never this successor.
    pub(crate) fn prepare(&self, value: &Value) -> Option<Self> {
        if Action::parse(value)? != Action::Prepare
            || value["revision"] != self.revision
            || self.revision >= MAX_REVISION
        {
            return None;
        }
        let field = ["env", "mcp", "reset"]
            .into_iter()
            .find(|k| diff::exact(value, &["action", "revision", "token", k]))?;
        let mut next = self.clone();
        match field {
            "env" if valid_env(&value["env"]) => next.env = value["env"].clone(),
            "mcp" if valid_mcp(&value["mcp"]) => next.mcp = value["mcp"].clone(),
            "reset" if value["reset"] == true => {
                next = Self {
                    revision: self.revision,
                    ..Self::default()
                }
            }
            _ => return None,
        }
        if next == *self || serde_json::to_vec(value).ok()?.len() > MAX_REQUEST_BYTES {
            return None;
        }
        next.revision += 1;
        Some(next)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Ticket {
    pub scope: Scope,
    pub action: Action,
    serial: u64,
}

struct Active {
    ticket: Ticket,
    deadline: Instant,
    prepared: Option<Snapshot>,
}

struct Lease {
    scope: Scope,
    token: String,
    pending: Option<Snapshot>,
    received: Instant,
}

#[cfg(feature = "workflow-comparison")]
pub type Observation = (Scope, Action, Snapshot, Option<Snapshot>);

#[derive(Default)]
pub struct Ledger {
    serial: u64,
    active: Option<Active>,
    lease: Option<Lease>,
    // A sidecar generation already has a fixed, finite request budget. Remember
    // consumed identities across its replacement to prevent ABA after restart.
    used: HashSet<u128>,
    acknowledged: Snapshot,
    uncertain: Option<Snapshot>,
    #[cfg(feature = "workflow-comparison")]
    trace: Vec<Observation>,
    #[cfg(feature = "workflow-comparison")]
    sealed: bool,
}

pub(crate) fn admission(value: &Value) -> Option<Option<diff::Permit>> {
    // Only one matching cancellation can pass begin(), even under saturation.
    if Action::parse(value)? == Action::Cancel {
        Some(None)
    } else {
        diff::try_acquire().map(Some)
    }
}

impl Ledger {
    pub fn lease_for(&self, scope: Scope) -> Option<&str> {
        self.lease
            .as_ref()
            .filter(|l| l.scope == scope)
            .map(|l| l.token.as_str())
    }

    pub fn retire(&mut self, owner: impl Fn(Scope) -> bool) {
        if self.active.as_ref().is_some_and(|a| owner(a.ticket.scope)) {
            self.active = None;
        }
        if self.lease.as_ref().is_some_and(|l| owner(l.scope)) {
            self.lease = None;
        }
    }

    pub fn begin(&mut self, scope: Scope, value: &Value) -> Option<Ticket> {
        use Action::*;
        #[cfg(feature = "workflow-comparison")]
        if self.sealed {
            return None;
        }
        let action = Action::parse(value)?;
        let mut deadline = Instant::now() + REQUEST_TIMEOUT;
        let mut prepared = None;
        if action != Read {
            let lease = self.lease.as_ref()?;
            if lease.scope != scope
                || value["revision"] != self.acknowledged.revision
                || value["token"].as_str()? != lease.token
                || lease.pending.is_some() != matches!(action, Commit | Cancel)
                || self
                    .active
                    .as_ref()
                    .is_some_and(|a| !(a.ticket.action == Commit && action == Cancel))
            {
                return None;
            }
            if action == Prepare {
                prepared = Some(self.acknowledged.prepare(value)?);
            } else {
                deadline = deadline.min(lease.received + PENDING_TIMEOUT);
                if Instant::now() >= deadline {
                    return None;
                }
            }
        }
        self.serial = self.serial.checked_add(1)?;
        let ticket = Ticket {
            scope,
            action,
            serial: self.serial,
        };
        self.active = Some(Active {
            ticket,
            deadline,
            prepared,
        });
        Some(ticket)
    }

    pub fn current(&self, ticket: Ticket) -> bool {
        self.active
            .as_ref()
            .is_some_and(|a| a.ticket == ticket && Instant::now() < a.deadline)
    }

    // Mark the exact potentially published successor only when dispatching.
    // After interruption, a Read may return that value or the last confirmed
    // one, never a different revision or a replacement at the same revision.
    pub fn dispatch(&mut self, ticket: Ticket) -> Option<()> {
        if !self.current(ticket) {
            return None;
        }
        if ticket.action == Action::Commit {
            self.uncertain = Some(self.lease.as_ref()?.pending.clone()?);
        }
        Some(())
    }

    pub fn finish(&mut self, ticket: Ticket, result: Option<Value>) -> Option<Value> {
        if self.active.as_ref()?.ticket != ticket {
            return None;
        }
        let active = self.active.take()?;
        self.lease = None;
        let result = result?;
        let state = Snapshot::parse(&result)?;
        let token = result["token"].as_str()?;
        let expected = match ticket.action {
            Action::Read if self.uncertain.as_ref() == Some(&state) => &state,
            Action::Commit => self.uncertain.as_ref()?,
            _ => &self.acknowledged,
        };
        if Instant::now() >= active.deadline
            || *expected != state
            || result["pending"] != active.prepared.is_some()
            || !self.used.insert(u128::from_str_radix(token, 16).ok()?)
        {
            return None;
        }
        #[cfg(feature = "workflow-comparison")]
        if self.trace.len() < TRACE_LIMIT {
            self.trace.push((
                ticket.scope,
                ticket.action,
                state.clone(),
                active.prepared.clone(),
            ));
        }
        self.uncertain = None;
        self.acknowledged = state;
        self.lease = Some(Lease {
            scope: ticket.scope,
            token: token.to_owned(),
            pending: active.prepared,
            received: Instant::now(),
        });
        Some(result)
    }

    #[cfg(feature = "workflow-comparison")]
    pub fn seal(&mut self) -> Option<()> {
        if self.sealed
            || self.evidence().is_none()
            || self.lease.as_ref().is_some_and(|l| l.pending.is_some())
        {
            return None;
        }
        self.sealed = true;
        self.lease = None;
        Some(())
    }

    #[cfg(feature = "workflow-comparison")]
    pub fn evidence(&self) -> Option<&[Observation]> {
        (self.active.is_none()
            && self.serial == self.trace.len() as u64
            && self.trace.len() < TRACE_LIMIT)
            .then_some(&self.trace)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        os::unix::fs::{DirBuilderExt, PermissionsExt},
    };

    const SCOPE: Scope = (1, 1);

    fn request(action: &str, revision: u64, token: u64) -> Value {
        json!({"action":action,"revision":revision,"token":format!("{token:032x}")})
    }

    fn reply(revision: u64, token: u64, pending: bool) -> Value {
        let env = if revision == 1 {
            json!([[1, 1]])
        } else {
            json!([])
        };
        json!({"version":1,"revision":revision,"token":format!("{token:032x}"),"pending":pending,"env":env,"mcp":[]})
    }

    fn pending() -> Ledger {
        let mut ledger = Ledger::default();
        let read = ledger.begin(SCOPE, &json!({"action":"read"})).unwrap();
        ledger.finish(read, Some(reply(0, 1, false))).unwrap();
        let mut input = request("prepare", 0, 1);
        input["env"] = json!([[1, 1]]);
        let prepare = ledger.begin(SCOPE, &input).unwrap();
        assert!(ledger.begin(SCOPE, &input).is_none());
        ledger.finish(prepare, Some(reply(0, 2, true))).unwrap();
        assert!(ledger.begin(SCOPE, &input).is_none());
        input["token"] = json!(format!("{:032x}", 2));
        assert!(ledger.begin(SCOPE, &input).is_none());
        ledger
    }

    #[test]
    fn only_normalized_ids_preserve_order_and_siblings() {
        let env = json!([[1, 3], [4, 1], [3, 2], [2, 1]]);
        let server = json!({"server":2,"args":[3,0,0,2],"env":env});
        let mut before = reply(1, 2, false);
        before["env"] = env.clone();
        let current = Snapshot::parse(&before).unwrap();
        let mut patch = request("prepare", 1, 2);
        patch["mcp"] = json!([server, server]);
        let next = current.prepare(&patch).unwrap();
        assert_eq!(next.env, env);
        assert_eq!(next.mcp, patch["mcp"]);
        assert_eq!(next.revision, 2);
        before["mcp"] = next.mcp.clone();
        before["revision"] = json!(MAX_REVISION);
        let exhausted = Snapshot::parse(&before).unwrap();
        let mut reset = request("prepare", MAX_REVISION, 3);
        reset["reset"] = json!(true);
        assert!(exhausted.prepare(&reset).is_none());
        reset["revision"] = json!(2);
        let empty = next.prepare(&reset).unwrap();
        assert!(empty.env == json!([]) && empty.mcp == json!([]) && empty.revision == 3);
        reset["revision"] = json!(3);
        assert!(empty.prepare(&reset).is_none());
        patch["revision"] = json!(2);
        assert!(next.prepare(&patch).is_none());
        let mut replace = request("prepare", 2, 3);
        replace["env"] = json!([]);
        assert_eq!(next.prepare(&replace).unwrap().mcp, next.mcp);
    }

    #[test]
    fn no_aliases_extra_fields_duplicates_or_arbitrary_input() {
        let state = Snapshot::default();
        for bad in [
            json!([[1, 1], [1, 2]]),
            json!([[0, 2]]),
            json!([[3, 0]]),
            json!([[5, 2]]),
            json!([[1, 4]]),
            json!([[1.5, 1]]),
            json!([["1", 1]]),
            json!([[1, 1, 1]]),
            json!({"PATH":"sample"}),
            json!([[1, 1], [2, 2], [3, 1], [4, 2], [1, 1]]),
        ] {
            let mut input = request("prepare", 0, 1);
            input["env"] = bad.clone();
            assert!(state.prepare(&input).is_none());
            let mut input = request("prepare", 0, 1);
            input["mcp"] = json!([{"server":1,"args":[],"env":bad}]);
            assert!(state.prepare(&input).is_none());
            let mut output = reply(1, 2, false);
            output["mcp"] = input["mcp"].clone();
            assert!(Snapshot::parse(&output).is_none());
        }
        let server = json!({"server":2,"args":[0],"env":[]});
        for bad in [
            json!([server, server, server]),
            json!([{"server":1,"env":[]}]),
            json!([{"server":3,"args":[],"env":[]}]),
            json!([{"server":1,"args":[],"env":[],"command":"a"}]),
            json!([{"server":1,"args":[0,1,2,3,1],"env":[]}]),
            json!([{"server":1,"args":[4],"env":[]}]),
        ] {
            let mut input = request("prepare", 0, 1);
            input["mcp"] = bad;
            assert!(state.prepare(&input).is_none());
        }
        let mut ledger = pending();
        for (key, bad) in [
            ("action", json!({"commit":null})),
            ("token", json!("A".repeat(32))),
            ("revision", json!(0.5)),
            ("revision", json!(1)),
            ("env", json!([])),
            ("reset", json!(true)),
        ] {
            let mut change = request("commit", 0, 2);
            change[key] = bad;
            assert!(ledger.begin(SCOPE, &change).is_none());
        }
        for (key, bad) in [
            ("token", json!("a".repeat(31))),
            ("version", json!(2)),
            ("revision", json!(MAX_REVISION + 1)),
            ("pending", json!(1)),
            ("env", json!([[1, 1]])),
            ("command", json!("sample")),
        ] {
            let mut result = reply(0, 1, false);
            result[key] = bad;
            assert!(Snapshot::parse(&result).is_none());
        }
    }

    #[test]
    fn lost_commit_may_recover_only_the_predecessor_or_dispatched_successor() {
        for revision in [0, 1] {
            let mut ledger = pending();
            let save = request("commit", 0, 2);
            let ticket = ledger.begin(SCOPE, &save).unwrap();
            assert!(ledger.begin(SCOPE, &save).is_none());
            ledger.dispatch(ticket).unwrap();
            assert!(ledger.finish(ticket, None).is_none());
            assert!(ledger.begin(SCOPE, &save).is_none());
            ledger.retire(|_| true);
            let mut refresh = |result| {
                let ticket = ledger.begin((2, 2), &json!({"action":"read"})).unwrap();
                ledger.finish(ticket, Some(result))
            };
            let mut substituted = reply(1, 3, false);
            substituted["env"] = json!([[1, 2]]);
            assert!(refresh(substituted).is_none());
            assert!(refresh(reply(2, 4, false)).is_none());
            refresh(reply(revision, 5, false)).unwrap();
            assert!(refresh(reply(1 - revision, 6, false)).is_none());
            assert!(refresh(reply(revision, 1, false)).is_none());
        }
    }

    #[test]
    fn cancel_interrupts_commit_even_when_saturated_and_never_undoes_a_publication() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        let mut ledger = pending();
        let save = request("commit", 0, 2);
        let cancel = request("cancel", 0, 2);
        let ticket = ledger.begin(SCOPE, &save).unwrap();
        ledger.dispatch(ticket).unwrap();
        let _permits = (0..diff::MAX_IN_FLIGHT)
            .map(|_| diff::try_acquire().unwrap())
            .collect::<Vec<_>>();
        assert!(admission(&save).is_none());
        assert!(matches!(admission(&cancel), Some(None)));
        let winner = ledger.begin(SCOPE, &cancel).unwrap();
        assert!(ledger.begin(SCOPE, &cancel).is_none());
        assert!(!ledger.current(ticket));
        ledger.finish(winner, Some(reply(0, 3, false))).unwrap();
        assert!(ledger.finish(ticket, Some(reply(1, 4, false))).is_none());
        assert!(ledger.begin(SCOPE, &save).is_none());
        let mut ledger = pending();
        let ticket = ledger.begin(SCOPE, &save).unwrap();
        ledger.dispatch(ticket).unwrap();
        let late = ledger.begin(SCOPE, &cancel).unwrap();
        assert!(ledger.finish(late, Some(reply(1, 3, false))).is_none());
        let read = ledger.begin(SCOPE, &json!({"action":"read"})).unwrap();
        ledger.finish(read, Some(reply(1, 4, false))).unwrap();
        assert!(ledger.begin(SCOPE, &cancel).is_none());
    }

    #[test]
    fn replacement_timeout_and_cross_owner_requests_cannot_replay_pending_work() {
        let save = request("commit", 0, 2);
        let mut ledger = pending();
        for scope in [(1, 2), (2, 1)] {
            assert!(ledger.begin(scope, &save).is_none());
        }
        ledger.lease.as_mut().unwrap().received -= PENDING_TIMEOUT;
        assert!(ledger.begin(SCOPE, &save).is_none());
        let mut ledger = pending();
        let ticket = ledger.begin(SCOPE, &save).unwrap();
        ledger.active.as_mut().unwrap().deadline -= REQUEST_TIMEOUT;
        assert!(ledger.dispatch(ticket).is_none());
        let read = ledger.begin(SCOPE, &json!({"action":"read"})).unwrap();
        assert!(ledger.finish(ticket, Some(reply(1, 3, false))).is_none());
        ledger.retire(|s| s == SCOPE);
        assert!(ledger.finish(read, Some(reply(0, 4, false))).is_none());
        assert!(ledger.begin(SCOPE, &save).is_none());
    }

    #[cfg(feature = "workflow-comparison")]
    #[test]
    fn sealed_evidence_survives_retirement_and_denies_late_work() {
        let mut ledger = pending();
        assert!(ledger.seal().is_none());
        let cancel = ledger.begin(SCOPE, &request("cancel", 0, 2)).unwrap();
        assert!(ledger.seal().is_none());
        ledger.finish(cancel, Some(reply(0, 3, false))).unwrap();
        ledger.seal().unwrap();
        ledger.retire(|_| true);
        assert_eq!(ledger.evidence().unwrap().len(), 3);
        assert!(ledger.begin((2, 2), &json!({"action":"read"})).is_none());
        assert!(ledger.seal().is_none());
    }

    #[test]
    fn launch_authority_rejects_foreign_replaced_linked_and_oversized_slots() {
        use sha2::{Digest, Sha256};
        let (_tmp, grant) = workspace_review::tests::marker("hello\n");
        assert!(!authorized(&grant));
        let profile = grant.root.join("runtime-profile");
        fs::DirBuilder::new().mode(0o700).create(&profile).unwrap();
        let pin = |path: &Path| {
            let m = path.metadata().unwrap();
            [m.dev(), m.ino()]
        };
        let slots = |name: &str| {
            let create = |letter| {
                let path = profile.join(format!(".tauri-{name}-{letter}"));
                fs::write(&path, []).unwrap();
                fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
                pin(&path)
            };
            json!({"version":1,"profile":pin(&profile),"a":create('a'),"b":create('b')})
        };
        let mut doc = grant.marker_document().unwrap();
        doc["offlineAgents"] = slots("agents");
        doc["offlineEnvironment"] = slots("environment");
        let bytes = serde_json::to_vec(&doc).unwrap();
        fs::write(grant.root.join(workspace_review::MARKER), &bytes).unwrap();
        let grant =
            workspace_review::Grant::pin(&grant.root, &format!("{:x}", Sha256::digest(bytes)))
                .unwrap();
        fs::write(grant.root.join("repository/.git/config"), b"changed").unwrap();
        assert!(authorized(&grant) && !grant.valid());
        let a = profile.join(".tauri-environment-a");
        let alias = profile.join("other");
        fs::write(&a, [0; MAX_SLOT_BYTES as usize]).unwrap();
        assert!(authorized(&grant));
        fs::write(&a, [0; MAX_SLOT_BYTES as usize + 1]).unwrap();
        assert!(!authorized(&grant));
        fs::write(&a, []).unwrap();
        fs::hard_link(&a, &alias).unwrap();
        assert!(!authorized(&grant));
        fs::remove_file(&alias).unwrap();
        fs::rename(&a, &alias).unwrap();
        std::os::unix::fs::symlink(&alias, &a).unwrap();
        assert!(!authorized(&grant));
        fs::remove_file(&a).unwrap();
        fs::write(&a, []).unwrap();
        fs::set_permissions(&a, fs::Permissions::from_mode(0o600)).unwrap();
        assert!(!authorized(&grant));
    }
}
