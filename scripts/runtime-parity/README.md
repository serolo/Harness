# Tauri runtime reference checks

Run from the repository root with the Node version in .nvmrc. Keep this tooling outside the launcher and the application bundle. The daily tests use the checked-in synthetic example, the real renderer transport and a mock of Tauri's native bridge.

```sh
npm ci --ignore-scripts
node scripts/runtime-parity/ledger.mjs --check
npm test -- scripts/dev.test.ts spikes/tauri-dev-shell/src/transport.test.ts spikes/tauri-dev-shell/src/transport.runtime.test.ts
```

To verify the service side, rebuild the **root** SQLite binding for the development Node version. This does not change the separately staged native dependencies. The capture uses the current migration registry in memory, a synthetic checkout guard and the actual ordinary chat implementation. It exercises no Git command, terminal, provider or personal profile.

```sh
npm rebuild better-sqlite3
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs
./node_modules/.bin/tsc -p scripts/runtime-parity/capture.tsconfig.json --noEmit
node --import tsx scripts/runtime-parity/capture.ts --check
```

## Reviewing differences

- The [inventory](../../plans/rust-sidecar-coverage.md) is derived from source. Inspect the implementation and its grants before changing a policy. Use `node scripts/runtime-parity/ledger.mjs --print` to preview the new inventory. A literal test reference is a place to start reading, never a passing assertion.
- The service records a denied history read, ordered list and history reads, one simulated Send, status events, stream chunks, tabs, workspace state, turns and persisted events. It checks UUID relationships and time bounds before substituting stable values. The stream and status arrays preserve order within each source. They do not establish cross-stream timing or actual native delivery.
- Run the capture without `--check` to print the observed JSON for review. Never automatically overwrite baseline.json on a mismatch. Investigate the first differing observation against the pinned checkout. A Rust implementation should reproduce the same observations in its own temporary database.
- Keep captures synthetic and bounded. Never commit a runtime directory, user data, process output, absolute device paths or authentication material. Do not alter historical migration proofs. The baseline and recorded limitations are in the [implementation report](../../reports/rust-sidecar-phase-0-implementation-report.md).

## Rust storage and startup recovery

Use the same Node 22 installation and rebuilt root SQLite binding as the service capture above. Run from the repository root on macOS. The storage filter includes a separate test that pipes synthetic database copies to the Node oracle. A plain Cargo run skips that comparison. Keep the filter when using `--include-ignored` because Phase 1 also has private subprocess entry points.

```sh
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
./node_modules/.bin/tsc -p scripts/runtime-parity/storage.tsconfig.json --noEmit
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs
cargo test --locked --manifest-path "$manifest" runtime::storage -- --include-ignored
cargo test --locked --manifest-path "$manifest" runtime::recovery
cargo test --locked --manifest-path "$manifest" runtime::isolation
```

The Rust and Node recovery tests load the same recovery.sql inserts and recovery.json expectations with a synthetic clock of 200 ms. The storage comparison checks SQLite metadata and rows before and after a Node reopen, including a legacy database with a scheduled turn, a manual turn and an existing trigger. Only generated tab IDs and timestamps are normalized after checking their values and references. Use only disposable fixtures. The Rust opener rejects incomplete or live copies and does not repair caller-owned profiles.

## Rust reads and settings

Use the Node 22 setup above with rebuilt better-sqlite3. Run from the repository root.

```sh
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
./node_modules/.bin/tsc -p scripts/runtime-parity/reads.tsconfig.json --noEmit
cargo test --locked --manifest-path "$manifest" runtime::reads -- --include-ignored
cargo test --locked --manifest-path "$manifest" runtime::session
npm test -- spikes/tauri-dev-shell/src/transport.runtime.test.ts
```

The ignored read test runs reads.ts against disposable real Node services. Both sides
apply reads.sql after seeding. The test compares ordered JSON results, errors and events.
It validates the random lease format before dropping that field. The reference uses a
synthetic verified-workspace callback. Session tests separately exercise the private
checkout, delivery and retirement. Neither path grants a renderer access to the prototype.

## Rust workspace and Git

Use Node 22 with the native SQLite binding rebuilt. These commands operate on temporary fixtures.

```sh
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo test --locked --manifest-path "$manifest" runtime::workspace
cargo test --locked --manifest-path "$manifest" workspace
npm test -- spikes/tauri-dev-shell/src/transport.combinedDiff.test.ts
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs
```

The broader Rust filter includes the focused tests plus session, storage and native
boundary cases. The transport tests mock Tauri. The separate single-worker Vitest
configuration also runs the existing Node workspace, Combined, project-folder and
registration suites. Those reference tests cover more operations than the first Rust
slice and do not establish Rust parity for the remaining operations.

### Linked branch rename

Run the workspace checks above and the following focused checks on Node 22.

```sh
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo test --locked --manifest-path "$manifest" branch_rename
cargo test --locked --manifest-path "$manifest" runtime::storage::profile::transition
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs src/main/tauri/devShellWorkspace.test.ts -t 'Rust rename'
```

The Node and Rust tests both load rename.json. They exercise the existing
feature namespace, Unicode normalization, equivalent labels, path-like input
and a return to the original branch. The Rust storage tests interrupt the
operation at each boundary and reopen the same session. A new application
launch creates an independent disposable profile.

### Managed worktree recovery

Use the disposable macOS prototype with Apple Git and Node 22.

```sh
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo test --locked --manifest-path "$manifest" managed
cargo test --locked --manifest-path "$manifest" worktree_delta
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs src/main/tauri/devShellWorkspace.test.ts -t 'compensates cancellation'
```

The Node and Rust cases cancel after Git add for a nested branch. Rust also
tests worker replacement before and after a SQLite commit, a failed archive
write, a changed journal and a redirected registration. The same session must
still own the pinned profile. No external worktree or app profile is needed.

### Project-folder registration and recovery

Use Node 22 and the same disposable macOS fixtures as the managed checks.

```sh
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo test --locked --manifest-path "$manifest" folder
cargo test --locked --manifest-path "$manifest" runtime::workspace
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs src/main/tauri/devShellProjectFolder.test.ts
```

Both suites recover two archived registrations, restore one and reject a
second active owner. Rust tests also interrupt a project transaction before
and after commit, verify that forged project rows block managed recovery and
check that project archive leaves the primary checkout intact.

### Dirty primary checkouts and branch changes

Run the preceding checks plus these filters on macOS with Apple Git.

```sh
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo test --locked --manifest-path "$manifest" primary
cargo test --locked --manifest-path "$manifest" runtime::session
```

Node and Rust both stage a README edit, change the same working file, preview
the checkout, switch to topic/other, reject the old confirmation and restore
on the new branch after a restart. Rust also checks mixed staged and untracked
paths, ignored bytes, rename counts, linked worktree creation, stale buffered
replies, near-limit inputs and rejection of detached or redirected HEAD.
The switch happens inside the disposable fixture. No user checkout is needed.

### New commits and divergent branches

Run the dirty primary checks above, then repeat the commit cases under a
restrictive file creation mask in a subshell.

```sh
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
(umask 077 && cargo test --locked --manifest-path "$manifest" primary::commits)
```

The fixture owner uses Apple Git to advance main and topic independently.
The Rust tests check stale previews after empty commits, recovery across
several switches, exact base selection with an ambiguous name, executable
files, interrupted creation and restoration after the base advances. They
also try an unlogged rewind, a substituted loose object and a modified
branch reflog. The Node project-folder test records the daily shell's
existing refusal to restore after a commit. This is an intentional difference
in the isolated Rust prototype. Neither runtime gains a renderer command.

### Standalone branch creation

On macOS with Node 22, run these tests in addition to the commit checks.

```sh
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo test --locked --manifest-path "$manifest" standalone_branch
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs src/main/tauri/devShellProjectFolder.test.ts
```

Both fixtures create a branch independently of checkout. The Rust cases also
exercise a branch created at an intermediate commit, restart, stale archive
confirmation and managed creation from an inactive branch. A missing,
duplicated or inconsistent creation record must block reads and recovery.

### Branch creation chains

Run the standalone checks above and this macOS filter.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::creation_chain
```

The fixture creates zulu from main, middle from zulu and alpha from
middle without checking out either parent. The Node reference and Rust
observer both restore the project on alpha after checkout and restart.
The Rust fixture also commits on alpha and checks both parent tips and
the restored file contents.

Other cases leave the branches inactive, advance a parent between
creations or swap the outer names while middle keeps its name. A stale
archive preview must expire even when HEAD stays unchanged. A broken
intermediate record, unsupported cycle, wrong commit or source that only
becomes available later must block observation and recovery.

### Creation chains through a recreated parent

Run the creation chain checks above and the recreation fixtures on macOS.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib renames::recreated
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs src/main/tauri/devShellProjectFolder.test.ts
```

Observe `topic`, create `child` from it, delete `topic`, then create
`topic` again from `child`. The two creation records name each other.
The previously recorded tip of the original `topic` supplies the child.
Check that the old preview expires even without a checkout. Restart with
a longer chain and confirm that the child and replacement keep separate
commits. Repeat with a renamed child, temporary name reuse and multiple
recreated branches.

Reject direct self-sources and any cycle that lacks an exact prior name
and matching commit. An unrelated recreation or a merged ancestor at a
different commit cannot supply that evidence.

### Branch creation alongside renames and deletions

Run the standalone creation checks and the mixed Git cases on macOS.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::creation
```

The repository owner renames draft to published, commits, creates and
checks out next/topic, deletes the merged done branch and commits again.
The replacement worker restores on next/topic. Tests verify both branches'
contents and commit IDs. Inactive creations during a swap retire an archive
preview even when HEAD stays unchanged.

An inactive rename can establish a named source. A temporary name remains
valid evidence for a branch created while it existed, even after a switch
and another commit. A later attached rename cannot justify an earlier
checkout. Missing, duplicate, circular and unknown creation records block
the observation. The daily Node reference keeps the archived row and
reports a conflict on restart.

### Branches created and renamed between reads

Run these checks on macOS with Node 22.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::new_branch
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs src/main/tauri/devShellProjectFolder.test.ts
```

The owner creates draft, commits, renames it to review, commits again,
renames it to release/topic and makes a final commit before restart.
The Rust worker restores on release/topic with the final tip and file.
Other fixtures cover a round trip, an inactive rename during a merged
deletion and a renamed branch supplying a later creation. The observer
rejects conflicting names, circular sources, missing records and a source
that only became available after checkout. The daily Node reference keeps
the original registration archived and reports a restart conflict.

### Renaming a recreated branch

Run the project-folder reference above and this macOS filter.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib renames::recreated_moves
```

Leave `topic`, delete it, create `topic` again from `main`, commit and
create `snapshot` at that tip. Rename the replacement through `review`
to `published` and commit again. After restart, restore the project on
`published` and check out `snapshot` to verify the earlier commit.
The inactive case expires an archive preview even when HEAD is unchanged.

Also recreate a parent from its earlier child. Check a move to a new
name, a return to the original name and a swap. Reject unmerged loss,
a missing source, direct self-reference, a missing departure from the
old checkout or a later return to that owner. A child cannot use the
replacement's tip before the original owner leaves. The daily Node shell
keeps the project archived on restart conflict without emitting events.

### Renaming multiple recreated branches

Run the project-folder reference above and these macOS checks.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::multiple_recreated renames::recreated_moves
```

Delete `alpha` and `beta`. Recreate `alpha`, rename it to `beta`, commit,
then rename it to `published`. Recreate `beta` from `published`, make
another commit and rename it to `ready`. Restart must restore `ready`
and preserve the earlier commit on `published`. The daily Node reference
reports a conflict, preserves the archive and checkout, and emits no events.

Also check independent moves with unchanged HEAD, a swap with separate
commits and a third replacement created from the temporary `beta`.
When the permanent `beta` starts from `gamma` and `gamma` started from
the temporary `beta`, verify both attached and inactive moves. The
earlier visit must explain the apparent cycle at the exact source tip.
Require each deleted tip to remain merged. Reject overlapping owners,
unknown sources and a cycle that needs a later visit to supply an earlier
checkout.

### Mixed fresh and recreated branches

Run the project-folder reference above and the following macOS tests.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::mixed_recreated renames::multiple_recreated
```

Start with only `alpha` registered alongside the fixture branches.
Delete and recreate `alpha`, move it through `beta`, commit there and
rename it to `holding`. Create a fresh `beta` from `holding`, commit
again and move it to `alpha`. Move `holding` to `beta`. On restart,
restore the later commit on `alpha` and verify the earlier commit
when switching to `beta`.

For an inactive open chain, vary which participant is recreated.
The old archive preview must expire even with unchanged HEAD.
In a three-branch chain, vary which branch was present at the last
observation. A temporary visit can explain a matching creation tip
only if it occurred in time. Reject a visit during another owner's
commits or a checkout that requires a future visit. The Node reference
retains its restart conflict and preserves the archived workspace.

### Multiple mixed chains and swaps

Run the project-folder reference above and these macOS checks.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::multi_mixed renames::mixed_recreated renames::multiple_recreated
```

Observe `alpha` and `gamma`, then delete and recreate both. Let them
borrow `beta` and `delta` before fresh branches take those names.
Finish an open chain alongside a swap without changing HEAD and check
that an old archive preview expires. For two linked swaps with commits,
restart and restore the archived workspace. Check all four branch tips
and the file contents after switching to each branch.

For a timing check, move the replacement for `alpha` to `beta` and the
replacement for `gamma` to `relay`. Create the fresh `beta` from
`relay` after the first branch moves away. If the entire visit to
`relay` ended while `beta` was occupied, reject a log claiming that
source even when the commit matches. Exercise both a rename into
`relay` and a commit made there. Repeat with a later `relay` created
from `main` at a different commit. Its presence cannot justify the
earlier creation. A silent creation between two commits must keep
the earlier tip.

### Indirect creation in mixed chains and swaps

Run the project-folder reference above and these macOS checks.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::indirect_mixed renames::mixed_recreated renames::multi_mixed renames::multiple_recreated
```

Recreate `alpha`, move it through `bridge` to `beta` and commit there.
Create an intermediate branch called `bridge` from `beta`. Once the
replacement moves away, create a fresh `beta` from `bridge` and finish
the swap. Restart must restore the child's checkout and retain the
earlier commit on both the intermediate and the replacement. Also check
a two-step dependency without changing HEAD and require a fresh archive
preview.

If `bridge` advances before `beta` becomes free, a branch created
from the earlier commit on `bridge` can still supply that commit.
Reject a record naming `bridge` itself as the source at that point.
Repeat with a commit made on `bridge` after its creation. Check both
ends of the chain. The permanent `bridge` must be able to start while
its own source is available, after any temporary user of its name leaves.

### Shared intermediates across chains and swaps

Run the project-folder reference above and these macOS checks.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::shared_intermediates renames::indirect_mixed
```

Let one swap temporarily occupy `bridge` at an earlier commit. Once
it leaves, create the permanent `bridge` from `relay` in the other
swap. Start both swaps' new branches from that shared commit. Check
that an inactive observation expires the archive preview. With separate
commits on the children, restart and verify both checkouts.

Repeat with an open chain that previously occupied `saved` and later
needs the permanent `saved` created from `bridge`. All three must fit
one order of moves. Reject a forged source if `relay` moved away
before `bridge` became free. When `bridge` advances, verify each child's
requested commit separately. One child can keep the original commit
even if the other name only becomes free after the advance. Repeat
with both children using the later tip. A commit on the shared branch
cannot justify an impossible creation of that branch.

### Multiple shared intermediate branches

Run the project-folder reference above and these macOS checks.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::multiple_shared renames::shared_intermediates
```

Let two swaps use `bridge` and `relay` temporarily. After the first
swap leaves `bridge`, create the permanent `bridge` from the temporary
`relay`. Move that visitor away and create the permanent `relay` from
`bridge`. Use each intermediate as the source for a swap participant
and a branch in an open chain. Verify both the unchanged checkout
and a checkout that advances the permanent `relay`. Only children of
`relay` should inherit its new commit.

A direct source must still exist when the other name becomes free.
If the visit ends earlier, verify that an intervening branch actually
preserved the requested tip. Reject unsupported cycles and visits at
the wrong commit. Also check reversed branch ordering, archive preview
expiry and restart after both intermediates advance independently.

### Circular creation across three or more shared intermediates

Run the project-folder reference above and these macOS tests.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::shared_cycles renames::multiple_shared renames::shared_intermediates
```

Use `north` and `east` as temporary names in two separate swaps.
During an open chain's visit to `west`, create the permanent `north`
from `west`. Move the visitor away, then create `east` from `north`
and the permanent `west` from `east`. Each intermediate supplies
two children that keep their names. Verify observation and restart
both on `main` and after switching to the permanent `west`.

If the visit ends before `north` becomes free, require an intervening
branch that kept the requested commit. Reject a claim that the expired
visit directly supplied the commit, or a cycle with only wrong-tip
visitors. For moving children, check three distinct commits after
restart and a four-name cycle in both lexical orders. An inactive
cycle must still expire the archive preview.

### Multiple circular creation dependencies

Run the project-folder reference above and these macOS tests.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::multiple_cycles renames::multiple_shared renames::shared_cycles
```

Repeat the three-name cycle with a second set of branches before
observing either group. Check both orders with an unchanged HEAD.
A stale archive preview must expire. Replace one group's source with
a visit at the wrong commit and verify that observation and restart
reject the entire history even when the other cycle is valid.

Link the groups by reusing a temporary name. Check that children
inherit their own parents' commits after restart. Also route six
swaps through one temporary name, start each cycle from its third
visitor and switch between the permanent branches before observation.
All six permanent tips must survive within the existing replay budget.

For three linked cycles, reuse the same temporary name in all three
groups. Commit only on each permanent `north` and leave `east` and
`west` at the original tip. Restart on `blue-old` and restore the
archive. Check each published child's contents against its own
`north` and each replacement seed against its own `east`. Repeat
with commits on both `east` and `north` in each group. Both histories
must fit the same replay budget.

Repeat with no commits after the initial observation. Keep HEAD on
`main` and check that the HEAD reflog is byte-for-byte unchanged. The
old archive preview must expire and a new preview must work. In a
separate run, switch to `blue-old` before restart and verify the restored
checkout, child tips and file contents. Reject a forged source in the
middle group even if the other two groups have matching tips.

Also link three open chains through `shared`, each with two swaps.
Leave all the children in place, switch to a permanent `west` and
verify observation and restart. The daily Node reference still reports
a conflict and leaves the archived registration and checkout intact.

Run the unchanged-HEAD and restart cases with four and five linked
cycles. Vary the order of the groups and check that each replacement
inherits its own source commit. Switch to `red-a` at the older tip
and then `blue-old` at the replacement tip before reopening. Reject
a checkout claiming the deleted owner's tip. With five cycles, forge
the middle group's creation record and verify rejection at observation
and restart. With six cycles, leave all 36 children in place and verify
their tips after switching to a permanent branch and reopening.

### One commit per linked creation cycle

Run the project-folder reference and the focused Rust tests.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::multiple_cycles renames::multiple_shared
```

Build four or five cycles through `shared` between observations.
After creating each group's permanent `north`, `east` and `west`,
commit a different README on `north` alone and return to `main`.
Create children from all three parents. The children of `north`
must inherit their own group's change. The other children must keep
the original tip.

Check preview expiry on return to `main` and restore after switching
to `blue-old`. With five cycles, visit the older `red-a` first. Verify
each published child's file contents after restart. Forge a sibling's
creation source and check that both observation and restart reject it.
Change a published child's creation record to name another group's
`north`. The parents began at the same commit, but their new commits
differ. Reject the mismatched origin.

Repeat with four cycles and 24 children that keep their names. With
six cycles, vary which parent advances in each group. Return to
`red-west` at its new commit and verify all 36 child tips after restart.

### Two commits per linked creation cycle

Run the project-folder reference and the focused macOS tests.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::multiple_cycles renames::multiple_shared
```

Link four or five cycles through a temporary name. First commit on
`east` and then on `north` in each cycle. Check both tips after
restart and restore. Repeat with both commits on `north`. Create a
child at the first commit, switch to the child and back, then commit
on the parent again. Rename the child and reuse its earlier name.
Check that the published child keeps the first commit and a later
child inherits the second. Reject a checkout that names a sibling
while claiming the first child's commit.

With six groups, vary which parent advances twice. Keep the early
and late children at their original names. Verify both tips after
reopening and check the early child's README. Keep the synthetic
repository within the existing 256-entry primary limit.

### Three or more commits per linked creation cycle

Run the project-folder reference and these focused macOS tests.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::multiple_cycles renames::multiple_shared
```

Link at least four cycles through the same temporary name. Create
children at successive commits on a parent and switch to each child
under its original name. Move the first child through a private
holding name to `published` and reuse the original name for another
branch. After restart and restore, check each child's exact commit
and README. Reject a checkout that substitutes another child's tip.

Also advance all three parents in a cycle. With stationary children,
exercise five cycles with three commits each and four cycles with
four commits each. Check every intermediate child after reopening.

### Mixed commit counts across linked creation cycles

Run the project-folder reference and these focused macOS tests.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::multiple_cycles renames::multiple_shared
```

Link five cycles through a shared name. Visit an unchanged parent and
return to main before the other four cycles advance by different amounts
from one through four commits. After restart, verify the exact inherited
tips and file contents of renamed and stationary children. Check that
substituting another child's commit still fails. The Node reference
must preserve the archive and checkout on a restart conflict.

### Interleaved commits across linked creation cycles

Run the project-folder reference and these focused macOS tests.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::multiple_cycles::interleaved renames::multiple_shared::interleaved
```

Advance four linked cycles, then revisit their parents in a different
order. Between commits on other parents, check out an early child at
its original name or a private temporary name. Rename it again and
reuse its original name. Verify both generations by commit and file
contents after restart and restore. Reject a checkout that names a
child from another cycle.

For stationary children, use three rounds of commits. Return to main,
verify the prior archive preview expired and reopen every snapshot.
The Node reference uses unequal round counts and must preserve the
archive and checkout on restart conflict.

### Interleaved commits across multiple parents per cycle

Run the project-folder reference and these focused macOS tests.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::multiple_cycles::interleaved::multiple_parents renames::multiple_shared::interleaved_commits_across_three_parents
```

Advance north in four linked cycles, then east in a different cycle
order. Compare a child that inherits east's initial commit with one
created from north's new commit. Check out the child under a private
temporary name and verify the final names, commit IDs and README
contents after restart and restore. Reject evidence that attributes
a commit to the wrong parent.

For stationary children, rotate through three parents per cycle and
return to the first. Check that the old archive preview expires and
all sixteen snapshots survive reopening. The Node reference alternates
north and east with unequal commit counts and preserves the archived
workspace and checkout on restart conflict.

### Multiple interleaved commits per parent

Run the project-folder reference and these focused macOS tests.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::multiple_cycles::interleaved::repeated renames::multiple_shared::repeated_interleaved
```

In each of four linked cycles advance north, east, north and east,
changing the cycle order between rounds. Start with a checkout of
a child at east's initial commit under a private temporary name.
Visit a first-generation child after north advances again. Check
all seventeen child tips and README contents after restart and
restore, including the initial child after its original name is
reused. Repeat without the initial checkout.

For stationary children, check two commits per parent across four
cycles and three per parent across three cycles. Verify the old
archive preview expires. The Node reference revisits the earlier
children and preserves the archive and checkout on restart conflict.

### New branches as rename sources

On macOS run the project-folder reference test above and this filter.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::fresh_sources
```

Create draft from main, rename it to review, create child from review and
rename review to published. Check out child without ever checking out its
parent. The Rust fixture commits on child and verifies the restored branch,
file and both tips after restart. The daily Node reference still reports
a conflict on restart and leaves the registration archived without events.

The Rust cases also cover a series of inactive moves in reverse discovery
order, a later commit on the parent, a child participating in a swap and
a chain starting at a temporary swap name. A silent round trip can supply
a temporary name before the child checkout. An attached round trip that
only happens later cannot. Circular sources, case aliases and wrong commits
must fail both observation and recovery.

### New branches in chains and swaps

Run the new branch checks above and this macOS filter.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::new_exchange
```

The disposable repository owner creates draft, commits, swaps names with
existing and commits on both histories. The replacement Rust worker
restores on existing and checks both branches' tips and file contents.
Inactive cases put a new branch at each position in an open chain and
verify that the old archive preview expires. Other cases use a moved
source inside the chain or an independent rename to create the new branch.

A sealed log must account for any occupant present at the last read.
Missing, duplicate or circular creation evidence, forced overwrites and
chronologically impossible sources block recovery. The daily Node
reference still reports a conflict and preserves the archived registration.

### New swap participants as branch sources

Run the project-folder reference test above and the following macOS filter.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::swap_sources
```

The owner creates fresh at a different commit from existing, renames fresh
to holding and creates child from holding. After the swap finishes, the
owner checks out child and commits. The replacement Rust worker restores
child and verifies the file and all three tips. The daily Node reference
reports a restart conflict and preserves the archived row without events.

Other cases cover inactive children, stale archive previews, independent
rename chains and two fresh participants. A required move may depend on
a temporary name used by the original occupant before it moved away.
Verify the exact tip in the same sequence of moves as the checkout.
A later attached rename, mismatched tip or circular dependency must
fail observation and recovery.

### Temporary names linking separate swaps

Run this macOS filter and the project-folder reference test above.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::linked_swaps
```

Move parent to parent-temp in the first swap. Create child from
parent-temp, then exchange child and second through child-temp. Finish
the first swap by moving parent-temp to first. Both temporary names are
gone at the next read. The restart fixture commits on child before the
swaps finish and verifies that restoration follows second with the
expected file contents and all four branch tips.

Other cases cover inactive swaps, three linked swaps, a branch that must
move away, and temporary names supplied by existing or new branches.
Reject circular sources, incorrect commits, case aliases and moves first
recorded after the dependent checkout. The daily Node reference reports
a conflict and preserves the archived row without workspace events.

### Reused names linking separate swaps

The same `linked_swaps` filter also covers a child created from first
after parent-temp takes that name. The original first points to main.
The incoming branch points to a different commit on base. Neither swap
needs a checkout. The restart case checks out child, commits on it and
restores the project on second with the child's files and commit intact.

Check the exact source commit and the move that freed first before
accepting its new owner as the source. A final ref alone cannot prove
that the move happened in time. The Node project-folder test checks that
restart still reports a conflict and leaves the archived row unchanged.

### Renamed branches between swaps

On macOS run the project-folder reference test above and this filter.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::bridged_swaps
```

After the first swap, create `bridge` from the new owner of `first`.
Rename `bridge` to `relay`, create `child` from `relay`, then swap
`child` with `second`. No checkout of `relay` is needed. Verify that the
inactive sequence expires the previous archive preview. In the restart
case, commit on `child` before completing its swap and check that restore
follows the commit and file contents to `second`.

Each source must match its exact name and commit before the dependent
branch uses it. The Node reference still reports a restart conflict and
preserves the archived registration without emitting workspace events.

### Returning to an earlier name between swaps

Run the same `bridged_swaps` filter. After creating `child` from `relay`,
rename `relay` back to `bridge` before completing the second swap. The
inactive test checks that HEAD stays unchanged. The restart test checks
out `bridge`, commits on it and verifies that `second` still points to the
commit inherited by `child`.

Other cases revisit an intermediate name before an attached rename and
return twice before observation. Match the actions after checkout when a
name and commit recur. Reject case variants and any source that first
appears in an attached rename after the dependent checkout. A connecting
branch can use a temporary name once its previous owner has moved away.

### Multiple new branches in one observation

Run this filter on macOS alongside the project-folder reference test above.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::multi_exchange
```

Create first from main and second from first, with no intervening read.
Commit on both and swap their names through holding. After restart, verify
the restored branch and both tips and file contents. An inactive chain and
swap in one observation must invalidate an old archive preview.

A new branch can supply its original name and starting commit to a second
participant, including one in a separate chain or swap. The proof must
reach an available source. A future rename, mismatched commit or cycle
of creation records cannot establish that source. The Node reference
preserves the archived registration and emits no events on restart failure.

### Merged local branch deletion

Run the project-folder reference test above and this filter on macOS.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml standalone_deletion
```

The disposable owner switches away and deletes a previously observed branch
using Apple Git. Rust checks branch listing, stale previews, project restore
and archived worktree ownership. A missing worktree branch blocks restore
even if the original base survives. The daily Node fixture continues to
reject reopening after deletion and keeps the project archived.

### Renames alongside merged deletions

Run both the standalone deletion checks and this mixed filter on macOS.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::deletion
```

The owner leaves old/topic, renames draft to published, commits and deletes
old/topic. After restart the Rust worker restores on published. Other cases
combine an inactive swap with two nested deletions and preserve a divergent
renamed branch while deleting a merged sibling. Missing refs or logs alone,
unmerged loss, protected branch loss and packed data block the observation.
The daily Node reference keeps the archived registration and reports a
conflict when reopening.

### Branch deletion and recreation

Run the direct, mixed and daily reference cases on macOS.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --lib -- renames::recreated renames::deleted_names
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs src/main/tauri/devShellProjectFolder.test.ts
```

Delete a merged `topic` and create it again from the same commit. With
no checkout, the previous archive preview still expires. Also switch
away from `topic`, delete it, rename `draft` through `topic` to
`published`, then recreate `topic`. Commit under both later owners.
Restart must restore the new `topic` and preserve the separate commit
on `published`. Repeat with an inactive swap and equal tips.

Reject a one-sided replacement, unmerged loss, an unknown creation
source or a return to the old tip after the new owner advances.
The daily Node shell keeps the project archived and the checkout
intact on restart conflict, even when the branch name is unchanged.

### Borrowing newly created branch names

Run the mixed creation tests and the following checks on macOS.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml renames::created_names
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs src/main/tauri/devShellProjectFolder.test.ts
```

Move `draft` through `future` to `ready`, then create `future` from
`ready`. Even when HEAD stays unchanged, the old archive preview must
expire. On restart, check that commits made under the borrowed name
and commits made by its new owner stay on their respective branches.

A swap and a second borrower can both use the name before creation.
Once the new branch owns it, reject any further temporary visit.
Check the new branch's source even if no checkout visits it. Reject
case and path aliases. The daily Node reference keeps the checkout
and archive intact and reports a restart conflict without emitting events.

### Borrowing deleted branch names

Run the mixed deletion checks above, then exercise the temporary visits.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml renames::deleted_names
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs src/main/tauri/devShellProjectFolder.test.ts
```

Delete the merged branch `retired`, then rename `draft` through `retired`
to `ready` before the next observation. The inactive moves leave HEAD
unchanged and expire the old archive preview. When HEAD visits `retired`,
check that only the original sealed tip can account for visits before
deletion. Once a rename takes the name, the old owner cannot return.
Check commits under the borrowed name against the surviving branch log.

The swap fixture also reuses the name for a newly created branch. Verify
both borrowers retain their own commits. Reject unmerged deletion and
case or path aliases. The daily Node reference still reports a restart
conflict, preserves the archive and final checkout, and emits no events.

### External local branch renames

Run the project-folder reference test and this macOS filter.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames
```

The owner renames a previously observed active or inactive branch in a
disposable repository. Rust checks dirty files, divergent tips, stale
previews, reopening and switching after a rename. Tests also change reflog
evidence, overwrite a destination and rename protected branches. The daily
Node fixture retains its existing rejection of reopening after a rename.

The same filter covers repeated moves between observations, including a
return to the original name and commits before, between and after moves.
The tests check that a stale preview cannot be reused and that a forged
parent sequence fails even if the two logs agree. The daily Node reference
also rejects reopening after a rename back to the original name.

The `primary::commits::renames::switches` subset switches between existing
branches during the sequence. It checks commits on both branches, inactive
renames, stale archive confirmations and project restore after restart.
It also changes a checkout record, an unrelated branch's commit log and
the index in separate disposable repositories to verify rejection.

The `primary::commits::renames::multiple` subset follows several renamed
branches through one observation. It checks equal tips, independent commits,
switches, restart, a return to an earlier name and shared directories.
An invalid second history must block the entire observation. The Node
reference test preserves the daily shell's refusal to reopen after two moves.

The `primary::commits::renames::swaps` subset exchanges two names through a
fresh temporary name. It covers active and inactive swaps, equal and
divergent tips, commits and switches during the exchange, stale previews
and project recovery. Altered logs and incomplete exchanges must fail.
The daily shell still refuses to reopen after the swap.

### Larger branch rename cycles

Run the external rename checks above and the focused macOS filter.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::cycles
```

The owner rotates three, four, five and twelve names in disposable Apple
Git repositories. Tests cover restart with divergent tips, commits and
switches during a rotation, stale previews with equal tips and reversing
a cycle while retaining staged and unstaged changes. A rotation and a
swap can share a temporary name. The negative cases exercise
protected names and altered
reflog evidence. The daily Node reference still rejects reopening.

### Independent branch rename cycles

Run the focused Rust tests on macOS and the daily Node reference test.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::disjoint
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs src/main/tauri/devShellProjectFolder.test.ts
```

The disposable repository owner interleaves a three-branch rotation and
a swap. The Rust worker restores the project on the last checkout and
verifies commits made while both cycles were in progress. Three inactive
swaps invalidate an archive preview even when HEAD and all tips stay
unchanged. A forged log in the second swap blocks the whole observation
and restart. The daily Node reference retains the archived
registration and reports a conflict on restart after two interleaved swaps.

### Temporary name reuse across swaps

Run the `disjoint` and project-folder checks above and the following filter.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::linked_swaps
```

Move `alpha` to `hold`, commit, switch to `gamma` and move `hold` to
`waiting`. Now rename `gamma` to `hold` and commit again. After both swaps
finish, restart must restore the second commit on `delta` and preserve the
first on `beta`. The swaps can overlap as long as only one branch holds
the temporary name at a time.

Replay cycles together when they share an exact temporary spelling, even
when a middle swap links two others through different names. Still reject
overlapping ownership, case variants and parent/child path collisions.

### Mixed cycles and independent branch renames

Run the mixed cases on macOS and compare the daily shell's response.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::mixed
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs src/main/tauri/devShellProjectFolder.test.ts
```

The repository owner rotates three branches while renaming draft through
review to published/topic. Checkouts and commits cross between the two
histories. On restart the Rust worker restores the project on published/topic
and preserves the separate commit on gamma. A second fixture combines an
inactive swap, a rename and a round trip. The old archive preview expires
even though HEAD has no new records.

A forged independent log, an overwritten destination or simultaneous
ownership of a temporary name blocks the observation. The Node reference
still reports a conflict after a swap and an independent rename, keeps
the project archived and emits no workspace event.

### Temporary name reuse in standalone renames

Run the rename suite and project-folder reference test below. The Rust
cases are in `multiple`, `mixed`, `fresh_sources` and `bridged_swaps`.

Move `alpha` through `shared` to `first`. Then move `beta` through
`shared` to `second`. The two histories have separate endpoints, but
their intermediate moves must fit one order with a single owner of
`shared` at a time. The same rule applies when a standalone branch
shares a temporary name with an open chain or swap.

Check that the second owner can inherit the first owner's commit before
taking the name. Reject overlapping ownership, case variants and
parent/child path collisions during observation and restart. The Node
reference still leaves the project archived after a restart conflict.

### Borrowing original and final branch names

Run the rename suite and project-folder reference below. The Rust cases
in `endpoints` and `fresh_sources` cover existing and newly created branches.

Move `alpha` to `away`. Rename `beta` through `alpha` and `published`
to `ready`, committing under each borrowed name. Then rename `away`
to `published`. After restart, check that the temporary owner's commits
remain on `ready` and that a later commit on `published` stays separate.

During a swap, a third branch can use a name between the outgoing and
incoming owners. Require a consistent order across HEAD and all participating
branch logs. Reject overlapping visits and case or path aliases on refresh
and restart. An inactive visit still invalidates a stale archive preview.
The daily Node reference keeps the archive and checkout intact on conflict
and publishes no workspace events.

### Open branch rename chains

Run the rename suite on macOS, including the mixed cases, and compare
the daily shell's response.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs src/main/tauri/devShellProjectFolder.test.ts
```

The owner moves alpha to new/topic, beta to alpha and gamma to beta.
After switches and commits the replacement Rust worker restores the
project on beta. The fixture checks each branch's commit and file contents.
Other cases combine chains with an independent rename or a closed swap.

The first destination must be fresh and the last source must stay vacant.
The observer rejects forced overwrites, recreated sources, overlapping
ownership, forged branch logs and missing attached HEAD records.
The daily Node reference reports a conflict and keeps the project archived.

### Temporary name reuse in open chains

Run the rename suite and project-folder reference test above. Rename
`alpha` to `shared`, commit and switch to `beta`. Move `shared` to
`waiting` before renaming `beta` to `shared`. Commit again and rename
the checked-out branch to `alpha`. Finish by moving `waiting` to
`published`. After restart, restore must follow the second commit on
`alpha` while `published` retains the first commit.

The same branch may revisit its own temporary name. Separate open chains
and swaps can take turns using an exact spelling. The mixed cases check
that a new branch can inherit an earlier owner's commit and that inactive
moves invalidate an archive preview. Reject a history in which the first
owner still needs the name when the second one claims it.

### Indirect moves in open rename chains

Run the focused checks on macOS and the full rename suite above.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::indirect
```

In the restart fixture, beta moves to review/middle. Gamma passes through
review/last and takes beta while the original owner is still in transit.
The original beta later moves through ready to alpha. The worker restores
the project on published and the test checks all three tips and files.

An equal-tip checkout can refer to either owner of a reused name. The
next checkout can resolve which one was attached. Tests also cover stale
previews, altered HEAD records, an impossible return to the prior owner
and intermediate names that collide across histories. The daily Node
reference still keeps the registration archived and reports a conflict.

### Multiple intermediate names in closed cycles

Run the focused rotation cases on macOS and compare the daily reference.

```sh
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::indirect_cycles
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml primary::commits::renames::disjoint
./node_modules/.bin/vitest run --config scripts/runtime-parity/vitest.config.mjs src/main/tauri/devShellProjectFolder.test.ts
```

The repository owner moves alpha, beta and gamma through five temporary
names and commits on each history. The replacement Rust worker restores
the project on alpha. The test checks the three final tips and files.
A swap through three temporary names also invalidates an archive preview
when HEAD stays unchanged and both tips match.

Each closed cycle needs at least one fresh intermediate name of its own.
A second cycle cannot borrow evidence from the first. The observer rejects
case and path conflicts and missing or altered HEAD records.
The daily Node reference reports a conflict and keeps the project archived.

### Temporary name reuse within a swap

Run the `indirect_cycles` and project-folder checks above. Move `alpha`
to `shared`, then to `holding`. Move `beta` through `shared` to `alpha`
and finish by moving `holding` to `beta`. The same spelling can recur
within one closed cycle if the previous owner has already left. In the
restart fixture, both owners commit while each holds `shared`. Restore
must preserve both tips and show the second owner's file on `alpha`.

The negative fixture removes the move to `holding` from the log. Each
branch history looks consistent alone, but both would need to occupy
`shared` at once. Observation and restart must reject that sequence.
