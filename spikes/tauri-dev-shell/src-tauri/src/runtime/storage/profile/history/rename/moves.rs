//! Validate the moved branch independently of checkout order. The caller
//! must still reconcile each step with the attached branch in the HEAD log.
use super::*;
use std::collections::VecDeque;

pub(super) struct Step {
    pub(super) branch: String,
    pub(super) tip: String,
    pub(super) next: String,
    pub(super) hash: String,
    pub(super) line: String,
    pub(super) rename: bool,
}

fn admissible(name: &str, protected: &[String]) -> io::Result<()> {
    require(
        name.len() <= 128
            && valid_branch(name)
            && !name.eq_ignore_ascii_case("main")
            && !protected
                .iter()
                .any(|branch| branch.eq_ignore_ascii_case(name)),
    )
}

pub(super) fn parse(
    git: &Path,
    before: &Snapshot,
    after: &Snapshot,
    old: &str,
    new: &str,
    protected: &[String],
    objects: &Objects,
) -> io::Result<VecDeque<Step>> {
    parse_chain(git, before, after, (old, new), protected, objects, false)
}

type OrderedLogs = Vec<VecDeque<Step>>;
type Destinations<'a> = BTreeMap<&'a str, (&'a str, VecDeque<Step>)>;

// The last rename reaches the final endpoint, even if commits follow it.
pub(super) fn temporary_moves(log: &VecDeque<Step>) -> impl Iterator<Item = &Step> {
    log.iter().rev().filter(|step| step.rename).skip(1)
}

mod group;

pub(super) struct Components<'a> {
    logs: Vec<OrderedLogs>,
    prior: BTreeSet<&'a str>,
    final_paths: BTreeSet<&'a str>,
}

impl Components<'_> {
    // Returning to one's own starting name does not create a new owner.
    pub(super) fn borrowed_names<'a>(
        &'a self,
        singles: &'a [VecDeque<Step>],
    ) -> impl Iterator<Item = &'a String> {
        self.logs.iter().flatten().chain(singles).flat_map(|log| {
            temporary_moves(log)
                .filter(|step| step.next != log[0].branch)
                .map(|step| &step.next)
        })
    }
}

// Reserve both namespaces, including directories and unpaired paths.
// Only a verified move or paired deletion can release an exact spelling.
fn reserved<'a>(snapshot: &'a Snapshot, roots: &[PathBuf]) -> io::Result<BTreeSet<&'a str>> {
    snapshot
        .keys()
        .filter_map(|path| roots.iter().find_map(|root| path.strip_prefix(root).ok()))
        .map(|name| name.to_str().ok_or_else(invalid))
        .collect()
}

fn take_component<'a>(
    by_destination: &mut Destinations<'a>,
    start: &'a str,
) -> io::Result<(OrderedLogs, &'a str)> {
    let mut destination = start;
    let mut ordered = Vec::new();
    while let Some((source, steps)) = by_destination.remove(destination) {
        ordered.push(steps);
        destination = source;
    }
    require(ordered.len() >= 2)?;

    Ok((ordered, destination))
}

// An open chain has one fresh final destination. A closed cycle
// needs at least one fresh intermediate name to create a vacancy.
pub(super) fn exchanges<'a>(
    git: &Path,
    before: &'a Snapshot,
    after: &'a Snapshot,
    pairs: &[(String, String)],
    protected: &[String],
    objects: &Objects,
    created: &mut BTreeMap<String, Created>,
) -> io::Result<Components<'a>> {
    let sources: BTreeSet<_> = pairs.iter().map(|(old, _)| old.as_str()).collect();
    let roots = [git.join("refs/heads"), git.join("logs/refs/heads")];
    let mut names = BTreeSet::new();
    let mut by_destination = BTreeMap::new();
    let mut starts = Vec::new();
    for (old, new) in pairs {
        require(!old.eq_ignore_ascii_case(new) && names.insert(old.to_ascii_lowercase()))?;
        // A new branch has no sealed log prefix. Its creation record and
        // subsequent steps were parsed before the endpoints were grouped.
        let steps = if let Some(branch) = created.remove(old) {
            require(
                branch.steps.front().is_some_and(|s| s.branch == *old)
                    && branch.steps.back().is_some_and(|s| s.next == *new),
            )?;
            branch.steps
        } else {
            parse_chain(git, before, after, (old, new), protected, objects, true)?
        };
        if !sources.contains(new.as_str()) {
            require(names.insert(new.to_ascii_lowercase()))?;
            for root in &roots {
                require(!before.contains_key(&root.join(new)))?;
            }
            starts.push(new.as_str());
        }
        require(
            by_destination
                .insert(new.as_str(), (old.as_str(), steps))
                .is_none(),
        )?;
    }
    // Fresh final destinations identify the open chains. Endpoint order
    // only says which source must be vacated before a branch can enter
    // its final destination.
    let mut exchanges = Vec::new();
    for start in starts {
        let (ordered, destination) = take_component(&mut by_destination, start)?;
        require(destination != start)?;
        for root in &roots {
            require(!after.contains_key(&root.join(destination)))?;
        }
        exchanges.push(ordered);
    }

    // Several logs can pass through intermediate names in the same
    // cycle. Walk each component once from any remaining endpoint.
    while let Some((&start, _)) = by_destination.first_key_value() {
        let (ordered, destination) = take_component(&mut by_destination, start)?;
        require(destination == start)?;
        require(
            ordered
                .iter()
                .any(|steps| steps.iter().filter(|step| step.rename).count() > 1),
        )?;
        exchanges.push(ordered);
    }
    Ok(Components {
        logs: exchanges,
        prior: reserved(before, &roots)?,
        final_paths: reserved(after, &roots)?,
    })
}

fn parse_chain(
    git: &Path,
    before: &Snapshot,
    after: &Snapshot,
    (old, new): (&str, &str),
    protected: &[String],
    objects: &Objects,
    exchange: bool,
) -> io::Result<VecDeque<Step>> {
    admissible(old, protected)?;
    admissible(new, protected)?;
    let heads = git.join("refs/heads");
    let destination = heads.join(new);
    let prior = file(before, &heads.join(old))?;
    let latest = file(after, &destination)?;
    require(prior.mode == latest.mode)?;
    let logs = git.join("logs/refs/heads");
    let moved = logs.join(new);
    let suffix = appended_from(
        &moved,
        Some(file(before, &logs.join(old))?),
        file(after, &moved)?,
    )?;
    let tip = suffix.split_once(' ').ok_or_else(invalid)?.0;
    let digest = |hash: &str| -> [u8; 32] { Sha256::digest(format!("{hash}\n")).into() };
    require(oid(tip) && prior.digest == Some(digest(tip)))?;
    parse_steps(
        git,
        before,
        after,
        protected,
        objects,
        Chain {
            old,
            new,
            tip,
            suffix: &suffix,
            exchange,
        },
    )
}

pub(super) struct Created {
    pub(super) base: String,
    pub(super) steps: VecDeque<Step>,
}

// The creation record names the source, not the branch it created. Its
// first rename supplies the original name even when commits intervene.
pub(super) fn created(
    git: &Path,
    before: &Snapshot,
    after: &Snapshot,
    new: &str,
    protected: &[String],
    objects: &Objects,
) -> io::Result<Option<Created>> {
    require(valid_branch(new))?;
    let log = git.join("logs/refs/heads").join(new);
    let text = appended_from(&log, None, file(after, &log)?)?;
    let Some(rename) = text
        .split_terminator('\n')
        .find_map(|line| line.split_once('\t')?.1.strip_prefix("Branch: renamed "))
    else {
        return Ok(None);
    };
    let old = rename
        .strip_prefix("refs/heads/")
        .and_then(|s| s.split_once(" to refs/heads/"))
        .ok_or_else(invalid)?
        .0;
    admissible(old, protected)?;
    admissible(new, protected)?;
    require(old == new || !old.eq_ignore_ascii_case(new))?;
    // A sealed source requires a paired deletion and fresh identities.
    // Replay checks those together with the other replacement candidates.
    let heads = git.join("refs/heads");
    let logs = git.join("logs/refs/heads");
    require(before.contains_key(&heads.join(old)) == before.contains_key(&logs.join(old)))?;
    let exchange = old != new
        && (before.contains_key(&heads.join(new)) || after.contains_key(&heads.join(old)));

    let (creation, suffix) = text.split_once('\n').ok_or_else(invalid)?;
    let tip = creation.split(' ').nth(1).ok_or_else(invalid)?;
    let note = creation.split_once('\t').ok_or_else(invalid)?.1;
    let base = note
        .strip_prefix("branch: Created from ")
        .ok_or_else(invalid)?;
    require(old != base && oid(tip) && (base == "HEAD" || valid_branch(base)))?;
    objects.parent(tip)?;
    reflog_line(creation, ZERO, tip, note)?;
    let steps = parse_steps(
        git,
        before,
        after,
        protected,
        objects,
        Chain {
            old,
            new,
            tip,
            suffix,
            exchange,
        },
    )?;
    Ok(Some(Created {
        base: base.to_owned(),
        steps,
    }))
}

struct Chain<'a> {
    old: &'a str,
    new: &'a str,
    tip: &'a str,
    suffix: &'a str,
    exchange: bool,
}

fn parse_steps(
    git: &Path,
    before: &Snapshot,
    after: &Snapshot,
    protected: &[String],
    objects: &Objects,
    Chain {
        old,
        new,
        mut tip,
        suffix,
        exchange,
    }: Chain<'_>,
) -> io::Result<VecDeque<Step>> {
    let heads = git.join("refs/heads");
    let logs = git.join("logs/refs/heads");
    let destination = heads.join(new);
    let latest = file(after, &destination)?;
    // On a case-insensitive volume an intermediate name must not alias
    // another ref or place a child beneath an existing branch.
    let mut occupied = BTreeSet::new();
    let created = !before.contains_key(&heads.join(old));
    if created {
        // Archived names may remain reserved even without a loose ref.
        occupied.extend(protected.iter().map(|name| name.to_ascii_lowercase()));
        occupied.insert("main".to_owned());
    }
    for (snapshot, own) in [(before, old), (after, new)] {
        for (path, stamp) in snapshot {
            if let Ok(relative) = path.strip_prefix(&heads) {
                if stamp.digest.is_some()
                    && relative != Path::new(own)
                    && !(exchange && relative == Path::new(new))
                    && !(created && exchange && relative == Path::new(old))
                {
                    occupied.insert(relative.to_str().ok_or_else(invalid)?.to_ascii_lowercase());
                }
            }
        }
    }
    // Defer equality for intermediate names until every moving owner
    // is known. Ancestors and descendants can never be borrowed.
    let available = |name: &str, intermediate: bool| {
        let folded = name.to_ascii_lowercase();
        let prefix = format!("{folded}/");
        require(
            !occupied
                .range(prefix.clone()..)
                .next()
                .is_some_and(|other| other.starts_with(&prefix))
                && !Path::new(&folded)
                    .ancestors()
                    .skip(usize::from(intermediate))
                    .any(|part| part.to_str().is_some_and(|name| occupied.contains(name))),
        )
    };
    if created {
        available(old, false)?;
    }
    if old != new && !exchange {
        require(!before.contains_key(&destination) && !before.contains_key(&logs.join(new)))?;
    }
    let digest = |hash: &str| -> [u8; 32] { Sha256::digest(format!("{hash}\n")).into() };
    let mut branch = old;
    let mut steps = VecDeque::new();
    for line in suffix.split_terminator('\n') {
        let (_, note) = line.split_once('\t').ok_or_else(invalid)?;
        let (next, hash) = if note.starts_with("commit: ") {
            let hash = line.split(' ').nth(1).ok_or_else(invalid)?;
            require(!note.contains('\0') && oid(hash) && objects.parent(hash)? == Some(tip))?;
            (branch, hash)
        } else {
            let target = note
                .strip_prefix(&format!(
                    "Branch: renamed refs/heads/{branch} to refs/heads/"
                ))
                .ok_or_else(invalid)?;
            admissible(target, protected)?;
            require(!branch.eq_ignore_ascii_case(target))?;
            available(target, target != new)?;
            (target, tip)
        };
        reflog_line(line, tip, hash, note)?;
        steps.push_back(Step {
            branch: branch.into(),
            tip: tip.into(),
            next: next.into(),
            hash: hash.into(),
            line: line.into(),
            rename: branch != next,
        });
        branch = next;
        tip = hash;
    }
    require(
        steps.iter().any(|step| step.rename)
            && branch == new
            && latest.digest == Some(digest(tip))
            && read_tip(&destination)? == tip,
    )?;
    Ok(steps)
}
