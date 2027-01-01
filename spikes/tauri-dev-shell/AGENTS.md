# Tauri daily development shell

Run npm run dev from the root. This local derivative exposes only the synthetic session. The PTY is a real shell. Historical fixture and imported-profile guidance below documents the original safety boundaries and does not authorize any additional launch modes. Production remains NO-GO.

## Phase 1 Rust prototype

The daily broker statically selects DailyBackend for ping, ordinary stream opening and cancellation. Keep specialized authorization and cleanup paths intact. The candidate session and macOS helper are test-only. Never add a renderer flag, environment switch or extra capability to activate them. Run the locked Cargo filters `runtime::session` and `runtime::isolation` plus `npm test -- spikes/tauri-dev-shell/src/transport.runtime.test.ts` after boundary changes. The latter Rust filter launches the two ignored subprocess entries itself.

Keep sandbox-dependent and crash-sensitive execution in a supervised Rust process when it migrates. Preserve authenticated directional bounds, per-generation OS denial probes, single ownership and no write replay. See the [Phase 1 decision and limitations](../../reports/rust-sidecar-phase-1-implementation-report.md).

## Phase 2 Rust storage

The private macOS helper now boots a synthetic Git profile and a serialized SQLite worker before answering ping. Keep the database, owner lock and immutable checkout bound to the same profile until the last worker exits. Admit only a newly created empty database or a cleanly closed database from the preceding worker generation. Reject side files, substitutions and future schemas before writes. Never use the profile cleanup routine on user workspaces.

Mirror the TypeScript registry in `src-tauri/src/runtime/storage/migrations.rs`, including duplicate version entries, probes and per-step transactions. Keep manual interruption recovery and status updates inside one transaction before Ready. Explicit Resume remains the only continuation path. Run the [storage compatibility checks](../../scripts/runtime-parity/README.md#rust-storage-and-startup-recovery) on Node 22. The daily launcher still uses Node. See the [Phase 2 report](../../reports/rust-sidecar-phase-2-implementation-report.md).

## Phase 3 Rust reads and settings

Keep `runtime/reads` and `Operation::Service` test-only. Only the trusted session
may supply internal envelopes. Use the store lane and typed reply collection.
A settings change and its event share the same owner. After an ambiguous write,
collect a fresh effective or project snapshot before writing that layer again.
Preserve the original file pins, offline commit witnesses and one-use leases.
A matching Cancel can preempt a queued completion even at normal capacity.
Discard proposals on document replacement. Keep private fixture grants separate.

Run the [read comparison](../../scripts/runtime-parity/README.md#rust-reads-and-settings)
after service changes. Check the embedded settings defaults and analytics catalog
against the TypeScript reference. Never regenerate expected values to mask a difference.

## Phase 4 Rust workspace prototype

The test-only Rust session owns the disposable Development checkout and up to 16 additional managed workspaces. Run Git through
`runtime/workspace/process.rs` with an open directory and trusted arguments.
Capture refs, clean status and Combined before handoff. Keep the original
snapshot across worker recovery. A refresh never grants permission to run Git.
Reject unexplained changes to registration, file identity, HEAD, refs or worktree pointers.

Require receipt of an owner-bound preview before Keep or Delete and receipt of a Combined
list before selecting a file. A newer Refresh retires the previous list even
if the queue is full. Keep both confirmations out of recovery. A retained archive
preserves the linked checkout and registration. Delete removes only a verified clean linked
checkout. Preserve the branch and reserve its original slug for restore.

For Create, Delete and Restore, sync managed.intent before Git. Use only the
session's in-memory plan, pinned roots and verified snapshots. Never derive
authority from journal contents or display paths. Check raw ownership before
SQLite commit. Publish only after settlement. On worker restart, compensate
uncommitted additions and finish an interrupted removal when the checkout
is gone. Preserve uncertain evidence and refuse startup on mismatch. A live
SQL rollback after removal recreates the checkout from its retained branch.
Retire launch Combined evidence on any Git metadata change.

Project-folder registration is metadata only. Use the pinned primary repository
for storage and the workspace sentinel for display. Permit one active project
row and multiple archived rows. Never add the primary to the managed registry,
grant it terminal access or remove it during archive. A preview binds the full
row and current settings even when deletion is always false.

Reconcile the session's project registrations against a closed SQLite snapshot
before managed or rename recovery. Accept only the recorded pre-commit or
post-commit state. Recheck raw project paths and claims inside transactions
that can change workspace rows. A forged archive must block Git cleanup.
Between operations the primary may have edits, ordinary single-parent commits
and switches between attached local branches descended from the seed. Verify
loose objects and replay matching HEAD and branch reflogs before accepting
new tips. Protect the seed workspace and managed branches throughout. Check the full
snapshot before and after status, including ignored files. Never refresh a
pending Git intent or the launch Combined evidence from primary changes.
Bind previews and buffered workspace replies to the observed checkout revision.
Create and restore follow the verified branch. Archive preserves the index,
working files and last registered branch. Never switch on behalf of a request.

Creating a local branch without checking it out leaves no HEAD reflog entry.
Creation may accompany independent renames and merged deletions. Verify
a named source against its sealed tip, an attached tip or a proven move
under that exact name. A source named HEAD must have been attached.
At first checkout, use only moves already witnessed or reachable without
skipping a commit or moving the attached branch. An earlier temporary
name can still prove a creation after its owner has moved on. For a branch
never checked out, check named sources after all moves finish.
When several branches are created before a read, follow each creation
record by exact original name and initial commit to a verified source.
If a branch was deleted and recreated, its previously verified tip can
supply a distinct child before deletion. The replacement may then start
from that child or a descendant in the creation chain. Require the exact
old name and tip, validate the replacement separately and reject direct
self-sources and cycles without independent evidence.
A later commit on a new parent requires its own HEAD
evidence. Validate each intermediate log and final ref even when no
checkout visits that branch. New branches invalidate archive previews
even when the current branch and files stay unchanged.
A rename can use the exact name of a later creation temporarily. Require
every borrower to leave before the new owner takes the name. Verify the
creation source, log and final ref independently of those visits, even
when both owners have the same tip or the new branch stays inactive.
Run the [recreated parent checks](../../scripts/runtime-parity/README.md#creation-chains-through-a-recreated-parent),
the [temporary name checks](../../scripts/runtime-parity/README.md#borrowing-newly-created-branch-names),
the [standalone branch checks](../../scripts/runtime-parity/README.md#standalone-branch-creation)
and [creation chain checks](../../scripts/runtime-parity/README.md#branch-creation-chains).

Observe a deleted local branch only if the previously verified tip remains
reachable from the final attached HEAD. Require paired ref and reflog loss,
unchanged config bytes after Git replaces the file and the exact empty
packed-refs header. Protect main, the current branch and registered worktree
branches, including archived ones. A project folder follows the surviving
checkout on restore. Never issue a branch deletion for a project request.
Renames may accompany independent deletions in one observation. Exclude
only proven rename sources from the deletion checks. Validate every visit
to a subsequently deleted branch against its previously sealed tip.
Without its reflog, reject new commits on that branch. A surviving renamed
branch can keep its own divergent history.
A surviving branch may borrow a verified deleted name as an intermediate
step. Allow visits to the sealed owner only before the first move into
that name. After that move, verify every visit and commit against the
borrowing histories. Keep the original deletion checks in force.
If Git deletes and recreates an exact name, require both a replaced ref
and a fresh reflog. Verify the old tip's reachability and the new creation
independently. A final checkout under that name belongs to the new owner.
Any temporary visits must fit between deletion and recreation.
Run the [recreation checks](../../scripts/runtime-parity/README.md#branch-deletion-and-recreation),
the [deletion checks](../../scripts/runtime-parity/README.md#merged-local-branch-deletion)
and [deleted name checks](../../scripts/runtime-parity/README.md#borrowing-deleted-branch-names).

Reserve space before writing Git intents. Pin the source commit in each
managed intent and pass its ID to Git on creation. Check the linked index,
files and executable modes against that tree. Restore from the workspace
branch even when the base has advanced. Keep profiles
with externally changed primary content out of automatic cleanup. Run the
[checkout and commit checks](../../scripts/runtime-parity/README.md#new-commits-and-divergent-branches).

For external renames, match previously observed logs by inode before
replaying HEAD. A branch created and renamed between observations has
no sealed log. Require a single creation record and derive its original
name from the first rename. Check the source by its first use, or at
the end of replay if unused. An independently renamed new branch can
supply an exact temporary or final name and commit before its first checkout.
Verify the parent creation first. Keep speculative probes bounded by the
next checkout. A required source can precede a silent round trip only if
all later HEAD records still match. Reject circular dependencies.
Run the [new branch source checks](../../scripts/runtime-parity/README.md#new-branches-as-rename-sources).

A new branch can start at a previously occupied name only after a
verified deletion. If it then moves, require both original files to have
disappeared and the final ref and log to have new identities. Verify the
old tip remains merged and the new log starts with its own creation.
An attached original must switch away before its replacement can commit,
move or supply a new tip. With multiple replacements, a deleted name
may be borrowed before its new owner exists. Require that owner to wait
until the borrower leaves. A temporary source must have held the exact
tip in the same replay order before a dependent branch uses it.
A fresh branch can share a chain or swap with a recreated branch.
If a mover temporarily uses the fresh branch's starting name, verify
the visit and the fresh creation separately. Only a previously observed
branch can supply a tip from before deletion.
When a direct source and a reused starting name are in the same
exchange, require a point when the source held the exact commit and
the starting name was free. An attached commit can end that interval.
An intermediate branch can retain a commit after its source moves.
Check when the intermediate name became available and whether the
immediate parent still held the requested commit when the child could
be created. A later commit on that parent does not invalidate a child
already created from its earlier tip.
When several chains or swaps use the same intermediate, replay its
temporary users, creation source and dependent moves together. A
matching commit links the histories. Each child still needs a feasible
creation in the same order of moves.
Two shared intermediates may name each other as sources when an
earlier visit supplies the first creation. Retain that evidence in
the same replay order through checkout and final validation. Verify
both permanent refs and logs and reject cycles without a proven source.
Trace every permanent creation at a borrowed name, even when its
children keep their original names. For cycles of three or more shared
intermediates, require a feasible starting commit and verify the order
of all visits and creations together.
When several cycles share temporary names, require a single feasible
order that supplies every cycle. Reject the whole observation if any
cycle lacks evidence or replay exceeds its budget.
A final rename can wait when nobody else needs its old name and
the destination supplies no creation. Replay it when the destination
is requested and verify every remaining move before accepting history.
When no commits separate observations, verify every cycle even if
HEAD never moved. A stale archive preview must still expire. Check
restart after a switch to a branch at the same commit.
Exercise four or more linked cycles with moving and stationary
children. Keep the replay budget independent of the number of cycles.
When one branch advances in each linked cycle, verify children at
both the earlier and later commits within their own groups.
A child created between two commits can retain the earlier tip
through checkout and rename. Validate its original name, exact
creation source and checkout record before accepting a reused name.
For children from successive commits, verify the exact parent and
commit before following a child through any intermediate names.
Vary commit counts independently across linked cycles. A checkout of
an unchanged parent can precede advances in other cycles. Validate
every checkout and commit in order, including that first visit.
When commits alternate between cycles, track child checkouts by exact
parent and commit through private temporary names. Verify the moves
in order before accepting the final name.
When several parents advance in each cycle, verify children inherited
from both initial and later tips. A sibling's advance cannot establish
a child's source.
When each parent advances repeatedly, verify earlier children after
later commits. Include a first checkout under a private temporary
name and prove the move before accepting that checkout.
Run the [repeated commit checks](../../scripts/runtime-parity/README.md#multiple-interleaved-commits-per-parent).
Run the [multiple parent checks](../../scripts/runtime-parity/README.md#interleaved-commits-across-multiple-parents-per-cycle).
Run the [interleaved commit checks](../../scripts/runtime-parity/README.md#interleaved-commits-across-linked-creation-cycles).
Run the [mixed commit checks](../../scripts/runtime-parity/README.md#mixed-commit-counts-across-linked-creation-cycles).
Run the [multi-commit checks](../../scripts/runtime-parity/README.md#three-or-more-commits-per-linked-creation-cycle).
Run the [two-commit checks](../../scripts/runtime-parity/README.md#two-commits-per-linked-creation-cycle).
Run the [one-commit checks](../../scripts/runtime-parity/README.md#one-commit-per-linked-creation-cycle).
Run the [multiple cycle checks](../../scripts/runtime-parity/README.md#multiple-circular-creation-dependencies).
Run the [circular creation checks](../../scripts/runtime-parity/README.md#circular-creation-across-three-or-more-shared-intermediates).
Run the [multiple intermediate checks](../../scripts/runtime-parity/README.md#multiple-shared-intermediate-branches).
Run the [shared intermediate checks](../../scripts/runtime-parity/README.md#shared-intermediates-across-chains-and-swaps).
Run the [indirect creation checks](../../scripts/runtime-parity/README.md#indirect-creation-in-mixed-chains-and-swaps).
Run the [multiple mixed checks](../../scripts/runtime-parity/README.md#multiple-mixed-chains-and-swaps).
Run the [mixed branch checks](../../scripts/runtime-parity/README.md#mixed-fresh-and-recreated-branches).
Run the [multiple recreation checks](../../scripts/runtime-parity/README.md#renaming-multiple-recreated-branches)
and the [recreated branch rename checks](../../scripts/runtime-parity/README.md#renaming-a-recreated-branch).

A final name occupied by a different branch requires that owner to move away. A second
verified move must account for any reuse of the original name. Require
both refs and logs to agree. During replay, a new branch cannot supply
a vacancy before its creation source becomes available.
For multiple new participants, follow creation records by exact original
name and starting commit. Require an independently verified source before
propagating that evidence across chains or swaps. Keep proofs that depend
on a particular ordering of inactive moves local to that replay candidate.
A new swap participant may supply an independent child before checkout.
Prove the parent against the same replay candidate as the child. Keep the
child pending while checking its parent. Only expose all the new owner's
named tips to inactive children after the entire exchange is verified.
When a temporary or final name in one swap supplies a creation in another,
link the histories only on an exact name and commit match. Require the
supplying move in the same replay candidate before using the dependent
branch or freeing its name. For a reused name, preserve evidence for
the original tip. Prove that the original owner moved away before
using the incoming tip. Reject cycles involving creation and vacancy
dependencies. If a newly renamed branch connects two swaps, verify
its creation and each supplying move in the same history. Preserve name
and path collision checks across the three logs. Keep unrelated swaps independent.
The connecting branch may revisit its own exact names or use a temporary
name that either swap has vacated. Match the attached actions after
checkout and account for every remaining inactive move, even if the
branch already has its final name.
Run the [return checks](../../scripts/runtime-parity/README.md#returning-to-an-earlier-name-between-swaps),
the [renamed branch checks](../../scripts/runtime-parity/README.md#renamed-branches-between-swaps),
the [linked swap checks](../../scripts/runtime-parity/README.md#temporary-names-linking-separate-swaps),
the [swap source checks](../../scripts/runtime-parity/README.md#new-swap-participants-as-branch-sources),
the [multiple participant checks](../../scripts/runtime-parity/README.md#multiple-new-branches-in-one-observation),
the [new branch rename checks](../../scripts/runtime-parity/README.md#branches-created-and-renamed-between-reads)
and [mixed chain and swap checks](../../scripts/runtime-parity/README.md#new-branches-in-chains-and-swaps).

Keep each branch's history separate even when tips match. Verify
each prefix and every intermediate name, including a return to the original
name. Reject ambiguous aliases and parent/child collisions across histories.
Independent renames, round trips, open chains and closed cycles may
share an observation. For an open chain, require a previously vacant
destination and a final source that remains vacant in both refs and
reflogs. Open chains and closed cycles may use multiple fresh intermediate
names per branch. Each move immediately frees its source. Another branch
can take that name before the original reaches its destination.
Require at least one intermediate move in each closed cycle. Multiple
branches may be in transit at once. A branch may revisit a temporary
name or take it after another branch vacates it. Replay standalone
renames, chains and cycles linked by shared temporary names together.
Each must still establish its own vacancy. Require exact spelling and
exclusive ownership at every move. Reject case and path aliases.
Keep unrelated histories independent.
A temporary visit to an original name must follow its owner's departure.
A visit to a final name must end before the final owner arrives. If the
name serves both roles, enforce both boundaries in the same replay.
Run the [endpoint checks](../../scripts/runtime-parity/README.md#borrowing-original-and-final-branch-names),
the [standalone checks](../../scripts/runtime-parity/README.md#temporary-name-reuse-in-standalone-renames),
the [open-chain checks](../../scripts/runtime-parity/README.md#temporary-name-reuse-in-open-chains),
the [cross-swap checks](../../scripts/runtime-parity/README.md#temporary-name-reuse-across-swaps)
and [single-swap checks](../../scripts/runtime-parity/README.md#temporary-name-reuse-within-a-swap).
Advance inactive moves only as needed for a vacancy, checkout or completion.
Never skip a commit or silently move the attached branch. When tips match,
keep both possible owners of a reused name until HEAD resolves the choice.
Derive each chain or cycle from the verified logs. Track possible positions
separately for unrelated groups and check both sides of every checkout against HEAD.
Every history must finish and every commit must be accounted for before
accepting any change. Matching final names or tips alone is insufficient.
A shared ref directory may be recreated only when all its branches moved.
Require paired HEAD records for each attached rename. Verify
ordinary commits against the branch attached at that step, its log and
the parent chain. Allow switches to previously verified local branches.
An inactive move preserves the branch tip and adds no HEAD record. Do not
consume a commit while matching inactive moves to a later checkout.
Revalidate the index even when a switch moves no branch tip.
Reject protected names, overwrites and unrelated Git changes.
Run the [rename checks](../../scripts/runtime-parity/README.md#external-local-branch-renames).

An app-issued rename may move only the linked Development feature ref. Pin and sync
the exact intent before Git. Check the registration and both protected branch
aliases inside the SQLite transaction. Accept only the expected ref, metadata
and reflog changes. Use the committed SQLite branch for compensation on worker
restart. Never replay a forward move or emit an event during recovery. Keep
uncertain roots and journals for diagnosis. Any actual ref move invalidates
the original Combined capture, including compensation and renaming back.
See the [workspace checks](../../scripts/runtime-parity/README.md#rust-workspace-and-git).

## Boundary rules

- Ordinary Project Folder uses the launcher-owned primary checkout. Keep its real path
  in Node. Validate its original identity before recovery, exclude it from the managed
  journal, PTY and worktree registries, and never delete it on archive. Recheck attached
  HEAD and active ownership even on retained restore. Archive preview is single-use
  and always keeps the checkout. Scope events to the original operation and registration.
  A lost reply requires fresh list/detail reads. Never replay writes after a restart.
  Send the private `workspace_retire` frame on document retirement and scope
  replacement reads before waiting on SQLite. Recheck the owner immediately
  before commit. Reject linked, oversized or replaced recovery files, occupied
  refs and inconsistent worktree pointers. Validate directory identity before
  reading entries, including a swap that restores the original name.
- The private comparison needs separate one-use proof for registration, location and chat.
  Keep the original two enabled menu entries, the visible offline clone restriction and the
  real local registration lifecycle. Confirm persisted state before releasing the peer.
  A scripted picker response cannot substitute for a real AppKit walkthrough.
  Keep fault injection, copied databases and Rust Anything outside ordinary resources.

- Ordinary offline chat shares the original checkout grant. Keep it distinct
  from every exclusive chat fixture. Only Development may bootstrap one
  manual tab and manage up to eight. Require fresh tab and history reads
  for each edit, Send or Resume. Capture the Stop target before waiting.
  Never enable chat on a replacement checkout or feed. Preserve active
  terminal and workspace ownership separately. Reconcile abandoned manual
  turns before serving traffic. Keep all proof and crash controls private.
- Ordinary Development allows one explicitly added offline example per
  disposable launch. Only Node may construct it or derive pending seeds
  from the exact committed response. Bind each action to one ordered read,
  feed, generation and checkout. Keep the original source digest private
  across restarts. Clear and detach are irreversible. Charge hidden rows
  against capacity and never treat a retained seed as permission to act.
  Keep the visible example draft-only and refuse orphaned seeds. Only
  a fresh child grant can authorize the explicit first message. Bind it to
  the exact retained source, empty child, ordered read, Node revision,
  checkout, document and generation. Commit the scoped claim before the
  first turn. Only the winner can use the parent tuple. Never rearm a
  spent seed. An empty spent tab requires a new ordinary Send.
- Check child session ownership before masking the tuple. Pin original
  child owners and retained witnesses across clear, detach and restart.
  Require child authorization even if its handle is missing. Continue or
  Resume from that child's visible rows only. Clearing the child ends
  continuity. Reject rollback after observed progress. Keep the standalone
  execution fixture and its provider controls isolated.

- For ordinary arm64 workspace review, prepare the private manifest after
  seeding and before launching a terminal. Preserve the original digest
  through restarts. Never trust a renderer path, a mode name or SQLite alone.
  Revalidate the original checkout and registration on each read. Only the
  launcher may collect Git observations for this view. Never run Git for a
  review request against the mutable worktree. A refresh cannot reseal it.
- Keep separate Files, area Git and Combined tickets tied to the current main feed and
  sidecar session. Require a current listing before either preview. Revoke
  on replacement and ignore stale completions. Keep debug comparison actions
  inside the feature build and require the actual preview and refresh before
  accepting a successful row. Preserve the ordinary smoke's original scope.

- Capture the combined HEAD-to-worktree observations before PTY handoff.
  Authorize only the fixed uncommitted query and a destination in its latest
  accepted list. Verify exact replies against the original launcher evidence
  in Rust. Only a fresh list can start a replacement sidecar. A richer
  combined-only verification checkout must never authorize Files, area
  review or chat in Rust or Node, including after a restart. Keep recipe
  construction and fault controls out of ordinary launch paths.
  Check the pinned file descriptor, path and parent before reading any bytes
  and again after the read. Compare the second capture with the first before
  opening each entry. Keep the original onboarding membership and identities
  across sidecar restarts. Combined requires the original change times and
  both seeded SQLite creation times at admission and delivery. Preserve the
  separate legacy registration checks for restored original inodes.
  On sidecar exit retire the displayed list through
  the matching private feed even when the list granted no preview. A late
  notification must leave a newer Refresh intact.

- Only standalone `--fixture-git-staging` may move whole files in the
  synthetic checkout. Preserve the Tauri 32 read-only grant. Pin the sealed
  original and pre-store the worktree blobs before spawning. Restrict writes
  to the two literal alternate indexes and their locks. Node verifies the
  entire inactive index. Only Rust may publish it under the current feed,
  generation, list ticket and revision, then send one scoped `diff:changed`.
  Never infer a winner from disk, remove a foreign lock, retry a move or
  accept a replacement owner. Recover with an explicit list or fresh launch.

- Tauri 32 uses a distinct standalone `--fixture-git-workbench` grant.
  Reuse the sealed checkout and inherited Git sandbox. Admit only the four
  bootstrap reads plus `git:workingChanges` and `git:fileChange`. Authorize
  the exact area and destination from the current list, feed and generation.
  Invalidate both lists before Refresh and on owner loss. Only a new list
  can restore preview authority. Never enable the diff grant or stage proof
  code. The index and database must remain unchanged through cleanup.

- Tauri 31 grants only the four baseline reads and `diff:menu`, `diff:query`
  and `diff:fileQuery` in standalone `--fixture-diff`. Seal the repository,
  linked worktree and copied database before handoff. Never learn a replacement
  seal on restart. Keep Git inside the read-only sidecar sandbox, including
  every child. Preserve the feed, generation, ticket and current-list checks.
  Keep diagnostics free of patches and local data. The Rust comparison crate
  is verification-only. Never stage its bindings or recordings.
- In the packaged diff, workbench and staging smokes, an occluded WebView
  can have a full-width Monaco container with an unpainted original column.
  Preserve recorded errors first. Return 250 while hidden and request focus
  only on transition into that state. Keep the same action and deadline.
  A visible view must still prove both column positions and painted lines.

- Tauri 30 pins the standalone `--fixture-chat-fork-stream` marker with
  viewer and stream grants. Restrict Fork to the original completed Delivery
  turn and execution to Delivery and its single child. Bind each private
  start intent to fresh tab and history reads, feed, generation and context.
  A seed is usable only through the workspace-scoped repository claim.
  Commit it separately before admission. A crash can leave a consumed empty
  child. Never replay the claim or write a source handle into child history.
- A missing child handle uses only bounded selected-tab text in Node.
  Keep the fork proof and failure selectors out of regular launches. Check
  copies of the database and WAL at the restart barrier and after exit.
  Retain process ownership through shutdown and remove the disposable tree.

- Ordinary Send and Resume spend the target tab's alternatives and all
  general edit grants. Allow up to two jobs in distinct tabs. Each must
  be an ordinary job, verified child continuation or authorized first
  Send. A first Send can share with an ordinary job. Sharing with an
  established continuation requires firstWithEstablished or
  firstWithFirstAndEstablished and the continuation’s paired action.
  Two pending children need reciprocal firstWithFirst or
  firstWithFirstAndEstablished authority. Use exactly one positive
  permission per action. Pin the original pending rows and visible
  source before spending either grant. Each child claims only its own
  seed. Match the complete winner before committing. Never replace a
  reserved peer or upgrade permissions on refresh. Require a fresh read
  after release. If either job still lacks a verified insertion when
  confirming an active close, discard the close. A later insertion
  cannot revive it. Bind the established
  predecessor and the first job’s original source separately. Keep
  evidence for each inserted turn when a long-running stream outlives
  multiple siblings. Never infer ownership from a detached row alone.
  Keep the first role until verified release, even after capture. Siblings of
  the same example must prove separate claims and distinct sessions.
  Bind each commit to its request and turn before publishing status.
  Never pass private commit evidence to the WebView. If the checkout
  loses its seal, stop delivery for both jobs. With the original launch
  marker intact, accept only matching private receipts and status edges
  to finish accounting for bound jobs. A later successful checkout check
  must never reopen delivery for those jobs. Keep missing-session recovery
  exclusive. Reserve capacity before the irreversible claim. The claim
  alone has no turn or working edge. Verify claim, insertion, capture
  and settlement separately. Preserve exact ownership after detach.
  If only the claim committed, reconcile before offering fresh ordinary Send.
  Determine lineage before projecting private tuples. Reserve handle growth.
  Capture by exact owner, turn ID and index even after a sibling appends.
  A read can see that row before its started frame. Verify the frame once
  against the same run and preserve prior event and ownership witnesses.
  Count reservations against retained quotas, including pending prompts.
  Bind edits to the live ordered membership and retire the whole read
  on mutation. A confirmed active close can detach only its verified
  terminal turn's conversation. Other edits require an idle workspace.
  Keep working until the last job finishes and reconcile every abandoned
  owner before serving traffic. Never grant rights from projected nulls.
  Serialize edits with stream admission in Node. Confirm a terminal turn
  before detaching it. Bootstrap the final replacement in the same transaction
  as close. Validate and count detached turns and events against all quotas.
  Exclude them from the visible history and preserve global index gaps.
- Ordinary clears share that single-use read. Reserve a different native
  token for each eligible live tab and one for the workspace. Bind to the
  checkout, feed, generation and committed rows. Keep tokens out of Node.
  Preserve pending readback across a restart without restoring authority.
  Node checks the entire ledger under the guard, including old stamps and
  events. Only mark unreverted targets. A workspace clear includes detached
  rows. Return only their availability to Rust. Never use cleared history
  for recovery or titles. Count every retained turn against the same limits.
- Each eligible ordinary tab uses a private, single-use Resume token tied to the original
  main feed, generation, tab and latest interrupted turn. Consume in Rust.
  Send only the source ID alongside the ordinary start to Node. Revalidate
  the committed source under the checkout guard. Keep the session explicitly
  null. Expanded recovery text belongs only in Node memory. Never automatically
  resume or retry. Test Resume separately from the unchanged Send comparison.
- Only standalone `--fixture-chat-resume` adds the pinned fixture Resume grant to
  the viewer and streaming grants. Keep `resumeSourceTurnId` in the private
  envelope. Check the latest eligible row for this feed and generation in Rust
  and again inside the guarded Node transaction. Invalidate outstanding reads
  on start. A text match alone never authorizes continuity.
- Retain the inert Delivery tuple only for an unbroken chain of explicit
  resumptions. Build missing-session context from the selected tab in Node.
  Never transmit, persist or log the expanded prompt. Recover only committed
  rows and require another click after interruption. Keep the verification
  crate out of staging and check both crash matrices with the independent probe.

- Tauri 28 requires `--fixture-chat-stream` alone with pinned viewer and stream
  grants. Keep Tauri 25–27 unchanged. Only a listed, viewed manual tab in the
  current main feed and generation may start a synthetic reply. Bind Stop and
  Force to its original stream ID before queuing work. Retire subscriptions on
  feed replacement. A transport abort suppresses delivery. A context stop
  stays subscribed through the final event.
- Persist a single prompt and each scripted fragment before delivery. Serialize
  transactions under the checkout guard and release it between frames. Reconcile
  manual turns once at boot. Never infer interruption from a void reply or
  replay a lost send. Only authenticated packaged proof launches may hold a
  stop or crash the first sidecar. Emit content-free results only.

- Tauri 27 admits `--fixture-chat-actions` alone. Pin a third private grant
  alongside the chat and edit grants. Allow only the exact synthetic Delivery
  metadata on the source and its empty children. Keep ordinary creates and
  earlier fixtures unseeded. Do not consume a seed or contact a provider.
- Require list then history for the current main registration, generation
  and workspace. Pin the revision before queuing a write. Retain pending
  changes until both reads agree. A clear leaves the tab list unchanged.
  Never retry a write after losing its response. Only the authenticated
  packaged proof may interrupt one first-generation operation.
- Check all synthetic rows inside the checkout guard and transaction, including
  detached and reverted turns. A workspace clear also marks detached turns.
  A tab clear always requires an existing manual context in that workspace.
  Keep events and existing timestamps. Never infer a broader scope.

- Tauri 26 uses `--fixture-chat-edit` alone. Require the base chat grant plus
  the separate edit grant and pin both markers across process generations.
  The edit grant adds `chat:contexts:create`, `chat:contexts:rename` and
  `chat:contexts:close`. Bound labels to 256 UTF-8 bytes and tabs to eight.
  Keep original transcript identities across restart. Never infer ownership
  from a title or tab position. Bind edits and viewed status to a fresh list
  for the current window registration, process generation and workspace.
- Serialize database work through the synthetic checkout guard. Closing detaches
  the turns, deletes the tab and bootstraps a replacement if needed in one
  transaction. On lost acknowledgements reconcile each workspace by listing
  its committed rows. Never replay a mutation. Restrict crash injection to
  the authenticated first-generation packaged smoke. The first three chat fixtures
  keep transcripts read-only and exclude execution and provider credentials.
- Tauri 25 admits `--fixture-chat` alone on native macOS arm64. Require launcher identity,
  a fresh migrated synthetic source, a single disposable copy and proven network denial
  before every sidecar generation. Preserve that copy across restarts. Never admit a live
  or imported profile. Keep the verification crate and Rust Anything out of staging.
- The Tauri 25 viewer permits the four base reads, global `settings:getEffective` for renderer startup,
  `chat:contexts:list`, `chat:history` and private feed registration for `workspace:status`.
  Check the main window, Rust-owned registration and generation across each read.
  Validate exact selectors and bounded results in Rust and Node. Never trust the UI hint.
- Reconcile interrupted manual turns once before ready. Serialize bootstrap and history
  under the checkout guard. In the viewer only recovery, one default tab and viewed status may write
  to the copied database. Buffer status delivery until commit. No provider or task
  execution, terminal, public stream, tab edits or Resume. Use content-free proof markers.

- Tauri 09 adds an exact `imported-read-only` mode with only `app:ping`, `project:list`,
  `workspace:list`, and `workspace:get`. Node and Rust reject every other command and all
  streams/events. Dynamic IDs are selectors only and local paths are opaque sentinels.
- The imported profile mounts the shared read-only sidebar and workspace details. Skip boot-time
  queries and hide controls for unsupported capabilities. The renderer layout does not grant IPC
  authority.
- Its durable profile lives outside disposable session roots and never enters recursive cleanup.
  Migration and runtime ownership are mutually exclusive. Imported settings/root preference are
  inactive, telemetry is off, integrations require reauthentication, and Electron `secrets/**` is
  never read or copied.
- Tauri 10A's explicit `--inspect-repository` launch flag selects one primary checkout in the
  imported profile. Rust pins its no-follow directory identity at startup. Before accessing
  `.git`, Rust requests a boolean from the initial Node generation after a read-only lookup of
  the active project and exact string comparison with the launcher-selected path. The renderer
  sends only `projectId` on `project:getCurrentBranch` and receives only a validated branch name
  or a generic failure. The private authorization route stays off the renderer broker.
- Repository inspection reads only the bounded, regular `.git/HEAD` file from the approved local
  checkout. Reject symlinks, indirect Git directories, unsafe file types, and changed directory
  identities. No Git commands, hooks, config, index, refs, objects, or worktree files. Grant loss
  on sidecar exit, main-window close, or directory replacement requires a fresh launch. Both
  imported modes deny streams, subscriptions, GitHub, terminal, and writes.

- The synthetic shell's base command allowlist is `app:ping`, `project:list`, `workspace:list`, `workspace:get`,
  `project:listBranches`, `project:getCurrentBranch`, `workspace:suggestNames`,
  `workspace:archivePreview`, `workspace:archive`, `workspace:restore`, `workspace:update`,
  `github:getWorkspacePr`, `github:getPrWorkspace`, `github:getPrActivityPage`, `github:listPrs`,
  `github:listIssues`, `github:listWorkspacePrs`, `github:findOpenPr`, `pty:write`, `pty:resize`,
  `pty:requestClose` and `pty:close`. Streams are exactly `pty:open`,
  `workspace:create`, and `workspace:archiveStream`. Events are exactly `workspace:status`,
  `workspace:created`, `workspace:updated`, and `workspace:archived`; every other command, stream,
  and event fails closed apart from the scoped registration and Settings routes below.
- Ordinary arm64 registration has a separate launcher seal for `control/onboarding-repository`.
  Require both pins at ordinary startup. Preserve the original registration pin across generations.
  Check the original launch marker and parent identities independently of the mutable
  Development checkout. Keep the full checkout proof for Development reads and chat.
  On restart, an absent seed worktree requires a committed archive and no retained checkout.
  Capture the live document before queuing work. Check ownership inside the membership queue,
  before commit and after the response. Retire grants with the old feed. Never let a registered
  UUID acquire Development workspace rights. After a lost reply reconcile from a fresh list.
  Keep the ordinary seal independent of the opt-in flag and its smoke selector.
- The separate `--project-registration` fixture adds `project:pickDirectory`, `project:add`, and `project:remove`
  for one launcher-owned checkout under the synthetic control root. Rust owns the native picker
  and a one-use selection bound to the main window and sidecar generation. The renderer receives
  an opaque selector. The Node sidecar accepts only the broker's fixed fixture sentinel and
  validates the pinned repository. Registration and soft removal change only the disposable
  database. They confer no workspace, PTY, or GitHub mutation authority. Fixture bytes and
  archived history are preserved during the run, and the launcher removes the fixture at exit.
- Synthetic mode uses only launcher-created profile and worktree data under
  `HARNESS_TAURI_DEV_SHELL_ROOT`. Imported modes open the isolated published copy.
- The launcher checkpoints and closes `profile-source`, copies it once to the stable
  `runtime-profile`, and creates the canonical `repository`, `managed-worktrees`, and
  `control/lifecycle-journal` children. Persisted paths are data; bootstrap-owned canonical roots
  and the fixed `dev-project` / `dev-workspace` IDs are authority.
- Node emits authenticated `{event,payload}` protocol frames for the four reviewed workspace events
  and the Settings invalidation. Rust owns the private `__harness:workspaceEvents` renderer
  registration channel and never forwards that reserved route to Node. Lifecycle and Settings
  calls in the WebView wait for registration before committing.
- Workspace mutation is branch-based and synthetic-only. Clone, PR/issue-seeded creation,
  arbitrary setup scripts, external apps, GitHub mutations, and usable remotes remain unsupported.
  A new synthetic workspace uses the saved default harness when the request omits a harness.
  This sets workspace metadata and grants no agent detection, login, or execution authority.
  Dirty worktrees require an owner-bound preview lease whose complete
  relevant Git state is unchanged when archive is authorized; stale or missing confirmation fails
  closed. Archive removes new PTY-open authority immediately, then awaits bounded existing-PTY
  exit with escalation before its final Git-state check and worktree removal.
- Rust alone launches and owns the pinned Node 22.12.0 / ABI 127 runtime, authenticated protocol,
  process group, one no-replay restart, WebView/stream ownership, shutdown escalation, and private
  destination cleanup. System Node is forbidden.
- For ordinary GitHub previews use the existing workspace review grant, registered
  main feed, verified initial checkout and current generation. Only a validated
  `github:getWorkspacePr` marker may signal disconnection. The two list commands
  return fixed examples. Invalidate each ticket on replacement or teardown.
  Never use a credential, account resolver, remote search or seeded creation here.
  Keep fault injection in the offline smoke's private build. Run the separate
  GitHub picker replay alongside the unchanged Git and analytics proofs.
- In the authenticated GitHub picker, admit only the main window and `dev-project` with a configured fixture.
  Keep review lists bounded to 100 rows and open-PR selectors to positive signed 32-bit integers.
  The private discovery response is a boolean. Credentials and repository selection stay in Node.
  Recheck the route inventory with `node scripts/tauri-route-inventory.mjs --check` after edits.
- GitHub mode accepts only a validated `owner/name`, positive expected PR number, explicit
  `number|branch` resolution mode, optional bounded branch, canonical `gh` executable, and
  allowlisted CLI config paths. Number mode requires the copied workspace PR number to match.
  Branch mode requires the copied workspace PR number to be absent, resolves the exact seeded
  branch, and rejects a result whose PR number differs from the expected identity. It still seeds
  the private synthetic `dev-project` / `dev-workspace`; repository coordinates never authorize a
  local path or live Harness profile.
- Only the Node sidecar may run `gh auth token --hostname github.com`. Its credential is private to
  one sidecar generation, never enters an environment variable, and is reacquired after restart.
  Rust, the WebView, logs, errors, markers, reports, fixtures, and token digests must never receive
  it. Ambient GitHub token/host variables are scrubbed before Rust starts.
- GitHub snapshots are read-only: all mutation capabilities, per-thread reply/resolve authority,
  and merge-queue eligibility are forced false before crossing the boundary.
- Renderer requests remain limited to 64 KiB. Authenticated Node responses alone may use a 1 MiB
  frame and 2 MiB receive buffer; every other frame, PTY chunk, bootstrap, and error keeps its
  tighter bound. GitHub reads use a Node deadline shorter than Rust's route-specific deadline.
- A confirmed `pty:requestClose` must bind the main owner to a generated v4 PTY ID. Await actual
  exit, share duplicate waits and retain the stream on timeout. The smoke opens this terminal
  under the same owner. Keep `pty:close` for existing teardown.
- Match the user-only Claude auto-compact window and its provenance in both Settings validators.
  No project override or agent execution. Review both synthetic SQL seeds when main adds a
  migration. The read-only adapter must still reject older copied databases.
- PTY output uses 32 KiB chunks, eight credits, and a 256 KiB bound. The renderer cannot select a
  shell, cwd, argv, environment, profile path, native module, or raw sidecar handle.
- Capabilities contain only the three development-shell broker commands. Do not add shell,
  filesystem, dialog, SQL, HTTP, opener, updater, or secret-store plugins.
- The synthetic main window uses exactly `settings:getEffective`, `settings:getProvenance`,
  `settings:getIssues`, `settings:set`, `settings:getProject`, `settings:setProject`, and
  `settings:setProjectLayer`. Project Settings accepts the seeded `dev-project` and the current
  UUIDv7 registration of the pinned synthetic checkout under the ordinary or standalone grant.
  Revalidate that registration against the authenticated sidecar generation before use. Publish
  the empty `settings:changed` payload to the main window after a committed layer change or
  synthetic registration membership change. Both imported modes deny all Settings routes and events.
- The settings sidecar reuses the pure settings schema, provenance, and copied DB for project
  shared. User and seeded project-local layers use four fixed, private, descriptor-pinned slot
  files in the runtime profile. Registration support seeds a second fixed local slot pair bound
  to the exact registration ID. A new registration starts with defaults. Each committed record
  has a sequence and checksum, and a partial write leaves the previous valid slot available.
  Keep Settings and registration mutations serialized under a consistent lock order. Never
  resolve Settings paths from Git data or load
  Electron preferences, repository TOML, credentials, or live integration services. Keep model
  preferences in a separate Tauri WebView session key.
- Ordinary Settings values do not activate scripts, native notification delivery, knowledge, workers or
  integrations. Keep `terminal:listActions`, shell paths, MCP/env editors, provider setup, privacy
  mutation, and live root operations outside the default Settings boundary.
- `--fixture-runs` adds `run:list`, `run:start`, and `run:stop` only for the synthetic main
  window after the launcher grant is pinned and the sidecar is authenticated. Use fixed actions
  and the pinned Node executable. Accept no executable, arguments, environment, or path from
  the renderer. Take the active worktree lease through spawn and drain owned runs before
  archive. Issue one ordered stream per action, stop by current workspace and run ID, and keep
  children in the sidecar group. Never replay them after restart. Keep this mode separate from
  imported profiles, registered projects, GitHub credentials, and agent sign-in.
- Confine `__harness:offlineIntegrations` to ordinary User Settings. Check one
  authenticated parent and six distinct private slots across the three simulations.
  Bind every mutation to the launch, main feed, generation, revision and one-use
  lease. Node owns the synthetic status and both publications. Retire a pending
  attempt on panel exit or process loss. Recover only the prior commit or its
  sole dispatched successor. Never dispatch Jira commands or start a login.
- The ordinary User Environment simulation uses only `__harness:offlineEnvironment`.
  Keep selectors numeric, bounded and independent of Agents. Check launch pins, feed,
  generation and the current one-use lease on every transition. Only the supervised
  sidecar publishes to its two private slots. A lost acknowledgement requires a read.
  Keep checkout retirement separate from process loss. The original feed cancels
  only the matching Environment lease on loss. Check for cancellation even when it
  arrives before the invoke response. Clear drafts and revealed rows on loss.
  Never merge the samples into effective settings, an environment or an MCP launch.
- Ordinary User Settings alone may use the private `__harness:offlineAgents` operation.
  The renderer hint controls presentation. Check the authenticated launch, parent, slot
  identities, main feed, generation, provider, revision and one-use lease at the boundary.
  Never accept credentials or provider text. Keep sample keys as booleans only.
  Node serializes publication in two fixed private slots. A staged record cannot replace
  the last committed snapshot. Retain acknowledged state in the supervisor across restarts.
  A new read retires pending work. One valid Cancel can interrupt a held completion even
  with every shared read permit in use. Never route these actions to the sign-in fixture.
- The explicit macOS `--agent-sign-in` mode uses the attested disposable login and an exclusive
  inherited lease. Reserve that login for this mode in this development shell. Rust must verify
  the exact launcher-owned fixture and armed recovery record before enabling the auth routes.
  Inputs carry only a provider selector and the CLI method. The provider owns browser handoff.
  The app projects installed and authenticated status, optional version, and one matching
  `finished` outcome. Never send CLI output, terminal input, login URLs, codes, account labels, or
  credential values through the bridge. Keep general PTY, registrations, writes to workspaces,
  foreign owners, and imported profiles outside the auth mode.
- Agent auth requires private provider configuration, trusted native executables, verified
  unmanaged provider policy, and an unlocked disposable Keychain. Claude Code uses the attested
  login's `HOME` for macOS Keychain lookup and a private `CLAUDE_CONFIG_DIR` for provider state.
  Require ordinary Claude profile entries to be absent at fixture admission and after cleanup.
  Check the default Keychain and user search list in the exact environment used for Claude
  commands. Reap the provider before acknowledging cancellation. Never substitute a status probe
  for successful logout and cleanup. Retain the recovery record when ownership, process exit,
  logout, or credential-store verification fails.
  The launcher owns logout and profile removal on app exit. A supervised sidecar restart must
  recover status and avoid relaunching sign-in or logging out an established connection.
- `notifications:previewSound` accepts only the fixed completion-sound enum for the synthetic
  main window. After a saved choice, the renderer may request one allowlisted system tone through
  AppKit. `None`, window destruction, and app exit stop the current preview. Node does not receive
  the request. Do not add shell execution, dynamic sound names, or renderer-supplied paths.
- Archive consumes a recent owner-bound preview with the current committed deletion policy
  revision, including after terminal drain. On Keep, archive preserves the managed checkout and
  Git registration, publishes its synthetic path sentinel, and excludes the archived row from
  PTY authority. Persist pinned identity in the private runtime profile before the archive commit.
  On restore, validate the existing path, checkout identity and Git registration before allowing
  PTY access again. Never repair or recreate a mismatched retained checkout. Reject legacy
  destructive recovery targeting a retained path. The synthetic seed project's sidebar displays
  archived rows in a collapsed section and uses real renderer archive and restore dialogs.
- Errors and diagnostics are content-free. Results may contain versions, counts, booleans,
  categories, timings, dimensions, and digests. They must contain no process identifiers or groups,
  paths, profile rows, names, PTY bytes/commands, SQL, authentication keys, or raw frames.
- GitHub evidence additionally excludes repository coordinates, PR numbers, cursors, usernames,
  URLs, DTO/API content, `gh` paths, environment values, credentials, and credential derivatives.
- Window/app close, cancellation, crash, SIGINT, and SIGTERM must reap the sidecar and every PTY.
  Interactive work is never replayed after a crash. Lifecycle journals reconcile before new work;
  owner markers, journals, temporary files, and unexpected worktrees must leave zero residue.
- Native smoke keeps real descendant process identities and process groups only in launcher memory,
  using fixed content-free ready/ack barriers to hold each exercised PTY generation through an
  external observation, then proves every observed identity and group is gone. Identifiers never
  enter marker, report, log, or persisted-ledger content.
- Signal, timeout, and unclean-exit cleanup may signal only current processes whose PID, OS start
  identity, and process group still match that in-memory ownership record; recycled or unrelated
  identities are never cleanup authority.
- Smoke success requires observed `main`-window `project:list`, `workspace:list`, and started
  `pty:open` activity after a fixed Rust-side DOM driver selects `dev-workspace` and opens the
  terminal. Cancel and remove that renderer-owned stream before exercising sidecar crash recovery.

## Disposable analytics

- Admit only `observability:dashboard` under the original ordinary arm64
  workspace review grant. Authenticate the main feed, checkout and active
  workspace again at delivery. Keep independent latest tickets for global
  and Development reads. Do not depend on Files or Git listing leases.
- Rust pins the launch time across restarts. Only authenticated private
  requests carry that time. Node owns one lazy, migrated in-memory database
  per generation. Seed five synthetic turns, enable query-only mode and
  close on retirement. Never initialize telemetry or use the profile DB for
  analytics. Keep the sibling out of the workspace list and scope allowlist.
- Accept half-open intervals up to 366 days, previous-period comparison
  globally and none for Development. Validate the complete bounded reply
  against the reviewed catalog, coverage, populations, period and units.
  Recheck seed, catalog and projection pins together when any changes.
  Keep Rust Anything, recordings and fault probes outside shipped resources.
  Run `node scripts/tauri-dev-shell-analytics-parity.mjs` after staging.

## Development contract

- The strict Vite development port is `1433` and the app identity is
  `com.serolo.harness.tauri-dev-shell` with an incognito WebView.
- Generated runtime, native modules, resources, Cargo output, smoke markers, and fixtures stay
  ignored. Never modify the Tauri 02–05 spike directories to make this shell work.
- `npm run tauri:dev` and `npm run tauri:dev:smoke` stay offline. Authenticated GitHub evidence is
  explicit through
  `npm run tauri:dev:github:smoke -- --repo owner/name --pr N [--resolution number|branch]`; branch
  resolution also requires `--branch`. Missing local auth or a cursor-rich fixture is `PENDING`,
  never permission to use ambient or Harness credentials.
- `npm run tauri:dev:workspace:smoke` is the synthetic lifecycle proof. It remains offline and may
  mutate only launcher-owned fixture roots.
- `npm run tauri:dev:project:smoke` drives the real sidebar with a fixed picker substitute. The
  native picker is used during ordinary Apple silicon and explicit `--project-registration` development runs.
- `npm run tauri:dev:settings:smoke` drives the real modal through a same-window reload and
  supervised restart. The launcher checks its source profile and checkout digests and owned
  process exit before removing the fixture. Run this proof in the default offline synthetic mode.
- `npm run tauri:dev:settings:behavior:smoke` builds a debug bundle for two isolated offline runs.
  It uses real renderer buttons to preview sound, keep and restore a dirty checkout through a
  sidecar restart, and exercise registered-project Settings with the fixed picker substitute.
- `npm run tauri:profile:migrate` defaults to dry-run. Apply/rollback are explicit, and
  `npm run tauri:dev -- --profile imported-read-only` selects the isolated copy.
- `npm run tauri:dev:repository:smoke` exercises both imported modes in a packaged debug app with
  launcher-owned synthetic data. Keep branch names, checkout paths, and fixture hashes out of
  smoke markers and reports. A real-checkout rehearsal requires named boundary approval.
- Passing this spike means developers can exercise the existing sidebar and terminal through
  `npm run tauri:dev`; it does not prove full backend parity, release readiness, or Electron
  removal.

### Automated workflow comparison

- For Integrations require the first cancellation checkpoint and all five
  publications with both cancellations, refreshes and final read on the same
  feed and generation. Check independent expected bytes before acknowledgement
  and after shutdown. Only the original paired session can claim `managed`.
- Environment credit requires visible editing, an invalid draft checkpoint, correction,
  cancellation, six publications and verified removal. Check both pinned records before
  acknowledgement and after exit. Keep the receipt separate from the Agents proof.
- For Agents require visible actions and the exact native trace on a single feed and
  generation. Seal admission before later reloads. Verify both pinned records before
  acknowledgement and after shutdown. Spend every protected grant once, including
  rejected handoffs. Keep fault injection and keyboard automation in a throwaway copy.

- Keep `npm run tauri:compare` separate from everyday launches. Its debug-only
  `workflow-comparison` build drives the ordinary synthetic shell. Do not add a
  route, grant, global bridge, debugger, external selector or arbitrary script input.
- Use separate owned repositories and profiles, verify both peers remain live
  while measuring and serialize actions. Never use imported data, connect an
  account or run a real turn. Fail the run on lost ownership or uncertain cleanup.
- Compare scoped terminal states. A failed Changes lookup with zero rows is a
  known gap. It is never proof of clean Git state. Keep fixture support, the route
  inventory and the optional Rust Anything evidence separate from observed parity.
- Keep raw automation output private. Publish only validated receipts after
  teardown. Neither driver reads expectations. Require independent reproduction
  and explicit review for baseline changes. See the [runbook](../../docs/tauri-workflow-comparison.md).

### Offline Knowledge fixture

- `--fixture-knowledge` is an exclusive, synthetic arm64 macOS launch mode. Keep its grant
  out of imported profiles, registration, provider sign-in, GitHub and fixture-run sessions.
  Authenticate the bootstrap and admit only config, listPages, getPage, search, history and
  listProposals for the live main window. Recheck the active seed project through project
  Settings for each request.
- Only this grant admits shared and local wiki enablement, search enablement, Basic or None,
  and a limit of 1–100 for the active seed. Preserve the ordinary shared limit. Seed only
  wiki enablement in the runtime copy on generation one when no shared row exists. Never
  repair a missing row on restart. Settings values alone cannot grant access.
- Serialize the checked snapshot and synchronous read or native invocation with Settings
  edits. Reject Settings issues even for explicit limits. A disabled wiki denies browsing.
  A disabled wiki, disabled search or None returns the exact private disabled receipt before
  batch preparation. Project it to an empty array without counting a native success.
- Keep `devShellKnowledgePages.json` synthetic and embedded. A path selects an exact manifest
  member. Never initialize a repository, read files selected by a
  request, or forward private counters or digests. Keep the kernel independent of agent retrieval.
- Embed `devShellKnowledgeActivity.json` separately in Node and Rust and include it in the
  stage digest. History and pending proposals require the enabled wiki, regardless of search
  settings or addon availability. Validate the entire ordered response, including nested
  operations. Paths are display text only. Always deny proposal creation.
  Never run Git or load search to serve these views.
- Keep `--fixture-knowledge` read-only for proposals. The standalone
  `--fixture-knowledge-rejection` grant adds `knowledge:rejectProposal` and the project-only
  `knowledge:changed` event. Require both pinned grants, an authenticated generation,
  a live main feed, the active seed and a committed enabled wiki. Never infer authority
  from the presence of a slot, a Settings value or an environment variable alone.
- Bind the two decision slots to the original runtime directory and file identities
  across generations. Serialize the pending check and durable commit with Settings.
  Publish once after commit and never replay on restart. In rejection-only mode keep
  v1 and allow only the rejected state, review time and optional bounded reason to vary.
  Keep reasons out of events, logs, markers, errors and evidence. Quit discards the slots.
  Run `npm run tauri:dev:knowledge:smoke -- --rejection` separately from the read-only proof.
- Only standalone `--fixture-knowledge-approval` combines the two grants with the
  pinned approval grant. Require the live main feed and a current generation for decisions
  and their reads. Accept only the pending queue update against the current synthetic
  base. A stale base returns conflict with no write or event. Never apply the retry move.
  Only v2 allows acceptance in slot zero. Derive the page, History and search digest
  from that single decision. Validate one matching revision in Rust and strip its receipt.
  Run the separate `--approval` parity and packaged smoke commands from the README.
- Keep the private batch in UTF-16 units. JavaScript prepares word boundaries and path tie ranks.
  Rust owns matching, ranking and slicing. Run the pinned Rust Anything comparison after changes
  to either implementation. Keep the addon digest in the sidecar bundle and check the opened
  descriptor before loading. Never substitute the TypeScript oracle on failure.
- Run the packaged offline test with `npm run tauri:dev:knowledge:smoke`. Both generations must
  observe outbound network denial and the missing-addon run must use a separate private copy.
  Keep staging and native smoke commands sequential because they share the published resources.
