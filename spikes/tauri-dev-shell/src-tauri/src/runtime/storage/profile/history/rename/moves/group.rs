//! Group creation dependencies before replay. A new branch with no
//! shared endpoint can still carry a tip from one exchange to another.
use super::*;

fn visited(logs: &OrderedLogs) -> impl Iterator<Item = &String> {
    logs.iter().flat_map(|log| {
        std::iter::once(&log[0].branch)
            .chain(log.iter().filter(|step| step.rename).map(|step| &step.next))
    })
}

// A standalone log may return to its own original or final name.
fn temporaries(logs: &OrderedLogs) -> impl Iterator<Item = &String> {
    logs.iter().flat_map(move |log| {
        temporary_moves(log)
            .map(|step| &step.next)
            .filter(move |name| {
                logs.len() > 1 || (**name != log[0].branch && **name != log[log.len() - 1].next)
            })
    })
}

// Resolve exact spelling before folding case. Different logs may use
// the same temporary name only if they replay together.
fn shared_names(groups: &[OrderedLogs]) -> Vec<(usize, usize)> {
    let mut users = BTreeMap::new();
    let mut shared = Vec::new();
    for (id, logs) in groups.iter().enumerate() {
        for name in visited(logs) {
            if let Some(previous) = users.insert(name, id) {
                if previous != id {
                    shared.push((previous, id));
                }
            }
        }
    }
    shared
}

// Release a deleted or newly created path only for an exact intermediate
// visit. Removing every such path before folding case would allow aliases.
fn validate_vacancies(
    groups: &[OrderedLogs],
    mut prior: BTreeSet<&str>,
    mut final_paths: BTreeSet<&str>,
    deleted: &Deletions,
    ordinary: &BTreeSet<String>,
) -> io::Result<()> {
    for log in groups.iter().flatten() {
        prior.remove(log[0].branch.as_str());
        final_paths.remove(log[log.len() - 1].next.as_str());
        for step in temporary_moves(log) {
            if deleted.contains_key(&step.next) {
                prior.remove(step.next.as_str());
            }
            if ordinary.contains(&step.next) {
                final_paths.remove(step.next.as_str());
            }
        }
    }
    let reserved: BTreeSet<_> = prior
        .into_iter()
        .chain(final_paths)
        .map(str::to_ascii_lowercase)
        .collect();
    for step in groups.iter().flatten().flat_map(temporary_moves) {
        require(!reserved.contains(&step.next.to_ascii_lowercase()))?;
    }
    Ok(())
}

fn validate_names(groups: &[OrderedLogs], protected: &[String]) -> io::Result<()> {
    let mut names = BTreeSet::new();
    let mut seen = BTreeSet::new();
    for name in groups.iter().flat_map(visited) {
        if seen.insert(name) {
            require(names.insert(name.to_ascii_lowercase()))?;
        }
    }
    for name in groups.iter().flat_map(temporaries) {
        let temp = name.to_ascii_lowercase();
        for branch in protected {
            let folded = branch.to_ascii_lowercase();
            require(
                !Path::new(&temp).starts_with(&folded) && !Path::new(&folded).starts_with(&temp),
            )?;
        }
    }
    for name in &names {
        for (end, _) in name.match_indices('/') {
            require(!names.contains(&name[..end]))?;
        }
    }
    Ok(())
}

fn reachable(edges: &[Vec<usize>], seeds: &[usize]) -> Vec<bool> {
    let mut reached = vec![false; edges.len()];
    let mut pending = seeds.to_vec();
    while let Some(id) = pending.pop() {
        if !reached[id] {
            reached[id] = true;
            pending.extend(&edges[id]);
        }
    }
    reached
}

fn link_sources(
    groups: &[OrderedLogs],
    history: &History,
    origins: &BTreeMap<String, String>,
    seeds: &mut Vec<usize>,
    parents: &mut [Vec<usize>],
    children: &mut [Vec<usize>],
) -> io::Result<()> {
    let mut suppliers = BTreeMap::new();
    let mut borrowers = BTreeMap::new();
    let mut requests = Vec::new();
    let logs = groups
        .iter()
        .enumerate()
        .flat_map(|(id, logs)| logs.iter().map(move |log| (id, log)));
    for (id, log) in logs {
        let first = &log[0];
        let origin = origins.get(&first.branch);
        // A sealed tip is already available before replay. An incoming
        // owner with the same tip must not link otherwise separate swaps.
        suppliers.insert(
            (first.branch.as_str(), first.tip.as_str()),
            origin.map(|_| id),
        );
        if let Some(base) = origin {
            requests.push(((base.as_str(), first.tip.as_str()), id, false));
        }
        // A commit under a temporary name can be the only link
        // between swaps. Keep its exact tip in the same replay.
        for step in log {
            if history.borrowed.contains_key(&step.next) {
                borrowers.insert(step.next.as_str(), id);
            }
            suppliers
                .entry((step.next.as_str(), step.hash.as_str()))
                .or_insert(Some(id));
        }
    }
    // Permanent owners may form a cycle even if none of their children
    // moves. Index every borrowed name once, independently of consumers.
    // Shared-name edges already connect all visitors to the same name.
    for (name, origin) in &history.borrowed {
        let borrower = *borrowers.get(name.as_str()).ok_or_else(invalid)?;
        let base = history.root_source(&origin.base, &origin.tip);
        requests.push(((base, origin.tip.as_str()), borrower, true));
    }
    let mut link = |id: usize, parent: usize| {
        if parent != id {
            parents[id].push(parent);
            children[parent].push(id);
        }
    };
    for ((name, tip), id, intermediate) in requests {
        if let Some(&Some(parent)) = suppliers.get(&(name, tip)) {
            // Even a standalone supplier must replay with a borrowed
            // intermediate so its exact visit is visible at creation.
            if intermediate {
                seeds.push(parent);
            }
            link(id, parent);
        }
        if let Some(&borrower) = borrowers.get(name) {
            seeds.push(id);
            link(id, borrower);
        }
    }
    Ok(())
}

impl Components<'_> {
    pub(in super::super) fn group_creations(
        self,
        history: &History,
        origins: &BTreeMap<String, String>,
        independent: &mut OrderedLogs,
        protected: &[String],
        deleted: &Deletions,
        ordinary: &BTreeSet<String>,
    ) -> io::Result<Vec<OrderedLogs>> {
        let Self {
            logs: mut groups,
            prior,
            final_paths,
        } = self;
        let count = groups.len();
        groups.extend(independent.drain(..).map(|log| vec![log]));
        validate_vacancies(&groups, prior, final_paths, deleted, ordinary)?;
        let size = groups.len();
        let shared = shared_names(&groups);
        let mut seeds: Vec<_> = (0..count).collect();
        // A single borrower can share a name with a previous or later owner.
        for (id, logs) in groups.iter().enumerate().skip(count) {
            // A recreated mover also shares its initial name with the
            // previous owner, even without an intermediate rename.
            if deleted.contains_key(&logs[0][0].branch)
                || temporaries(logs)
                    .any(|name| deleted.contains_key(name) || ordinary.contains(name))
            {
                seeds.push(id);
            }
        }
        for &(left, right) in &shared {
            seeds.extend([left, right]);
        }
        let mut parents = vec![Vec::new(); size];
        let mut children = vec![Vec::new(); size];
        link_sources(
            &groups,
            history,
            origins,
            &mut seeds,
            &mut parents,
            &mut children,
        )?;
        // Retain shared owners and the creation paths between them.
        // Unrelated standalone moves keep independent checkout replay.
        let supplied = reachable(&children, &seeds);
        let needed = reachable(&parents, &seeds);
        for id in count..size {
            if !supplied[id] || !needed[id] {
                independent.append(&mut groups[id]);
            }
        }
        validate_names(&groups, protected)?;
        // Shared vacancies link chains and cycles without implying creation
        // order. Add these edges only after resolving creation dependencies.
        for (left, right) in shared {
            parents[left].push(right);
            children[right].push(left);
        }
        let mut result = Vec::new();
        for start in seeds {
            if groups[start].is_empty() {
                continue;
            }
            let mut logs = Vec::new();
            let mut pending = vec![start];
            while let Some(id) = pending.pop() {
                if groups[id].is_empty() {
                    continue;
                }
                logs.append(&mut groups[id]);
                pending.append(&mut parents[id]);
                pending.append(&mut children[id]);
            }
            result.push(logs);
        }
        Ok(result)
    }
}
