//! Pair a first Send with an independently established child. A provisional
//! row or a captured handle never changes a reservation's original role.
use super::*;

pub(super) fn first_established_pair(
    peer_first: bool,
    peer_proven: bool,
    incoming_first: bool,
    incoming_proven: bool,
    distinct: bool,
) -> bool {
    distinct && peer_proven && incoming_proven && peer_first != incoming_first
}

impl Snapshot {
    // Compute this after collecting all eligible actions. A pending tab can
    // precede its established sibling in the list. An active continuation
    // instead proves ownership via its predecessor, even during capture.
    pub(super) fn authorize_children(&self, ready: &mut Ready, runs: &[Run]) {
        let scope = ready.scope;
        let established = ready.children.iter().any(|grant| grant.paired)
            || runs.iter().any(|peer| {
                peer.scope == scope
                    && !peer.settling()
                    && peer.start.child
                    && !peer.start.first
                    && fork_pair::owns_predecessor(self, peer)
            });
        for grant in &mut ready.children {
            if established && grant.ordinary_only {
                grant.ordinary_only = false;
                grant.first_with_established = true;
            }
        }
        ready
            .children
            .retain(|grant| self.child_compatible(scope, runs, grant));
    }

    // Check on issuance and again on spend. Missing-session reconstruction
    // has no shared capability. The T53 ordinary-only permission stays narrow.
    pub(super) fn child_compatible(&self, scope: Scope, runs: &[Run], grant: &ChildGrant) -> bool {
        let [peer] = runs else {
            return runs.is_empty();
        };
        if !grant.shareable()
            || peer.scope != scope
            || peer.settling()
            || peer.start.context == grant.context
        {
            return false;
        }
        let first = grant.intent == "first";
        if first && peer.start.first {
            return self.first_peer(peer, grant);
        }
        if fork_first::first_compatible(peer.start.child, peer.start.first, true, first) {
            return true;
        }

        // After A the seed has disappeared from the tab. The immutable
        // example and its owner are still pinned by the snapshot verifier.
        let peer_proven = if peer.start.first {
            peer.first_pair_source.as_ref().is_some_and(|source| {
                self.example.as_ref().is_some_and(|example| {
                    !example.cleared && !example.detached && &example.turn_id == source
                })
            })
        } else {
            fork_pair::owns_predecessor(self, peer)
        };
        first_established_pair(
            peer.start.first,
            peer.start.child && peer_proven,
            first,
            if first {
                grant.first_with_established
            } else {
                grant.paired
            },
            child_marker(&grant.context) != child_marker(&peer.start.context),
        )
    }
}

impl ChildGrant {
    pub(super) fn shareable(&self) -> bool {
        self.paired || self.ordinary_only || self.first_with_established
    }
}

impl Ledger {
    // Spend all alternatives and edits synchronously. A newly authorized
    // first keeps only ordinary and paired continuations. In the opposite
    // direction, preserve just the pending grants with explicit permission.
    pub(super) fn reserve_with_established(&mut self, run: Run) {
        if run.first_pair_source.is_some() {
            self.reserve_run(run);
            return;
        }
        let mut pending = Vec::new();
        if !run.start.first && self.runs.is_empty() {
            if let Some(ready) = &mut self.ready {
                (pending, ready.children) = std::mem::take(&mut ready.children)
                    .into_iter()
                    .partition(|g| g.first_with_established && g.context != run.start.context);
            }
        }
        self.reserve_with_first(run);
        if let Some(ready) = &mut self.ready {
            ready.children.extend(pending);
        }
    }
}
