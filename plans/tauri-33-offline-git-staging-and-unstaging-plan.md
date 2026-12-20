# Plan — Tauri 33 Offline Git Staging and Unstaging

## Ticket / Feature

Let a developer stage and unstage whole files in the real Harness workbench on one disposable macOS arm64 checkout. Prove that the staged snapshot, previews and change notifications match Electron while all user data stays out of reach. **Production Tauri remains NO-GO.**

### Developer workflow

Run `npm run tauri:dev -- --fixture-git-staging` as a standalone mode. Select **Development** and inspect `partial.txt` in both lists. Move a single file, a checked selection in one area, or the whole area. Watch the counts and the selected comparison update. Quit to discard the session. A fresh launch restores the original fixture.

Keep `--fixture-diff` and `--fixture-git-workbench` read-only and mutually exclusive with the new flag. Permit only the four Tauri 32 bootstrap reads for the synthetic project and workspace, the following frozen commands and one event. No new shared contracts, preload methods, Tauri commands, permissions, schema changes or migrations.

| Surface | Meaning in this mode |
| --- | --- |
| `git:workingChanges` | Return the ordered staged and unstaged lists and branch metadata for `dev-workspace`. Bind the current list to one index revision. |
| `git:fileChange` | Return an exact current area and destination preview. Staged compares HEAD to the active index. Unstaged compares that index to the worktree. |
| `git:stage` | Copy the selected whole-file worktree entries into the private index, including removal of deleted paths. |
| `git:unstage` | Restore selected entries from HEAD and drop entries absent from HEAD. Preserve every worktree byte. |
| `diff:changed` | Invalidate both lists and deliver exactly `{ workspaceId: 'dev-workspace' }` once per successful operation to the initiating live feed. Both mutation commands return `void`. |

Exclude hunk staging, discard, commit, stash, checkout, branch and remote actions, watchers, checkpoints, comments, checks, generic file APIs, external tools, agent or terminal execution, unrelated events or streams, credentials, network, imported or live profiles, real repositories, signing, publication, production root `src-tauri` and cutover. Electron remains authoritative for live work.

## Affected Files

### Read before implementing

- [Migration architecture](tauri-migration-plan.md#architecture-direction), [route backlog](../docs/tauri-route-parity.md#remaining-development-work), [Tauri 31 closure](../reports/tauri-31-offline-git-changes-and-diff-review-implementation-report.md#human-security-review-and-closure) and [Tauri 32 closure](../reports/tauri-32-offline-git-workbench-and-staging-review-implementation-report.md#human-security-review-and-closure). Earlier approvals cover read-only review only.
- Root `AGENTS.md`, checked-in `.claude/rules/{security,architecture,conventions}.md`, `src/main/{git,ipc,diff}/CLAUDE.md`, `src/renderer/app/AGENTS.md:1–6`, `src/renderer/features/diff/AGENTS.md:1–45` and `spikes/tauri-dev-shell/AGENTS.md:1–25`. Treat IPC, process execution, Git and filesystem access, copied database isolation and packaging as heightened scrutiny.
- `src/shared/ipc.ts:850–870,1119`, `src/preload/index.ts:75–104,210` and `src/renderer/ipc/index.ts:39–94` for typed command, event and error boundaries. `src/main/ipc/register.ts:643–668,3718–3746`, `src/main/git/index.ts:1616–1639,1761–1774`, `src/main/ipc/register.diff.test.ts:445–467` and `src/main/git/workbench.test.ts:122–138` for actual request semantics and an alternate-index precedent.
- `src/renderer/features/diff/useGitWorkbench.ts:98–176,225–242` and `GitWorkbench.tsx:175–182,235–245,286–410` for destination-only moves, no-argument All and post-refresh selection. `useFixtureGitWorkbench.ts:20–117` and `FixtureGitWorkbench.tsx:63–152` for restricted rendering and stale-reply handling.
- `scripts/tauri-dev-shell-diff-fixture.mjs:61–112`, `scripts/tauri-dev-shell-git-workbench-fixture.mjs:1–83`, `src/main/tauri/devShellGitWorkbench.test.ts:102–249` and `devShellGitWorkbenchGit.test.ts:39–108,232–312`. The original digest includes identity and change time. A restored file can still be tampered with.
- In `spikes/tauri-dev-shell/src-tauri/src/` read `diff.sb:1–25`, `diff.rs:16–199`, `git_workbench.rs:29–143,159–260` and `git_workbench_smoke.js:1–218`. Mirror visibility checks and measured Monaco columns. Preserve earlier sandbox and driver behavior.
- `scripts/tauri-dev-shell-git-workbench-parity.mjs:48–140,154–277`, `spikes/tauri-dev-shell/git-workbench-rs/{reference.mjs:35–109,replay.ts:1–114}` and `scripts/tauri-dev-shell-git-workbench-smoke.mjs:1–67` for pinned references, isolated comparisons and exact packaged evidence.

### Modify

- `package.json:61–64`, `vitest.config.ts:51–53` and `.prettierignore:13` for the new proof commands, script tests and ignored verification build output.
- `scripts/tauri-dev-shell.mjs:154–221,2293–2295,2529–2770,2927–2961,3116–3285,3336` and `scripts/tauri-dev-shell.test.ts:269–378` for admission, seeding, immutable pins, proof phases and cleanup.
- Under `src/main/tauri/`, `devShellDiffGit.ts:17–86,130–227,243–350` and `devShellGitWorkbench.ts:67–101,173–283,316–386` for narrowly injected index selection, bounded input and shared read helpers. Keep the existing default reader and digest semantics. Update `devShellSidecar.ts:193–195,513–608,955,1154–1225,1278,1546–1612,1921,2085–2173` and `devShellSidecar.test.ts:391–416,2459–2512` for exclusive bootstrap, ownership, dispatch and draining.
- In the shell's `src-tauri/src/` update `lib.rs:11,643–680,719–738`, `broker.rs:143–211,887–903,1467–1536` and `supervisor.rs:411–458,647–913,1294–1310,1936–1940,2069–2112,2178–2244,2631–2719,2785–2888,3098–3181,4064–4100`. Share only shape validation from `git_workbench.rs:29–68` as needed. Keep Tauri 31 and 32 on their existing policies.
- `spikes/tauri-dev-shell/src/transport.ts:118–179,421–428,532–557,597–616,735–829,884–959` and `transport.test.ts:11–140,203–324,1824–2007`. Under `src/renderer/` update `ipc/transport.ts:25–26`, `bootstrap.tsx:25–28`, `app/App.tsx:13–16`, `app/AppLayout.tsx:290–316` and `app/AppLayout.test.tsx:63–100`. Extend `features/diff/GitWorkbench.tsx:145–245,286–410` only for explicit staging actions and selection. Reuse `FixtureGitWorkbench.tsx:1–152` for summary and restricted preview presentation.
- `scripts/tauri-route-inventory.mjs:13–51,87–154`, `scripts/tauri-route-inventory.test.ts:46–89`, generated `reports/tauri-route-inventory.md`, `docs/tauri-route-parity.md:60–79`, shell `README.md:3–26` and both shell and diff feature agreements.

### Create

- `scripts/tauri-dev-shell-git-staging-{fixture,parity,smoke}.mjs` and matching `.test.ts` files. Include reproducible sandbox, tamper, failure and crash probes.
- `src/main/tauri/devShellGitStaging.ts`, `devShellGitStagingIndex.ts` and `devShellGitStagingProjection.ts` with session and index tests. Separate pure decisions from Git and I/O.
- `spikes/tauri-dev-shell/src-tauri/src/{git_staging.rs,git_staging.sb,git_staging_smoke.js}` with colocated Rust tests. `src/renderer/features/diff/{FixtureGitStaging.tsx,useFixtureGitStaging.ts,FixtureGitStaging.test.tsx}` for interaction and recovery.
- `spikes/tauri-dev-shell/git-staging-rs/` as a locked, verification-only crate with replay adapter, Electron oracle, deterministic inputs, held-out and independent examples, Rust port and minimal build files. Keep recordings and built libraries out of staging and source control.
- `reports/tauri-33-offline-git-staging-and-unstaging-implementation-report.md` for evidence, limitations, rollback, independent verdicts and the named decision.

## Ordered Tasks

### Task 1 — Freeze the baseline and capture Electron behavior

Planning HEAD was `23e683189b4e7517b0878961e263195803890341` with 362 existing status entries. Recheck HEAD and capture status, file hashes including untracked work, default stage, architecture, tool versions, permissions, Tauri 31–32 pins and inventory before touching code. Preserve unrelated work. Use native Apple silicon and the offline tool cache for native claims.

Have an independent test author run the registered handlers on sacrificial copies of the seeded checkout, with watchers disabled and test services disposed. Record canonical stage-zero entries, ordered rows, metadata, previews, selection, emitted events and typed errors for each operation. Establish the following before writing the port.

- An omitted `paths` means all. Explicit `[]`, null, bad elements and malformed requests fail at the IPC boundary. The Git service's empty-array early return is not the public contract. Deduplicate exact names in first-seen order after checking the raw request bound. Include all on an empty area in the oracle. Disable empty controls in the UI.
- A single move uses the destination only. Unstaging `new.txt` from a staged rename leaves the original deletion staged and the destination untracked. Compare with Unstage all. Never silently add the source path to a destination request.
- For `partial.txt` capture HEAD, intermediate index and worktree including missing final newline. Stage copies the entire working version. Unstage restores HEAD in the index and preserves the working version. A stage/unstage cycle loses the intermediate version. Verify unrelated staged entries survive selective actions.
- Include deletion, addition, untracked, empty, binary, large, Unicode, spaces, mixed selections, duplicates and rejected paths. Prove failing-first cases for missing admission, wrong-area requests, stale receipts and prohibited writes.

Validate the baseline first. Record intentional red tests separately.

```sh
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/git/workbench.test.ts src/main/ipc/register.diff.test.ts src/main/tauri/devShellGitWorkbench.test.ts src/renderer/features/diff/FixtureGitWorkbench.test.tsx
```

### Task 2 — Prove a confined writable index before enabling actions

Reuse the Tauri 31 seed and Tauri 32 seal techniques in a separate launcher path. Reject combined flags, duplicate flags, inherited selectors, imported profiles, alternate roots and smoke parameters supplied by a developer launch. Require an exclusive private marker with pinned identity, change time and exact content. Inspect it and the immutable envelope before every spawn.

1. During launcher setup only, pre-store the finite fixture's eligible working blobs via fixed Git arguments with filters disabled. Include untracked, empty, binary and oversized-for-preview entries. Pin the permitted paths, regular modes and HEAD, initial index and worktree object IDs. Verify the existing tree budget of 256 entries and 2 MiB before sealing. Keep the original repository, object store, linked index, HEAD, refs, logs, config, worktree, profile and database sealed with the original digest throughout runtime.
2. Create a separate launcher-owned private directory beneath control for two alternate index slots. Initialize the first with a verified copy of the linked index. Pin directory identity and initial slot identity, SHA-256 and canonical entries independently of writable files. Use a fixed slot enum in private messages. Derive paths locally. Never accept a filename or environment override from the WebView. Restrict file size, count and ownership. Reject unexpected links, aliases, hard links, devices, locks and directory swaps.
3. Add a staging-only inherited macOS sandbox based on `diff.sb`. Permit writes only to the exact private index slots and required lock files. Deny writes to all original roots, control markers and adjacent paths. Keep network, execution and outside-read restrictions. Probe the actual staged Node and Git child for denial of outbound connections and forbidden reads and writes, and prove a legitimate candidate can be written. Test replacement races, including byte-restored tampering. Stop with a documented blocker if confinement requires a broad write grant.
4. Retain no-follow opens, fixed executable, argument arrays, literal pathspecs, scrubbed environment and bounded output. Exclude external filters, textconv, credential helpers, hooks, fsmonitor, submodules, automatic maintenance and lazy fetch. Pass `GIT_INDEX_FILE` only to the staging runner, including every index-dependent read. Earlier modes must never inherit it.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-git-staging-fixture.test.ts scripts/tauri-dev-shell-git-workbench-fixture.test.ts src/main/tauri/devShellDiffGit.test.ts`. Require the OS probes again in Task 7.

### Task 3 — Implement one verified index transition at a time in Node

Mirror `devShellGitWorkbench.ts:283–386` for scope and verification. Give staging a separate write lifecycle. A preview cancellation or Refresh must never silently supersede an accepted write.

- Independently validate exact envelopes, owner, bootstrap generation, feed, list revision, operation, ticket and workspace. Accept only current unstaged destinations for Stage and staged destinations for Unstage. Validate all members before touching the candidate. Use at most 64 input names before deduplication, 512 UTF-8 bytes per path and 64 combined list rows. Reject traversal, options, aliases, control bytes, pathspec magic, metadata, missing membership, unmerged entries, links and nonregular modes. No partial batch. Omitted paths use the complete verified area, including rename effects established by the oracle. Refuse incomplete or truncated lists.
- Model the exact next stage-zero map in Node using the sealed catalog and current index. Apply worktree values for Stage and HEAD values for Unstage, deleting missing entries. For All, verify the complete worktree or HEAD map. Never implement all by dropping rename sources from the calculation. Preview size restrictions alone do not disqualify an otherwise eligible sealed file.
- Copy the verified active index to the inactive slot with exclusive ownership. Build the candidate using bounded NUL-delimited `git update-index -z --index-info` input or an equivalently confined plumbing operation. Use preseeded IDs only. Avoid unrestricted `git add` or `git reset` in the running shell. Compare `git ls-files --stage -z` on the candidate to the complete expected map including untouched entries. Verify objects, file pin, post-action list, immutable seals and absence of unexpected residue before returning an authenticated private preparation receipt. An inactive candidate is invisible to readers.
- Preserve Tauri 32 limits of 64 KiB per preview side, 128 KiB per patch, 256 hunks, 256 KiB stdout, 8 KiB stderr, five seconds per Git process and ten per request. Bound stdin, index size and authenticated frames explicitly. Await child close and drain pipes on all outcomes. Normalize errors to safe typed categories without paths, raw Git output or environment data.
- Compare real Electron and sidecar operations on fresh twin checkouts after each step. Compare logical index entries across twins, since raw Git stat caches vary by filesystem. Compare immutable seals against each twin's own baseline. Exercise exact limits and one beyond, wrong-area selections, object and mode substitution, unrelated-entry preservation and concurrent reads.

Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellGitStaging.test.ts src/main/tauri/devShellGitStagingIndex.test.ts src/main/tauri/devShellGitWorkbench.test.ts src/main/tauri/devShellGitWorkbenchGit.test.ts src/main/tauri/devShellSidecar.test.ts`.

### Task 4 — Bind publication and the event to the current owner

Follow `supervisor.rs:813–909,2069–2112,2178–2244,3109–3119` and `transport.ts:532–557,597–616,822–829,928–959`. Replace assumptions that only two review modes exist with explicit mutually exclusive discovery. Use a private `__harness:fixtureGitStagingEnabled` query on the existing invoke bridge. Fail closed on missing, inconsistent or malformed discovery. Keep generic synthetic routing, raw Node review events and streams unavailable.

1. A successful list returns private authority tied to the current main window, feed registration, process generation, workspace, list ticket and active slot revision. Keep it outside the frozen DTOs. Capture it synchronously before asynchronous transport work. Bind each preview and write to the exact displayed list. Never reattach a stale A/B/A request to a newly identical list. Validate membership in Rust and Node independently. Revoke stale tickets on Refresh, failure, owner loss and write admission, including pressure rejection. Maintain eight live requests maximum and one exclusive write, with no write queue or automatic retry. Preserve duplicate-ID ownership.
2. Invalidate old previews immediately. Drain or cancel prior Git readers before slot reuse. Reject conflicting reads and writes until the one admitted worker has terminated or published. A dropped WebView future cannot release its permit early. Only an explicit new list may start a replacement sidecar. A write cannot trigger startup or replay.
3. The supervisor stores the committed slot, monotonically increasing revision and verified content and identity pins for this process lifetime. Under one guarded transition, check the authenticated receipt, exact request ID, requested paths or All, owner, current generation, prior pin, candidate pin and immutable seals. Bind the Node session to the same committed revision on subsequent requests and bootstrap. Atomically switch the active pointer exactly once. Keep filesystem mutation, Git semantics and SQLite in Node. No new public route for preparation, commit or recovery.
4. Before publication, failure or owner loss preserves the previous slot. After publication, missing acknowledgment preserves the new slot. Never infer the winner from file timestamps or a writable marker. Reap the old process group before disposing of known inactive scratch. Never delete a foreign lock or promote an orphan. On unknown locks, altered active index, changed original seal, malformed receipt or ambiguous ownership, refuse further writes. Require explicit Refresh for recoverable uncertainty and a new disposable launch for integrity failures. The whole app exiting discards both slots.
5. Only after publication, invalidate caches and deliver one validated `diff:changed` to the initiating still-live feed, then complete the command as `void`. Use a private correlated receipt with the literal event name in Node, Rust and transport. Keep unsolicited events from review processes denied. Drop duplicates, stale and foreign deliveries. No event on rejection or pre-publication failure. Never send a missed event to a replacement renderer. The next list reads committed truth. Reject extra event fields and keep limits of 64 KiB per authenticated request and 1 MiB per response including encoding overhead.
6. Test direct bridge calls, mixed grants, repeated receipts, late successes and errors, registration replacement, wrong owners, reload, disposal, saturation, shutdown and forged bootstrap. Ensure prior fixtures cannot acquire the new commands or event.

```sh
npm run tauri:dev:typecheck
node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/main/tauri/devShellSidecar.test.ts
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
```

### Task 5 — Wire staging controls and publish accurate coverage

Branch before live hooks, onboarding, telemetry and preference writes. Reuse the workspace picker, `GitChangePanes`, splitters, summary and restricted local Monaco. Preserve Electron controls and Tauri 32's read-only layout. Add single-destination, selected-path and All actions with keyboard-accessible checkboxes in staging mode only. Separate checked membership by area and list revision from the preview selection. Never turn an empty selection into All. Disable duplicate submissions and clear stale content immediately.

Subscribe only to the current workspace's `diff:changed`. Coalesce the event and command completion in either order to one fresh list and preview. Handle command failure, event loss and ambiguous completion with an explicit Refresh and no second write. Clear old checked selections. Preserve the exact area and destination if still present, otherwise choose first unstaged, first staged, then none. Test StrictMode, late replies, listener cleanup, errors, empty lists, blocked previews, both layouts, focus, narrow panes and absence of unsupported controls.

Add distinct inventory rows for the two new commands and the event once all layers enforce them. Retain the existing workbench and combined diff rows. Check source evidence and negative tests independently of totals. Expect 61 of 214 commands, 7 of 24 events and 6 of 11 streams admitted across modes, leaving 175 of 249 unavailable. Update usage, security boundaries and backlog.

```sh
node scripts/tauri-route-inventory.mjs --write
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run scripts/tauri-route-inventory.test.ts src/renderer/app/AppLayout.test.tsx src/renderer/features/diff/FixtureGitStaging.test.tsx src/renderer/features/diff/FixtureGitWorkbench.test.tsx src/renderer/features/diff/FixtureDiffReview.test.tsx src/renderer/features/diff/DiffPanel.test.tsx
```

### Task 6 — Verify deterministic decisions with Rust Anything

Use the Tauri 32 runner pattern in a separate `git-staging-rs` crate and scratch directory. Retain cached Rust Anything 6.1.0, pinned CLI hash, staged Node 22.12.0, offline locked Cargo, actual source and input hashes, recorded metadata and tool versions. Verify Tauri 31 fingerprint `abbc0ce3ca1bb3d0` and Tauri 32 fingerprint `bde5227f4993a77f` remain intact. Never regenerate earlier pins to make a failure disappear.

1. Record at least 32 distinct deterministic cases before writing the Rust port. Use actual registered TypeScript handlers, GitService and real Git fixture transitions from Task 1. Capture selection with the actual renderer hook and a recording transport. Separate safety refusals beyond Electron's scope from parity cases. A canned transcript, newly written expected-value function or the new Node implementation alone cannot serve as the oracle.
2. Compare the actual staging TypeScript decisions and the verification-only Rust port against the oracle. Cover omitted versus empty inputs, validation and deduplication, source selection, staged map changes, both ordered row sets, statistics, preview selection and event decisions. Normalize only volatile fields. Retain logical object identity and final newlines. Feed Rust bounded synthetic observations for Git-dependent results. Never give it access to live files, Git execution, tokens or profile data.
3. Run Rust Anything `diff` and `gate` with held-out seed 33. Require all recordings matched, nonempty fresh and perturbed sets, independent held-outs and fresh real Git comparisons. Zero missing, dropped, accepted, ill-typed, known or unexpected differences. In isolated copies separately change empty arrays to All, swap the partial file source and expand a rename destination into both names. Require detected differences for each against the unchanged recordings. Restore and rerun green. Report counts, versions and hashes only.

```sh
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-git-staging-parity.test.ts
cargo test --locked --manifest-path spikes/tauri-dev-shell/git-staging-rs/Cargo.toml
npm run tauri:dev:stage
npm run tauri:dev:git-staging:parity
```

### Task 7 — Prove packaged behavior, crash boundaries and cleanup

Build a fresh native macOS arm64 package with the staged Node executable and native modules. Reject stale output, translation, missing OS probes and simulated success. Use real controls, the prior visibility wait, fixed diagnostic categories and bounded no-follow proof reads. Keep crash controls confined to authenticated, launcher-selected test phases.

| Scenario | Required observation |
| --- | --- |
| Workflow | Stage and unstage the partial file, selected batch, rename destination, deletion, untracked and All. Compare counts, selection and actual old and new rendered lines in split and unified layouts. Verify blocked binary and oversized previews followed by a valid preview. Count successful events, explicit Refresh and reload. |
| Isolation | Verify the sandbox denials and legitimate slot writes. On separate sacrificial fixtures reject original or alternate index drift, object substitution, modified marker or config, foreign lock, symlink and ancestor swaps. Confirm unchanged original seals on every permitted run. |
| Concurrency and failure | Double click, overlap a read and move, exceed capacity, send stale tickets and malformed batches, lose a feed and interrupt Git. Verify no partial publication, stale delivery or unintended replay. |
| Before publication | Kill the sidecar during a live candidate Git operation and separately after preparation before acceptance. Observe the previous revision after one supervised restart and explicit Refresh. Prove old descendants are gone and the candidate was never used. |
| After publication | Kill the sidecar after the supervisor switch and before public completion. Verify only the new revision survives, no duplicate events or writes, and a fresh list restores safe actions. Test renderer replacement at both boundaries. |
| Teardown | Exercise normal quit, close during work, timeout and interrupted launch. Drain or terminate Git, Node and all descendants before removal. Verify no owned locks, slots, worktrees, copied profiles, proof artifacts or replay libraries remain. A fresh app starts from the original seed. |

Use deterministic barriers at the actual transition points. Never substitute sleeps or fabricated success markers. Capture independent proof of process exit, immutable hashes and slot outcomes. Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-git-staging-smoke.test.ts scripts/tauri-dev-shell-git-workbench-smoke.test.ts` and `npm run tauri:dev:git-staging:smoke`. Manually exercise or automate the actual developer launch separately.

## Execution Strategy

- **Task shape and pattern** — High complexity, cross-cutting UI, IPC, Git, filesystem, process and packaging boundaries. Use parallel sectioning followed by evaluator-optimizer review. A shared mutation protocol and commit point must precede independent module work.
- **Owners** — Integration lead owns Task 1, launcher, package and test configuration, inventory, packaged runner, documentation and staging. One coder owns Node and sidecar, one Rust supervision, sandbox and native driver, one renderer and transport, and one verification crate and parity runner. Independent test authors own tests and held-out expectations. Coordinate colocated Rust tests with the native coder. Separate code-review and verifier agents issue independent verdicts.
- **Sequence** — After Task 1 agree grant names, slot layout, private receipts, error categories, ownership, limits and crash barriers. Prove Task 2 confinement before exposing actions. Parallelize independent parts of Tasks 3–5 and reference collection for Task 6. Integrate Node, Rust, transport and UI in order. Serialize builds using shared Cargo outputs, all staging, parity and packaged runs. Prefer a team when `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and TeamCreate is available, otherwise parallel subagents in bounded waves.
- **Closure** — Require independent reruns of the parity and packaged proofs, adversarial checks and a separate named human security decision after evidence is available. Review the writable boundary, process confinement, authenticated IPC, slot publication, crash recovery, events and teardown. Record reviewer, scope and evidence. No earlier approval transfers.

## Execution Bounds

- Work budget is 30 minutes or 40 tool calls per implementation pass, whichever comes first. Record progress, outstanding work and the next reproducible step at the boundary.
- Stop after ten minutes without a verified finding or two failed attempts at the same required dependency. Record the blocker and smallest recovery step. Reap owned descendants, remove owned scratch and restore default staging even on failure. Never report skipped checks as passed.

## Validation Gate

Run every task-specific check and then the following from the repository root. Use exclusive staging and cached tools. The two staging npm commands and the new verification crate are implementation deliverables. Arrange default-stage restoration on every error path.

```sh
set -e
export CARGO_NET_OFFLINE=true
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check
cargo clippy --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/chat-stream-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-stream-rs/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/chat-resume-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-resume-rs/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/chat-fork-stream-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-fork-stream-rs/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/diff-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/diff-rs/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/git-workbench-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/git-workbench-rs/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/git-staging-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/git-staging-rs/Cargo.toml
npm run tauri:dev:stage
npm run tauri:dev:chat:parity
npm run tauri:dev:chat:edit:parity
npm run tauri:dev:chat:actions:parity
npm run tauri:dev:chat:stream:parity
npm run tauri:dev:chat:resume:parity
npm run tauri:dev:chat:fork-stream:parity
npm run tauri:dev:diff:parity
npm run tauri:dev:git-workbench:parity
npm run tauri:dev:git-staging:parity
npm run tauri:dev:git-staging:smoke
npm run tauri:dev:git-workbench:smoke
npm run tauri:dev:diff:smoke
npm run tauri:dev:chat:fork-stream:smoke
npm run tauri:dev:chat:resume:smoke
npm run tauri:dev:chat:stream:smoke
npm run tauri:dev:chat:actions:smoke
npm run tauri:dev:chat:edit:smoke
npm run tauri:dev:chat:smoke
npm run tauri:dev:knowledge:smoke -- --approval
npm run tauri:dev:settings:smoke
npm run tauri:dev:smoke
npm run tauri:dev:stage
test -z "$(find spikes/tauri-dev-shell/src-tauri/resources/dev-shell -name '*replay*.node' -print)"
bash ci/harness-gates.sh
git diff --check
git diff --quiet main -- src/shared src/preload scripts/migrate.ts ':(exclude)src/shared/sessionRecovery.ts'
test -z "$(git ls-files --others --exclude-standard -- src/shared src/preload | grep -vx 'src/shared/sessionRecovery.ts' || true)"
test "$(shasum -a 256 src/shared/sessionRecovery.ts | cut -d' ' -f1)" = 75731ddce2dfbdff1eddfc1066d625d52b7d7cffd301271eb140e862e787f7ab
shasum -a 256 spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Compare all protected paths to Task 1, including the complete permission directory, Electron services, frozen contracts, Tauri 31–32 reference inputs and the pre-existing `sessionRecovery.ts` exception. Keep main capability SHA-256 `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` with only invoke, stream start and stream cancel. Keep `tauri.conf.json` SHA-256 `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`, CSP, renderer sandbox and context isolation unchanged. Check the default 25-route smoke and restored resource manifest, native architectures and dependencies. No new fixtures, credentials, recording data or verification binaries in the runtime package.

Run the repository's `/verify` evidence loop, including a focused test rerun and the demonstrated workflow. Record advisory findings and unresolved checks separately. Roll back by quitting the disposable app and omitting the flag. To revert the implementation, remove only this phase's changes, regenerate inventory and restore default staging. No user database or repository recovery is required.

## Acceptance Criteria

- [ ] Only `--fixture-git-staging` adds the two writes and scoped event. All earlier modes and Electron retain their prior behavior.
- [ ] Single, selected and All operations match registered Electron behavior over the supported fixture, including partial edits, renames, empty requests, metadata, selection and both preview areas.
- [ ] A real alternate Git index changes atomically. The original index, object store, HEAD, refs, worktree and database stay sealed. OS sandbox probes and confinement, pressure and lock tests pass.
- [ ] Only the initiating live owner receives the validated event. Stale or conflicting work cannot publish. Crashes preserve the correct revision without automatic replay.
- [ ] Rust Anything matches real TypeScript observations with all negative controls detected and restored comparisons passing.
- [ ] Packaged native workflow, restart windows, interruption and residue checks pass. Earlier proofs, blocking gates, documentation, inventory, default restoration, `/verify` and both independent verdicts are complete.
- [ ] Separate named human review approves the Tauri 33 disposable staging boundary only. **Production Tauri remains NO-GO.**
