//! Two pending children can share a source. Only reciprocal grants for
//! the original, distinct child rows allow them to share the two slots.
use super::*;

pub(super) fn first_pair_slot(
    distinct: bool,
    same_source: bool,
    incoming_pinned: bool,
    peer_pinned: bool,
) -> bool {
    distinct && same_source && incoming_pinned && peer_pinned
}

// At most eight tabs. Keep the exact original pending rows on each grant,
// including its own. A refresh may observe a live sibling after its claim,
// insertion or capture. Never derive its old identity from a spent tuple.
#[derive(Clone)]
pub(super) struct FirstRead {
    source: Example,
    pending: std::sync::Arc<[Value]>,
}

impl FirstRead {
    fn original(&self, context: &str) -> Option<&Value> {
        self.pending.iter().find(|row| row["id"] == context)
    }

    pub(super) fn pins(&self, saved: &Snapshot, context: &str) -> bool {
        saved.pending_source(context) == Some(&self.source)
            && self
                .original(context)
                .is_some_and(|row| saved.tabs.contains(row))
    }

    fn reciprocal(&self, target: &str, peer: &Self, other: &str) -> bool {
        let includes = |id| {
            self.original(id)
                .is_some_and(|row| peer.original(id) == Some(row))
        };
        first_pair_slot(
            target != other && child_marker(target) != child_marker(other),
            self.source == peer.source,
            includes(target),
            includes(other),
        )
    }
}

impl Snapshot {
    pub(super) fn pin_first_pairs(&self, ready: &mut Ready, runs: &[Run]) {
        let Some(source) = &self.example else {
            return;
        };
        let mut pending = ready
            .children
            .iter()
            .filter(|g| g.ordinary_only && self.pending_source(&g.context) == Some(source))
            .filter_map(|g| self.tabs.iter().find(|tab| tab["id"] == g.context))
            .cloned()
            .collect::<Vec<_>>();
        if let [peer] = runs {
            let live = peer
                .first_read
                .as_ref()
                .filter(|read| {
                    peer.scope == ready.scope && !peer.settling() && &read.source == source
                })
                .and_then(|read| read.original(&peer.start.context));
            pending.extend(live.cloned());
        }
        if pending.len() < 2 {
            return;
        }
        let read = FirstRead {
            source: source.clone(),
            pending: pending.into(),
        };
        for grant in &mut ready.children {
            if grant.ordinary_only && read.original(&grant.context).is_some() {
                grant.first_read = Some(read.clone());
            }
        }
    }

    // Called on issuance and again under the supervisor lock on spend.
    pub(super) fn first_peer(&self, peer: &Run, grant: &ChildGrant) -> bool {
        let (Some(incoming), Some(live)) = (&grant.first_read, &peer.first_read) else {
            return false;
        };
        peer.start.child
            && peer.start.first
            && grant.intent == "first"
            && incoming.pins(self, &grant.context)
            && incoming.reciprocal(&grant.context, live, &peer.start.context)
    }
}

impl Ledger {
    // The prior rotations retain ordinary actions and, for the combined
    // grant only, established continuations. Set aside individually proven
    // first actions for a free slot. Filling both slots retires the read.
    pub(super) fn reserve_with_first_pair(&mut self, run: Run) {
        let mut pending = Vec::new();
        if run.first_read.is_some() && self.runs.is_empty() {
            if let Some(ready) = &mut self.ready {
                (pending, ready.children) = std::mem::take(&mut ready.children)
                    .into_iter()
                    .partition(|g| self.saved.first_peer(&run, g));
            }
        }
        self.reserve_with_established(run);
        if let Some(ready) = &mut self.ready {
            ready.children.extend(pending);
        }
    }
}
