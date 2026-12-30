//! A first message owns a seed, not a previous child turn. The original
//! ordinary-only grant stays narrow. Sharing with an established child
//! requires the separate grant in ordinary_fork_first_established.
use super::*;

pub(super) fn first_compatible(
    existing_child: bool,
    existing_first: bool,
    incoming_child: bool,
    incoming_first: bool,
) -> bool {
    (!existing_first || (existing_child && !incoming_child))
        && (!incoming_first || (incoming_child && !existing_child))
}

impl Snapshot {
    pub(super) fn pending_source(&self, context: &str) -> Option<&Example> {
        let source = self.example.as_ref()?;
        let tab = self.tabs.iter().find(|t| t["id"] == context)?;
        (source.child(tab)
            && self
                .tabs
                .iter()
                .any(|t| t["id"].as_str().is_some_and(|id| source.visible_in(id)))
            && !self.turns.iter().any(|(id, _)| id == context)
            && !self.children.iter().any(|c| c.owner == owner_tag(context)))
        .then_some(source)
    }
}

impl Ledger {
    pub(super) fn first_source(&self, context: &str) -> Option<&str> {
        Some(&self.saved.pending_source(context)?.turn_id)
    }

    // The established-pair rotation retains only previous-turn grants.
    // Keep first actions apart during that rotation and restore them only
    // after an ordinary reservation with a free slot.
    pub(super) fn reserve_with_first(&mut self, run: Run) {
        let mut pending = Vec::new();
        if let Some(ready) = &mut self.ready {
            if run.start.first {
                ready.children.clear();
            } else if !run.start.child && self.runs.is_empty() {
                (pending, ready.children) = std::mem::take(&mut ready.children)
                    .into_iter()
                    .partition(|g| g.ordinary_only && g.context != run.start.context);
            }
        }
        self.reserve_run(run);
        if let Some(ready) = &mut self.ready {
            ready.children.extend(pending);
        }
    }

    // Claim is a committed lower bound on membership. It neither reserves
    // a turn index nor contributes a working edge to workspace status.
    pub fn claim(&mut self, scope: Scope, request: &str, context: &str, source: &str) -> bool {
        if self.first_source(context) != Some(source) {
            return false;
        }
        let Some(run) = self
            .runs
            .iter_mut()
            .find(|r| r.owns_first(scope, request, context))
        else {
            return false;
        };
        if run.start.claimed
            || run.start.admitted
            || run
                .first_read
                .as_ref()
                .is_some_and(|read| !read.pins(&self.saved, context))
            || run
                .first_pair_source
                .as_deref()
                .is_some_and(|id| id != source)
        {
            return false;
        }
        run.claim_received = true;
        run.start.claimed = true;
        true
    }

    pub fn capture_child(
        &mut self,
        scope: Scope,
        request: &str,
        context: &str,
        turn: &str,
    ) -> bool {
        let Some(run) = self
            .runs
            .iter_mut()
            .find(|r| r.owns_first(scope, request, context))
        else {
            return false;
        };
        if !run.claim_received
            || !run.start.claimed
            || run.start.observed.as_deref() != Some(turn)
            || run.capture_received
        {
            return false;
        }
        run.capture_received = true;
        true
    }
}
