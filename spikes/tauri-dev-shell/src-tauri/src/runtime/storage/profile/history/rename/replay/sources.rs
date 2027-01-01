//! Creation dependencies for independent moves. Keep final named tips
//! separate from the evidence available at each HEAD record.
use super::*;

// Initial names have already been resolved. A temporary or final name
// can depend on a different new log, whose own origin must be proved
// first. Each log has one source, so a parent-first walk also detects
// cycles without recursion or repeated passes over the snapshot.
fn creation_order(
    pending: &BTreeMap<usize, String>,
    by_name: &BTreeMap<String, Owner>,
) -> io::Result<Vec<usize>> {
    let mut order = Vec::new();
    let mut children = BTreeMap::<usize, Vec<usize>>::new();
    for (&id, base) in pending {
        if let Some(&Owner::Independent(parent)) = by_name.get(&base.to_ascii_lowercase()) {
            if pending.contains_key(&parent) {
                children.entry(parent).or_default().push(id);
                continue;
            }
        }
        order.push(id);
    }
    let mut next = 0;
    while let Some(parent) = order.get(next) {
        if let Some(dependents) = children.remove(parent) {
            order.extend(dependents);
        }
        next += 1;
    }
    require(order.len() == pending.len())?;
    Ok(order)
}

pub(super) type Destinations = BTreeMap<String, BTreeSet<String>>;

pub(super) fn remember(destinations: &mut Destinations, steps: &VecDeque<moves::Step>) {
    for step in steps.iter().filter(|s| s.rename) {
        destinations
            .entry(step.next.clone())
            .or_default()
            .insert(step.hash.clone());
    }
}

pub(super) struct Sources<'a> {
    owners: &'a BTreeMap<String, Owner>,
    pending: BTreeMap<usize, String>,
    order: Vec<usize>,
    destinations: Destinations,
}

impl<'a> Sources<'a> {
    pub(super) fn new(
        owners: &'a BTreeMap<String, Owner>,
        pending: BTreeMap<usize, String>,
        destinations: Destinations,
    ) -> io::Result<Self> {
        let order = creation_order(&pending, owners)?;
        Ok(Self {
            owners,
            pending,
            order,
            destinations,
        })
    }

    pub(super) fn base(&self, id: usize) -> Option<String> {
        self.pending.get(&id).cloned()
    }

    pub(super) fn confirm(&mut self, id: usize, branch: &Moving) {
        self.pending.remove(&id);
        remember(&mut self.destinations, &branch.steps);
    }

    // Only a verified parent can supply a move to another log. A failed
    // probe leaves the child pending until more HEAD evidence is available.
    pub(super) fn authorize(
        &mut self,
        history: &History,
        branches: &mut [Moving],
        mut advance: impl FnMut(&mut [Moving], usize, &str, &str) -> io::Result<()>,
    ) {
        let Self {
            order,
            pending,
            owners,
            destinations,
        } = self;
        order.retain(|&id| {
            let Some(base) = pending.get(&id) else {
                return false;
            };
            let tip = branches[id].tip.clone();
            if history
                .check_source(base, &tip, |name| {
                    let Some(&Owner::Independent(parent)) = owners.get(&name.to_ascii_lowercase())
                    else {
                        return Err(invalid());
                    };
                    require(!pending.contains_key(&parent))?;
                    advance(branches, parent, name, &tip)
                })
                .is_err()
            {
                return true;
            }
            remember(destinations, &branches[id].steps);
            pending.remove(&id);
            false
        });
    }

    pub(super) fn independent(&self, name: &str) -> io::Result<usize> {
        let Some(&Owner::Independent(id)) = self.owners.get(&name.to_ascii_lowercase()) else {
            return Err(invalid());
        };
        require(!self.pending.contains_key(&id))?;
        Ok(id)
    }

    // Find the exchange before checkout consumes any pending origins.
    // Otherwise a child could supply the proof for its own parent.
    // creation_order has already rejected cycles among independent logs.
    pub(super) fn source_exchange<'b>(&'b self, mut name: &'b str) -> Option<(usize, String)> {
        loop {
            match self.owners.get(&name.to_ascii_lowercase())? {
                Owner::Exchange(id) => return Some((*id, name.to_owned())),
                Owner::Independent(id) => name = self.pending.get(id)?,
            }
        }
    }

    // Only constrain an exchange when a real checkout needs its source.
    // Each unconfirmed hop must have the requested tip. A failed proof
    // discards the entire replay, including any tentative advances.
    pub(super) fn checkout(
        &mut self,
        base: &str,
        branches: &mut [Moving],
        tip: &str,
        active: Option<Owner>,
        exchange: impl FnOnce(usize, &str) -> io::Result<()>,
    ) -> io::Result<()> {
        let mut name = base.to_owned();
        loop {
            match self.owners.get(&name.to_ascii_lowercase()) {
                Some(&Owner::Exchange(id)) => return exchange(id, &name),
                Some(&Owner::Independent(id)) => {
                    let parent = self.pending.remove(&id);
                    if parent.is_some() {
                        remember(&mut self.destinations, &branches[id].steps);
                    }
                    // Required moves may precede a silent return to the next
                    // checkout name. The later HEAD records must still align.
                    branches[id].source(
                        &name,
                        tip,
                        active == Some(Owner::Independent(id)),
                        None,
                    )?;
                    let Some(base) = parent else { return Ok(()) };
                    name = base;
                }
                None => return Err(invalid()),
            }
        }
    }

    pub(super) fn finish(
        self,
        history: &mut History,
        branches: &[Moving],
        exchanges: Vec<exchange::Exchange>,
        current: &str,
    ) -> io::Result<Destinations> {
        let Self {
            mut order,
            pending,
            owners: by_name,
            mut destinations,
        } = self;
        // Silent moves are complete now. Prove remaining independent chains
        // before exchanges consume their tips. Defer roots supplied by an
        // exchange until it has itself finished, avoiding circular vacancies.
        order.retain(|&id| {
            let Some(base) = pending.get(&id) else {
                return false;
            };
            let tip = &branches[id].tip;
            if history
                .check_source(base, tip, |name| {
                    require(
                        matches!(
                            by_name.get(&name.to_ascii_lowercase()),
                            Some(Owner::Independent(_))
                        ) && destinations
                            .get(name)
                            .is_some_and(|tips| tips.contains(tip)),
                    )
                })
                .is_err()
            {
                return true;
            }
            remember(&mut destinations, &branches[id].steps);
            false
        });
        for mut exchange in exchanges {
            exchange.authorize(history, |base, tip| {
                require(
                    matches!(
                        by_name.get(&base.to_ascii_lowercase()),
                        Some(Owner::Independent(_))
                    ) && destinations
                        .get(base)
                        .is_some_and(|tips| tips.contains(tip)),
                )
            });
            // Only finished exchanges can supply fresh moves to the
            // remaining inactive children. Earlier checkouts used their
            // own candidate positions, never this final index.
            for log in exchange.finish(current)? {
                let first = &log[0];
                // Recreated and borrowed starting names were deliberately
                // left out of the initial creation graph.
                if !history.origins.contains_key(&first.branch) {
                    destinations
                        .entry(first.branch.clone())
                        .or_default()
                        .insert(first.tip.clone());
                }
                remember(&mut destinations, log);
            }
            // Replay distinguished an earlier visitor from the permanent
            // owner. Resolving these names again as ordinary links could
            // invent a cycle. Their refs and logs are still checked below.
            for name in exchange.local_intermediates() {
                let origin = history.borrowed.remove(name).ok_or_else(invalid)?;
                destinations
                    .entry(name.clone())
                    .or_default()
                    .insert(origin.tip);
            }
        }
        for id in order {
            let tip = &branches[id].tip;
            history.check_source(&pending[&id], tip, |name| {
                require(
                    destinations
                        .get(name)
                        .is_some_and(|tips| tips.contains(tip)),
                )
            })?;
            remember(&mut destinations, &branches[id].steps);
        }
        Ok(destinations)
    }
}
