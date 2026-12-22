# Tauri route parity matrix

## Remaining development work

The [generated inventory](../reports/tauri-route-inventory.md) lists each command, event and
stream from the merged shared interfaces by scope. Run `node scripts/tauri-route-inventory.mjs --check`
after pulling main. When the public surface changes, review the actual handlers and tests, update
the scope list, then regenerate with `--write`. The historical proofs below describe individual
phases. The smoke's route count covers the base allowlists only. It cannot measure parity.

Tauri 24 adds confirmed terminal close and two read-only GitHub picker routes, restores Settings
validation for the Claude auto-compact window, and keeps the current branch visible in New
Workspace. Only the synthetic project supports creation, from a branch in an isolated worktree.
Remote PR and issue previews require the explicit GitHub fixture. Registered projects remain limited
to Settings. The generic launcher never enables provider sign-in or GitHub access by default.

Tauri 25 introduced `chat:contexts:list` and `chat:history` in
[`--fixture-chat`](../spikes/tauri-dev-shell/README.md#view-offline-conversations-on-apple-silicon).
The shared renderer can switch saved synthetic conversations, view interrupted history
and open a blank workspace. Startup recovery, viewed status and first-tab creation write
only to the temporary database. Rust Anything checks the pure projection separately from
the packaged recovery test. At this stage only the standalone fixture had chat access.

Tauri 26 reuses those reads in the separate
[`--fixture-chat-edit`](../spikes/tauri-dev-shell/README.md#manage-offline-conversation-tabs-on-apple-silicon)
mode. It adds only manual tab creation, rename and confirmed close. Historical
turns remain in the temporary database. The last close creates one replacement
in the same transaction. A lost reply requires a fresh read before another edit.

Tauri 27 adds [offline conversation actions](../spikes/tauri-dev-shell/README.md#fork-a-conversation-and-clear-history-on-apple-silicon)
in a separate `--fixture-chat-actions` launch. It reuses the editor and adds
`chat:contexts:fork`, `chat:clearContext` and `chat:clear`. A fork creates an
empty tab with synthetic metadata. Both clear scopes retain rows and events
in the disposable copy. Recovery checks the tab list and visible history.
This fixture grants no access to imported profiles. Production Tauri remains **NO-GO**.

Tauri 28 adds [offline simulated chat](../spikes/tauri-dev-shell/README.md#stream-offline-replies-on-apple-silicon)
in `--fixture-chat-stream` only. The sidecar streams synthetic text over `turn:start`.
The two context interrupt commands stop only the selected reply. This mode
has no tab edits, attachments, providers or Resume. Production Tauri remains **NO-GO**.

Tauri 29 adds [explicit offline Resume](../spikes/tauri-dev-shell/README.md#resume-offline-conversations-on-apple-silicon)
in `--fixture-chat-resume` only. The same three streaming and interruption
routes support either an inert synthetic session or bounded text recovery.
The profile is disposable. No new public routes or native permissions are required.

Tauri 30 combines [Fork and offline execution](../spikes/tauri-dev-shell/README.md#run-a-forked-conversation-on-apple-silicon)
in the separate `--fixture-chat-fork-stream` mode. One completed synthetic
Delivery conversation can have one child. They can stream concurrently,
stop independently and explicitly resume from their own committed history.
The fork seed is consumed once before execution. This reuses existing routes
without enabling clearing, general tab edits or real providers. Production
Tauri remains **NO-GO**.

Tauri 31 adds [offline Git review](../spikes/tauri-dev-shell/README.md#review-offline-git-changes-on-apple-silicon)
through `diff:menu`, `diff:query` and `diff:fileQuery` only in `--fixture-diff`.
One launcher-owned worktree supports branch, combined uncommitted and single
commit comparisons. The view uses local Monaco and lazy file previews.

Tauri 32 adds [staged and unstaged review](../spikes/tauri-dev-shell/README.md#inspect-staged-and-unstaged-changes-on-apple-silicon)
in `--fixture-git-workbench`. The two lists from `git:workingChanges`
can contain the same destination. Each `git:fileChange` preview is scoped to
one area in the latest list. Staged compares HEAD to the index. Unstaged
compares the index to the working tree. Comments, checks, generic file reads,
checkpoints and writes remain unavailable in that mode.

Tauri 33 adds [whole-file moves](../spikes/tauri-dev-shell/README.md#stage-and-unstage-whole-files-on-apple-silicon)
only in `--fixture-git-staging`. It reuses both reads and adds `git:stage`,
`git:unstage` and one owner-scoped `diff:changed` after publication to the
private index.

Tauri 35 restricts `workspace:listDirectory` and `workspace:readFile` to the
[initial disposable checkout](../spikes/tauri-dev-shell/README.md#review-the-initial-workspace-on-apple-silicon).
It reuses `git:workingChanges` and `git:fileChange` for read-only review
of the launcher-prepared state. Later edits invalidate that proof.

Tauri 36 reuses that grant for one command, `observability:dashboard`.
[Usage and Workspace Metrics](../spikes/tauri-dev-shell/README.md#read-synthetic-usage-and-workspace-metrics)
read only synthetic overviews from an isolated in-memory database. Project
analytics, details, traces, Coach, clearing and real collection remain unavailable.
Tauri 37 also uses the ordinary grant for a disconnected `github:getWorkspacePr`
result and fixed, read-only `github:listPrs` and `github:listIssues` examples.
Filter locally in New Workspace. The four other GitHub reads still require
the separate authenticated fixture. Branch remains the only creation source.

Tauri 38 scopes [offline simulated chat](../spikes/tauri-dev-shell/README.md#try-offline-chat-in-development)
to the initial disposable Development workspace. It reuses `chat:contexts:list`,
`chat:history`, `turn:start`, `turn:interruptContext`, `turn:forceInterruptContext`
and `workspace:status`. Ordinary messages have null sessions. Execution with
a saved synthetic session requires a separate fixture. Real execution,
credentials and imported chat remain unavailable.

Tauri 39 extends the existing manual branch flow in the ordinary seed project
with [Current workspace](../spikes/tauri-dev-shell/README.md#use-the-disposable-project-folder).
The primary checkout remains separate from the Development worktree. Its
workspace retains the checkout on archive and never acquires terminal or
Development review access. Other modes retain their previous restrictions.

Tauri 40 reuses [disposable project registration](../spikes/tauri-dev-shell/README.md#disposable-project-registration)
in the ordinary Apple silicon shell. `project:pickDirectory`, `project:add`, `project:list`
and `project:remove` admit one additional pinned checkout and its supported project Settings.
It has no workspace or execution grants. The standalone registration fixture stays separate.
Clone execution and real project onboarding remain unavailable. No route counts change.

Tauri 42 adds [offline Agents Settings](../spikes/tauri-dev-shell/README.md#offline-agents-in-ordinary-development)
to the ordinary disposable shell. A private synthetic operation exercises method selection
and recovery for Claude Code and Codex. It confers no public route, account or execution
access. Preserve [Tauri 17](#tauri-17-disposable-agent-sign-in) separately. Tauri 41
remains deferred. Neither the embedded browser nor Claude in Chrome is enabled.

Tauri 43 adds [offline Environment editing](../spikes/tauri-dev-shell/README.md#offline-environment-in-ordinary-development)
to ordinary User Settings. A private operation stores only bounded synthetic
selections for the launch. Public Settings still returns empty environment and
MCP collections in disposable profiles. Project settings, executable commands,
MCP connections and environment inheritance remain outside this operation.

Tauri 44 adds [offline Integrations](../spikes/tauri-dev-shell/README.md#offline-integrations-in-ordinary-development).
One private operation simulates Jira Cloud in disposable User Settings.
All twelve public Jira commands remain unavailable. Keep real account
management, including GitHub under Git, outside the simulation.

Tauri 45 adds [explicit offline Resume](../spikes/tauri-dev-shell/README.md#try-offline-chat-in-development)
to the original Development conversation. Only the latest committed interruption
can be resumed. Node rebuilds bounded context with a null session. A new
follow-up preserves the interrupted turn and draft. Recovery reads saved
history without starting work. The packaged Resume proof is independent
of the Tauri 44 comparison. Browser remains deferred.

Tauri 46 extends [ordinary offline chat](../spikes/tauri-dev-shell/README.md#try-offline-chat-in-development)
with `chat:contexts:create`, `chat:contexts:rename` and `chat:contexts:close`.
Only the original disposable Development workspace can manage these tabs.
Each tab owns its history, draft and interruption. Closed turns count
toward the same disposable limits.
Tab behavior needs separate WebView and SQLite evidence. The approved
comparison continues to exercise a single conversation.

Tauri 47 extends `chat:clearContext` and `chat:clear` to the same disposable
Development workspace. Each requires its own confirmation while all tabs
are idle. Clearing hides messages and invalidates affected Resume actions.
Workspace scope includes conversations closed earlier. Retained rows still
count toward storage limits. Reload restores the visible history and drops
unsent drafts. Use the [separate clearing checks](../spikes/tauri-dev-shell/README.md#try-offline-chat-in-development)
for retention and recovery.

Tauri 48 reuses `chat:contexts:create` and `chat:contexts:fork` for
[one explicit offline example](../spikes/tauri-dev-shell/README.md#try-offline-chat-in-development)
per disposable Development launch. Only its visible, completed response can
open empty pending children. They retain inert seed metadata after the
source is cleared or closed.

Tauri 49 reuses `turn:start` in the same disposable workspace. **Send
first message** consumes a pending child's branch point once while the
original example remains eligible. Each executed child uses its own
synthetic session and visible history. First Send was exclusive in Tauri 49. A crash
after the claim can leave an empty ordinary tab. Require a fresh Send.
Verify creation, execution and recovery separately from the unchanged
Tauri 44 comparison. Browser remains deferred.

Tauri 50 targets two simultaneous synthetic replies in separate ordinary
Development tabs with null sessions. Each tab owns its Send, explicit Resume
and interruption. The first admission marks the workspace working and only
the last finish requests attention. Verify overlap, independent cancellation
and crash recovery directly. The comparison still measures one conversation.

Tauri 51 allows one established synthetic child to stream alongside an
ordinary Development chat in either order. Both require fresh authorization.
The child must have its own verified session. First Send and missing-session
recovery required an idle workspace in Tauri 51. Tauri 51 rejected two children.
Verify mixed execution and crash recovery separately from the T44 comparison.

Tauri 52 permits two established forks of the same offline example to
stream together in Development. Each must have completed its own first
Send with a distinct verified synthetic session. The limit stays at two
active replies across all eight tabs. Test both owners, delayed session
capture, interruption, recovery and slot reuse independently of `clean.chat`.
Browser remains deferred and production Tauri remains **NO-GO**.

Tauri 53 targets one first Send alongside one ordinary Send or explicit
Resume in either order. The child keeps its first-message role through
settlement. Another fork and missing-session recovery must wait. Reserve
both jobs before spending their respective capacity. A committed claim
without a saved message requires a fresh ordinary Send. Verify this
transition independently of the unchanged Tauri 44 baseline.

Tauri 54 allows **Send first message** to run beside a different
fork’s established Send or explicit Resume in either order. Both can
come from the same offline example. Each needs its own verified action
and session identity. A first message keeps its role until settlement,
even after its session is saved. T54 excludes two simultaneous first Sends.

The Tauri 55 development candidate allows two distinct pending children
of the same visible example to send their first messages in either order.
Each requires its own reciprocal authorization, irreversible seed claim,
turn and session. A claim alone cannot start working status or rename a tab.
Recovery never replays a spent seed. Missing-session recovery stays exclusive.
The two-job and eight-tab limits remain. Verify overlap and one-time seed use directly with
the [Development walkthrough](../spikes/tauri-dev-shell/README.md#try-offline-chat-in-development)
and the packaged proof. The T44 comparison still covers one chat.

Tauri 56 targets [combined uncommitted review](../spikes/tauri-dev-shell/README.md#review-the-initial-workspace-on-apple-silicon)
in the original disposable Development checkout. `diff:query` lists net changes
from HEAD to the launcher-prepared working tree. `diff:fileQuery` reads a
selected destination from that list. The ordinary view fixes the scope and
target. `diff:menu` stays in the offline fixture. A staged edit reversed in
the working tree can leave an empty combined view. Verify the two existing
area lists separately and keep mutations outside this grant.

Across all modes 64 of 214 commands, 7 of 24 events and 6 of 11 streams have
restricted implementations. The other 172 routes include 150 unavailable commands.
Production Tauri remains **NO-GO**.

The following order prioritizes a usable workspace. Each row needs its own functional and
security checks before widening access.

| Order | User workflow | Work and evidence required |
| --- | --- | --- |
| 1 | Send and resume conversations | Keep synthetic streaming, cancellation and Resume isolated. Gate real provider execution, provider session continuity and real fork consumption separately. |
| 2 | Review local changes | Add bounded workspace file and diff reads, review comments and checks. Cover path traversal, symlinks, binary files, oversized diffs and stale selections before checkpoints or writes to real repositories. |
| 3 | Run and supervise work | Test synthetic turn streams, cancellation, tasks, run logs, notifications, agent orchestration and usage reporting. Gate real providers, browser control, terminal actions and setup scripts separately. |
| 4 | Manage real projects | Verify directory ownership, cloning, reusable folders, setup and archive behavior, worktrees and Git changes under explicit grants. Keep imported profiles read-only until a separate migration and recovery review. |
| 5 | Connect external services | Isolate accounts and credentials before PR and issue creation, reviews, remote writes, Jira, Linear or online Knowledge. Cover revoked access, error redaction and retry safety. |
| 6 | Finish desktop integration and release checks | Cover native menus, deep links, file pickers, external apps, privacy controls, metrics and updates. Recheck profile ownership, credentials, Intel evidence, signing, notarization and rollback before any cutover decision. |

Production Tauri remains **NO-GO**. Electron is the application for live work.

## Tauri 04 copied-profile evidence

Tauri 04 is a copied-profile read-model proof. Electron remains authoritative. A passing row means
the existing typed handler was exercised through both Electron registration and the packaged,
authenticated sidecar against deterministic synthetic data; it does not promote Tauri to production.

| Capability | Electron | Tauri copied-profile spike | Notes |
| --- | --- | --- | --- |
| `app:ping` | authoritative | evidenced | exact `'ok'` response |
| `project:list` | authoritative | evidenced | newest-first; main-only fields stripped |
| `workspace:list` | authoritative | evidenced | active default and explicit archived filtering |
| `workspace:get` | authoritative | evidenced | exact DTO or `null` |
| All other commands | authoritative | pending | not brokered by this spike |
| All events | authoritative | pending | no Tauri event parity claimed |
| All streams | authoritative | pending | no Tauri stream parity claimed |

The proof accepts only a smoke-owned synthetic or explicitly supplied test fixture. There is no
default profile discovery and no live user data access. The WebView cannot provide paths or SQL.
Source integrity, exclusive destination ownership, one-restart/no-replay recovery, deterministic
shutdown, and content-free evidence are required. Packaged arm64 is required; packaged x64 remains
pending execution on matching hardware. Signing, notarization, controlled Electron/Tauri resource
baselines, broader route parity, and production ownership remain promotion blockers.

## Tauri 06 full-renderer development shell

Tauri 06 mounts the existing Harness renderer in a distinctly identified, incognito, disposable
development app. “Full renderer” means the real React entry and UI module graph; it does not mean
full backend parity. The source profile, repository, and worktree are generated beneath a private
runner-owned temporary root. The development shell never discovers or accepts a Harness user
profile, and the terminal resolves its working directory from a bootstrap-owned `dev-workspace`
mapping rather than trusting the database's `worktree_path` value.

| Capability | Electron | Tauri development shell | Notes |
| --- | --- | --- | --- |
| `app:ping` | authoritative | development evidence | same Tauri 04 neutral handler |
| `project:list` | authoritative | development evidence | isolated read-only snapshot |
| `workspace:list` | authoritative | development evidence | active/archived filtering unchanged |
| `workspace:get` | authoritative | development evidence | exact DTO or `null` |
| `pty:open` | authoritative | development evidence | owner-scoped Tauri `Channel`; `started` precedes data |
| `pty:write` | authoritative | development evidence | bounded input to an opaque owned PTY id |
| `pty:resize` | authoritative | development evidence | bounded columns/rows |
| `pty:close` | authoritative | development evidence | idempotent cancellation and teardown |
| All other commands | authoritative | unsupported | bounded `conflict`; no generic broker fallback |
| All events | authoritative | unsupported | inert synchronously disposable subscriptions |
| All other streams | authoritative | unsupported | bounded `conflict`; no producer is created |

The Node/Rust/WebView stream uses bounded chunks and explicit credit; a Tauri `Channel` provides
ordered delivery but is not treated as backpressure by itself. Active terminal work is never
replayed after a sidecar crash. Window/app exit owns shutdown through authenticated close, bounded
TERM/KILL escalation, reaping, and private snapshot/session cleanup.

This evidence does not close Tauri 05's controlled benchmarks, native x64 execution, production
database ownership, credential-provider, updater, signing/notarization, or human promotion gates.
Production root `src-tauri/**` remains unauthorized and the production Tauri decision remains
**NO-GO**.

## Tauri 08 synthetic workspace lifecycle

Tauri 08 adds a launcher-owned, synthetic-only lifecycle to the disposable full-renderer shell.
The immutable source fixture is checkpointed and closed before it is copied to one stable mutable
runtime profile. Git and filesystem mutations are confined to the canonical synthetic repository,
managed-worktree, and lifecycle-journal roots. The repository has no usable remote, and neither a
live Harness profile nor a caller-supplied path can become authority.

| Capability | Electron | Tauri development shell | Notes |
| --- | --- | --- | --- |
| `project:listBranches` | authoritative | development evidence | fixed `dev-project`; local synthetic refs only |
| `project:getCurrentBranch` | authoritative | development evidence | fixed synthetic repository |
| `workspace:suggestNames` | authoritative | development evidence | bounded synthetic project input |
| `workspace:archivePreview` | authoritative | development evidence | preview lease precedes archive commit |
| `workspace:archive` | authoritative | development evidence | Tauri 08 delete path rejects unconfirmed dirty state; see Tauri 16 for retention |
| `workspace:restore` | authoritative | development evidence | Tauri 08 recreates deleted worktrees with journaled Git/DB compensation; see Tauri 16 for in-place restore |
| `workspace:update` | authoritative | development evidence | bounded rename with compensation |
| `workspace:create` | authoritative | development evidence | branch-based only; ordered progress and cancellation |
| `workspace:archiveStream` | authoritative | development evidence | ordered preview/archive progress and cancellation |
| `workspace:status` | authoritative | development evidence | one private ordered Rust-owned event feed |
| `workspace:created` | authoritative | development evidence | emitted after the committed create state |
| `workspace:updated` | authoritative | development evidence | emitted after the committed update/restore state |
| `workspace:archived` | authoritative | development evidence | emitted after the committed archive state |
| Other workspace/project mutations | authoritative | unsupported | no clone/add/remove, pickers, scripts, PR/issue creation, or external apps |

The renderer registers exactly one private `__harness:workspaceEvents` Tauri `Channel`. Rust owns
that reserved registration route and never forwards it to Node. Node can emit only the four
authenticated event frame names above; lifecycle calls wait for event registration so the first
committed event cannot race the WebView subscription. The public Tauri capability file remains the
same exact three broker permissions.

Lifecycle operations use bounded relative journal records and reconcile incomplete work before a
new request is accepted. Sidecar restart reopens the same runtime database only after the prior
generation is verified dead; active streams are failed once and never replayed. Native evidence
requires deterministic shutdown, an unchanged source-fixture digest, no surviving process or
process group, no lifecycle journal/owner/temp residue, and no unexpected managed worktree.

This phase does not authorize GitHub mutations, production credentials, live paths, arbitrary
setup scripts, production `src-tauri/**`, packaging, or promotion. Tauri 05 remains **NO-GO**.

## Tauri 07 GitHub read parity

Tauri 07 adds an explicit, development-only GitHub fixture to the same disposable full-renderer
shell. Without fixture arguments the development shell and native smoke remain offline and every
GitHub route is unsupported. With validated `owner/name`, positive expected PR identity, and an
explicit `number|branch` resolution mode, the synthetic copied profile can exercise exactly five
reads through a Node-sidecar-only `gh auth token` credential. Number mode uses the copied PR number;
branch mode resolves only the seeded branch and rejects a result that does not match the expected
PR identity.

| Capability | Electron | Tauri development shell | Notes |
| --- | --- | --- | --- |
| `github:getWorkspacePr` | authoritative | opt-in development evidence | seeded workspace identity; summary only |
| `github:getPrWorkspace` | authoritative | opt-in development evidence | 1 MiB bounded response; mutation authority projected false |
| `github:getPrActivityPage` | authoritative | opt-in development evidence | bounded opaque cursor; deterministic mock required, native proof when fixture has a next page |
| `github:listPrs` | authoritative | opt-in development evidence | fixed synthetic project and repository authority |
| `github:listIssues` | authoritative | opt-in development evidence | fixed synthetic project and repository authority |
| GitHub mutations/connect/logout/open-browser | authoritative | unsupported | absent from renderer, Rust, and Node allowlists |
| Other commands/events/streams | authoritative | unsupported except Tauri 06 surface | bounded failure; no generic broker |

The launcher scrubs ambient GitHub credentials and host overrides before Rust starts. Only the Node
sidecar may obtain a process-lifetime credential from the canonical `gh` executable; the credential
never reaches Rust, the WebView, logs, errors, markers, reports, fixtures, or a digest. Requests stay
bounded to 64 KiB and only authenticated Node responses may use a 1 MiB frame / 2 MiB receive
buffer. The repository fixture never authorizes a local path or live Harness profile, the default
smoke stays offline, and an authenticated native smoke is always explicit. Tauri 05 remains
**NO-GO** and production root `src-tauri/**` remains unauthorized.

## Tauri 09 imported profile mode

`imported-read-only` reuses the existing renderer but exposes only `app:ping`, `project:list`,
`workspace:list`, and `workspace:get` against a durable copied database. IDs are dynamic selectors;
repository/worktree paths become opaque sentinels. Rust and Node deny all commands outside this
manifest and every stream/event. Synthetic Tauri 08 behavior remains unchanged.

This does not complete terminal, Git/GitHub, lifecycle, settings, onboarding, telemetry,
integration, credential, external-app, updater, or release parity for imported profiles. All
integrations require reauthentication. Production Tauri remains **NO-GO**.

## Tauri 10A verified local checkout branch

The explicit `--inspect-repository` flag adds only `project:getCurrentBranch` to the four imported
reads for one selected primary checkout. Rust validates the request and uses the authenticated
initial Node generation to match the active project's stored path to the launcher selection.
After a match, Rust reads one bounded `.git/HEAD` file through pinned descriptors. The existing
typed response carries a branch label or `HEAD` for detached state. The imported UI keeps this
label separate from the saved workspace branch.

The grant ends when the initial sidecar exits, the main window closes, or pinned directory identity
changes. The copied profile stays read-only. Imported streams, subscriptions, GitHub, PTY, and
writes remain unavailable. The fixture proof uses the disposable development build. Production
Tauri remains **NO-GO**.

## Tauri 14 disposable project registration

`npm run tauri:dev -- --project-registration` enables the existing sidebar's **Add local repo**
and **Remove project** workflow for one launcher-owned synthetic checkout.

| Capability | Electron | Tauri disposable registration |
| --- | --- | --- |
| `project:pickDirectory` | authoritative | Rust-owned macOS sheet, exact fixture selection, cancellation, and an opaque one-use selection |
| `project:add` | authoritative | private fixture registration, idempotent for the one active row, visible after reload |
| `project:list` | authoritative | registration appears after add and disappears after removal |
| `project:remove` | authoritative | explicit in-app confirmation, live-workspace denial, and soft removal with history preserved |

The scripted native smoke uses the real renderer and a deterministic picker substitute. It proves
registration after reload, removal through the confirmation dialog, and fixture cleanup. Rust
pins the fixture for the run, and the sidecar independently checks repository identity and
confines writes to the disposable database. No new Tauri capability or shared IPC contract is
required. Imported modes, clone, and arbitrary local repositories remain outside the proof.
The packaged arm64 app separately passed actual AppKit picker cancellation and selection,
confirmation cancellation, and confirmed removal. See the
[Tauri 14 implementation report](../reports/tauri-14-synthetic-project-registration-parity-implementation-report.md).
Production Tauri remains **NO-GO**.

## Tauri 15 disposable Settings

The synthetic main window uses the existing Settings modal in default `npm run tauri:dev`.
Project Settings apply to the seeded project. Both imported modes keep their existing read
allowlists. The reviewed surface is described in the [Tauri 15 plan](../plans/tauri-15-disposable-settings-parity-plan.md).

| Frozen route | Disposable behavior |
| --- | --- |
| `settings:getEffective`, `settings:getProvenance`, `settings:getIssues` | Hydrate the synthetic User view from bounded preference layers and fixed issue markers. |
| `settings:set` | Write one allowed User preference. The theme applies to the WebView and branch prefix applies to new synthetic suggestions. |
| `settings:getProject` | Return layered Settings for the seeded, active project. |
| `settings:setProject`, `settings:setProjectLayer` | Write one allowed project-shared preference or one supported project-local Delegation preference. |
| `settings:changed` | Emit the empty invalidation payload after a layer commit to the synthetic main window. |

Settings preferences use only the disposable runtime profile. Live integration accounts, scripts,
worker execution, imported settings, production data and credentials remain outside this phase.
The [implementation report](../reports/tauri-15-disposable-settings-parity-implementation-report.md)
records the native proof and the named review status. Production Tauri remains **NO-GO**.

## Tauri 16 disposable Settings behavior

| Surface | Disposable behavior |
| --- | --- |
| `notifications:previewSound` | The synthetic main window can preview a saved allowlisted AppKit sound. `None` stops playback. The call stays in Rust and both imported modes deny it. |
| `settings:getProject`, `settings:setProject`, `settings:setProjectLayer` | The seeded test project and current opt-in registered test project have separate shared and local preferences. Removing a registration ends its Settings authority. Registering again starts with defaults. |
| `settings:set`, `workspace:archivePreview`, `workspace:archive`, `workspace:archiveStream` | The saved deletion preference determines the confirmation and archive behavior. Keep preserves dirty changes and the exact checkout while revoking terminal access. A stale confirmation fails closed. |
| `workspace:archived`, `workspace:get`, `workspace:list`, `workspace:restore` | A retained archive is projected with its exact synthetic workspace locator. Restore verifies the checkout and Git registration before reactivating it and reopening terminal access. The seeded project's sidebar exposes archived rows under **Archived workspaces**. |

See the [Tauri 16 implementation report](../reports/tauri-16-disposable-settings-behavior-implementation-report.md)
for deterministic tests, native evidence, and named review status. Production Tauri remains **NO-GO**.

## Tauri 17 disposable agent sign-in

The auth-only macOS launcher admits the attested test account and exposes the existing Agents
Settings UI with status from the official Claude Code and Codex CLIs. `harness:list` reports
sanitized status, `onboarding:login` sends a single fixed outcome, and a private typed command
disconnects the selected disposable provider. The default synthetic and both imported modes
deny these operations. The dedicated profile has no general terminal, workspace mutation, or
provider execution authority. Credentials stay with the provider and its disposable store.

See the [implementation report](../reports/tauri-17-disposable-agent-sign-in-implementation-report.md)
for the current evidence and live verification status. Production Tauri remains **NO-GO**.

## Tauri 18 disposable Project Actions

| Existing route | Disposable behavior |
| --- | --- |
| `run:list` | Lists two fixed actions and their running state for the active synthetic workspace. |
| `run:start` | Uses the saved Project Actions mode to replace the current run or allow the two fixed actions to overlap. Sends bounded output and the exit result. |
| `run:stop` | Waits for the selected workspace run to exit under the current owner and sidecar generation. |

The launcher grants only these run routes to the synthetic main window with `--fixture-runs`.
The settings layer stores the mode. The sidecar owns fixed actions, and archive drains them before
changing the worktree. The interactive Terminal action menu and custom commands remain outside
the fixture-run scope. Production Tauri remains **NO-GO**.

## Tauri 19 offline Knowledge Search

| Existing route | Disposable behavior with `--fixture-knowledge` |
| --- | --- |
| `knowledge:config` | Reports the effective wiki, search, provider and limit settings even when disabled. Retrieval, extraction and reranking stay off. |
| `knowledge:listPages` | Lists the three canonical sample pages for the active seed project while the wiki is enabled. |
| `knowledge:getPage` | Reads one exact manifest entry while the wiki is enabled. The path is a key and never a file operand. |
| `knowledge:search` | Enabled Basic uses the Tauri 19 Rust kernel. A missing addon produces a typed error. Wiki off, search off or None returns an empty array without preparing a batch or loading the addon. |

Only the synthetic main window has these reads. There is no wiki initialization, write,
import, Knowledge mutation event, QMD, agent retrieval, or live profile access. The app keeps the
supervised Node sidecar. See the [Tauri 19 report](../reports/tauri-19-offline-knowledge-search-implementation-report.md).

## Tauri 20 offline Knowledge Settings

| Existing route | Additional behavior only for the admitted seed project |
| --- | --- |
| `settings:getProject` | Resolves wiki and search enablement, Basic or None and the 1–100 limit with per-leaf provenance. Local overrides win. |
| `settings:setProject`, `settings:setProjectLayer` | Save shared or explicitly layered edits in the disposable runtime. No user-layer write. |
| `settings:changed` | One empty event after each changed commit. An open browser invalidates old content and checks the current configuration again. |

Every Knowledge read checks the active project and committed preferences in the Settings queue.
Invalid requests, lost authority and invalid layers fail even with an explicit search limit.
The ordinary shell retains the shared result limit and inert retrieval and extraction settings.
See the [Tauri 20 report](../reports/tauri-20-offline-knowledge-settings-parity-implementation-report.md).
Production Tauri remains **NO-GO**.

## Tauri 21 offline Knowledge History and Review

| Existing route | Read-only behavior with `--fixture-knowledge` |
| --- | --- |
| `knowledge:history` | Returns two fixed synthetic history entries, newest first, without reading a Git log. |
| `knowledge:listProposals` | Returns two pending sample proposals. Review displays titles, summaries and operation paths. No proposal can be created, approved or rejected. |

Both requests accept only the seed project ID from the authorized main window. The sidecar
rechecks the active project and committed wiki setting on every request. Disabling the wiki
denies both reads and removes all three views. Disabling search, choosing None or losing the
search addon leaves both previews available. The broker compares every row with its embedded
fixture before returning it. No route accepts a path or a commit selector.
See the [Tauri 21 report](../reports/tauri-21-offline-knowledge-history-proposal-review-parity-implementation-report.md).
Production Tauri remains **NO-GO**.

## Tauri 22 offline Knowledge proposal rejection

| Existing route | Extra behavior with `--fixture-knowledge-rejection` |
| --- | --- |
| `knowledge:rejectProposal` | Rejects one pending sample for the active seed with an optional single-line reason. Repeated decisions conflict. |
| `knowledge:listProposals` | Returns both fixed rows in order, including any rejected rows. Review displays only pending rows. |
| `knowledge:changed` | After commit the authenticated feed sends only the project ID to the live main window. Recovery rereads decisions without replaying them. |

The wiki must be enabled. The two private records survive reload and a sidecar restart
within the launch. Quit removes both. The original `--fixture-knowledge` grant still
denies rejection and Knowledge events. Neither mode applies changes or writes Git history.
See the [Tauri 22 report](../reports/tauri-22-offline-knowledge-proposal-rejection-event-parity-implementation-report.md). Production Tauri remains **NO-GO**.

## Tauri 23 offline Knowledge approval

Use `--fixture-knowledge-approval` alone. It includes the six reads, rejection and project
event above. The wiki must be enabled for the active seed. Search availability is independent.

| Existing route | Additional behavior for this launch |
| --- | --- |
| `knowledge:acceptProposal` | Accepts only the pending queue update. A repeat, competing decision or stale base returns conflict without changing the wiki. |
| `knowledge:listProposals` | Returns both ordered rows with the accepted revision and review time on the approved row. Review shows only pending rows. |
| `knowledge:getPage`, `knowledge:listPages` | Replaces one guide body and content. The three page summaries remain unchanged. |
| `knowledge:history`, `knowledge:search` | One synthetic entry precedes the two originals. Basic searches the corresponding page set with the existing Rust kernel. |
| `knowledge:changed` | The post-commit project event refreshes the visible tab, including an open reader. Restart never replays it. |

Quit discards both decisions. No real commits, moves, creation or persistent conflict state.
See the [Tauri 23 report](../reports/tauri-23-offline-knowledge-proposal-approval-synthetic-wiki-updates-implementation-report.md).
Production Tauri remains **NO-GO**.
