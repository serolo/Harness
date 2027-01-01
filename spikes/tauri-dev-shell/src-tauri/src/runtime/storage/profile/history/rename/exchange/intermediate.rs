//! An ordinary branch can preserve a tip after its supplier moves. If
//! its own name was borrowed, it can do so only after the final visit.
use super::*;

pub(in super::super) enum Dependent {
    Mover(usize),
    Intermediate(String),
}

pub(super) struct Intermediate {
    pub(super) slot: usize,
    pub(super) base: String,
    pub(super) tip: String,
    departures: Vec<(usize, usize)>,
    pub(super) local: bool,
    indirect: bool,
    authorized: bool,
    children: Vec<String>,
}

impl Exchange {
    pub(in super::super) fn intermediates(&mut self, history: &History) {
        // Grouping has already joined the suppliers and visitors. Give
        // each permanent owner a slot even without a moving descendant.
        for name in &self.ordinary {
            let Some(origin) = history.borrowed.get(name) else {
                continue;
            };
            let owners = &self.names[name];
            let departures = owners
                .iter()
                .filter_map(|&owner| {
                    let last = self.logs[owner]
                        .iter()
                        .rposition(|step| step.branch == *name)?;
                    Some((owner, last))
                })
                .collect();
            let base = history.root_source(&origin.base, &origin.tip).to_owned();
            let slot = self.width();
            self.intermediates.insert(
                name.clone(),
                Intermediate {
                    slot,
                    // An ordinary helper may hide a link to another shared
                    // name. Its creation still needs this exchange's proof.
                    local: self.names.contains_key(&base)
                        && (base == origin.base || history.borrowed.contains_key(&base)),
                    indirect: base != origin.base,
                    base,
                    tip: origin.tip.clone(),
                    departures,
                    authorized: false,
                    children: Vec::new(),
                },
            );
        }
        let edges: Vec<_> = self
            .intermediates
            .iter()
            .filter_map(|(name, branch)| {
                let parent = self.intermediates.get(&branch.base)?;
                (parent.tip == branch.tip).then(|| (branch.base.clone(), name.clone()))
            })
            .collect();
        for (parent, name) in edges {
            if let Some(branch) = self.intermediates.get_mut(&parent) {
                branch.children.push(name);
            }
        }
        if !self.intermediates.is_empty() {
            self.states = BTreeSet::from([vec![0; self.width()]]);
        }
    }

    pub(in super::super) fn intermediate_names(&self) -> impl Iterator<Item = &String> {
        self.intermediates.keys()
    }

    // A successful finish requires every local intermediate in the same
    // completed position. External origins still need ordinary validation.
    pub(in super::super) fn local_intermediates(&self) -> impl Iterator<Item = &String> {
        self.intermediates
            .iter()
            .filter_map(|(name, branch)| branch.local.then_some(name))
    }

    pub(super) fn width(&self) -> usize {
        self.logs.len() + self.creation_slots.len() + self.intermediates.len()
    }

    pub(super) fn authorize_intermediates(&mut self, history: &History) {
        for branch in self.intermediates.values_mut() {
            if branch.local && !branch.indirect {
                // Only an observed ordinary checkout can supply a later
                // commit. Earlier visits remain local to each position.
                branch.authorized = history
                    .tips
                    .get(&branch.base)
                    .is_some_and(|current| current.oid == branch.tip);
            } else {
                branch.authorized = history
                    .check_source(&branch.base, &branch.tip, |_| Err(invalid()))
                    .is_ok();
            }
        }
    }

    // Once witnessed, the permanent owner can retain this tip after
    // its source moves on. Keep this fact in the same candidate only.
    pub(super) fn preserve(&self, pos: &mut Position) {
        // A retained tip can supply another borrowed parent immediately.
        // Seed only real evidence and follow each available edge once.
        let mut work: Vec<_> = self
            .intermediates
            .values()
            .filter(|branch| {
                pos[branch.slot] != 0
                    || branch.authorized
                    || self.available(pos, &branch.base, &branch.tip)
                    // An ordinary helper can retain an earlier visit until
                    // the permanent name is free. A direct source cannot.
                    || (branch.indirect && self.visited(pos, &branch.base, &branch.tip))
            })
            .collect();
        let mut visited = BTreeSet::new();
        while let Some(branch) = work.pop() {
            if !visited.insert(branch.slot)
                || !branch
                    .departures
                    .iter()
                    .all(|&(owner, last)| pos[owner] > last)
            {
                continue;
            }
            pos[branch.slot] = 1;
            work.extend(
                branch
                    .children
                    .iter()
                    .map(|child| &self.intermediates[child]),
            );
        }
    }

    // Only the immediate child needs the outgoing tip. A grandchild may
    // still start from a different branch that retained the same commit.
    pub(in super::super) fn before_advance(
        &mut self,
        name: &str,
        child: Dependent,
    ) -> io::Result<()> {
        // The ordinary checkout has already verified the exact tip.
        // Its immediate child may itself be a permanent intermediary.
        let slot = match child {
            Dependent::Mover(id) => {
                let Some(&slot) = self.creation_slots.get(&id) else {
                    return Ok(());
                };
                self.pending.remove(&id);
                self.local_sources.remove(&id);
                slot
            }
            Dependent::Intermediate(branch) => {
                let child = self.intermediates.get_mut(&branch).ok_or_else(invalid)?;
                child.authorized = true;
                child.slot
            }
        };
        // An earlier checkout can already have proved this child in
        // every candidate before the source advances.
        if !self.states.is_empty() && self.states.iter().all(|pos| pos[slot] != 0) {
            return Ok(());
        }
        self.expand(name, Goal::Advance)?;
        self.states.retain(|pos| pos[slot] != 0);
        require(!self.states.is_empty())
    }
}
