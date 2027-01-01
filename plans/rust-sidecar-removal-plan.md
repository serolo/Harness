# Replace the Harness Node.js sidecar with Rust

## Ticket / Feature

Migrate the Tauri development app on `tauri` (baseline `276569d`) to a Rust backend. A clean, locally built macOS app must start, serve every supported daily workflow and quit on a machine without Node, npm, Vite, a staging directory or a parent development launcher. Keep React, TypeScript, xterm.js and npm for development and building assets.

**Proposed decision.** Run services inside the existing Tauri process, behind the current Rust broker. Use an owned session with bounded worker queues. Retain separate OS processes for Git and the interactive shell. Remove the Node runtime, child protocol and fallback paths after parity. This changes crash containment. Task 1 must establish whether in-process execution meets isolation and cleanup requirements before the rest of the implementation depends on it.

**Scope.** Preserve the disposable, synthetic Development session described by README.md and GAPS.md. Chat stays simulated. Keep credentials, personal profiles, real providers, remote GitHub operations, Browser and production distribution unavailable. No new permissions, root src-tauri, schema feature, main merge or production release. A full app restart creates a fresh session. A recoverable worker restart retains the existing one.

**Completeness rule.** Account for every sidecar route, including disabled branches. Port all daily behavior and any retained private test behavior. For historical modes that have no daily entry point, retain reference evidence in the original isolated checkout and explicitly retire the local implementation after review, or port it as an isolated test. Never keep a Node fallback or quietly drop a supported workflow. A mode with unresolved ownership or required parity blocks deletion. Restoring product features is separate work.

## Affected Files

### Read before implementing

Paths below use **shell** for `spikes/tauri-dev-shell` and **native** for `spikes/tauri-dev-shell/src-tauri`. Line references refer to the baseline.

| Source | Contract to capture |
| --- | --- |
| `AGENTS.md`, shell/AGENTS.md, `scripts/dev.mjs:5–31`, `scripts/dev.test.ts:1–39` | Synthetic sessions only, no flags or environment overrides, Tauri required |
| shell/src/transport.ts:66–151 and 1553–1612, native/src/lib.rs:711–745 | Renderer allowlists and the three invoke, stream-start and stream-cancel handlers |
| native/src/supervisor.rs:1667–1751 and 4686–4717, native/src/protocol.rs:7–16 | Document retirement, generation invalidation, single restart and byte limits |
| `src/main/tauri/devShellSidecar.ts:1497–1534, 1857–2470, 2728–2775` | Database startup, route dispatch, readiness, cancellation and late replies |
| `src/main/db/openAtPath.ts:62–119`, `src/main/db/migrations/index.ts:61–143` | Connection policy, ordered migrations, schema probes and read-only validation |
| `src/main/tauri/devShellOrdinaryChat.ts:65–105`, `devShellChat.ts:437–443` | Exclusive startup recovery, status changes and clock clamping |
| `src/main/tauri/devShellPty.ts:9–20, 129–164, 223–227` | Session caps, argument checks, environment and trusted working directory |
| `scripts/tauri-dev-shell.mjs:1161–1230, 1390–1741, 2447–2517, 3053–3104` | Fixture seeding, process tracking, staging, ownership and cleanup failure |
| native/build.rs:8–31, native/tauri.conf.json:30–38, `scripts/tauri-dev-shell-stage.mjs:661–701` | Debug shims, bundled resources, binary and JS entry point |
| `vitest.config.ts:10–16`, `package.json:12–24` | Daily tests omit src/main/tauri. The current typecheck also includes the sidecar |

### Modify

- Native `src/{lib,broker,supervisor,protocol}.rs` and existing domain modules. Preserve authorization and response filtering while changing dispatch. Modify Cargo.toml and Cargo.lock together.
- Native build.rs, tauri.conf.json, shell staging inputs, scripts/dev.mjs and its tests, launcher, package manifests, lockfiles, tsconfigs and Vitest discovery. Remove obsolete staging, probes and sidecar-only sources after proving replacement.
- Update README.md, both AGENTS.md files and GAPS.md where behavior changes. Replace Node ownership instructions with equivalent native invariants. Keep the historical checks and restrictions identifiable.
- Preserve `src/shared/**`, renderer clients and shell/src/transport.ts signatures. No shared contract changes expected. Any unavoidable addition requires append-only review and typed errors end to end.

### Create

- `plans/rust-sidecar-coverage.md` for a route and evidence ledger. Use one row per operation and mode with caller, authority, original handler, state, effects, events, limits, Rust owner, expected failure, test and disposition.
- Native `src/runtime/` for session lifecycle, dispatch, storage, repositories, processes, PTY and domain services. Reuse existing Rust validation modules. Keep tests beside services and add cross-service tests under native/tests/.
- `spikes/tauri-dev-shell/src/transport.runtime.test.ts` for contract replay, `scripts/runtime-parity/` for synthetic reference capture and `scripts/verify-rust-runtime.sh` for the clean app check. These are proposed files. Keep private observations outside the repository.

## Ordered Tasks

Each task is a reviewable change. Keep the daily launcher on the baseline until Task 8. Build the candidate through Rust tests and a private comparison harness, with no renderer-selectable backend. Use separate, disposable roots for comparisons. Never run two writers, two recovery owners or two shells against one session.

### Task 0 — Freeze the observable baseline

1. Record revision, tracked and new source digests, tool versions, protected inputs and a restorable baseline build in isolation. Exclude unrelated IDE files. Obtain independent design review before runtime edits. Inventory all branches of the dispatcher, internal control messages, stream acknowledgements, startup checks and cleanup helpers against the transport and Rust broker. Package dependencies alone do not establish usage.
2. Distinguish daily, private comparison and denied paths. Include settings, sound, offline integrations, analytics, knowledge, imported profiles, fixture runs, agent sign-in, registration, workspace review, Git, terminals, chat and internal mode queries. Record explicit denials and any test-only Node consumers, including native/src/analytics_tests.rs.
3. Capture deterministic synthetic request, response, error, stream, event and database examples. Normalize only declared volatile fields while retaining identifier relationships, ordering and timestamp bounds. Never record terminal contents from user sessions. Add negative controls that fail on a missing event, broadened grant, wrong error or duplicate write. Test that every ledger row maps to a test or reviewed retirement.
4. Measure cold launch to ready, process count, idle memory across the process tree, artifact size and terminal throughput under fixed conditions. Agree on regression tolerances before changing behavior.

**Exit** — Run `npm test -- scripts/dev.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and the baseline gate below. Verify the new replay suite detects deliberate mismatches. Keep the prior executable and its matching resources together.

### Task 1 — Prove the process boundary and lifecycle

1. Extract a typed backend interface behind the three handlers in lib.rs. Pass validated operations and immutable session, document, generation, feed and checkout identity. Authorize before queueing, before irreversible effects and before delivery. Keep typed AppError codes and sanitized messages. Reject unknown fields, oversized values and stale handles. No arbitrary SQL, paths, command strings or generic native invoke API.
2. Model starting, ready, draining, failed and stopped states. Own a serialized database worker, bounded process jobs and per-stream cancellation. Keep blocking SQLite, PTY reads and Git waits off the WebView thread. Carry the current 64 KiB request, 1 MiB response and 2 MiB buffer ceilings and tighter route limits through typed dispatch. Bound queue lengths and reject overload deterministically.
3. Prototype ping, cancellation and a simulated worker failure. Close admission, revoke old handles, drain or cancel jobs, prove prior owners dead, recover once and open the circuit on a second failure. Never retry ambiguous writes. If a worker cannot be joined, fail closed. A thread cannot contain a native abort.
4. Demonstrate cleanup after forced app death and review which sandbox restrictions were applied to Node, including supervisor.rs:6509–6622 and knowledge.rs:134–146. Do not move unrestricted code into a privileged process. If independent crash recovery or OS sandboxing cannot be preserved, select a supervised **Rust-only** helper for those operations before proceeding. Document that architecture change, keep authenticated bounded IPC for the helper and repeat the review. No Node in either design.

**Exit** — Run Rust filter `runtime::session` and the transport replay. Demonstrate stale delivery suppression, saturation, panic, failed shutdown and second-failure denial. Record the isolation decision and its approver.

### Task 2 — Port session bootstrap, SQLite and recovery

1. Move private temporary root creation, identity checks, synthetic checkout construction, seed data and profile ownership into Rust so the app can start directly. Reject substituted directories, symlinks and unexpected existing files. Keep ownership proofs private. Never accept a renderer-supplied root.
2. Evaluate `rusqlite` with bundled SQLite against the pinned toolchain and required SQLite features. Use one connection owner, bound parameters, explicit transactions, WAL and foreign keys. Preserve read-only checks for any retained import test. Reject incompatible future schemas without writes.
3. Port the registry through 0028 in actual registry order. Preserve duplicate version entries 0008 and 0015, additive probes, reserved entries and atomic user_version updates. Compare fresh and upgraded synthetic snapshots including indexes, constraints, triggers, data and integrity checks. Test interrupted migration, lock contention and repeat open. Keep the schema unchanged. If a schema change becomes necessary, split it into a reviewed migration with a rollback note and resolve the absent scripts/migrate.ts in this derivative first.
4. After exclusive ownership and before IPC or scheduling, run the Rust equivalent of TurnsRepo.reconcileInterruptedChats once per backend startup. Update affected working workspaces through the equivalent status manager to needs_attention in the same transaction. Preserve unrelated rows and event time bounds. Start no agent. Resume stays explicit in the interrupted tab.

**Exit** — Run Rust filters `runtime::storage` and `runtime::recovery`. Cross-open synthetic copies in both implementations. Verify failed startup publishes no ready state, no double recovery and no writes outside the session.

### Task 3 — Port reads, settings and offline projections

1. Mirror `src/main/ipc/readModelRoutes.ts`, devShellSettings.ts and devShellOffline*.ts using typed Rust repositories. Reuse settings_boundary.rs, sound_preview.rs and existing offline validators. Preserve nulls, ordering, pagination, defaults, revision checks and errors.
2. Serialize updates, recheck ownership before commit and publish scoped events only after commit. On a lost reply require a fresh read. Validate atomic file replacement and bounded sizes. Keep unavailable integrations unavailable and secrets out of logs.
3. Reconcile analytics, GitHub, knowledge and fixture paths against the ledger. For each retained private mode preserve grants, offline restrictions, decision ordering and projection validation. Move required data independently of the Node bundle. Preserve exact search semantics and run the pinned Rust Anything comparison where applicable.

**Exit** — Run Rust filter `runtime::reads` and replay settings, project lists, disabled operations, stale updates, malformed stored data and retired documents. Require zero unexpected differences.

### Task 4 — Port workspace, filesystem and Git operations

1. Mirror devShellWorkspace.ts, devShellProjectFolder*.ts, devShellRetainedWorktrees.ts, devShellGit*.ts and devShellDiff*.ts behind existing native registration, verified repository and diff checks. Keep trusted checkout paths private and distinct from display labels.
2. Use a fixed Git executable and argument arrays, controlled environment, offline policy, bounded output, deadlines and cancellation. Preserve hook and configuration restrictions. Revalidate directory identity and worktree pointers at use. Reject traversal, replacement, unexpected refs and stale grants.
3. Preserve single-use archive previews, retained primary checkout, managed worktree journal recovery and post-commit event ordering. Never delete a primary checkout or replay a write after lost acknowledgement. Preserve Combined diff handling for staged, unstaged, untracked, binary and oversized files according to the existing contract.

**Exit** — Run Rust filter `runtime::workspace` and `npm test -- spikes/tauri-dev-shell/src/transport.combinedDiff.test.ts`. Exercise dirty checkout, directory swap, registration crash, mismatched HEAD, stale preview and interrupted cleanup with synthetic repositories. Check the initial and final Git status and ownership.

### Task 5 — Replace node-pty and child supervision

1. Prototype `portable-pty` against the actual macOS shell lifecycle. Verify process-group ownership, resize, exit reporting, descriptor closure and descendant cleanup before choosing it. Reuse the process owner from Task 4. Keep the fixed login shell, restricted environment, authorized cwd, warning and close confirmation.
2. Preserve four active PTYs, 32 KiB chunks, eight credits, 256 KiB output buffer, 64 KiB write cap, 20–500 columns, 5–200 rows and one-second termination grace. Test split UTF-8, stalled readers, cancelled subscriptions, late acknowledgements and close during spawn. Preserve byte ordering and terminal exit exactly once.
3. Revoke access on retirement and shutdown. Reap owned children and verify identity before escalation. Test with a nested disposable shell, unrelated sentinel process and forced app termination. Never kill by name or stale PID. Retain an uncertain session root for diagnosis.

**Exit** — Run Rust filter `runtime::pty` and a real native terminal walkthrough. Confirm no orphan or leaked descriptor after repeated open, resize, cancel, close and quit. Verify the unrelated sentinel survives.

### Task 6 — Port offline chat, streams and concurrency

1. Mirror devShellOrdinaryChat.ts, devShellChatStream*.ts and devShellOrdinary*.ts using existing ordinary_chat.rs and related validators. Preserve the Development-only initial tab, eight-tab limit, fresh history and tab reads, explicit Send, Stop, Resume, edit, clear, detach and fork behavior.
2. Capture Stop targets before asynchronous waits. Keep independent ownership for workspace, chat and PTY. Retain the one-example limit, draft-only behavior, source witnesses, separate one-use seed claims and charge hidden rows against capacity. Commit each claim before first execution. Never rearm a spent claim.
3. Persist ordered events and terminal status with the same transaction boundaries. Test concurrent first sends, cleared sources, retired documents, mixed streams, cancellation versus completion, lost replies and crashes before and after commit. Keep the simulator deterministic and provider launch impossible.

**Exit** — Run Rust filters `runtime::chat` and `runtime::recovery` plus transport replay. Kill the worker mid-stream and verify interruption, attention status, no automatic execution and exactly one explicit continuation. Verify a live terminal remains independently scoped.

### Task 7 — Close remaining coverage and rehearse cutover

1. Resolve every unassigned ledger row. Port required probes, seeders and private comparisons to test-only Rust or review their retirement. Keep historical inputs unchanged. Check dynamic imports, subprocesses, native addons and generated resources. Do not infer removal from package.json alone.
2. Exercise a complete synthetic session using the candidate in isolation. Compare normalized responses, events, committed state, side effects and cleanup to Task 0. Inject malformed requests, slow readers, revoked ownership and shutdown during active Git, chat and PTY work. Check all prior phase regressions together.
3. Have independent reviewers inspect the integrated diff including untracked additions, authorization on delivery, remaining process isolation, database compatibility and cleanup. Resolve blockers before the long run.

**Exit** — Run the parity suite and all locked Rust tests. Require a signed-off disposition for every row, no unexplained differences and a successful rollback rehearsal on fresh synthetic data.

### Task 8 — Switch the default and remove Node runtime artifacts

1. Make Rust the sole daily backend. Preserve both npm aliases, no-argument and override checks, Vite development and ordinary quit. Move remaining process tracking and residue checks from the launcher into Rust. Keep npm as build tooling only. No hidden fallback, backend selector or legacy startup dependency.
2. Delete obsolete Node dispatch, process framing and staging code, sidecar package and lockfile, runtime checksums, debug shims, externalBin and Node-only resources. Preserve unrelated resources and authorization logic. Remove Node sandbox probes only after their replacement or reviewed retirement. Remove sidecar typecheck references and unused npm dependencies including native bindings after checking all remaining consumers. Regenerate locks and verify a clean install.
3. Run the removal check in a fresh checkout and clean Cargo target. Inspect the actual app recursively for embedded Node, libnode, native .node addons, sidecar JS, external binary entries and stale resources. Inspect executable linkage and trace process execution from startup through quit. Do not confuse compiled frontend JavaScript with a Node backend.
4. Launch the local app executable directly on a clean macOS test account without Node, npm, staging, network or a running dev server. A modified PATH alone cannot detect absolute-path launches. Exercise Development, Combined, settings, chat, terminal and quit. Require no Node spawn attempt, no leftover owned processes or ordinary session files. Test failure cleanup separately. Record performance relative to Task 0.

**Exit** — Pass the final gate below. Update setup instructions to remove staging. Keep production release disabled.

## Rollback and stop conditions

- Before cutover, keep the prior daily implementation intact. Revert a failed slice in isolation and rerun affected tests. Never switch implementations on an open database or retry a partially acknowledged operation.
- At cutover, restore the entire known-good revision, manifests, lockfiles and matching staged assets in an isolated checkout. Restart with a new synthetic root. For migration diagnostics use pre-change copies made after clean close or a consistent SQLite backup. Never overwrite a live database or discard its WAL.
- Stop on ambiguous root ownership, leaked descendants, unauthorized access, unexplained parity drift, data loss or failed recovery. Deny new operations, preserve bounded redacted evidence and retain uncertain roots. Resume only after a regression test reproduces the failure and independent review clears the fix.

## Execution Strategy

- **Task shape** — Cross-cutting, heightened scrutiny for IPC, storage, Git/filesystem, PTY, secrets and packaging.
- **Pattern** — Evaluator-optimizer per slice. One coder owns integration, a separate test-author builds adversarial cases, code-review examines the diff and a verifier independently reproduces results. Record the named human security reviewer for each affected boundary.
- **Orchestration** — Sequential Tasks 0–2. After storage stabilizes, reads and chat can proceed independently. Workspace ownership precedes terminal integration. Tasks 7–8 are serial. Use parallel subagents only for disjoint modules with isolated temporary roots. One integrator owns lib.rs, supervisor.rs, manifests, shared fixtures and locks. Serialize staging, native windows and toolchain changes.
- **Rationale** — Single ownership of session state and cutover avoids double writes and overlapping cleanup. Separate test authors can compare implementations without assuming the new behavior is correct.

## Execution Bounds

Timebox each implementation session to 30 minutes or 40 tool calls. Split large tasks into smaller reviewed changes. Stop after ten minutes without a verified finding or two failed attempts at the same required dependency. Save evidence and the next incomplete check. These bounds apply to work sessions, not the total migration estimate.

## Validation Gate

Run from the repository root. A Rust filter above means the following command with the indicated module name substituted. Confirm the expected cases actually ran. Zero matching tests fails the check.

```sh
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo test --locked --manifest-path "$manifest" runtime::session
npm test -- spikes/tauri-dev-shell/src/transport.runtime.test.ts
```

**Baseline and intermediate checks.** Use Node 22, `npm ci --ignore-scripts`, then `npm run tauri:dev:stage` while the baseline requires it. Run `npm run check`, locked Cargo check and locked Cargo test. Run `npm run dev` and quit before testing `npm run tauri:dev`. Keep the existing single-worker Vitest setting. Explicitly capture selected legacy cases via the isolated parity harness because the daily Vitest include list omits them. Record discovery counts.

**Final candidate order.** Freeze revision, full source digest, toolchain, protected inputs and rollback material. Use clean build directories. The last script is created in Task 8 and must fail if the app, execution trace or required walkthrough receipts are missing. Quit each interactive run before starting the next.

```sh
set -eu
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
npm ci --ignore-scripts
npm run check
cargo fmt --manifest-path "$manifest" -- --check
cargo check --locked --manifest-path "$manifest"
cargo test --locked --manifest-path "$manifest"
npm run dev
npm run tauri:dev
(cd spikes/tauri-dev-shell && ../../node_modules/.bin/tauri build --bundles app --ci)
bash scripts/verify-rust-runtime.sh
```

**Historical verification.** This derivative lacks ci/harness-gates.sh and the original migration proof suite. Use the original isolated checkout and its approved sequence for applicable compatibility evidence. Preserve Electron reference and negative controls, early T39 dirty checkout and registration recovery, Rust Anything replay, required repeats, native walkthroughs, both comparisons and finally `bash ci/harness-gates.sh` where available. Do not repin historical inputs or claim a baseline pass verifies a changed candidate. Record unavailable or incompatible checks as outstanding and obtain a separately reviewed successor check for the candidate. Daily checks alone cannot establish historical or release approval.

**Evidence and resume.** Log each command, start, finish, exit, output hashes, native receipts and cleanup privately. Check source and protected digests before and after. Have the verifier independently rerun the ordered candidate checks on a fresh copy. Keep code review and human security sign-off separate. After interruption check for live runners, then verify revision, full digest, tools, pins, staging state, cleanup, order and every preceding receipt. Repeat the first incomplete command in full only if all match. Otherwise restart the sequence. Changes invalidate prior candidate evidence.

## Acceptance Criteria

- [ ] Every operation has a reviewed ledger entry and every supported daily behavior passes positive and denial cases. No renderer capability expansion or shared contract rewrite.
- [ ] Native storage matches the existing schema and synthetic upgrade fixtures. Recovery runs once before admission, never starts an agent and requires explicit Resume.
- [ ] Real terminal limits, confirmation, ownership, Git confinement, offline restrictions, event ordering and crash cleanup pass independent tests.
- [ ] Clean app runs directly without runtime Node, sidecar staging, fallback, network or a development parent. Both npm workflows still work.
- [ ] Artifact inspection and process traces corroborate the dependency audit. Performance deltas, failure containment and rollback rehearsal are recorded.
- [ ] Candidate gates, independent reruns, named security reviews and applicable historical checks have documented outcomes. No production approval is implied.
