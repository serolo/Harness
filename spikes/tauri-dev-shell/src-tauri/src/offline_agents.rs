//! One ordinary Settings panel at a time. Only the sidecar can create a lease
//! or commit a change. A new read replaces any unconfirmed or pending attempt.
use crate::{
    diff::{self, Scope},
    workspace_review,
};
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::OpenOptions,
    io::Read,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    time::{Duration, Instant},
};

pub const ROUTE: &str = "__harness:offlineAgents";
pub const MAX_FRAME_BYTES: usize = 1024;
pub(crate) const MAX_REQUEST_BYTES: usize = 256;
const MAX_REPLY_BYTES: usize = 512;
#[cfg(feature = "workflow-comparison")]
const TRACE_LIMIT: usize = 64;
pub(crate) const MAX_REVISION: u64 = 1_000_000;
const PENDING_TIMEOUT: Duration = Duration::from_secs(120);
const MAX_MARKER: u64 = 16 * 1024;

// The immutable launch marker authenticates the slot names and identities.
// Never use a checkout path or inspect the mutable contents here. Node owns
// descriptor checks during I/O and decides which committed record is current.
pub fn authorized(grant: &workspace_review::Grant) -> bool {
    grant.marker_valid() && pins_match(grant) == Some(true)
}

fn pins_match(grant: &workspace_review::Grant) -> Option<bool> {
    let marker = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NONBLOCK | workspace_review::NO_LINKS)
        .open(grant.root.join(workspace_review::MARKER))
        .ok()?;
    let mut bytes = Vec::new();
    marker.take(MAX_MARKER + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > MAX_MARKER || format!("{:x}", Sha256::digest(&bytes)) != grant.digest {
        return None;
    }
    let document: Value = serde_json::from_slice(&bytes).ok()?;
    let pins = &document["offlineAgents"];
    let profile = grant.root.join("runtime-profile");
    let matches = |path: &std::path::Path, directory: bool, pin: &Value| {
        let Ok(m) = path.symlink_metadata() else {
            return false;
        };
        // SAFETY: geteuid has no arguments or preconditions.
        m.uid() == unsafe { libc::geteuid() }
            && if directory {
                m.is_dir() && m.mode() & 0o7777 == 0o700
            } else {
                m.is_file() && m.nlink() == 1 && m.mode() & 0o7777 == 0o600
            }
            && pin == &serde_json::json!([m.dev(), m.ino()])
    };
    Some(
        diff::exact(pins, &["version", "profile", "a", "b"])
            && pins["version"] == 1
            && pins["a"] != pins["b"]
            && matches(&profile, true, &pins["profile"])
            && matches(&profile.join(".tauri-agents-a"), false, &pins["a"])
            && matches(&profile.join(".tauri-agents-b"), false, &pins["b"]),
    )
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Provider {
    ClaudeCode,
    Codex,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Read,
    Begin,
    Complete,
    Cancel,
    Configure,
    Remove,
    Disconnect,
    Installed,
    Missing,
    Error,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Snapshot {
    pub revision: u64,
    pub installed: bool,
    pub cli: bool,
    pub configured: bool,
    pub pending: bool,
    pub error: bool,
}

pub(crate) fn valid_token(token: &str) -> bool {
    token.len() == 32
        && token
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

pub(crate) fn selector<'a, T: Deserialize<'a>>(value: &'a Value) -> Option<T> {
    // Serde's externally tagged object syntax is not a valid wire selector.
    value.is_string().then(|| T::deserialize(value).ok())?
}

impl Snapshot {
    pub(crate) fn parse(value: &Value) -> Option<Self> {
        if !diff::exact(
            value,
            &[
                "provider",
                "revision",
                "token",
                "installed",
                "cli",
                "configured",
                "authenticated",
                "authMethod",
                "pending",
                "error",
            ],
        ) || !valid_token(value["token"].as_str()?)
            || serde_json::to_vec(value).ok()?.len() > MAX_REPLY_BYTES
        {
            return None;
        }
        let state = Self {
            revision: value["revision"].as_u64()?,
            installed: value["installed"].as_bool()?,
            cli: value["cli"].as_bool()?,
            configured: value["configured"].as_bool()?,
            pending: value["pending"].as_bool()?,
            error: value["error"].as_bool()?,
        };
        let method = if state.configured {
            "api_key"
        } else if state.cli {
            "cli"
        } else {
            "none"
        };
        if state.revision > MAX_REVISION
            || (state.revision == 0
                && (!state.installed || state.error || state.cli || state.configured))
            || value["authMethod"] != method
            || value["authenticated"] != (method != "none")
            || (!state.installed && state.error)
            || ((!state.installed || state.error)
                && (state.pending || state.cli || state.configured))
            || (state.pending && (state.cli || state.configured))
        {
            return None;
        }
        Some(state)
    }

    // Predict only the permissible delta. A well-formed response with an
    // unrelated revision or with the retained CLI bit erased is still invalid.
    pub(crate) fn after(mut self, action: Action) -> Option<Self> {
        use Action::*;
        if self.pending != matches!(action, Complete | Cancel) {
            return None;
        }
        let before = self;
        match action {
            Begin if self.installed && !self.error && !self.configured && !self.cli => {
                self.pending = true
            }
            Complete => {
                self.pending = false;
                self.cli = true;
            }
            Cancel => self.pending = false,
            Configure if self.installed && !self.error => self.configured = true,
            Remove => self.configured = false,
            Disconnect => self.cli = false,
            Installed | Missing | Error => {
                self.installed = action != Missing;
                self.error = action == Error;
                self.cli = false;
                self.configured = false;
            }
            _ => return None,
        }
        if before == self {
            return None;
        }
        if !matches!(action, Begin | Cancel) {
            self.revision += 1;
        }
        (self.revision <= MAX_REVISION).then_some(self)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Ticket {
    pub scope: Scope,
    pub action: Action,
    provider: Provider,
    serial: u64,
    expected: Option<Snapshot>,
}

struct Lease {
    scope: Scope,
    token: String,
    provider: Provider,
    state: Snapshot,
    received: Instant,
}

#[cfg(feature = "workflow-comparison")]
pub type Observation = (Scope, Provider, Action, Snapshot);

#[derive(Default)]
pub struct Ledger {
    serial: u64,
    active: Option<Ticket>,
    lease: Option<Lease>,
    // Launch lifetime, independent of short-lived documents and sidecars.
    // Pending attempts never belong to the committed snapshot.
    acknowledged: [Option<Snapshot>; 2],
    #[cfg(feature = "workflow-comparison")]
    trace: Vec<Observation>,
    #[cfg(feature = "workflow-comparison")]
    sealed: bool,
}

// A valid cancellation is bounded independently by the single active
// lease. Even with every shared permit in use it must reach Ledger::begin,
// which rejects forged, stale and duplicate requests before dispatch.
pub(crate) fn admission(value: &Value) -> Option<Option<diff::Permit>> {
    if value["action"] == "cancel" {
        Some(None)
    } else {
        diff::try_acquire().map(Some)
    }
}

impl Ledger {
    pub fn retire(&mut self, owner: impl Fn(Scope) -> bool) {
        if self.active.is_some_and(|t| owner(t.scope)) {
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
        let action: Action = selector(&value["action"])?;
        let provider: Provider = selector(&value["provider"])?;
        let expected = if action == Read {
            if !diff::exact(value, &["action", "provider"]) {
                return None;
            }
            None
        } else {
            let lease = self.lease.as_ref()?;
            if !diff::exact(value, &["action", "provider", "revision", "token"])
                || lease.scope != scope
                || lease.provider != provider
                || value["revision"].as_u64()? != lease.state.revision
                || value["token"].as_str()? != lease.token
                || (lease.state.pending && lease.received.elapsed() >= PENDING_TIMEOUT)
                || self
                    .active
                    .is_some_and(|t| !(t.action == Complete && action == Cancel))
            {
                return None;
            }
            Some(lease.state.after(action)?)
        };
        if serde_json::to_vec(value).ok()?.len() > MAX_REQUEST_BYTES {
            return None;
        }
        self.serial = self.serial.checked_add(1)?;
        let ticket = Ticket {
            scope,
            action,
            provider,
            serial: self.serial,
            expected,
        };
        self.active = Some(ticket);
        Some(ticket)
    }

    pub fn current(&self, ticket: Ticket) -> bool {
        self.active == Some(ticket)
    }

    pub fn finish(&mut self, ticket: Ticket, result: Option<Value>) -> Option<Value> {
        if !self.current(ticket) {
            return None;
        }
        self.active = None;
        // Consume even on lost, malformed or ambiguous acknowledgements.
        let previous = self.lease.take();
        let result = result?;
        let state = Snapshot::parse(&result)?;
        let provider: Provider = selector(&result["provider"])?;
        let token = result["token"].as_str()?;
        if provider != ticket.provider
            || previous.is_some_and(|l| l.token == token)
            || ticket
                .expected
                .map_or(state.pending, |expected| state != expected)
        {
            return None;
        }
        let prior = &mut self.acknowledged[usize::from(provider == Provider::Codex)];
        let committed = Snapshot {
            pending: false,
            ..state
        };
        if prior.is_some_and(|known| {
            committed.revision < known.revision
                || (committed.revision == known.revision && committed != known)
        }) {
            return None;
        }
        *prior = Some(committed);
        self.lease = Some(Lease {
            scope: ticket.scope,
            token: token.to_owned(),
            provider,
            state,
            received: Instant::now(),
        });
        #[cfg(feature = "workflow-comparison")]
        if self.trace.len() < TRACE_LIMIT {
            self.trace
                .push((ticket.scope, provider, ticket.action, state));
        }
        Some(result)
    }

    #[cfg(feature = "workflow-comparison")]
    pub fn seal(&mut self) -> Option<()> {
        if self.sealed || self.active.is_some() || self.serial != self.trace.len() as u64 {
            return None;
        }
        self.sealed = true;
        self.lease = None;
        Some(())
    }

    #[cfg(feature = "workflow-comparison")]
    pub fn evidence(&self) -> Option<&[Observation]> {
        (self.active.is_none() && self.trace.len() < TRACE_LIMIT).then_some(&self.trace)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{
        fs,
        os::unix::fs::{DirBuilderExt, PermissionsExt},
    };

    const SCOPE: Scope = (1, 1);

    fn read() -> Value {
        json!({"action":"read","provider":"claude_code"})
    }

    fn request(action: &str, token: usize) -> Value {
        json!({"action":action,"provider":"claude_code","revision":0,"token":format!("{token:032x}")})
    }

    fn reply(token: usize, pending: bool) -> Value {
        json!({"provider":"claude_code","revision":0,"token":format!("{token:032x}"),
            "installed":true,"cli":false,"configured":false,"authenticated":false,
            "authMethod":"none","pending":pending,"error":false})
    }

    fn pending() -> Ledger {
        let mut ledger = Ledger::default();
        let first = ledger.begin(SCOPE, &read()).unwrap();
        ledger.finish(first, Some(reply(1, false))).unwrap();
        let begin = ledger.begin(SCOPE, &request("begin", 1)).unwrap();
        assert!(ledger.begin(SCOPE, &request("begin", 1)).is_none());
        ledger.finish(begin, Some(reply(2, true))).unwrap();
        ledger
    }

    #[test]
    fn cancel_can_overtake_complete_and_neither_can_be_replayed() {
        let mut ledger = pending();
        let complete = request("complete", 2);
        let cancel = request("cancel", 2);
        let late = ledger.begin(SCOPE, &complete).unwrap();
        assert!(ledger.begin(SCOPE, &complete).is_none());
        let winner = ledger.begin(SCOPE, &cancel).unwrap();
        assert!(ledger.begin(SCOPE, &cancel).is_none());
        ledger.finish(winner, Some(reply(3, false))).unwrap();
        let mut committed = reply(4, false);
        committed["revision"] = json!(1);
        committed["cli"] = json!(true);
        committed["authMethod"] = json!("cli");
        committed["authenticated"] = json!(true);
        assert!(ledger.finish(late, Some(committed.clone())).is_none());
        assert!(ledger.begin(SCOPE, &complete).is_none());
        assert!(ledger.begin(SCOPE, &cancel).is_none());
        assert!(ledger.begin(SCOPE, &request("begin", 3)).is_some());

        let mut ledger = pending();
        let winner = ledger.begin(SCOPE, &complete).unwrap();
        ledger.finish(winner, Some(committed)).unwrap();
        assert!(ledger.begin(SCOPE, &cancel).is_none());
        assert!(ledger.begin(SCOPE, &complete).is_none());
    }

    #[cfg(feature = "workflow-comparison")]
    #[test]
    fn sealing_requires_quiescence_and_permanently_blocks_new_work() {
        let mut ledger = pending();
        let cancel = ledger.begin(SCOPE, &request("cancel", 2)).unwrap();
        assert!(ledger.seal().is_none());
        ledger.finish(cancel, Some(reply(3, false))).unwrap();
        assert_eq!(ledger.seal(), Some(()));
        assert!(ledger.seal().is_none());
        assert!(ledger.begin(SCOPE, &request("begin", 3)).is_none());
        assert!(ledger.begin(SCOPE, &read()).is_none());
        ledger.retire(|_| true);
        assert!(ledger.begin((2, 2), &read()).is_none());
        assert!(ledger.seal().is_none());
    }

    #[test]
    fn saturated_request_pool_still_admits_one_cancellation() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        let mut ledger = pending();
        let complete = request("complete", 2);
        let confirmation = ledger.begin(SCOPE, &complete).unwrap();
        let permits = (0..diff::MAX_IN_FLIGHT)
            .map(|_| diff::try_acquire().unwrap())
            .collect::<Vec<_>>();
        assert!(admission(&read()).is_none());
        assert!(admission(&complete).is_none());
        let cancel = request("cancel", 2);
        assert!(matches!(admission(&cancel), Some(None)));
        let ticket = ledger.begin(SCOPE, &cancel).unwrap();
        assert!(!ledger.current(confirmation));
        assert!(ledger.begin(SCOPE, &cancel).is_none());
        ledger.finish(ticket, Some(reply(3, false))).unwrap();
        assert!(ledger.begin(SCOPE, &cancel).is_none());
        drop(permits);
        assert!(matches!(admission(&read()), Some(Some(_))));
    }

    #[test]
    fn restart_rejects_rollback_and_substitution_per_provider() {
        let mut ledger = pending();
        let complete = ledger.begin(SCOPE, &request("complete", 2)).unwrap();
        let mut committed = reply(3, false);
        committed["revision"] = json!(1);
        committed["cli"] = json!(true);
        committed["authMethod"] = json!("cli");
        committed["authenticated"] = json!(true);
        ledger.finish(complete, Some(committed.clone())).unwrap();
        ledger.retire(|scope| scope == SCOPE);

        let next = (2, 2);
        let mut substituted = committed.clone();
        substituted["token"] = json!(format!("{:032x}", 4));
        substituted["cli"] = json!(false);
        substituted["configured"] = json!(true);
        substituted["authMethod"] = json!("api_key");
        for invalid in [substituted, reply(5, false)] {
            let ticket = ledger.begin(next, &read()).unwrap();
            assert!(ledger.finish(ticket, Some(invalid)).is_none());
        }

        let mut other = read();
        other["provider"] = json!("codex");
        let ticket = ledger.begin(next, &other).unwrap();
        let mut initial = reply(6, false);
        initial["provider"] = json!("codex");
        ledger.finish(ticket, Some(initial)).unwrap();
        let ticket = ledger.begin(next, &read()).unwrap();
        committed["token"] = json!(format!("{:032x}", 7));
        ledger.finish(ticket, Some(committed)).unwrap();
    }

    #[test]
    fn replacement_and_lost_acknowledgement_require_a_fresh_read() {
        let mut ledger = pending();
        let complete = request("complete", 2);
        assert!(ledger.begin((1, 2), &complete).is_none());
        assert!(ledger.begin((2, 1), &complete).is_none());
        let mut other = complete.clone();
        other["provider"] = json!("codex");
        assert!(ledger.begin(SCOPE, &other).is_none());
        let late = ledger.begin(SCOPE, &complete).unwrap();
        let read = ledger.begin(SCOPE, &read()).unwrap();
        assert!(!ledger.current(late));
        assert!(ledger.begin(SCOPE, &request("cancel", 2)).is_none());
        ledger.retire(|s| s.0 == 1);
        assert!(ledger.finish(read, Some(reply(3, false))).is_none());
        assert!(ledger.begin(SCOPE, &complete).is_none());

        let mut ledger = pending();
        let ticket = ledger.begin(SCOPE, &complete).unwrap();
        assert!(ledger.finish(ticket, None).is_none());
        assert!(ledger.begin(SCOPE, &complete).is_none());
        let mut ledger = pending();
        ledger.lease.as_mut().unwrap().received -= PENDING_TIMEOUT;
        assert!(ledger.begin(SCOPE, &complete).is_none());
    }

    #[test]
    fn rejects_extra_fields_forged_selectors_tokens_and_inconsistent_results() {
        let mut ledger = pending();
        for (field, value) in [
            ("extra", json!({})),
            ("token", json!("A".repeat(32))),
            ("revision", json!(1)),
            ("revision", json!(0.5)),
            ("provider", json!("cursor")),
            ("provider", json!({"claude_code":null})),
            ("action", json!("login")),
            ("action", json!({"complete":null})),
        ] {
            let mut input = request("complete", 2);
            input[field] = value;
            assert!(ledger.begin(SCOPE, &input).is_none());
        }
        assert!(ledger.begin(SCOPE, &request("read", 2)).is_none());
        for (field, value) in [
            ("extra", json!({})),
            ("token", json!("A".repeat(32))),
            ("revision", json!(MAX_REVISION + 1)),
            ("installed", json!(1)),
            ("provider", json!("codex")),
            ("pending", json!(true)),
            ("error", json!(true)),
            ("authMethod", json!("api_key")),
            ("authenticated", json!(true)),
            ("configured", json!(true)),
        ] {
            let t = ledger.begin(SCOPE, &read()).unwrap();
            let mut invalid = reply(3, false);
            invalid[field] = value;
            assert!(ledger.finish(t, Some(invalid)).is_none());
        }
        let mut ledger = pending();
        let t = ledger.begin(SCOPE, &request("cancel", 2)).unwrap();
        assert!(ledger.finish(t, Some(reply(2, false))).is_none());
    }

    #[test]
    fn provider_changes_require_the_exact_revision_and_preserve_cli_under_a_key() {
        use Action::*;
        let clean = Snapshot::parse(&reply(1, false)).unwrap();
        let missing = clean.after(Missing).unwrap();
        assert!(
            !missing.installed
                && missing.after(Begin).is_none()
                && missing.after(Configure).is_none()
        );
        let error = missing.after(Error).unwrap();
        assert!(error.error && error.after(Begin).is_none());
        let installed = error.after(Installed).unwrap();
        let cli = installed.after(Begin).unwrap().after(Complete).unwrap();
        let key = cli.after(Configure).unwrap();
        assert!(key.revision == 5 && key.cli && key.configured);
        assert!(key.after(Begin).is_none() && key.after(Configure).is_none());
        assert!(key.after(Remove).unwrap().cli);
        assert!(key.after(Disconnect).unwrap().configured);
        let mut ledger = pending();
        let t = ledger.begin(SCOPE, &request("cancel", 2)).unwrap();
        let mut forged = reply(3, false);
        forged["revision"] = json!(1);
        assert!(ledger.finish(t, Some(forged)).is_none());
    }

    #[test]
    fn launch_authority_survives_checkout_edits_but_not_linked_or_substituted_slots() {
        let (_tmp, grant) = workspace_review::tests::marker("hello\n");
        assert!(!authorized(&grant));
        let profile = grant.root.join("runtime-profile");
        fs::DirBuilder::new().mode(0o700).create(&profile).unwrap();
        let a = profile.join(".tauri-agents-a");
        let b = profile.join(".tauri-agents-b");
        for path in [&a, &b] {
            fs::write(path, []).unwrap();
            fs::set_permissions(path, fs::Permissions::from_mode(0o600)).unwrap();
        }
        let file = grant.root.join(workspace_review::MARKER);
        let mut document: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        let identity = |path: &std::path::Path| {
            let m = path.metadata().unwrap();
            [m.dev(), m.ino()]
        };
        document["offlineAgents"] =
            json!({"version":1,"profile":identity(&profile),"a":identity(&a),"b":identity(&b)});
        let bytes = serde_json::to_vec(&document).unwrap();
        fs::write(file, &bytes).unwrap();
        let grant =
            workspace_review::Grant::pin(&grant.root, &format!("{:x}", Sha256::digest(bytes)))
                .unwrap();
        fs::write(grant.root.join("repository/.git/config"), b"changed").unwrap();
        assert!(authorized(&grant) && !grant.valid());
        let alias = profile.join("foreign");
        fs::hard_link(&a, &alias).unwrap();
        assert!(!authorized(&grant));
        fs::remove_file(&alias).unwrap();
        fs::rename(&b, &alias).unwrap();
        fs::write(&b, []).unwrap();
        fs::set_permissions(&b, fs::Permissions::from_mode(0o600)).unwrap();
        assert!(!authorized(&grant));
    }
}
