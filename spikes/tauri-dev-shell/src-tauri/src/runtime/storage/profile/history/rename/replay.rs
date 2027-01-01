//! HEAD orders checkouts, attached renames and commits. Inactive renames
//! appear only in their own branch logs. Consume those when a checkout needs them.
mod sources;
use super::*;
use sources::{remember, Destinations};
use std::collections::VecDeque;

struct Moving {
    name: String,
    tip: String,
    steps: VecDeque<moves::Step>,
    // Silent moves can prove a named source but never an attached HEAD.
    past: BTreeSet<(String, String)>,
}

impl Moving {
    fn new(steps: VecDeque<moves::Step>) -> io::Result<Self> {
        let first = steps.front().ok_or_else(invalid)?;
        Ok(Self {
            name: first.branch.clone(),
            tip: first.tip.clone(),
            steps,
            past: BTreeSet::new(),
        })
    }

    fn advance(&mut self) -> io::Result<()> {
        let step = self.steps.pop_front().ok_or_else(invalid)?;
        require(step.rename)?;
        self.past.insert((step.next.clone(), step.hash));
        self.name = step.next;
        Ok(())
    }

    fn source(
        &mut self,
        base: &str,
        tip: &str,
        attached: bool,
        next_checkout: Option<&str>,
    ) -> io::Result<()> {
        if self.past.contains(&(base.to_owned(), tip.to_owned())) {
            return Ok(());
        }
        // Failed source probes must leave the replay position intact.
        require(self.tip == tip)?;
        if self.name != base {
            require(
                !attached
                    && self
                        .steps
                        .iter()
                        .take_while(|s| s.rename && Some(s.branch.as_str()) != next_checkout)
                        .any(|s| s.next == base),
            )?;
            while self.name != base {
                self.advance()?;
            }
        }
        Ok(())
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Owner {
    Exchange(usize),
    Independent(usize),
}

// Include temporary names even if neither snapshot lists them.
fn owners(
    exchanges: &[exchange::Exchange],
    branches: &[Moving],
    names: &mut BTreeSet<String>,
) -> io::Result<BTreeMap<String, Owner>> {
    let mut by_name = BTreeMap::new();
    for (id, exchange) in exchanges.iter().enumerate() {
        for name in exchange.names.keys() {
            names.insert(name.clone());
            require(
                by_name
                    .insert(name.to_ascii_lowercase(), Owner::Exchange(id))
                    .is_none(),
            )?;
        }
    }
    for (id, branch) in branches.iter().enumerate() {
        let aliases = std::iter::once(&branch.name).chain(
            branch
                .steps
                .iter()
                .filter(|step| step.rename)
                .map(|step| &step.next),
        );
        for name in aliases {
            names.insert(name.clone());
            if let Some(owner) = by_name.insert(name.to_ascii_lowercase(), Owner::Independent(id)) {
                require(owner == Owner::Independent(id))?;
            }
        }
    }
    // Walk only the component boundaries of each name. This catches
    // parent/child aliases independently of the order logs were observed.
    for (name, id) in &by_name {
        for (end, _) in name.match_indices('/') {
            if let Some(owner) = by_name.get(&name[..end]) {
                require(owner == id)?;
            }
        }
    }
    Ok(by_name)
}

// Ordinary parents can connect two exchange participants. Keep that
// connection for grouping, then resolve the full chain for source checks.
// Only initial names and tips can be used before replaying moves and commits.
fn exchange_origins(
    history: &mut History,
    mut initial: BTreeMap<String, creation::Origin>,
    borrowed_movers: &BTreeSet<String>,
) -> io::Result<BTreeMap<String, String>> {
    history.origins = creation::roots(history)?;
    let mut links = BTreeMap::new();
    for (old, branch) in &mut initial {
        require(!history.origins.contains_key(old) && !history.borrowed.contains_key(old))?;
        branch.base = history.root_source(&branch.base, &branch.tip).to_owned();
        links.insert(old.clone(), branch.base.clone());
    }
    // A source may be the prior owner or a temporary visitor. Collapsing
    // the name to the new owner's parent here can invent a creation
    // cycle or supply a tip before the name becomes vacant.
    initial.retain(|name, _| !history.recreated.contains(name) && !borrowed_movers.contains(name));
    if !initial.is_empty() {
        history.origins.append(&mut initial);
        history.origins = creation::roots(history)?;
    }
    Ok(links)
}

pub(super) struct Replay {
    pub(super) names: BTreeSet<String>,
    pub(super) current: String,
    pub(super) switched: bool,
    pub(super) committed: bool,
    pub(super) deleted: bool,
    pub(super) allowed: BTreeSet<PathBuf>,
}

pub(super) fn verify(
    git: &Path,
    before: &Snapshot,
    after: &Snapshot,
    Changes { pairs, mut created }: Changes,
    initial: &str,
    protected: &[String],
    objects: &Objects,
) -> io::Result<Replay> {
    // Disjoint names let each exchange keep its own feasible positions. There
    // is no need to enumerate all interleavings of silent moves across exchanges.
    let (linked, independent) = partition(git, before, after, pairs)?;
    // Keep named tips separate from HEAD evidence. Only expose this
    // index to inactive creations after all move histories finish.
    let mut destinations = Destinations::new();
    let mut exchanges = Vec::new();
    // A fresh creation log starting at a sealed name belongs to a
    // replacement. Its first rename identifies the old owner to check.
    let heads = git.join("refs/heads");
    let replacements = pairs
        .iter()
        .filter(|(old, _)| created.contains_key(old) && before.contains_key(&heads.join(old)))
        .map(|(old, new)| (old.as_str(), new.as_str()))
        .collect();
    let mut history = History::new(git, before, after, &replacements)?;
    // Only logs without a rename can supply a later ordinary owner.
    // exchange_origins adds the original names of moving branches.
    let ordinary = history.origins.keys().cloned().collect::<BTreeSet<_>>();
    let mut initial_origins = BTreeMap::new();
    // An ordinary intermediate branch may outlive its own source.
    // Only a direct reference requires that source at creation time.
    let mut direct = BTreeSet::new();
    let mut parents = BTreeMap::new();
    for (name, branch) in &created {
        let tip = &branch.steps.front().ok_or_else(invalid)?.tip;
        if history
            .origins
            .get(&branch.base)
            .is_none_or(|parent| parent.tip != *tip)
        {
            direct.insert(name.clone());
        }
        if ordinary.contains(&branch.base) {
            parents.insert(name.clone(), branch.base.clone());
        }
        initial_origins.insert(
            name.clone(),
            creation::Origin {
                tip: tip.clone(),
                base: branch.base.clone(),
            },
        );
    }
    let components = moves::exchanges(
        git,
        before,
        after,
        &linked,
        protected,
        objects,
        &mut created,
    )?;
    let mut singles = Vec::with_capacity(independent.len());
    for (old, new) in &independent {
        let steps = if let Some(branch) = created.remove(old) {
            branch.steps
        } else {
            moves::parse(git, before, after, old, new, protected, objects)?
        };
        singles.push(steps);
    }
    require(created.is_empty())?;
    // A later creation cannot supply its own borrower. Stop source chains
    // at borrowed names so replay must witness the requested tip there.
    let mut borrowed_movers = BTreeSet::new();
    for name in components.borrowed_names(&singles) {
        if let Some(origin) = history.origins.remove(name) {
            history.borrowed.insert(name.clone(), origin);
        }
        if initial_origins.contains_key(name) {
            borrowed_movers.insert(name.clone());
        }
    }
    let origins = exchange_origins(&mut history, initial_origins, &borrowed_movers)?;
    // Every missing ref except a proven rename source needs a paired
    // deletion. Preserve its sealed tip for checkouts before the first loan.
    let moved = pairs
        .iter()
        .map(|(old, _)| old.as_str())
        .filter(|name| !replacements.contains_key(name))
        .collect();
    let deleted = history.deletions(protected, &moved)?;
    // Index the immediate parent before replay. A later commit ends
    // its supply of that exact tip, even for an unvisited child.
    let mut dependents = BTreeMap::<(String, String), Vec<(usize, exchange::Dependent)>>::new();
    for logs in components.group_creations(
        &history,
        &origins,
        &mut singles,
        protected,
        &deleted,
        &ordinary,
    )? {
        let mut fresh = BTreeMap::new();
        for (id, log) in logs.iter().enumerate() {
            if let Some(base) = origins.get(&log[0].branch) {
                if let Some(parent) = parents.get(&log[0].branch) {
                    dependents
                        .entry((parent.clone(), log[0].tip.clone()))
                        .or_default()
                        .push((exchanges.len(), exchange::Dependent::Mover(id)));
                }
                fresh.insert(id, base.clone());
            } else {
                remember(&mut destinations, log);
            }
        }
        let mut exchange =
            exchange::Exchange::new(logs, fresh, &deleted, &ordinary, &borrowed_movers, &direct);
        exchange.intermediates(&history);
        // Use the actual creation record. A collapsed ancestor may
        // retain the same commit after this immediate parent advances.
        for name in exchange.intermediate_names() {
            let source = &history.borrowed[name];
            if ordinary.contains(&source.base) {
                dependents
                    .entry((source.base.clone(), source.tip.clone()))
                    .or_default()
                    .push((
                        exchanges.len(),
                        exchange::Dependent::Intermediate(name.clone()),
                    ));
            }
        }
        exchanges.push(exchange);
    }
    let mut branches = Vec::with_capacity(singles.len());
    let mut pending = BTreeMap::new();
    for steps in singles {
        let first = steps.front().ok_or_else(invalid)?;
        if let Some(base) = origins.get(&first.branch) {
            pending.insert(
                branches.len(),
                history.root_source(base, &first.tip).to_owned(),
            );
        } else {
            remember(&mut destinations, &steps);
        }
        branches.push(Moving::new(steps)?);
    }
    // Every final path in the graph is handled here, including
    // paths whose original owner was absent from the prior snapshot.
    for (_, new) in pairs {
        history.allowed.insert(heads.join(new));
    }
    let mut names = BTreeSet::new();
    let by_name = owners(&exchanges, &branches, &mut names)?;
    let mut sources = sources::Sources::new(&by_name, pending, destinations)?;
    let mut active = by_name.get(&initial.to_ascii_lowercase()).copied();
    let mut current = initial.to_owned();
    let mut switched = false;
    let mut committed = false;
    let mut changed_head = false;
    let log = git.join("logs/HEAD");
    file(before, &log)?;
    let suffix = if before.get(&log) != after.get(&log) {
        appended(&log, before, after)?
    } else {
        String::new()
    };
    // An exchange may probe a creation source before it needs the new
    // owner. Never move an independent source past its next HEAD checkout.
    // Index the targets once so probes do not rescan the remaining log.
    let mut visits = BTreeMap::<usize, VecDeque<&str>>::new();
    for line in suffix.lines() {
        let Some(target) = line
            .split_once('\t')
            .and_then(|(_, note)| note.strip_prefix("checkout: moving from "))
            .and_then(|names| names.split_once(" to ").map(|(_, target)| target))
        else {
            continue;
        };
        if let Some(&Owner::Independent(id)) = by_name.get(&target.to_ascii_lowercase()) {
            visits.entry(id).or_default().push_back(target);
        }
    }
    let mut records = suffix.split_terminator('\n');
    while let Some(line) = records.next() {
        let (from, rest) = line.split_once(' ').ok_or_else(invalid)?;
        let (to, _) = rest.split_once(' ').ok_or_else(invalid)?;
        let (_, note) = line.split_once('\t').ok_or_else(invalid)?;
        require(oid(from) && oid(to) && !note.contains('\0'))?;
        reflog_line(line, from, to, note)?;
        let mut participant = match active {
            Some(Owner::Exchange(id)) => Some(&mut exchanges[id]),
            _ => None,
        };
        if let Some(s) = participant.as_deref_mut() {
            s.check(&current, from, note)?;
        } else if let Some(Owner::Independent(id)) = active {
            require(current == branches[id].name && from == branches[id].tip)?;
        } else {
            history.visit(&current, from)?;
        }
        history.attach(&current, from);
        let advance = |branches: &mut [Moving], id: usize, name: &str, tip: &str| {
            branches[id].source(
                name,
                tip,
                active == Some(Owner::Independent(id)),
                visits.get(&id).and_then(|q| q.front().copied()),
            )
        };
        if !note.starts_with("commit: ") {
            sources.authorize(&history, &mut branches, advance);
        }
        let mut authorize = |sources: &mut sources::Sources,
                             s: &mut exchange::Exchange,
                             name: &str,
                             required: exchange::Required| {
            s.authorize(&history, |base, tip| {
                advance(&mut branches, sources.independent(base)?, base, tip)
            });
            s.authorize_required(&history, name, required, |base, tip| {
                // Ordinary sources can still advance before a future
                // creation. Only retry independent moves at this point.
                if !by_name.contains_key(&base.to_ascii_lowercase())
                    || sources.source_exchange(base).is_some()
                {
                    return Ok(false);
                }
                sources.checkout(base, &mut branches, tip, active, |_, _| Err(invalid()))?;
                Ok(true)
            })
        };
        if note.starts_with("Branch: renamed ") {
            require(to == ZERO)?;
            let target = note
                .strip_prefix(&format!(
                    "Branch: renamed refs/heads/{current} to refs/heads/"
                ))
                .ok_or_else(invalid)?;
            if let Some(s) = participant {
                authorize(&mut sources, s, target, exchange::Required::Vacancy)?;
                s.consume(&current, from, note, true)?;
            } else {
                let Some(Owner::Independent(id)) = active else {
                    return Err(invalid());
                };
                let moving = &mut branches[id];
                let step = moving.steps.pop_front().ok_or_else(invalid)?;
                require(
                    step.rename
                        && step.next == target
                        && step.line.split_once('\t').map(|(_, message)| message) == Some(note),
                )?;
                moving.name = step.next;
            }
            reflog_line(records.next().ok_or_else(invalid)?, ZERO, from, note)?;
            current = target.to_owned();
            changed_head = true;
        } else if note.starts_with("commit: ") {
            if let Some(s) = participant {
                s.consume(&current, from, line, false)?;
            } else if let Some(Owner::Independent(id)) = active {
                let moving = &mut branches[id];
                let step = moving.steps.pop_front().ok_or_else(invalid)?;
                require(!step.rename && step.line == line)?;
                moving.tip = step.hash;
            } else {
                require(objects.parent(to)? == Some(from))?;
                if let Some(children) = dependents.remove(&(current.clone(), from.to_owned())) {
                    for (id, child) in children {
                        exchanges[id].before_advance(&current, child)?;
                    }
                }
                history.commit(&current, to, line)?;
            }
            committed = true;
        } else {
            let target = note
                .strip_prefix(&format!("checkout: moving from {current} to "))
                .ok_or_else(invalid)?;
            require(
                target.len() <= 128
                    && valid_branch(target)
                    && !protected.iter().any(|b| b.eq_ignore_ascii_case(target)),
            )?;
            let mut destination = by_name.get(&target.to_ascii_lowercase()).copied();
            if let Some(Owner::Exchange(id)) = destination {
                let s = &mut exchanges[id];
                authorize(
                    &mut sources,
                    s,
                    target,
                    exchange::Required::Checkout(to, records.clone()),
                )?;
                if !s.checkout(target, to, &current, records.clone(), &history)? {
                    // All temporary owners have left. The ordinary log must
                    // independently prove its creation, commits and final tip.
                    destination = None;
                }
            }
            // A visit before deletion still refers to the sealed owner.
            // Shared replay already ordered any intervening borrowers.
            if destination.is_none()
                && !history.borrowed.contains_key(target)
                && history.prior_checkout(target, to, records.clone().next())
            {
                history.visit(target, to)?;
            } else if !matches!(destination, Some(Owner::Exchange(_))) {
                let checkout_base = match destination {
                    Some(Owner::Independent(id)) => sources.base(id),
                    _ => None,
                };
                let required = match destination {
                    Some(_) => checkout_base.as_deref(),
                    None if !history.tips.contains_key(target) => {
                        let base = history
                            .borrowed
                            .get(target)
                            .map_or(target, |origin| origin.base.as_str());
                        Some(history.root_source(base, to))
                    }
                    None => None,
                };
                if let Some((id, name)) = required.and_then(|name| sources.source_exchange(name)) {
                    authorize(
                        &mut sources,
                        &mut exchanges[id],
                        &name,
                        exchange::Required::Source(to),
                    )?;
                }
                let source = |base: &str| {
                    sources.checkout(base, &mut branches, to, active, |id, name| {
                        exchanges[id].source(name, to, &current)
                    })
                };
                if let Some(Owner::Independent(id)) = destination {
                    if let Some(base) = checkout_base {
                        history.check_source(&base, to, source)?;
                        sources.confirm(id, &branches[id]);
                    }
                    let moving = &mut branches[id];
                    // Only this destination's inactive renames can be consumed.
                    // Its commits must still be witnessed by HEAD after checkout.
                    if active != destination {
                        while moving.name != target
                            || !aligned(moving.steps.iter(), records.clone())
                        {
                            moving.advance()?;
                        }
                    }
                    require(moving.name == target && to == moving.tip)?;
                    require(visits.get_mut(&id).and_then(VecDeque::pop_front) == Some(target))?;
                } else {
                    // A self-checkout cannot release the old owner.
                    require(
                        target != current
                            || !history.recreated.contains(target)
                            || history.tips.contains_key(target),
                    )?;
                    // A new branch can start at an inactive rename. Prove
                    // that source now, without consuming a later commit.
                    history.visit_with_source(target, to, source)?;
                }
            }
            active = destination;
            current = target.into();
            switched = true;
            changed_head = true;
        }
    }
    for (id, branch) in branches.iter().enumerate() {
        require(
            branch.steps.is_empty()
                || (active != Some(Owner::Independent(id))
                    && branch.steps.iter().all(|s| s.rename)),
        )?;
    }
    let reference = heads.join(&current);
    let last = read_tip(&reference)?;
    require(file(after, &reference)?.digest == Some(Sha256::digest(format!("{last}\n")).into()))?;
    history.verify_deletions(
        &deleted,
        &current,
        &last,
        objects,
        active.is_some() && changed_head,
    )?;
    history.attach(&current, &last);
    let destinations = sources.finish(&mut history, &branches, exchanges, &current)?;
    // Only now can inactive children depend on the permanent owners.
    if !history.borrowed.is_empty() {
        history.origins.append(&mut history.borrowed);
        history.origins = creation::roots(&history)?;
    }
    history.creations(objects, protected, &destinations)?;
    history.finish()?;
    let head = git.join("HEAD");
    let prior = file(before, &head)?;
    let latest = file(after, &head)?;
    let symbolic =
        |name: &str| -> [u8; 32] { Sha256::digest(format!("ref: refs/heads/{name}\n")).into() };
    require(
        prior.mode == latest.mode
            && changed_head == (prior != latest)
            && prior.digest == Some(symbolic(initial))
            && latest.digest == Some(symbolic(&current)),
    )?;
    check_contents(&head, format!("ref: refs/heads/{current}\n").as_bytes())?;
    Ok(Replay {
        names,
        current,
        switched,
        committed,
        deleted: !deleted.is_empty(),
        allowed: history.allowed,
    })
}

// The same rename can occur both before and after checkout. Match the
// entire attached run of renames up to a switch, a commit or end of log.
// This is only alignment. The caller still verifies every HEAD record.
pub(super) fn aligned<'a, 'b>(
    mut steps: impl Iterator<Item = &'a moves::Step>,
    mut records: impl Iterator<Item = &'b str>,
) -> bool {
    while let Some(line) = records.next() {
        let Some((_, note)) = line.split_once('\t') else {
            return false;
        };
        if note.starts_with("checkout: ") {
            return true;
        }
        let Some(step) = steps.next() else {
            return false;
        };
        if !step.rename {
            return step.line == line;
        }
        if step
            .line
            .split_once('\t')
            .is_none_or(|(_, message)| message != note)
            || records.next().is_none()
        {
            return false;
        }
    }
    steps.next().is_none()
}
