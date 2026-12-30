//! Two child continuations may coexist only while each committed predecessor
//! still belongs to its own independently established conversation.
use super::{concurrency::ordinary_slot, mixed::mixed_slot, *};

pub(super) fn fork_pair_slot(
    occupied: usize,
    same_owner: bool,
    same_context: bool,
    settling: bool,
    existing_child: bool,
    incoming_child: bool,
    distinct_established: bool,
) -> bool {
    mixed_slot(
        occupied,
        same_owner,
        same_context,
        settling,
        existing_child,
        incoming_child,
    ) || (existing_child
        && incoming_child
        && distinct_established
        && occupied == 1
        && ordinary_slot(occupied, same_owner, same_context, settling))
}

impl Snapshot {
    fn owns_predecessor(&self, run: &Run) -> bool {
        // During capture the newest row can have a null handle. Skip only
        // the exact insertion already verified on behalf of this run.
        self.children
            .iter()
            .rev()
            .filter(|child| child.visible_in(&run.start.context))
            .find(|child| Some(child.id.as_str()) != run.start.observed.as_deref())
            .is_some_and(|child| {
                child.captured && Some(child.id.as_str()) == run.predecessor.as_deref()
            })
    }
}

// Share the exact T52 predecessor check while preserving its pinned impl.
pub(super) fn owns_predecessor(snapshot: &Snapshot, run: &Run) -> bool {
    snapshot.owns_predecessor(run)
}

impl Ledger {
    pub(super) fn slot(&self, scope: Scope, context: &str, child: bool) -> bool {
        let independent = child
            && self.runs.first().is_some_and(|peer| {
                peer.start.child
                    && self.saved.owns_predecessor(peer)
                    && child_marker(context) != child_marker(&peer.start.context)
            });
        fork_pair_slot(
            self.runs.len(),
            self.runs.iter().all(|r| r.scope == scope),
            self.runs.iter().any(|r| r.start.context == context),
            self.runs.iter().any(Run::settling),
            self.runs.iter().any(|r| r.start.child),
            child,
            independent,
        )
    }
}
