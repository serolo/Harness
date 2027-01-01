//! HEAD omits inactive moves. Delay them until a checkout needs a
//! particular name or an attached rename needs a vacancy.
use super::*;
use std::collections::VecDeque;

mod checkout;
mod intermediate;
pub(super) use intermediate::Dependent;
mod shared;

type Position = Vec<usize>;
type Records<'a> = std::str::SplitTerminator<'a, char>;

enum Goal<'a> {
    Resolve(&'a str),
    Parents,
    Advance,
    Finish,
}

pub(super) enum Required<'a> {
    Source(&'a str),
    Checkout(&'a str, Records<'a>),
    Vacancy,
}

pub(super) struct Exchange {
    logs: Vec<VecDeque<moves::Step>>,
    states: BTreeSet<Position>,
    // A fresh owner cannot move, supply a tip or be checked out until
    // its creation is explained by evidence available at this point.
    origins: BTreeMap<usize, String>,
    pending: BTreeSet<usize>,
    shared_temporary: bool,
    deleted: Deletions,
    // At a reused name, creation and the first logged step may be
    // separated by other branches' moves or checkouts.
    creation_slots: BTreeMap<usize, usize>,
    local_sources: BTreeSet<usize>,
    ordinary: BTreeSet<String>,
    intermediates: BTreeMap<String, intermediate::Intermediate>,
    // When a checkout immediately switches away, either owner may
    // explain it. Both candidates must leave from this exact name and tip.
    ambiguous_checkout: Option<(String, String)>,
    pub(super) names: BTreeMap<String, Vec<usize>>,
}

impl Exchange {
    pub(super) fn new(
        logs: Vec<VecDeque<moves::Step>>,
        origins: BTreeMap<usize, String>,
        removed: &Deletions,
        created: &BTreeSet<String>,
        borrowed_movers: &BTreeSet<String>,
        direct: &BTreeSet<String>,
    ) -> Self {
        let mut names = BTreeMap::<String, Vec<usize>>::new();
        for (id, log) in logs.iter().enumerate() {
            names.entry(log[0].branch.clone()).or_default().push(id);
            for step in log.iter().filter(|step| step.rename) {
                // A connecting branch may visit the same name more than once.
                let owners = names.entry(step.next.clone()).or_default();
                if owners.last() != Some(&id) {
                    owners.push(id);
                }
            }
        }
        // A shared intermediate visit needs all feasible orders, even
        // when one owner starts or finishes at that name.
        let deleted: Deletions = names
            .keys()
            .filter_map(|name| removed.get(name).map(|digest| (name.clone(), *digest)))
            .collect();
        let ordinary: BTreeSet<_> = names
            .keys()
            .filter(|name| created.contains(*name))
            .cloned()
            .collect();
        // A borrower may arrive before the fresh branch even exists.
        // A final arrival alone cannot precede creation, so ordinary
        // chain and swap endpoints need no extra replay positions.
        let creation_slots: BTreeMap<_, _> = origins
            .keys()
            .copied()
            .filter(|&id| {
                let name = &logs[id][0].branch;
                deleted.contains_key(name) || borrowed_movers.contains(name)
            })
            .enumerate()
            .map(|(slot, id)| (id, logs.len() + slot))
            .collect();
        // A permanent owner can supply its own later commits via HEAD.
        // Keep a temporary visitor's exact tips local to replay even if
        // that name is subsequently reused at an unrelated commit.
        let visits: BTreeSet<_> = logs
            .iter()
            .flatten()
            .filter(|step| ordinary.contains(&step.next))
            .map(|step| (&step.next, &step.hash))
            .collect();
        let local_sources = creation_slots
            .keys()
            .copied()
            .filter(|&id| {
                let base = &origins[&id];
                let first = &logs[id][0];
                direct.contains(&first.branch)
                    && names.contains_key(base)
                    && (!ordinary.contains(base) || visits.contains(&(base, &first.tip)))
            })
            .collect();
        let shared_temporary = !ordinary.is_empty()
            || !deleted.is_empty()
            || logs
                .iter()
                .any(|log| moves::temporary_moves(log).any(|step| names[&step.next].len() > 1));
        Self {
            shared_temporary,
            deleted,
            ordinary,
            intermediates: BTreeMap::new(),
            ambiguous_checkout: None,
            states: BTreeSet::from([vec![0; logs.len() + creation_slots.len()]]),
            creation_slots,
            local_sources,
            pending: origins.keys().copied().collect(),
            origins,
            logs,
            names,
        }
    }

    pub(super) fn authorize(
        &mut self,
        history: &History,
        mut independent: impl FnMut(&str, &str) -> io::Result<()>,
    ) {
        self.authorize_intermediates(history);
        self.pending.retain(|id| {
            let tip = &self.logs[*id][0].tip;
            history
                .check_source(&self.origins[id], tip, |base| independent(base, tip))
                .is_err()
        });
    }

    // A checkout can still refer to the original occupant. Only follow
    // vacancies if this record actually needs a move into the name.
    fn required_owners(
        &self,
        history: &History,
        name: &str,
        required: Required<'_>,
    ) -> io::Result<BTreeSet<usize>> {
        let owners = self.names.get(name).ok_or_else(invalid)?;
        let mut needed = BTreeSet::new();
        // Equal tips can mask a change of owner. Only defer the incoming
        // branch when the current owner can account for the attached run.
        if let Required::Checkout(tip, ref records) = required {
            if let Some(&id) = owners.iter().find(|&&id| {
                self.states.iter().any(|pos| {
                    self.at(pos, id) == Some((name, tip))
                        && replay::aligned(self.logs[id].iter().skip(pos[id]), records.clone())
                })
            }) {
                return Ok(BTreeSet::from([id]));
            }
        }
        if let Required::Source(tip) = required {
            if history.check_source(name, tip, |_| Err(invalid())).is_ok() {
                return Ok(needed);
            }
        }
        if let Required::Checkout(tip, _) | Required::Source(tip) = required {
            if let Some(&id) = owners.iter().find(|&&id| {
                // Several owners can arrive at a temporary name with the
                // same tip. Match the attached run before requiring a source.
                let log = &self.logs[id];
                log.iter().enumerate().any(|(index, step)| {
                    step.rename
                        && step.next == name
                        && step.hash == tip
                        && match &required {
                            Required::Checkout(_, records) => {
                                replay::aligned(log.iter().skip(index + 1), records.clone())
                            }
                            _ => true,
                        }
                })
            }) {
                needed.insert(id);
            }
        }
        let mut target = name;
        while let Some(&id) = self.names[target]
            .iter()
            .find(|&&id| self.logs[id][0].branch == target)
        {
            if !needed.insert(id) {
                break;
            }
            let step = self.logs[id]
                .iter()
                .find(|step| step.rename)
                .ok_or_else(invalid)?;
            target = &step.next;
        }
        Ok(needed)
    }

    // Retry independent round trips only for owners needed by this HEAD record.
    pub(super) fn authorize_required(
        &mut self,
        history: &History,
        name: &str,
        required: Required<'_>,
        mut independent: impl FnMut(&str, &str) -> io::Result<bool>,
    ) -> io::Result<()> {
        if self.pending.is_empty() {
            return Ok(());
        }
        let mut needed = self.required_owners(history, name, required)?;
        // A source in another swap may require a vacancy as well as the
        // incoming owner. Keep both moves local to the replay candidate.
        let mut visited = BTreeSet::new();
        while let Some(id) = needed.pop_first() {
            // A borrower may supply the same tip before creation. Let
            // required_owners consider both paths instead of following a
            // false cycle through the future owner.
            let root = self
                .origin_root_if(id, |child, parent| {
                    !self.creation_slots.contains_key(&parent) || self.source_step(child).is_none()
                })
                .ok_or_else(invalid)?;
            if !self.pending.contains(&root) {
                continue;
            }
            let start = &self.logs[root][0].tip;
            let base = history.root_source(&self.origins[&root], start);
            if independent(base, start)? {
                self.pending.remove(&root);
            } else if visited.insert(root) && self.source_step(root).is_some() {
                needed.extend(self.required_owners(history, base, Required::Source(start))?);
            }
        }
        Ok(())
    }

    // Follow creation records back through original names and tips. A
    // reused endpoint cannot stand in for the branch that started there.
    // Each hop crosses a pending creation, so exceeding that count proves
    // a cycle without recursion or relying on the order of the logs.
    fn origin_root(&self, id: usize) -> Option<usize> {
        self.origin_root_if(id, |_, _| true)
    }

    fn origin_root_if(
        &self,
        mut id: usize,
        follow: impl Fn(usize, usize) -> bool,
    ) -> Option<usize> {
        for _ in 0..=self.pending.len() {
            if !self.pending.contains(&id) {
                return Some(id);
            }
            let base = &self.origins[&id];
            let tip = &self.logs[id][0].tip;
            let Some(&parent) = self.names.get(base).and_then(|owners| {
                owners.iter().find(|&&owner| {
                    let first = &self.logs[owner][0];
                    self.origins.contains_key(&owner) && first.branch == *base && first.tip == *tip
                })
            }) else {
                return Some(id);
            };
            if !follow(id, parent) {
                return Some(id);
            }
            id = parent;
        }
        None
    }

    // Shared replay also tracks attached commits. Their tips can break
    // an apparent creation cycle, but only HEAD can consume those steps.
    // The independent replay path can advance only silent renames.
    fn source_step(&self, id: usize) -> Option<(usize, usize)> {
        let base = self.origins.get(&id)?;
        let tip = &self.logs[id][0].tip;
        self.names.get(base)?.iter().copied().find_map(|owner| {
            self.logs[owner]
                .iter()
                .position(|step| {
                    (step.rename || self.shared_temporary)
                        && step.next == *base
                        && step.hash == *tip
                })
                .map(|index| (owner, index))
        })
    }

    fn prove(&self, pos: &mut Position, id: usize, current: &str) -> bool {
        let Some(id) = self.origin_root(id) else {
            return false;
        };
        if !self.pending.contains(&id) {
            return true;
        }
        let Some((owner, index)) = self.source_step(id) else {
            return false;
        };
        // Reaching the name alone is insufficient. The supplying move
        // and all its dependencies must be consumed in this candidate.
        while pos[owner] <= index {
            if !self.advance_one(pos, owner, current) {
                return false;
            }
        }
        true
    }

    // Before creation the new owner neither holds its initial name
    // nor supplies its tip. A different log may borrow that vacancy.
    fn at(&self, pos: &Position, id: usize) -> Option<(&str, &str)> {
        if self.awaiting_creation(pos, id) {
            return None;
        }
        let log = &self.logs[id];
        if let Some(step) = log.get(pos[id]) {
            Some((&step.branch, &step.tip))
        } else {
            let last = &log[log.len() - 1];
            Some((&last.next, &last.hash))
        }
    }

    fn owner(&self, pos: &Position, name: &str, tip: &str) -> Option<usize> {
        self.names
            .get(name)?
            .iter()
            .copied()
            .find(|&id| self.at(pos, id) == Some((name, tip)))
    }

    fn blocker(&self, pos: &Position, name: &str) -> Option<usize> {
        self.names[name]
            .iter()
            .copied()
            .find(|&id| self.at(pos, id).is_some_and(|(branch, _)| branch == name))
    }

    fn vacate(&self, pos: &mut Position, name: &str, current: &str) -> bool {
        name != current
            && self
                .blocker(pos, name)
                .is_none_or(|id| !self.shared_temporary && self.advance_one(pos, id, current))
    }

    // A source move and a blocking move both need a proven origin and
    // a free destination. Resolve both kinds of prerequisite on one stack
    // so a cycle crossing swap boundaries cannot prove itself.
    fn advance_one(&self, pos: &mut Position, first: usize, current: &str) -> bool {
        let mut stack = vec![first];
        let mut waiting = BTreeSet::from([first]);
        while let Some(&id) = stack.last() {
            let Some(step) = self.logs[id].get(pos[id]) else {
                return false;
            };
            if !step.rename || step.branch == current || step.next == current {
                return false;
            }
            let Some(root) = self.origin_root(id) else {
                return false;
            };
            let source = if self.pending.contains(&root) {
                let Some((owner, index)) = self.source_step(root) else {
                    return false;
                };
                (pos[owner] <= index).then_some(owner)
            } else {
                None
            };
            if let Some(next) = source.or_else(|| self.blocker(pos, &step.next)) {
                if !waiting.insert(next) {
                    return false;
                }
                stack.push(next);
            } else {
                pos[id] += 1;
                waiting.remove(&id);
                stack.pop();
            }
        }
        true
    }

    // Never silently move the attached branch or pass a commit.
    fn advance_until(
        &self,
        pos: &mut Position,
        id: usize,
        current: &str,
        reached: impl Fn(&Position) -> bool,
    ) -> bool {
        while !reached(pos) {
            if !self.advance_one(pos, id, current) {
                return false;
            }
        }
        true
    }

    // False transfers checkout to a newly created ordinary branch.
    pub(super) fn checkout(
        &mut self,
        target: &str,
        tip: &str,
        current: &str,
        records: Records<'_>,
        history: &History,
    ) -> io::Result<bool> {
        if self.shared_temporary {
            return self.resolve_shared(target, tip, current, Some((records, history)));
        }
        self.resolve(target, tip, current, Some(records))?;
        Ok(true)
    }

    pub(super) fn source(&mut self, target: &str, tip: &str, current: &str) -> io::Result<()> {
        if self.shared_temporary {
            return require(self.resolve_shared(target, tip, current, None)?);
        }
        self.resolve(target, tip, current, None)
    }

    fn resolve(
        &mut self,
        target: &str,
        tip: &str,
        current: &str,
        checkout: Option<Records<'_>>,
    ) -> io::Result<()> {
        let mut next = BTreeSet::new();
        for &id in self.names.get(target).ok_or_else(invalid)? {
            // Only a creation can use a past name. Require that this
            // candidate has already consumed the matching move.
            let past = checkout
                .is_none()
                .then(|| {
                    self.logs[id]
                        .iter()
                        .position(|step| step.rename && step.next == target && step.hash == tip)
                })
                .flatten();
            // Keep the earliest feasible positions for each owner. A later
            // position with the same owner can be reached by silent moves
            // after checkout, so independent choices need not multiply.
            let mut candidates = Vec::<Position>::new();
            for state in &self.states {
                // Prove a fresh owner in this candidate before accepting
                // either a current source or a name it already vacated.
                let mut pos = state.clone();
                if !self.prove(&mut pos, id, current) {
                    continue;
                }
                if past.is_some_and(|index| index < state[id]) {
                    next.insert(pos);
                    continue;
                }
                // A name and tip can recur after a silent round trip. At
                // checkout the following attached run must also match.
                if !self.advance_until(&mut pos, id, current, |at| {
                    self.at(at, id) == Some((target, tip))
                        && checkout.as_ref().is_none_or(|records| {
                            replay::aligned(self.logs[id].iter().skip(at[id]), records.clone())
                        })
                }) {
                    continue;
                }
                let precedes = |a: &Position, b: &Position| a.iter().zip(b).all(|(x, y)| x <= y);
                if !candidates.iter().any(|other| precedes(other, &pos)) {
                    candidates.retain(|other| !precedes(&pos, other));
                    candidates.push(pos);
                }
            }
            next.extend(candidates);
        }
        self.states = next;
        require(!self.states.is_empty())
    }

    pub(super) fn check(&mut self, name: &str, tip: &str, note: &str) -> io::Result<()> {
        if let Some((branch, hash)) = self.ambiguous_checkout.take() {
            return require(branch == name && hash == tip);
        }
        let sealed = self.deleted_tip(name, tip) && note.starts_with("checkout: ");
        self.states = std::mem::take(&mut self.states)
            .into_iter()
            .filter(|pos| {
                if self.deleted.contains_key(name) && self.before_reuse(pos, name) {
                    sealed
                } else {
                    self.owner(pos, name, tip).is_some()
                }
            })
            .collect();
        require(!self.states.is_empty())
    }

    pub(super) fn consume(
        &mut self,
        name: &str,
        tip: &str,
        line: &str,
        rename: bool,
    ) -> io::Result<()> {
        // A commit can end the only interval when a named source has
        // the required tip and the new owner's name is also free.
        if self.shared_temporary
            && (rename || !self.local_sources.is_empty() || !self.intermediates.is_empty())
        {
            self.expand(name, Goal::Advance)?;
        }
        let mut next = BTreeSet::new();
        for mut pos in std::mem::take(&mut self.states) {
            let Some(id) = self.owner(&pos, name, tip) else {
                continue;
            };
            let Some(step) = self.logs[id].get(pos[id]) else {
                continue;
            };
            if step.rename != rename {
                continue;
            }
            if rename {
                if step.line.split_once('\t').map(|(_, note)| note) != Some(line)
                    || !self.vacate(&mut pos, &step.next, name)
                {
                    continue;
                }
            } else if step.line != line {
                continue;
            }
            pos[id] += 1;
            next.insert(pos);
        }
        self.states = next;
        require(!self.states.is_empty())
    }

    pub(super) fn finish(
        &mut self,
        current: &str,
    ) -> io::Result<impl Iterator<Item = &VecDeque<moves::Step>> + '_> {
        if self.shared_temporary {
            self.expand(current, Goal::Finish)?;
        } else {
            require(self.states.iter().any(|state| {
                let mut pos = state.clone();
                self.pending
                    .iter()
                    .all(|&id| self.prove(&mut pos, id, current))
                    && self.logs.iter().enumerate().all(|(id, log)| {
                        // The final name alone cannot prove the return move.
                        self.advance_until(&mut pos, id, current, |at| at[id] == log.len())
                    })
            }))?;
        }
        // Inactive children can use these moves only after a single
        // candidate accounts for every creation, rename and commit.
        Ok(self.origins.keys().map(|&id| &self.logs[id]))
    }
}
