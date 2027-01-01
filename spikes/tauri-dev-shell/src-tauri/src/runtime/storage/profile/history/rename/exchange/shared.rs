//! A shared temporary name can be needed by either participant first.
//! Retain each feasible ordering until HEAD or the final logs settle it.
use super::*;

// Bound stored branch offsets, including larger rotations. Exhausting
// the budget rejects the entire observation.
const MAX_OFFSETS: usize = 1 << 20;

impl Exchange {
    pub(super) fn deleted_tip(&self, name: &str, tip: &str) -> bool {
        self.deleted.get(name).is_some_and(|digest| {
            let actual: [u8; 32] = Sha256::digest(format!("{tip}\n")).into();
            *digest == actual
        })
    }

    pub(super) fn awaiting_creation(&self, pos: &Position, id: usize) -> bool {
        self.creation_slots
            .get(&id)
            .is_some_and(|&slot| pos[slot] == 0)
    }

    // Deletion is silent. The first borrower ends the original owner's
    // lifetime even if the replacement itself is still pending.
    pub(super) fn before_reuse(&self, pos: &Position, name: &str) -> bool {
        self.names[name].iter().all(|&id| {
            let log = &self.logs[id];
            if log[0].branch == name {
                return self.awaiting_creation(pos, id);
            }
            !log.iter().take(pos[id]).any(|s| s.rename && s.next == name)
        })
    }

    fn witnessed(&self, pos: &Position, id: usize, name: &str, tip: &str) -> bool {
        let log = &self.logs[id];
        // Creation already proved its source in this position, even
        // before the new owner's first commit or move.
        let created = pos[id] > 0
            || self
                .creation_slots
                .get(&id)
                .is_some_and(|&slot| pos[slot] != 0);
        (created && log[0].branch == name && log[0].tip == tip)
            || log
                .iter()
                .take(pos[id])
                .any(|s| s.rename && s.next == name && s.hash == tip)
    }

    fn retained(&self, pos: &Position, name: &str, tip: &str) -> bool {
        self.intermediates
            .get(name)
            .is_some_and(|branch| pos[branch.slot] != 0 && branch.tip == tip)
    }

    // A previously attached tip alone cannot prove that a branch was
    // created while its name was vacant. For a direct source in this
    // exchange, both conditions must hold in the same position.
    fn ready(&self, pos: &Position, id: usize) -> bool {
        if self
            .origins
            .get(&id)
            .is_some_and(|name| self.retained(pos, name, &self.logs[id][0].tip))
        {
            return true;
        }
        if !self.local_sources.contains(&id) {
            return self.proven(pos, id);
        }
        if !self.awaiting_creation(pos, id) {
            return true;
        }
        let base = &self.origins[&id];
        let tip = &self.logs[id][0].tip;
        self.available(pos, base, tip)
    }

    pub(super) fn available(&self, pos: &Position, base: &str, tip: &str) -> bool {
        (self.deleted_tip(base, tip) && self.before_reuse(pos, base))
            || self.owner(pos, base, tip).is_some_and(|owner| {
                self.creation_slots.contains_key(&owner) || self.proven(pos, owner)
            })
    }

    // A new owner and a borrower may supply the same tip. Require
    // evidence from this position instead of retracing a creation cycle.
    fn proven(&self, pos: &Position, id: usize) -> bool {
        let Some(root) =
            self.origin_root_if(id, |_, parent| !self.creation_slots.contains_key(&parent))
        else {
            return false;
        };
        if !self.pending.contains(&root) {
            return true;
        }
        let base = &self.origins[&root];
        let tip = &self.logs[root][0].tip;
        self.visited(pos, base, tip)
    }

    pub(super) fn visited(&self, pos: &Position, base: &str, tip: &str) -> bool {
        self.names.get(base).is_some_and(|owners| {
            owners
                .iter()
                .any(|&owner| self.witnessed(pos, owner, base, tip))
        })
    }

    // Each offset is the first move that may wait, or the log length.
    // A final move from a private name frees no other participant. If
    // its destination supplies no creation, it can wait for a request
    // for that name or final validation. Creation remains a separate
    // step even when the first rename can wait.
    pub(super) fn deferred_offsets(&self, goal: Goal<'_>) -> Vec<usize> {
        let mut required: BTreeSet<_> = self.origins.values().map(String::as_str).collect();
        required.extend(
            self.intermediates
                .values()
                .map(|branch| branch.base.as_str()),
        );
        if let Goal::Resolve(target) = goal {
            required.insert(target);
        }
        let mut offsets: Vec<_> = self.logs.iter().map(VecDeque::len).collect();
        let mut work: Vec<_> = self
            .logs
            .iter()
            .enumerate()
            .filter_map(|(id, log)| (self.names[&log.back()?.branch].len() == 1).then_some(id))
            .collect();
        while let Some(id) = work.pop() {
            let log = &self.logs[id];
            let last = &log[log.len() - 1];
            if offsets[id] != log.len()
                || !last.rename
                || self.ordinary.contains(&last.branch)
                || required.contains(last.next.as_str())
            {
                continue;
            }
            offsets[id] -= 1;
            // An attached rename may need this destination vacated
            // immediately, even if its own silent move could wait.
            if matches!(goal, Goal::Advance) {
                continue;
            }
            // In an open chain, if left -> a can wait and nobody
            // else needs the vacancy, a -> old can wait too. Stop
            // at a shared name or any earlier visit by this log.
            let owners = &self.names[&last.next];
            if owners.len() == 2 && !log.iter().any(|step| step.branch == last.next) {
                for &other in owners {
                    if other != id
                        && self.logs[other]
                            .back()
                            .is_some_and(|step| step.branch == last.next)
                    {
                        work.push(other);
                    }
                }
            }
        }
        if matches!(goal, Goal::Parents) {
            // A child may inherit a later commit. Leave it at its
            // original name if every intervening name is private and
            // cannot supply a creation or require a shared vacancy.
            for (&id, base) in &self.origins {
                let log = &self.logs[id];
                if log.len() > 1
                    && offsets[id] < log.len()
                    && self.intermediates.contains_key(base)
                    // Temporary borrowers require a creation slot. A
                    // final owner also needs the name unless it can wait.
                    && !self.creation_slots.contains_key(&id)
                    && self.names[&log[0].branch].iter().all(|&other| {
                        other == id || offsets[other] < self.logs[other].len()
                    })
                    && log.iter().skip(1).all(|step| {
                        self.names[&step.branch].len() == 1
                            && !self.ordinary.contains(&step.branch)
                            && !self.deleted.contains_key(&step.branch)
                            && !required.contains(step.branch.as_str())
                    })
                {
                    offsets[id] = 0;
                }
            }
        }
        offsets
    }

    // A later position cannot be discarded just because an earlier
    // position has smaller offsets. The intervening vacancy can matter.
    pub(super) fn expand(&mut self, current: &str, goal: Goal<'_>) -> io::Result<()> {
        let limit = MAX_OFFSETS / self.width();
        let finishing = matches!(goal, Goal::Finish);
        let parents = matches!(goal, Goal::Parents);
        let deferred = self.deferred_offsets(goal);
        // Recording every available permanent owner cannot close a vacancy.
        // Its last borrower has already left. Normalize before deduplication
        // so simultaneous creation cycles do not multiply partial proofs.
        let mut work = Vec::new();
        for mut pos in std::mem::take(&mut self.states) {
            self.preserve(&mut pos);
            if self.states.insert(pos.clone()) {
                work.push(pos);
            }
        }
        require(self.states.len() <= limit)?;
        while let Some(pos) = work.pop() {
            // A final arrival at an unused destination can only block
            // other moves. Check these endpoints after all other records
            // and creations are accounted for.
            let endpoints = (finishing || parents)
                && self
                    .intermediates
                    .values()
                    .all(|branch| !branch.local || pos[branch.slot] != 0)
                && self.logs.iter().enumerate().all(|(id, log)| {
                    pos[id] == log.len()
                        || (pos[id] == deferred[id] && !self.awaiting_creation(&pos, id))
                });
            // From the initial position no deferred arrival has run.
            // Once every other step and creation is proved, all orders
            // agree on every offset. Keep deferred moves for later,
            // since a new commit may supply their required tip.
            if parents && endpoints {
                self.states = BTreeSet::from([pos]);
                return Ok(());
            }
            if endpoints
                && self
                    .logs
                    .iter()
                    .enumerate()
                    .all(|(id, log)| pos[id] == log.len())
            {
                // A final checkout only needs the completed position.
                // Every log and every local creation agree at this point.
                self.states = BTreeSet::from([pos]);
                return Ok(());
            }
            let mut preferred = None;
            for (id, log) in self.logs.iter().enumerate() {
                let Some(step) = log.get(pos[id]) else {
                    continue;
                };
                // A silent creation needs a vacancy. An attached original
                // must switch away before its name can be reused.
                let slot = if self.awaiting_creation(&pos, id) {
                    if self.blocker(&pos, &step.branch).is_some() {
                        continue;
                    }
                    self.creation_slots[&id]
                } else {
                    if !step.rename
                        || (!endpoints && pos[id] == deferred[id])
                        || step.next == current
                        || self.blocker(&pos, &step.next).is_some()
                    {
                        continue;
                    }
                    id
                };
                if step.branch == current || !self.ready(&pos, id) {
                    continue;
                }
                let mut next = pos.clone();
                next[slot] += 1;
                // Different move orders often reach an already normalized
                // position. Avoid walking the creation graph again.
                if !self.intermediates.is_empty() && self.states.contains(&next) {
                    continue;
                }
                self.preserve(&mut next);
                if self.states.insert(next.clone()) {
                    require(self.states.len() <= limit)?;
                    // Try to keep a matching visitor in place until its
                    // child can be created. Only change stack order. A
                    // different visitor may still supply the same tip.
                    if (finishing || parents) && (slot != id || !self.needed_source(&next, step)) {
                        preferred = Some(work.len());
                    }
                    work.push(next);
                }
            }
            if let Some(index) = preferred {
                let last = work.len() - 1;
                work.swap(index, last);
            }
        }
        require(!finishing)
    }

    fn needed_source(&self, pos: &Position, step: &moves::Step) -> bool {
        self.intermediates.values().any(|branch| {
            pos[branch.slot] == 0 && branch.base == step.branch && branch.tip == step.tip
        })
    }

    pub(super) fn resolve_shared(
        &mut self,
        target: &str,
        tip: &str,
        current: &str,
        checkout: Option<(Records<'_>, &History)>,
    ) -> io::Result<bool> {
        // Once all visitors have left, a permanent checkout depends
        // only on its own log. A source request still needs the exact tip.
        let retained = self.intermediates.get(target).is_some_and(|branch| {
            (checkout.is_some() || branch.tip == tip)
                && self.states.iter().all(|pos| pos[branch.slot] != 0)
        });
        if !retained {
            let goal = match &checkout {
                Some((records, _)) => self.checkout_goal(current, target, tip, records.clone()),
                None => Goal::Resolve(target),
            };
            let child = matches!(goal, Goal::Parents) && !self.intermediates.contains_key(target);
            self.expand(current, goal)?;
            if child {
                // The parent proof leaves children at their original names.
                // Replay the moves into the requested name before checkout.
                self.expand(current, Goal::Resolve(target))?;
            }
        }
        let owners = self.names.get(target).ok_or_else(invalid)?;
        // A sealed owner can only switch away. Its missing log cannot
        // witness a commit or attached rename.
        let switch_only = checkout
            .as_ref()
            .is_some_and(|(records, _)| replay::aligned(std::iter::empty(), records.clone()));
        // A deleted owner must switch away. In particular, the final
        // checkout of a recreated name must open the new branch's log,
        // even when all three owners started at the same tip.
        let sealed = self.deleted_tip(target, tip)
            && switch_only
            && checkout
                .as_ref()
                .is_some_and(|(records, _)| records.clone().next().is_some());
        // Equal tips can mask a later ordinary creation. Keep a borrower
        // while its attached run fits. An ordinary checkout requires every
        // remaining visit to have ended, including returns by the same log.
        let mut departed = BTreeSet::new();
        let mut departures = Vec::new();
        if checkout.is_some() && self.ordinary.contains(target) {
            for &id in owners {
                let last = self.logs[id]
                    .iter()
                    .rposition(|step| step.branch == target)
                    .ok_or_else(invalid)?;
                departures.push((id, last));
            }
        }
        for pos in std::mem::take(&mut self.states) {
            if !departures.is_empty() && departures.iter().all(|&(id, last)| pos[id] > last) {
                // A permanent checkout must already have a feasible
                // creation, even if an earlier borrower held the same tip.
                if self
                    .intermediates
                    .get(target)
                    .is_none_or(|branch| !branch.local || pos[branch.slot] != 0)
                {
                    departed.insert(pos);
                }
                continue;
            }
            if (checkout.is_none() && self.retained(&pos, target, tip))
                || (sealed && self.before_reuse(&pos, target))
                || owners.iter().any(|&id| {
                    if self.awaiting_creation(&pos, id) || !self.ready(&pos, id) {
                        return false;
                    }
                    if let Some((records, _)) = &checkout {
                        self.at(&pos, id) == Some((target, tip))
                            && replay::aligned(self.logs[id].iter().skip(pos[id]), records.clone())
                    } else {
                        self.at(&pos, id) == Some((target, tip))
                            || self.witnessed(&pos, id, target, tip)
                    }
                })
            {
                self.states.insert(pos);
            }
        }
        if !self.states.is_empty() {
            if switch_only && !departed.is_empty() {
                let (_, history) = checkout.ok_or_else(invalid)?;
                self.keep_ordinary_checkout(history, target, tip, departed)?;
            }
            return Ok(true);
        }
        require(!departed.is_empty())?;
        self.states = departed;
        Ok(false)
    }

    // A later checkout may require the former borrower at its new name.
    // Keep those positions only if the permanent owner could already have
    // been created at this tip before the switch.
    fn keep_ordinary_checkout(
        &mut self,
        history: &History,
        target: &str,
        tip: &str,
        mut departed: BTreeSet<Position>,
    ) -> io::Result<()> {
        let origin = history.borrowed.get(target).ok_or_else(invalid)?;
        if origin.tip != tip {
            return Ok(());
        }
        departed.retain(|pos| {
            history
                .check_source(&origin.base, tip, |base| {
                    require(self.retained(pos, base, tip) || self.visited(pos, base, tip))
                })
                .is_ok()
        });
        if !departed.is_empty() {
            self.ambiguous_checkout = Some((target.to_owned(), tip.to_owned()));
            self.states.append(&mut departed);
        }
        Ok(())
    }
}
