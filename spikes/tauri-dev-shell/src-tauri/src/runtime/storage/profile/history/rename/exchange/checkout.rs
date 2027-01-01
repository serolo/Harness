//! Select a search goal from the remaining HEAD records. Lookahead
//! never consumes records or replaces the ordinary replay checks.
use super::*;

fn destination(line: &str) -> Option<(&str, &str)> {
    let (header, note) = line.split_once('\t')?;
    Some((header.split_whitespace().nth(1)?, note))
}

fn switched_to(note: &str) -> Option<&str> {
    let (_, target) = note
        .strip_prefix("checkout: moving from ")?
        .split_once(" to ")?;
    Some(target)
}

impl Exchange {
    pub(super) fn checkout_goal<'a>(
        &self,
        current: &str,
        target: &'a str,
        tip: &str,
        records: Records<'_>,
    ) -> Goal<'a> {
        if self.can_finish_before_checkout(current, target, tip, records.clone()) {
            Goal::Finish
        } else if self.can_prove_parents(current, target, tip, records) {
            Goal::Parents
        } else {
            Goal::Resolve(target)
        }
    }

    fn final_mover(&self, target: &str, tip: &str) -> bool {
        self.names.get(target).is_some_and(|owners| {
            owners.iter().any(|&id| {
                self.logs[id]
                    .back()
                    .is_some_and(|last| last.next == target && last.hash == tip)
            })
        })
    }

    // When each pending origin matches a local permanent tip, the group
    // needs no further external evidence. A suffix of switches to finished
    // movers can follow one complete order. A last switch may also land
    // on a permanent intermediate, whose own log is checked separately.
    fn can_finish_before_checkout(
        &self,
        current: &str,
        target: &str,
        tip: &str,
        mut records: Records<'_>,
    ) -> bool {
        if self.names.contains_key(current)
            || self.intermediates.is_empty()
            || !self.intermediates.values().all(|branch| branch.local)
            || !self.pending.iter().all(|id| {
                self.intermediates
                    .get(&self.origins[id])
                    .is_some_and(|branch| branch.tip == self.logs[*id][0].tip)
            })
        {
            return false;
        }
        if self.intermediates.contains_key(target) {
            return records.next().is_none();
        }

        // Only scan on entry from outside the exchange. Each matching
        // switch stays inside it, so later checkouts skip this lookahead.
        // Replay still validates every record, owner and tip in order.
        self.final_mover(target, tip)
            && records.all(|line| {
                let Some((to, note)) = destination(line) else {
                    return false;
                };
                let Some(name) = switched_to(note) else {
                    return false;
                };
                self.final_mover(name, to)
            })
    }

    // The parent search leaves these children at their original names.
    // Their deferred paths use only private intermediate names, so a
    // checkout can request any such name after the source commit.
    // Replay still has to reach each requested name in order.
    fn deferred_children(&self) -> BTreeMap<(&str, &str), Vec<&str>> {
        let deferred = self.deferred_offsets(Goal::Parents);
        let mut children = BTreeMap::new();
        for (&id, base) in &self.origins {
            let log = &self.logs[id];
            if deferred[id] == 0
                && !self.creation_slots.contains_key(&id)
                && self.intermediates.contains_key(base)
            {
                children
                    .entry((base.as_str(), log[0].tip.as_str()))
                    .or_insert_with(Vec::new)
                    .extend(log.iter().map(|step| step.branch.as_str()));
            }
        }
        children
    }

    // A cycle can stay at its original tip while another advances.
    // Try proving all permanent parents before the first such visit
    // only when every move is silent and the parent links are closed.
    // Keep the full search if any visit needs a temporary owner.
    fn can_prove_parents(
        &self,
        current: &str,
        target: &str,
        tip: &str,
        records: Records<'_>,
    ) -> bool {
        if self.names.contains_key(current)
            || self.intermediates.is_empty()
            || self.states.len() != 1
            || !self.states.iter().flatten().all(|offset| *offset == 0)
            || !self.intermediates.values().all(|branch| {
                branch.local
                    && self
                        .intermediates
                        .get(&branch.base)
                        .is_some_and(|base| base.tip == branch.tip)
            })
            || !self.logs.iter().flatten().all(|step| step.rename)
            || !self
                .pending
                .iter()
                .all(|id| self.intermediates.contains_key(&self.origins[id]))
        {
            return false;
        }
        // A later visit may return to a permanent name after a commit.
        // Track the claimed tips only to select the search. Replay still
        // validates every checkout and commit against the ordinary log.
        let mut attached = target;
        let mut advanced = BTreeMap::new();
        let mut pending = self.deferred_children();
        let mut children = BTreeSet::new();
        // The parent search proves every permanent owner's initial tip
        // together. A child can inherit one while a sibling advances.
        for (parent, branch) in &self.intermediates {
            let tip = branch.tip.as_str();
            if let Some(names) = pending.remove(&(parent.as_str(), tip)) {
                children.extend(names.into_iter().map(|name| (name, tip)));
            }
        }
        // The first checkout may itself visit a child inherited before
        // either parent advanced. Later commits cannot supply that visit.
        let initial = match self.intermediates.get(target) {
            Some(branch) => branch.tip == tip,
            None => children.contains(&(target, tip)),
        };
        if !initial {
            return false;
        }
        for line in records {
            let Some((to, note)) = destination(line) else {
                return false;
            };
            if note.starts_with("commit: ") {
                if !self.intermediates.contains_key(attached) {
                    continue;
                }
                advanced.insert(attached, to);
                // A child can keep this commit through a later advance.
                // Only remember names supplied by this exact parent and tip.
                if let Some(names) = pending.remove(&(attached, to)) {
                    children.extend(names.into_iter().map(|name| (name, to)));
                }
                continue;
            }
            let Some(name) = switched_to(note) else {
                return false;
            };
            attached = name;
            if let Some(branch) = self.intermediates.get(name) {
                if advanced.get(name).copied().unwrap_or(&branch.tip) != to {
                    return false;
                }
            } else if self.names.contains_key(name)
                && !self.final_mover(name, to)
                && !children.contains(&(name, to))
            {
                return false;
            }
        }
        // An unrelated commit cannot justify selecting this search.
        !advanced.is_empty()
    }
}
