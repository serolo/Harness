//! Read-only GitHub samples for the ordinary sealed checkout. This ledger is
//! independent of the authenticated GitHub fixture and the checkout lists.
use crate::{
    diff::{self, Scope},
    offline_github_projection::project,
};
use serde_json::{json, Value};

pub const MAX_FRAME_BYTES: usize = 4 * 1024;
const UPDATED: &str = "2026-01-01T00:00:00Z";

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Read {
    Status,
    Pulls,
    Issues,
}

impl Read {
    pub fn parse(route: &str) -> Option<Self> {
        match route {
            "github:getWorkspacePr" => Some(Self::Status),
            "github:listPrs" => Some(Self::Pulls),
            "github:listIssues" => Some(Self::Issues),
            _ => None,
        }
    }

    pub fn channel(self) -> &'static str {
        match self {
            Self::Status => "github:getWorkspacePr",
            Self::Pulls => "github:listPrs",
            Self::Issues => "github:listIssues",
        }
    }

    pub fn arg(self) -> Value {
        match self {
            Self::Status => json!({"workspaceId":diff::WORKSPACE}),
            Self::Pulls | Self::Issues => json!({"projectId":"dev-project"}),
        }
    }

    // Compute the only acceptable wire value independently of the Node reply.
    // Equality pins the complete rows, including their order and inert URLs.
    pub(crate) fn expected(self) -> Option<Value> {
        match self {
            Self::Status => Some(json!({"disconnected":true})),
            Self::Pulls => project(
                true,
                &json!([
                    {"number":12,"title":"Improve offline search","user":{"login":"maple"},
                     "html_url":"https://example.invalid/pull/12","updated_at":UPDATED},
                    {"number":123,"title":"Update keyboard shortcuts","user":null,
                     "html_url":"https://example.invalid/pull/123","updated_at":UPDATED}
                ]),
            ),
            Self::Issues => project(
                false,
                &json!([
                    {"number":21,"title":"Restore filter focus","state":"open",
                     "html_url":"https://example.invalid/issues/21","updated_at":UPDATED},
                    {"number":12,"pull_request":{}},
                    {"number":214,"title":"Document search tips","state":"open",
                     "html_url":"https://example.invalid/issues/214","updated_at":UPDATED}
                ]),
            ),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Ticket {
    pub scope: Scope,
    pub read: Read,
    pub sequence: u64,
}

#[derive(Default)]
pub struct Ledger {
    sequence: u64,
    slots: [Option<Ticket>; 3],
}

impl Ledger {
    pub fn admit(
        &mut self,
        scope: Option<Scope>,
        read: Read,
        arg: &Value,
    ) -> Option<(Ticket, diff::Permit)> {
        if *arg != read.arg() {
            return None;
        }
        // A new valid request supersedes its predecessor even at capacity.
        let slot = &mut self.slots[read as usize];
        *slot = None;
        let scope = scope?;
        if !(1..=diff::MAX_SAFE).contains(&(scope.0 as u64)) || scope.1 == 0 {
            return None;
        }
        let permit = diff::try_acquire()?;
        self.sequence = self
            .sequence
            .checked_add(1)
            .filter(|s| *s <= diff::MAX_SAFE)?;
        let ticket = Ticket {
            scope,
            read,
            sequence: self.sequence,
        };
        *slot = Some(ticket);
        Some((ticket, permit))
    }

    pub fn retire(&mut self, owner: impl Fn(Scope) -> bool) {
        for slot in &mut self.slots {
            if slot.is_some_and(|t| owner(t.scope)) {
                *slot = None;
            }
        }
    }

    pub fn current(&self, t: Ticket) -> bool {
        self.slots[t.read as usize] == Some(t)
    }

    pub fn consume(&mut self, t: Ticket, value: Option<Value>) -> Option<Value> {
        if !self.current(t) {
            return None;
        }
        self.slots[t.read as usize] = None;
        let value = value?;
        (value == t.read.expected()?).then_some(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Read::*;

    #[test]
    fn only_public_arguments_reserve_private_reads() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        let mut ledger = Ledger::default();
        for route in [
            "github:findOpenPr",
            "github:listWorkspacePrs",
            "github:getPrWorkspace",
            "github:getPrActivityPage",
            "github:accounts",
            "github:connect",
        ] {
            assert!(Read::parse(route).is_none());
        }
        for read in [Status, Pulls, Issues] {
            assert!(Read::parse(read.channel()) == Some(read));
            for scope in [None, Some((0, 1)), Some((1, 0))] {
                assert!(ledger.admit(scope, read, &read.arg()).is_none());
            }
            let mut forged = read.arg();
            forged["ticket"] = json!(1);
            for bad in [
                forged,
                Value::Null,
                json!({"projectId":"foreign"}),
                json!({"workspaceId":"foreign"}),
                json!({"feed":1,"ticket":1,"arg":read.arg()}),
            ] {
                assert!(ledger.admit(Some((1, 1)), read, &bad).is_none());
            }
        }
    }

    #[test]
    fn independent_tickets_accept_only_exact_one_shot_samples() {
        let _guard = diff::TEST_PERMITS.lock().unwrap();
        let mut ledger = Ledger::default();
        let reserve = |l: &mut Ledger, r: Read| l.admit(Some((2, 1)), r, &r.arg()).unwrap().0;
        let old = reserve(&mut ledger, Pulls);
        let status = reserve(&mut ledger, Status);
        let issues = reserve(&mut ledger, Issues);
        let pulls = reserve(&mut ledger, Pulls);
        assert!(ledger.consume(old, Pulls.expected()).is_none());
        assert_eq!(
            ledger.consume(status, Some(json!({"disconnected":true}))),
            Status.expected()
        );
        assert_eq!(
            ledger.consume(pulls, Pulls.expected()).unwrap()[0]["author"],
            "maple"
        );
        assert_eq!(
            ledger
                .consume(issues, Issues.expected())
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            2
        );
        assert!(ledger.consume(status, Status.expected()).is_none());
        let ticket = reserve(&mut ledger, Status);
        assert!(ledger
            .consume(ticket, Some(json!({"disconnected":true,"extra":null})))
            .is_none());
        assert!(ledger.consume(ticket, Status.expected()).is_none());
        for read in [Pulls, Issues] {
            let mut wrong_url = read.expected().unwrap();
            wrong_url[0]["url"] = json!("https://other.invalid");
            let mut order = read.expected().unwrap();
            order.as_array_mut().unwrap().reverse();
            let mut duplicate = read.expected().unwrap();
            duplicate[1] = duplicate[0].clone();
            let mut extra = read.expected().unwrap();
            extra[0]["body"] = json!("unexpected");
            for bad in [
                wrong_url,
                order,
                duplicate,
                extra,
                Value::Null,
                json!([]),
                Status.expected().unwrap(),
            ] {
                let t = reserve(&mut ledger, read);
                assert!(ledger.consume(t, Some(bad)).is_none());
                assert!(ledger.consume(t, read.expected()).is_none());
            }
        }
        let retired = reserve(&mut ledger, Issues);
        ledger.retire(|s| s.1 == 1);
        assert!(ledger.consume(retired, Issues.expected()).is_none());
    }

    #[test]
    fn projections_match_optional_fields_and_remove_pull_requests() {
        let row =
            json!({"number":1,"title":"hello","html_url":"https://example.invalid/1","user":null});
        let expected = json!([{"number":1,"title":"hello","url":"https://example.invalid/1"}]);
        assert_eq!(project(true, &json!([row])), Some(expected.clone()));
        assert_eq!(
            project(false, &json!([{"pull_request":null},row])),
            Some(expected)
        );
        assert!(project(false, &json!(vec![row; 101])).is_none());
        assert!(project(true, &json!([null])).is_none());
    }
}
