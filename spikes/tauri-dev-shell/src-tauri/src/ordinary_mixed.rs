//! Admission is based on the native history before its child tuples are masked.
//! Never infer that a public null session denotes an ordinary conversation.
use super::concurrency::ordinary_slot;
use super::*;

pub(super) fn mixed_eligible(
    claimed: bool,
    visible_child: bool,
    own_session: bool,
    first: bool,
) -> bool {
    claimed && visible_child && own_session && !first
}

pub(super) fn mixed_slot(
    occupied: usize,
    same_owner: bool,
    same_context: bool,
    settling: bool,
    existing_child: bool,
    incoming_child: bool,
) -> bool {
    ordinary_slot(occupied, same_owner, same_context, settling)
        && !(existing_child && incoming_child)
}

impl ChildGrant {
    pub(super) fn wire(&self) -> Value {
        let mut action = json!({
            "contextId": self.context,
            "intent": self.intent,
            "expectedLatestTurnId": self.latest,
            "token": self.key,
        });
        if self.paired {
            action["paired"] = json!(true);
        } else if self.first_read.is_some() {
            let permission = if self.first_with_established {
                "firstWithFirstAndEstablished"
            } else {
                "firstWithFirst"
            };
            action[permission] = json!(true);
        } else if self.first_with_established {
            action["firstWithEstablished"] = json!(true);
        } else if self.ordinary_only {
            action["ordinaryOnly"] = json!(true);
        }
        action
    }
}

impl Snapshot {
    // A visible witness exists only after the ledger verified the pending
    // tab's transition to a spent seed and its first inherited turn. Keep
    // that proof independent of whether the example is still visible.
    pub(super) fn established(&self, tab: &Value, latest: &str) -> bool {
        let Some(context) = tab["id"].as_str() else {
            return false;
        };
        let last = self.children.iter().rfind(|c| c.visible_in(context));
        mixed_eligible(
            tab["forkSession"] == false
                && tab["initialSessionId"].is_null()
                && tab["initialHarness"].is_null()
                && tab["initialModel"].is_null(),
            last.is_some_and(|child| child.id == latest),
            last.is_some_and(|child| child.captured),
            tab["forkSession"] == true,
        )
    }
}

impl Ledger {
    // Spend every alternative for this tab and all mutation grants.
    // Only one other, compatible context may use this exact read.
    pub(super) fn reserve_run(&mut self, run: Run) {
        if self.runs.is_empty() {
            if let Some(ready) = self.ready.as_mut() {
                ready.sends.retain(|g| g.context != run.start.context);
                ready.resume.retain(|(id, _, _)| *id != run.start.context);
                ready
                    .children
                    .retain(|g| g.paired && g.context != run.start.context);
                ready.closes.clear();
                ready.clear.clear();
                ready.example = None;
                ready.fork = None;
            }
        } else {
            self.ready = None;
        }
        self.runs.push(run);
    }
}
