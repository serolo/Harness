# Tauri 11 plan — Exclusive database ownership and crash recovery

## Ticket / Feature

Prove that disposable Electron and Tauri processes take turns opening the same writable Harness
SQLite database, and that either runtime can take over safely after the other crashes.

## Starting point and scope

- The migration ADR requires exclusive DB ownership, a durable marker, and a tested reverse path.
  Tauri 05 exercised both runtime labels in one Rust process. Its Tauri sidecar opens in-memory
  databases. Tauri 09 proved WAL-aware copying and interrupted copy recovery. Tauri 10A kept imports
  read-only. Those results leave the cross-runtime writable lease and crash handoff unproven.
- The controlled arm64 performance pass and real updater rehearsal are recorded in the promotion
  report. Use a native macOS arm64 host for this phase. Record a separate x64 result if native Intel
  hardware is available. Cross-builds and Rosetta do not count as native evidence.
- Use an isolated Electron proof entry and a native-only mode of the existing packaged
  Tauri promotion app, including its bundled Node sidecar. The existing Electron startup, Tauri
  development shell, and imported-read-only mode keep their current behavior.
- Use generated current-schema databases under a runner-created private system temporary root.
  Production profiles, imported profiles, production credential providers, profile migration,
  schema changes, new renderer abilities, and production root `src-tauri` are outside this phase.
  Production Tauri remains **NO-GO**.

## Ownership and recovery contract

| Invariant | Design |
| --- | --- |
| Same database and lock | Give both actors the same runner-minted fixture identity. Resolve one fixed `app.db` under its profile root and one stable lock inode. Use independent nonblocking exclusive `flock` attempts. Keep the lock inode in place until verified teardown of the fixture. |
| Durable authority before open | Keep a separate, bounded, versioned ownership journal with an active generation, runtime, exact OS process identities, and the DB-capable descendant roster. Commit changes with an exclusive temporary file, file flush, same-directory atomic rename, and directory sync under the lease. Only the fixture initializer may establish the fresh state. An unexpected missing, empty, or invalid journal blocks access. |
| Electron holds its own lease | Electron opens the fixed lock file without following links and retains the descriptor. A short-lived native helper receives the same open file description on fd 3, validates its inode against the fixed file, verifies its actual Electron parent and start identity, takes the lock, and persists the owner. It closes its duplicate without issuing `LOCK_UN`. The Electron entry opens SQLite after the helper's successful acknowledgement and exit, then keeps the descriptor until the handle is closed and the clean state is durable. |
| Tauri authorizes its sidecar | The Tauri host holds the lease. The bundled Node sidecar starts behind a closed DB-open gate. The host verifies and persists its live process identity and generation before granting the first SQLite open over the private pipe. Allow one DB-capable child and no grandchildren in this proof mode. Sidecar failure invalidates the session and leaves the crash journal for deliberate recovery. |
| Clean transfer | Close SQLite, confirm the bound worker has exited where applicable, persist the clean state, then close the lock descriptor. A failed close, child-exit check, or journal sync never produces a clean acknowledgement. |
| Crash transfer | A normal attempt against a dirty generation returns `recovery_required` without opening SQLite once the lock is free. Deliberate recovery requires an exact generation match and the same OS lock. The recovering process independently verifies that the recorded owner and every DB-capable descendant incarnation are gone. An unknown, inaccessible, ambiguous, or still-live identity blocks recovery. Persist a recovery audit and claim the next generation while retaining the lock. |
| Scope of trust | The lease protects cooperating proof processes. It provides process-crash recovery and assumes a local filesystem and a launcher-owned root. Host power loss, malicious same-user code, or access by programs outside the lease protocol are beyond the proof. |

On macOS, a duplicated descriptor retains the original lock, and an explicit unlock from either
process releases it. Use a lease-specific close path for the helper. The current Tauri 05
`ProfileOwner` explicitly unlocks on drop and must stay separate from descriptor handoff.
[Darwin flock(2)](https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/flock.2.html)
[Node child process descriptor passing](https://nodejs.org/api/child_process.html#optionsstdio)

A recovery process checks liveness only. The runner injects faults through its own spawned child
handles or tells the Tauri host to stop its direct, still-tracked test worker. The deliberate
survivor closes on a fixed test barrier or deadline. A PID or process group read from a persisted
file never authorizes a signal. A genuine PID reuse is a different incarnation, and a failed
or ambiguous liveness query is insufficient evidence of exit.

## Affected Files

### Read before implementing

- `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md`, and
  `spikes/tauri-promotion/AGENTS.md:1` for repository rules and the reviewed package boundary.
- `plans/tauri-migration-plan.md:233`, `docs/adr/tauri-migration.md:114`, and
  `reports/tauri-05-promotion-readiness.md:67` for the ownership gate.
  `reports/tauri-09-profile-migration-read-shell.md:11`,
  `reports/tauri-10-verified-local-repository-read.md:3`, and
  `reports/tauri-real-updater-arm64.md:3` define the preceding proof boundaries.
- `spikes/tauri-promotion/src-tauri/src/ownership.rs:62`, `:129`, `:186`, and `:238` for the
  existing ownership primitive, Darwin start identity, and no-follow checks.
  `spikes/tauri-promotion/src-tauri/src/commands.rs:95` and
  `spikes/tauri-promotion/src-tauri/tests/trust_boundaries.rs:33` show the existing same-process proof.
- `src/main/index.ts:299`, `:1144`, and `:1326` identify normal Electron startup and teardown.
  `src/main/db/openAtPath.ts:62` and `:118` show the explicit opener and read-only validation.
  Read `src/main/db/migrations/index.ts:103` for existing schema probes.
  `src/main/db/profileSnapshot.test.ts:55` sets up a real uncheckpointed WAL fixture.
- `spikes/tauri-promotion/src-tauri/src/supervisor.rs:87` and
  `spikes/tauri-promotion/sidecar/main.mjs:31` show the packaged worker and bootstrap.
  `spikes/tauri-promotion/src-tauri/src/update_rehearsal.rs:56` confines a private native mode.
  `scripts/tauri-real-update-smoke.mjs:474` and `scripts/tauri-promotion-smoke.mjs:342`
  show bounded runner execution and redacted evidence.

### Modify

- `spikes/tauri-promotion/src-tauri/src/{main,lib,supervisor}.rs` for isolated native entry and the
  ownership supervisor path. Reuse the reviewed start-identity implementation in `ownership.rs`.
- `spikes/tauri-promotion/sidecar/main.mjs` and `scripts/tauri-promotion-stage.mjs` for the gated
  ownership worker and its staged fixture code. Keep existing sidecar operations and build classes.
- `package.json:59` and `vitest.config.ts:54` for the opt-in rehearsal and focused tests.
- `spikes/tauri-promotion/AGENTS.md`, `docs/tauri-release-readiness.md`, and
  `reports/tauri-05-promotion-readiness.md` for the boundary and result. Preserve previous evidence.

### Create

- `spikes/tauri-promotion/src-tauri/src/{ownership_lease,ownership_rehearsal}.rs` and
  `spikes/tauri-promotion/src-tauri/tests/ownership_lease.rs` for the lease, the native entry points,
  and the cross-process fault tests.
- `spikes/tauri-promotion/ownership/{electron-main,database}.ts` for the separate Electron proof and
  the fixed SQLite workload. Build the proof entries with the existing bundler and resolve each
  runtime's own SQLite binding. Keep proof output out of Electron's packaged `out/` tree.
- `scripts/tauri-db-ownership-smoke.mjs`, its `.test.ts`, and `ci/tauri-db-ownership-gates.sh`
  for the fixture runner, protocol and boundary tests, and opt-in gates.
- `reports/tauri-11-exclusive-database-ownership.md` for evidence and
  `reports/tauri-11-exclusive-database-ownership-implementation-report.md` for the PIV handoff.

## Ordered Tasks

### Task 1 — Record inputs and establish the disposable fixture

- **What** Record the implementation source revision and existing tracked, staged, and untracked
  delta so this phase can verify its own changes without overwriting earlier work. Give the runner
  no database, profile, executable, or PID arguments. Mint an owner-only root under the native
  macOS temporary directory, a fixed synthetic profile per case, and separate per-actor scratch and
  browser state. Stage fixed build artifacts from the workspace and use a private bounded bootstrap.
- **Pattern** `update_rehearsal.rs:56` for native root anchoring and
  `profileSnapshot.test.ts:36` for disposable fixture setup.
- **Gotcha** Validate the native session root, every relative ancestor, and all fixed leaves
  including DB, WAL, SHM, lock, and journal before use. Reject symlinks, hard-linked files, wrong
  ownership and mode, inode substitution, and unexpected entries within the DB namespace. Bind
  validation to an opened directory and recheck the identity before DB grant. Give runtime
  processes an allowlisted environment and private home, data, and temp locations.
- **Validate** `node scripts/vitest-electron.mjs run scripts/tauri-db-ownership-smoke.test.ts`
  exercises fixture boundaries and rejects caller-provided roots, executable paths, and process IDs.

### Task 2 — Implement the lease and crash journal

- **What** Implement the common native lease, closed journal states, atomic journal replacement,
  and acquire, clean-release, and deliberate recovery operations. Reuse actual Darwin process
  incarnation checks. Add cross-process tests for contention and descriptor handoff, and inject a
  process exit before and after owned, recovered, and clean journal publication. Prove that the
  lock cannot be bypassed by contention during journal replacement.
- **Pattern** `ownership.rs:62`, `:137`, and `:186` for locking and liveness.
  `trust_boundaries.rs:58` and `:132` for generation and reused-PID checks.
- **Gotcha** An acquired lock alone is insufficient after a crash. Stale, malformed, oversized,
  mismatched, or unavailable proof yields a closed failure. A loser does not rewrite the journal.
  An interrupted journal write leaves an authoritative previous or next state. An incomplete
  initialization or unprovable identity remains blocked. Reopen for recovery only on the same
  validated lock inode.
- **Validate** `cargo test --manifest-path spikes/tauri-promotion/src-tauri/Cargo.toml --test ownership_lease`.

### Task 3 — Gate the two real SQLite entry points

- **What** Launch real Electron in app mode with a separate headless proof bootstrap. Set private
  application and Chromium session storage before readiness, then keep the handed-off lease across
  the DB lifetime. Enter the Tauri proof through a private native launch of the packaged app, use
  the same native lease, and register the sidecar before its DB-open grant. Place the database
  open behind the lease on both paths. Build the disposable Tauri rehearsal with no window using
  a temporary configuration override. Keep either renderer out of the proof control path.
- **Pattern** `src/main/db/openAtPath.ts:62` for the explicit-path opener,
  `supervisor.rs:103` for bundled Node, and `scripts/tauri-promotion-stage.mjs:268` for resources.
- **Gotcha** Use the Electron ABI for the Electron binding and the staged Node ABI for the
  sidecar binding. The proof process does not import normal Electron main or use the Electron
  singleton as the lease. Use pre-existing private Electron session and data directories. The
  contender returns a closed outcome before SQLite construction, including read-only opens.
  Initialize the Kysely connection with a fixed query before relying on its destroy path, and
  leave the journal dirty if DB closure cannot be proven. On Tauri, no sidecar or unrelated helper
  may inherit the lease descriptor. No restart or replacement worker gets a DB grant in the
  crashed generation. Bound protocol size, step order, and deadlines.
  [Electron app paths](https://www.electronjs.org/docs/latest/api/app#appsetpathname-path)
- **Validate** `npm run tauri:promotion:typecheck` and
  `node scripts/vitest-electron.mjs run scripts/tauri-db-ownership-smoke.test.ts` check constructor
  gating, bootstrap ordering, failure handling, and bounded evidence.

### Task 4 — Run the native contention and crash matrix

- **What** Generate current-schema fixtures through the existing DB layer under the initial lease.
  Use fixed synthetic rows in existing tables. Hold one initialized connection, disable WAL
  autocheckpoint for that connection, establish a checkpointed baseline, commit a known mutation
  to WAL, then write a second mutation inside an open transaction. Confirm the WAL is nonempty
  past its header and observe the actor's transaction barrier before an abrupt kill. Stop the actual
  writer without a graceful close in dirty-WAL cases. When deliberately leaving the sidecar alive,
  keep its connection open until the blocked-recovery assertion completes.
- **Pattern** `profileSnapshot.test.ts:55` for a WAL sentinel and
  `scripts/tauri-promotion-smoke.mjs:342` for exit assertions and result shape.
- **Gotcha** Keep the runner out of SQLite during ownership transitions. Leave the WAL and SHM in
  place for SQLite recovery. Validate current schema, `integrity_check`, `foreign_key_check`, and
  logical state under the recovered lease before application writes or any repair-capable opener.
  Assert the committed change survived and the in-flight change did not. Then commit a fresh
  mutation, transfer cleanly, and verify it with the other runtime.
  [SQLite WAL](https://www.sqlite.org/wal.html)
  [SQLite integrity and foreign key checks](https://www.sqlite.org/pragma.html#pragma_integrity_check)
- **Validate** `npm run tauri:promotion:ownership:smoke` runs this matrix on a native host.

| Native case | Required result |
| --- | --- |
| Electron owns, then Tauri owns | Each live owner defeats the other's attempt before DB open. Prove both clean handoff directions and preserved committed rows. |
| Repeated simultaneous starts | Release both actors from a shared barrier for five fresh fixtures. Hold the winner at a second barrier until the loser exits. Exactly one reaches DB-open, and the rejected actor produces no DB, WAL, SHM, or journal mutation. |
| Electron abruptly dies while writing | Observe its helper already exited and the lease still held before injection. Kill Electron at the WAL barrier. Tauri refuses ordinary retry, then recovers the exact generation and verifies the database. |
| Tauri DB writer abruptly dies | Kill the sidecar at the WAL barrier. While Tauri still holds the lease Electron is blocked. After the host exits, Electron refuses ordinary retry, then recovers and verifies the database. |
| Tauri host abruptly dies with live sidecar | Kill the host. A matching explicit recovery is blocked while its recorded sidecar still owns an open DB handle. Release the test-only orphan barrier, verify exit, then recover to Electron. |
| Journal and startup faults | Prove rejection for wrong generation, live or unknown identities, malformed state, and a startup interruption between spawn and DB-open grant. Exercise PID reuse through an injected identity result in deterministic tests. |

### Task 5 — Verify, review, and record the result

- **What** Verify proof actor and worker exit, absence of an open DB handle, and removal of the
  fixture root on each successful run. A failure with unresolved ownership retains only its private
  root and returns a redacted category. Evidence records architecture, native runtime and SQLite
  versions, exact case counts, and outcome flags. Exclude raw paths, PIDs, process start times,
  nonces, SQL values, stdout frames, and profile content. Record independent technical review,
  independent verification, and the named human security review for the filesystem, process, and
  database boundary.
- **Pattern** `spikes/tauri-promotion/AGENTS.md:6` for evidence redaction and
  `ci/tauri-promotion-gates.sh:32` for capability checks. Verify the phase delta against the
  recorded input, including newly added files.
- **Gotcha** The native smoke may pass before human sign-off. Record each separately and leave
  review pending until it is received. The result is fixture evidence for cooperating processes.
  Production-profile integration and promotion remain open.
- **Validate** `bash ci/tauri-db-ownership-gates.sh --local`,
  `npm run tauri:promotion:ownership:smoke`, `bash ci/harness-gates.sh`, and `git diff --check`.

## Execution Strategy

- **Task shape** Bounded cross-runtime proof with heightened scrutiny for DB access, file
  confinement, native descriptor lifetime, and process recovery.
- **Pattern** Evaluator-optimizer.
- **Agents** Coder, independent test-author, code-review agent, and independent verifier. A named
  human reviewer signs off on the security boundary.
- **Orchestration** Implement Tasks 1–3 in dependency order. Once the lease and control contract is
  defined, the test-author owns the Rust integration tests and runner tests while the coder owns
  implementation files. Run independent code review and verification once the native proof is
  available. Use the available team or subagent mechanism.
- **Rationale** One common lease avoids protocol drift. Independent verification distinguishes a
  pre-open rejection from SQLite serializing two apps that already opened the file.

## Execution Bounds

- **Work budget** 30 minutes or 40 tool calls per bounded execution.
- **Progress watchdog** Stop after 10 minutes without a verified finding.
- **Blocked-stop condition** After two failed attempts at the same required dependency, record
  the exact blocker and keep any unproven result pending.

## Validation Gate

```bash
bash ci/tauri-db-ownership-gates.sh --local
npm run tauri:promotion:ownership:smoke
bash ci/harness-gates.sh
git diff --check
```

The local gate runs the focused Vitest tests, proof type checks, Rust formatting, Clippy with
warnings denied, and Rust tests. It verifies the two exact promotion WebView permissions, the
absence of a root `src-tauri`, and the phase's frozen-contract, renderer, and Electron package
boundaries. The native gate verifies an actual Electron app process and the native packaged Tauri
app and sidecar, checks their SQLite ABIs, and labels the result with the tested architecture.

## Acceptance Criteria

- [ ] Both runtime directions and the start race prove one shared stable lease, with denial before
  any SQLite open by the contender.
- [ ] The Electron descriptor handoff survives helper exit. The Tauri sidecar opens only after its
  process identity has been durably registered. Clean handoff waits for SQLite close and worker
  exit before publishing clean state and releasing the lock.
- [ ] Wrong generations, malformed or unavailable state, and live or unknown owner or descendant
  identity fail closed. An orphaned Tauri sidecar blocks recovery until verified exit.
- [ ] Real dirty-WAL crash tests in both runtime directions preserve committed state, discard
  uncommitted state, pass schema and integrity checks, and support a fresh write and clean handback.
- [ ] Each successful native case proves zero owned process, handle, and fixture residue. Reports
  contain redacted evidence and identify which architectures actually ran.
- [ ] Blocking gates pass and independent review, verification, and named human review are
  recorded. Normal Electron, imported-read-only, frozen contracts, and exact capabilities pass
  their regression checks. Production Tauri remains **NO-GO**.
