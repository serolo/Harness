//! User-only Jira simulation. The sidecar owns all mutable storage. A native
//! lease belongs to exactly one launch, document feed and process generation.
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

pub const ROUTE: &str = "__harness:offlineIntegrations";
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

// All six names must still identify the authenticated files in a single
// private directory. This grant follows User Settings across checkout edits.
pub fn authorized(grant: &workspace_review::Grant) -> bool {
    let Some(marker) = grant.marker_document() else {
        return false;
    };
    let profile = grant.root.join("runtime-profile");
    let parent = &marker["offlineIntegrations"]["profile"];
    let mut seen = Vec::with_capacity(6);
    let domains = [
        ("offlineAgents", "agents"),
        ("offlineEnvironment", "environment"),
        ("offlineIntegrations", "integrations"),
    ];
    matches(&profile, parent, true)
        && domains.iter().all(|&(key, name)| {
            let pins = &marker[key];
            diff::exact(pins, &["version", "profile", "a", "b"])
                && pins["version"] == 1
                && &pins["profile"] == parent
                && ["a", "b"].iter().all(|&slot| {
                    let pin = &pins[slot];
                    if seen.contains(&pin) {
                        return false;
                    }
                    seen.push(pin);
                    matches(&profile.join(format!(".tauri-{name}-{slot}")), pin, false)
                })
        })
        && matches(&profile, parent, true)
        && grant.marker_valid()
}

const MAX_REQUEST_BYTES: usize = 512;
const MAX_REPLY_BYTES: usize = 512;
const MAX_REVISION: u64 = 1_000_000;
const SIGNED_OUT: u8 = 0;
const MISSING: u8 = 1;
const CONNECTED: u8 = 4;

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
    Refresh,
    Sample(u8),
    Begin,
    Complete,
    Cancel,
    Logout,
}

impl Action {
    pub(crate) fn parse(value: &Value) -> Option<Self> {
        let action = match value["action"].as_str()? {
            "read" if diff::exact(value, &["action"]) => return Some(Self::Read),
            "refresh" => Self::Refresh,
            "sample" => Self::Sample(u8::try_from(value["sample"].as_u64()?).ok()?),
            "begin" => Self::Begin,
            "complete" => Self::Complete,
            "cancel" => Self::Cancel,
            "logout" => Self::Logout,
            _ => return None,
        };
        let shape = match action {
            Self::Sample(id) => {
                id < CONNECTED && diff::exact(value, &["action", "revision", "token", "sample"])
            }
            _ => diff::exact(value, &["action", "revision", "token"]),
        };
        (shape
            && valid_token(&value["token"])
            && value["revision"].as_u64()? <= MAX_REVISION
            && serde_json::to_vec(value).ok()?.len() <= MAX_REQUEST_BYTES)
            .then_some(action)
    }
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub struct Snapshot {
    pub revision: u64,
    pub status: u8,
}

impl Snapshot {
    fn valid(self, pending: bool) -> bool {
        self.revision <= MAX_REVISION
            && self.status <= CONNECTED
            && (self.revision != 0 || self.status == SIGNED_OUT)
            && (!pending || (self.status != MISSING && self.revision < MAX_REVISION))
    }

    pub(crate) fn parse(value: &Value) -> Option<Self> {
        let state = Self {
            revision: value["revision"].as_u64()?,
            status: u8::try_from(value["status"].as_u64()?).ok()?,
        };
        (diff::exact(
            value,
            &["version", "revision", "status", "pending", "token"],
        ) && value["version"] == 1
            && state.valid(value["pending"].as_bool()?)
            && valid_token(&value["token"])
            && serde_json::to_vec(value).ok()?.len() <= MAX_REPLY_BYTES)
            .then_some(state)
    }

    pub(crate) fn transition(self, pending: bool, request: &Value) -> Option<(Self, bool)> {
        use Action::*;
        let action = Action::parse(request)?;
        if !self.valid(pending) {
            return None;
        }
        if action == Read {
            return Some((self, false));
        }
        if request["revision"] != self.revision || pending != matches!(action, Complete | Cancel) {
            return None;
        }
        let status = match action {
            Refresh | Cancel => return Some((self, false)),
            _ if self.revision == MAX_REVISION => return None,
            Begin if self.status != MISSING => return Some((self, true)),
            Sample(id) if self.status != CONNECTED && id != self.status => id,
            Complete => CONNECTED,
            Logout if self.status == CONNECTED => SIGNED_OUT,
            _ => return None,
        };
        Some((
            Self {
                revision: self.revision + 1,
                status,
            },
            false,
        ))
    }

    // Only dispatch can add the second possibility. Parsing and predicting a
    // successor alone must never make it eligible on a recovery read.
    fn recovers(self, uncertain: Option<Self>, actual: Self) -> bool {
        self == actual || uncertain == Some(actual)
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
    expected: Snapshot,
    dispatched: bool,
}

struct Lease {
    scope: Scope,
    token: String,
    pending: bool,
    received: Instant,
}

#[cfg(feature = "workflow-comparison")]
pub type Observation = (Scope, Action, Snapshot, bool);

#[derive(Default)]
pub struct Ledger {
    serial: u64,
    active: Option<Active>,
    lease: Option<Lease>,
    // Bounded by the supervised sidecar request and restart budgets. Keep
    // consumed tokens across restarts so a replacement cannot reissue one.
    used: HashSet<u128>,
    acknowledged: Snapshot,
    uncertain: Option<Snapshot>,
    #[cfg(feature = "workflow-comparison")]
    trace: Vec<Observation>,
    #[cfg(feature = "workflow-comparison")]
    sealed: bool,
}

pub(crate) fn admission(value: &Value) -> Option<Option<diff::Permit>> {
    // Only a matching Cancel can interrupt Complete, even under saturation.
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
        let mut pending = false;
        if action != Read {
            let lease = self.lease.as_ref()?;
            if lease.scope != scope
                || value["token"].as_str()? != lease.token
                || self
                    .active
                    .as_ref()
                    .is_some_and(|a| !(a.ticket.action == Complete && action == Cancel))
            {
                return None;
            }
            pending = lease.pending;
            if pending {
                deadline = deadline.min(lease.received + PENDING_TIMEOUT);
                if Instant::now() >= deadline {
                    return None;
                }
            }
        }
        let (expected, _) = self.acknowledged.transition(pending, value)?;
        self.serial = self.serial.checked_add(1)?;
        let ticket = Ticket {
            scope,
            action,
            serial: self.serial,
        };
        self.active = Some(Active {
            ticket,
            deadline,
            expected,
            dispatched: false,
        });
        Some(ticket)
    }

    pub fn current(&self, ticket: Ticket) -> bool {
        self.active
            .as_ref()
            .is_some_and(|a| a.ticket == ticket && Instant::now() < a.deadline)
    }

    pub fn dispatch(&mut self, ticket: Ticket) -> Option<()> {
        if !self.current(ticket) {
            return None;
        }
        let active = self.active.as_mut()?;
        if active.dispatched {
            return None;
        }
        active.dispatched = true;
        if active.expected != self.acknowledged {
            self.uncertain = Some(active.expected);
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
        let pending = result["pending"].as_bool()?;
        // A late cancellation cannot acknowledge a publication. If the write
        // won, only a new Read may resolve the uncertain successor.
        let expected = if ticket.action == Action::Read {
            self.acknowledged.recovers(self.uncertain, state)
        } else {
            state == active.expected
        };
        if !active.dispatched
            || Instant::now() >= active.deadline
            || !expected
            || pending != (ticket.action == Action::Begin)
            || !self.used.insert(u128::from_str_radix(token, 16).ok()?)
        {
            return None;
        }
        #[cfg(feature = "workflow-comparison")]
        if self.trace.len() < TRACE_LIMIT {
            self.trace
                .push((ticket.scope, ticket.action, state, pending));
        }
        self.uncertain = None;
        self.acknowledged = state;
        self.lease = Some(Lease {
            scope: ticket.scope,
            token: token.to_owned(),
            pending,
            received: Instant::now(),
        });
        Some(result)
    }

    #[cfg(feature = "workflow-comparison")]
    pub fn seal(&mut self) -> Option<()> {
        if self.sealed
            || self.evidence().is_none()
            || self.lease.as_ref().is_some_and(|l| l.pending)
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

    fn reply(revision: u64, status: u8, pending: bool, token: u64) -> Value {
        json!({"version":1,"revision":revision,"status":status,"pending":pending,"token":format!("{token:032x}")})
    }

    fn dispatch(ledger: &mut Ledger, scope: Scope, input: Value) -> Ticket {
        let ticket = ledger.begin(scope, &input).unwrap();
        ledger.dispatch(ticket).unwrap();
        assert!(ledger.dispatch(ticket).is_none());
        ticket
    }

    fn mounted(token: u64) -> Ledger {
        let mut ledger = Ledger::default();
        let read = dispatch(&mut ledger, SCOPE, json!({"action":"read"}));
        ledger
            .finish(read, Some(reply(0, 0, false, token)))
            .unwrap();
        ledger
    }

    fn pending() -> Ledger {
        let mut ledger = mounted(1);
        let begin = dispatch(&mut ledger, SCOPE, request("begin", 0, 1));
        ledger.finish(begin, Some(reply(0, 0, true, 2))).unwrap();
        ledger
    }

    #[test]
    fn grammar_is_bounded_exact_and_uses_numeric_samples_only() {
        let mut sample = request("sample", MAX_REVISION, 1);
        sample["sample"] = json!(3);
        assert_eq!(serde_json::to_vec(&sample).unwrap().len(), 92);
        assert!(Action::parse(&sample) == Some(Action::Sample(3)));
        let result = reply(MAX_REVISION, 4, false, 2);
        assert_eq!(serde_json::to_vec(&result).unwrap().len(), 102);
        assert!(Snapshot::parse(&result).is_some());
        for (field, value) in [
            ("revision", json!(MAX_REVISION + 1)),
            ("revision", json!(1.0)),
            ("revision", json!(-1)),
            ("token", json!("F".repeat(32))),
            ("token", json!("a".repeat(31))),
            ("token", json!("b".repeat(513))),
            ("url", json!("test")),
            ("site", json!({})),
            ("provider", json!([])),
        ] {
            let mut bad = sample.clone();
            bad[field] = value.clone();
            assert!(Action::parse(&bad).is_none());
            let mut bad = result.clone();
            bad[field] = value;
            assert!(Snapshot::parse(&bad).is_none());
        }
        for bad in [json!(4), json!(3.0), json!(-1), json!("2"), json!([1])] {
            sample["sample"] = bad;
            assert!(Action::parse(&sample).is_none());
        }
        for bad in [
            request("read", 0, 1),
            request("sample", 1, 2),
            request("login", 1, 3),
            json!({"action":"refresh"}),
        ] {
            assert!(Action::parse(&bad).is_none());
        }
        for bad in [
            reply(0, 1, false, 1),
            reply(2, 5, false, 1),
            reply(1, 1, true, 1),
            reply(MAX_REVISION, 4, true, 1),
        ] {
            assert!(Snapshot::parse(&bad).is_none());
        }
    }

    #[test]
    fn only_missing_blocks_begin_and_only_pending_attempts_connect_or_renew() {
        for status in 0..=4 {
            let state = Snapshot {
                revision: 1,
                status,
            };
            let transition = |pending, action| state.transition(pending, &request(action, 1, 1));
            assert!(transition(false, "refresh") == Some((state, false)));
            assert!(transition(false, "complete").is_none());
            assert!(transition(false, "cancel").is_none());
            assert!(transition(true, "refresh").is_none());
            assert_eq!(transition(false, "logout").is_some(), status == 4);
            assert_eq!(transition(false, "begin").is_some(), status != 1);
            if status != 1 {
                assert!(transition(true, "cancel") == Some((state, false)));
                assert!(
                    transition(true, "complete")
                        == Some((
                            Snapshot {
                                revision: 2,
                                status: 4
                            },
                            false
                        ))
                );
            }
            for id in 0..=3 {
                let mut sample = request("sample", 1, 1);
                sample["sample"] = json!(id);
                assert_eq!(
                    state.transition(false, &sample).is_some(),
                    status != 4 && id != status
                );
                assert!(state.transition(true, &sample).is_none());
            }
        }
        let state = Snapshot {
            revision: MAX_REVISION,
            status: 4,
        };
        for action in ["begin", "complete", "logout"] {
            assert!(state
                .transition(false, &request(action, MAX_REVISION, 1))
                .is_none());
        }
        assert!(state
            .transition(false, &request("refresh", MAX_REVISION, 1))
            .is_some());
    }

    #[test]
    fn refresh_rotates_leases_and_rejects_cross_launch_or_stale_results() {
        let mut first = mounted(1);
        let mut second = mounted(2);
        let refresh = request("refresh", 0, 1);
        assert!(second.begin(SCOPE, &refresh).is_none());
        for other in [(1, 2), (2, 1)] {
            assert!(first.begin(other, &refresh).is_none());
            assert!(first.lease_for(other).is_none());
        }
        assert!(first.begin(SCOPE, &request("refresh", 1, 1)).is_none());
        let old = dispatch(&mut first, SCOPE, refresh.clone());
        assert!(first.begin(SCOPE, &refresh).is_none());
        let new = dispatch(&mut first, SCOPE, json!({"action":"read"}));
        assert!(first.finish(old, Some(reply(0, 0, false, 3))).is_none());
        first.finish(new, Some(reply(0, 0, false, 4))).unwrap();
        assert!(first.begin(SCOPE, &refresh).is_none());
        let latest = dispatch(&mut first, SCOPE, request("refresh", 0, 4));
        assert!(first.finish(latest, Some(reply(0, 0, false, 1))).is_none());
        assert!(first.lease_for(SCOPE).is_none());
        assert!(second.lease_for(SCOPE).is_some());
    }

    #[test]
    fn only_the_dispatched_successor_or_predecessor_can_survive_loss() {
        for (revision, status) in [(0, 0), (1, 4)] {
            let mut ledger = pending();
            let complete = request("complete", 0, 2);
            let lost = dispatch(&mut ledger, SCOPE, complete.clone());
            ledger.retire(|s| s == SCOPE);
            assert!(ledger.finish(lost, Some(reply(1, 4, false, 3))).is_none());
            assert!(ledger.begin((2, 2), &complete).is_none());
            let mut recover = |result| {
                let ticket = dispatch(&mut ledger, (2, 2), json!({"action":"read"}));
                ledger.finish(ticket, Some(result))
            };
            assert!(recover(reply(1, 3, false, 4)).is_none());
            assert!(recover(reply(2, 4, false, 5)).is_none());
            assert!(recover(reply(revision, status, false, 2)).is_none());
            recover(reply(revision, status, false, 6)).unwrap();
            assert!(recover(reply(1 - revision, 4 - status, false, 7)).is_none());
        }
        let mut ledger = pending();
        ledger.begin(SCOPE, &request("complete", 0, 2)).unwrap();
        ledger.retire(|_| true);
        let read = dispatch(&mut ledger, (1, 2), json!({"action":"read"}));
        assert!(ledger.finish(read, Some(reply(1, 4, false, 3))).is_none());
    }

    #[test]
    fn cancellation_under_saturation_preserves_only_unpublished_state() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        let _held = (0..diff::MAX_IN_FLIGHT)
            .map(|_| diff::try_acquire().unwrap())
            .collect::<Vec<_>>();
        let complete = request("complete", 0, 2);
        let cancel = request("cancel", 0, 2);
        assert!(admission(&complete).is_none());
        assert!(matches!(admission(&cancel), Some(None)));
        for published in [false, true] {
            let mut ledger = pending();
            let held = dispatch(&mut ledger, SCOPE, complete.clone());
            assert!(ledger.begin(SCOPE, &complete).is_none());
            assert!(ledger.begin(SCOPE, &request("cancel", 0, 1)).is_none());
            let winner = dispatch(&mut ledger, SCOPE, cancel.clone());
            assert!(ledger.begin(SCOPE, &cancel).is_none());
            assert!(ledger.finish(held, Some(reply(1, 4, false, 3))).is_none());
            let result = if published {
                reply(1, 4, false, 4)
            } else {
                reply(0, 0, false, 4)
            };
            assert_eq!(
                ledger.finish(winner, Some(result.clone())).is_none(),
                published
            );
            let read = dispatch(&mut ledger, SCOPE, json!({"action":"read"}));
            let mut stored = result;
            stored["token"] = json!(format!("{:032x}", 5));
            ledger.finish(read, Some(stored)).unwrap();
            assert!(ledger.begin(SCOPE, &complete).is_none());
        }
    }

    #[test]
    fn expiration_and_retirement_invalidate_pending_work_without_replaying() {
        let mut ledger = pending();
        ledger.lease.as_mut().unwrap().received -= PENDING_TIMEOUT;
        assert!(ledger.begin(SCOPE, &request("complete", 0, 2)).is_none());
        let mut ledger = pending();
        let ticket = dispatch(&mut ledger, SCOPE, request("complete", 0, 2));
        ledger.active.as_mut().unwrap().deadline -= REQUEST_TIMEOUT;
        assert!(!ledger.current(ticket));
        assert!(ledger.finish(ticket, Some(reply(1, 4, false, 3))).is_none());
        assert!(ledger.lease_for(SCOPE).is_none());
        let mut ledger = pending();
        ledger.retire(|s| s.1 == 2);
        assert!(ledger.lease_for(SCOPE).is_some());
        ledger.retire(|s| s.0 == 1);
        assert!(ledger.lease_for(SCOPE).is_none());
    }

    #[cfg(feature = "workflow-comparison")]
    #[test]
    fn evidence_cannot_be_extended_after_sealing_or_repaired_after_loss() {
        let mut ledger = pending();
        assert!(ledger.seal().is_none());
        let cancel = dispatch(&mut ledger, SCOPE, request("cancel", 0, 2));
        assert!(ledger.seal().is_none());
        ledger.finish(cancel, Some(reply(0, 0, false, 3))).unwrap();
        ledger.seal().unwrap();
        ledger.retire(|_| true);
        assert!(ledger.begin((2, 1), &json!({"action":"read"})).is_none());
        assert_eq!(ledger.evidence().unwrap().len(), 3);
        assert!(ledger.seal().is_none());
        let mut ledger = mounted(1);
        ledger.begin(SCOPE, &request("begin", 0, 1)).unwrap();
        ledger.retire(|_| true);
        assert!(ledger.evidence().is_none());
        assert!(ledger.seal().is_none());
    }

    #[test]
    fn every_pinned_slot_requires_its_original_name_identity_and_parent() {
        use sha2::{Digest, Sha256};
        let (_temp, grant) = workspace_review::tests::marker("hello\n");
        assert!(!authorized(&grant));
        let profile = grant.root.join("runtime-profile");
        fs::DirBuilder::new().mode(0o700).create(&profile).unwrap();
        let pin = |path: &Path| {
            let m = path.metadata().unwrap();
            [m.dev(), m.ino()]
        };
        let mut doc = grant.marker_document().unwrap();
        for (key, name) in [
            ("offlineAgents", "agents"),
            ("offlineEnvironment", "environment"),
            ("offlineIntegrations", "integrations"),
        ] {
            let create = |letter| {
                let path = profile.join(format!(".tauri-{name}-{letter}"));
                fs::write(&path, []).unwrap();
                fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
                pin(&path)
            };
            doc[key] = json!({"version":1,"profile":pin(&profile),"a":create('a'),"b":create('b')});
        }
        let repin = |marker: &Value| {
            let bytes = serde_json::to_vec(marker).unwrap();
            fs::write(grant.root.join(workspace_review::MARKER), &bytes).unwrap();
            workspace_review::Grant::pin(&grant.root, &format!("{:x}", Sha256::digest(bytes)))
                .unwrap()
        };
        for domain in ["offlineAgents", "offlineEnvironment", "offlineIntegrations"] {
            let mut alias = doc.clone();
            alias["offlineIntegrations"]["b"] = doc[domain]["a"].clone();
            assert!(!authorized(&repin(&alias)));
        }
        let grant = repin(&doc);
        fs::write(grant.root.join("repository/.git/config"), b"changed").unwrap();
        assert!(authorized(&grant) && !grant.valid());
        for slot in [
            ".tauri-integrations-a",
            ".tauri-environment-b",
            ".tauri-agents-a",
        ] {
            let a = profile.join(slot);
            let alias = profile.join("other");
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
            fs::rename(&alias, &a).unwrap();
            assert!(authorized(&grant));
        }
        let replaced = grant.root.join("old-profile");
        fs::rename(&profile, &replaced).unwrap();
        std::os::unix::fs::symlink(&replaced, &profile).unwrap();
        assert!(!authorized(&grant));
    }
}
