# Plan: Tauri 03 — Sidecar Runtime, Native Modules, PTY, and Shutdown Spike

## Ticket / Feature

Build the next bounded Tauri migration proof: a disposable packaged macOS application under
`spikes/tauri-sidecar/` that supervises an app-owned Node runtime with `better-sqlite3`, `node-pty`,
and representative Harness helpers. Prove authenticated bounded framing, native ABI compatibility,
PTY throughput and backpressure, explicit helper-runtime injection, bounded crash recovery, and
deterministic zero-orphan shutdown before any production backend extraction begins.

## Scope and Decisions

This is the third readiness child of `plans/tauri-migration-plan.md`. It consumes the completed
Tauri shell/transport spike as an architectural pattern, but creates a sibling spike so the reviewed
Tauri 02 evidence remains stable.

- Create `spikes/tauri-sidecar/`; do not extend or reinterpret `spikes/tauri-shell/`.
- Package an exact, app-owned Node executable plus readable sidecar resources. Do not use system
  Node, Electron-as-Node, `pkg`/SEA, or a network service in the packaged proof. An explicit Node
  runtime keeps native-addon and resource loading observable in this phase.
- Stage the Node runtime and native dependency tree per target architecture in ignored build output.
  Pin the Node version, archive URL, SHA-256, Node ABI, `better-sqlite3`, and `node-pty`; never commit
  downloaded runtimes or compiled addons.
- Keep the sidecar dependency tree separate from root `node_modules`. The root native modules remain
  rebuilt for Electron ABI, while the spike modules are installed/rebuilt by the pinned Node runtime
  for Node ABI. A Tauri build must not silently mutate the Electron installation.
- Launch the sidecar only from Rust. The WebView receives a closed set of synthetic proof commands;
  it receives no shell/process API, raw sidecar handle, path, command, SQL, PTY, filesystem, or
  secret capability. The shell plugin must not appear in the WebView capability.
- Use stdin/stdout with a binary length prefix, per-launch generation and secret, monotonic sequence,
  request ID, and HMAC. Stdout is protocol-only. Frames, aggregate receive buffers, identifiers,
  diagnostics, in-flight requests, and stream credit are all hard-bounded.
- Pass authentication material in the first bounded stdin bootstrap frame, never argv, environment,
  marker files, logs, or frontend state. Require a fresh authenticated readiness handshake before
  accepting work after every launch/restart.
- Put each sidecar launch in an owned macOS process group using the Rust-side shell command's raw
  output, process-group, and kill-on-drop controls. Rust owns the group and performs graceful
  protocol shutdown, `SIGTERM`, then `SIGKILL` with hard deadlines; killing only the immediate Node
  PID is not acceptable evidence.
- Permit at most one automatic restart in a fixed recovery window, and only after the prior process
  group is gone and native resources are released. Fail interrupted work exactly once and never
  replay it. A second crash opens the circuit until a new app launch.
- Exercise only a disposable temporary SQLite database and fixed synthetic processes/payloads. Never
  open, copy, migrate, or discover a real Harness profile in this phase.
- Add one production-neutral `HelperRuntime` seam and use it in exactly three representative paths:
  PTY command launcher, Codex MCP launcher config, and Claude activity hook launcher. Electron remains
  the default; the Tauri proof injects packaged Node and omits `ELECTRON_RUN_AS_NODE`.
- The 10 MiB PTY scenario is correctness/backpressure evidence, not a performance-budget result. The
  controlled Electron arm64 baseline remains pending.
- Execute the packaged arm64 proof on the available host. Produce deterministic x64 staging/build
  support, but report x64 execution as pending until the packaged native modules run on x64 hardware
  (or a matching x64 macOS runner). Cross-compilation alone is not a pass.
- The prior transport spike's human security review remains required before promotion. This phase
  also requires named process/PTY, native-module, protocol, and packaging review plus independent
  verification.

Out of scope: production `src-tauri/**`; extraction of the production service graph or any of the
209 commands, 22 events, and 10 streams; real Git/provider/MCP operations; production DB/profile or
credential ownership; schema migration; updater/signing/notarization/release publishing;
Windows/Linux; full renderer integration; route parity; Electron removal; changes to frozen
`src/shared/**`; and any claim that the migration is production- or performance-ready.

Primary references:

- [Tauri external binaries and target-triple naming](https://v2.tauri.app/develop/sidecar/)
- [Tauri Node.js sidecar options](https://v2.tauri.app/learn/sidecar-nodejs/)
- [Rust shell command raw output and process-group ownership](https://docs.rs/tauri-plugin-shell/latest/tauri_plugin_shell/process/struct.Command.html)
- `plans/tauri-migration-plan.md:217-231` — parent Task 4 contract.
- `plans/tauri-02-shell-transport-spike-plan.md` and
  `reports/tauri-02-shell-transport-spike.md` — completed minimum-capability transport pattern and
  evidence limits.

## Affected Files

### Read before implementing

- `AGENTS.md:1-45` — frozen shared contract, native-module, renderer hardening, migration, and
  Definition-of-Done rules.
- `.claude/rules/security.md`, `.claude/rules/architecture.md`, and
  `.claude/rules/conventions.md` — heightened-scrutiny process/PTY/package paths and npm/test rules.
- `plans/tauri-migration-plan.md:217-231` — exact sidecar/helper/PTY/shutdown scope and validation.
- `plans/tauri-02-shell-transport-spike-plan.md` and `spikes/tauri-shell/AGENTS.md` — completed
  spike boundary, capability restrictions, synthetic evidence, and non-promotion rules.
- `reports/tauri-02-shell-transport-spike.md` and
  `reports/tauri-02-shell-transport-spike-implementation-report.md` — predecessor results, weakest
  evidence, and pending human review.
- `docs/adr/tauri-migration.md` — accepted sidecar-first process model and ownership boundary.
- `src/main/pty/index.ts:94-264` and `src/main/pty/index.test.ts` — current `node-pty` lifecycle,
  resize/write/exit behavior, registry ownership, and tree teardown analogue.
- `src/main/process/index.ts:92-175`, `src/main/process/registry.test.ts`, and
  `src/main/process/kill.ts:37-94` — single ownership, real descendant tests, and bounded
  `SIGTERM`/`SIGKILL` behavior to preserve.
- `src/main/process/childEnv.ts` and `src/main/process/childEnv.test.ts` — Electron-variable
  stripping and the exceptional Electron-as-Node flag.
- `src/main/process/pty-command.ts:13-56` and `src/main/process/pty-command.test.ts` — existing
  runtime-path seam and its current unconditional Electron flag bug.
- `src/main/harness/codex.ts:1782-1827` and `src/main/harness/codex.test.ts:674-753` — MCP launcher
  config currently tied to `process.execPath` and `ELECTRON_RUN_AS_NODE`.
- `src/main/harness/claudeActivityObserver.ts:82-130,406-444` and its tests — hook launcher currently
  tied to Electron on POSIX and Windows.
- `src/main/index.ts:1240-1345` — current ordered, bounded Electron shutdown analogue.
- `src/main/db/index.ts` and DB tests — `better-sqlite3` open/close ownership to mirror against a
  spike-only temp database, never a production path.
- `electron.vite.config.ts:5-50` — current helper build entries and Electron-native externalization.
- `scripts/vitest-electron.mjs:1-62` — proof that root native modules target Electron ABI and cannot
  be reused as Node sidecar modules.
- `package.json:28-37,48-76`, `package-lock.json`, and `ci/harness-gates.sh:29-103` — current Tauri,
  native rebuild, npm lock, and unchanged Electron gate conventions.

### Modify

- `package.json` and `package-lock.json` — add explicit sidecar stage/build/test/smoke entrypoints and
  any pinned build-only dependencies without changing existing Electron rebuild scripts.
- `vitest.config.ts` — include pure helper-runtime and sidecar build/smoke-runner tests without
  attempting to load Node-ABI native modules under Electron.
- `.gitignore` — ignore downloaded Node archives, architecture staging roots, native build products,
  Tauri target/output, temp profiles, PID ledgers, and smoke markers.
- `src/main/process/pty-command.ts` and `src/main/process/pty-command.test.ts` — consume the shared
  runtime descriptor and only add `ELECTRON_RUN_AS_NODE=1` for the Electron runtime kind.
- `src/main/harness/codex.ts` and `src/main/harness/codex.test.ts` — inject the runtime descriptor into
  MCP launcher config generation while preserving the current default.
- `src/main/harness/claudeActivityObserver.ts` and its test — inject the runtime descriptor into the
  hook wrapper while preserving the current default.

### Create

- `src/main/process/helperRuntime.ts` and `src/main/process/helperRuntime.test.ts` — small pure runtime
  descriptor/default/env builder used by the three representative paths.
- `spikes/tauri-sidecar/AGENTS.md` — local invariants for protocol stdout, secrets, native ABI,
  process groups, PTY credit, crash/restart, privacy, and teardown.
- `spikes/tauri-sidecar/README.md` — purpose, prerequisites, pinned runtime manifest, exact commands,
  target matrix, synthetic-only rule, and non-promotion limits.
- `spikes/tauri-sidecar/index.html`, `tsconfig.json`, `vite.config.ts`, and `src/**` — minimal proof UI
  and closed Tauri adapter; reuse transport-spike patterns without importing production React.
- `spikes/tauri-sidecar/sidecar/package.json`, `package-lock.json`, `tsconfig.json`, and build config —
  isolated pinned Node dependency/build graph. A nested lock is intentional because its native ABI
  and install lifecycle must remain independent from Electron's root dependency tree.
- `spikes/tauri-sidecar/sidecar/src/{main,protocol,registry,sqlite,pty,helpers}.ts` and focused
  `*.test.ts` files — protocol endpoint, generation/request ownership, native proofs, PTY credit,
  and representative helper fixtures.
- `spikes/tauri-sidecar/src-tauri/{Cargo.toml,Cargo.lock,build.rs,tauri.conf.json,rust-toolchain.toml}`,
  `src/{main,lib,protocol,supervisor,process_group}.rs`, and Rust tests — packaged app, frame codec,
  sidecar lifecycle, process-group teardown, restart circuit, and closed proof commands.
- `spikes/tauri-sidecar/src-tauri/capabilities/main.json` — minimum custom proof-command capability;
  explicitly no shell/process/filesystem/SQL/HTTP/opener/updater/secret-store permissions.
- `scripts/tauri-sidecar-stage.mjs` and `scripts/tauri-sidecar-stage.test.ts` — target-triple-aware,
  checksum-verifying runtime/native-module staging that never mutates root `node_modules`.
- `scripts/tauri-sidecar-smoke.mjs` and `scripts/tauri-sidecar-smoke.test.ts` — bounded packaged smoke,
  PID ledger/process-tree assertion, sanitized marker validation, and cleanup.
- `ci/tauri-sidecar-gates.sh` — opt-in sidecar checks; do not add target/hardware work to the ordinary
  Electron gate in this child.
- `reports/tauri-03-sidecar-runtime-spike.md` — evidence matrix and go/no-go decision.

Do not modify `spikes/tauri-shell/**`, `src/shared/**`, a production data path, or a schema/migration.
Stop for a plan amendment if any of those changes appear necessary.

## Ordered Tasks

### Task 1 — Freeze the runtime manifest, package boundary, and spike-local rules

- **What:** Create the sibling spike and document the exact Node release, official archive URL and
  SHA-256 per target, target triples, Node ABI, native package versions, protocol constants,
  recovery deadlines, and support matrix. Stage the runtime through an explicit script that accepts
  a target triple, downloads only when opted in, verifies the checksum before extraction, checks the
  executable/addon architecture, installs the nested locked dependency tree with the target Node
  toolchain, and emits a content-free manifest. Make staging atomic and ignored; a partial or
  mismatched stage is unusable.
- **Pattern:** Tauri requires `-$TARGET_TRIPLE` external binary naming; use the completed shell
  spike's pinned Cargo/npm structure, not its code or evidence. Preserve root `npm run rebuild` for
  Electron and build Node-ABI modules only under the sidecar stage.
- **Gotcha:** A copied host `node`, a system-Node fallback, an unverified archive, or root
  `node_modules` is not a package proof. `better-sqlite3` and `node-pty` must match both Node ABI and
  Mach-O architecture. Do not claim x64 from an arm64-only build or from compile success alone.
- **Validate:** unit tests cover target naming, allowed URL/host, checksum failure, path traversal,
  atomic cleanup, architecture/ABI mismatch, offline-cache behavior, and refusal to touch the root
  native modules. Record `node --version`, `process.versions.modules`, `process.arch`, `file`/`lipo`
  output categories, and exact package versions without absolute local paths.

### Task 2 — Introduce and prove the explicit helper-runtime seam

- **What:** Add a pure `HelperRuntime` descriptor with `executable` and runtime kind
  (`electron-node` or `node`), a current-Electron default, and one function that builds a sanitized
  child environment. Refactor only `preparePtyCommand`, `prepareCodexMcpConfig`, and
  `ClaudeActivityObserver.create`/hook generation to accept it. Preserve source compatibility for
  existing Electron callers. In the Node kind, use the injected executable and never set
  `ELECTRON_RUN_AS_NODE`; in the Electron kind, retain today's behavior.
- **Pattern:** `src/main/process/childEnv.ts` remains the source of environment filtering;
  `src/main/process/pty-command.ts:28-56` remains the private-config/argument-array pattern. Update
  the nearest existing tests rather than creating duplicate harness abstractions.
- **Gotcha:** Do not replace every `process.execPath` in the repository, add Tauri imports to
  production main, expose executable paths to the renderer, or pass helper payloads/secrets in argv.
  Validate the injected path before use and preserve Windows quoting tests even though packaged
  execution in this phase is macOS-only.
- **Validate:** focused Electron-run Vitest tests prove unchanged defaults and all three explicit-Node
  paths. They must assert the chosen executable, argument arrays/private config, and absence of
  `ELECTRON_RUN_AS_NODE` in Node mode. Run the compiled `pty-command-launcher.js`, `mcp-launcher.js`,
  and `claude-activity-hook.js` as synthetic fixtures under staged Node in the packaged smoke.

### Task 3 — Implement the authenticated bounded sidecar protocol

- **What:** Implement matching Rust and TypeScript codecs over stdin/stdout. Use a four-byte
  big-endian frame length followed by a versioned envelope containing launch generation, monotonic
  sequence, request ID, kind, payload, and HMAC-SHA-256. Cap frames at 64 KiB, aggregate undecoded
  input at 128 KiB, identifiers at 128 bytes, and live requests/streams at a documented small fixed
  count. The first Rust-to-sidecar bootstrap frame supplies the per-launch secret; the sidecar must
  answer with an authenticated ready frame containing protocol version, Node version/ABI/arch, and
  native-module readiness before any request is accepted.
- **Pattern:** Mirror ownership and exactly-once terminal semantics from
  `src/main/ipc/stream.ts:104-260`; mirror content-free error normalization from
  `src/main/ipc/register.ts`. Stdout is reserved for the codec and stderr carries only bounded stage
  and category diagnostics.
- **Gotcha:** Pipe reads split and coalesce arbitrarily. Reject bad length, MAC, sequence, generation,
  version, kind, duplicate live ID, overflow, stdout corruption, and late frames without echoing
  payloads, commands, secrets, or paths. Never use newline-delimited JSON, localhost sockets, or a
  frontend-visible plugin API.
- **Validate:** Rust and TypeScript golden-vector tests share committed synthetic vectors for
  fragmented/coalesced frames, Unicode/binary payloads, MAC/sequence/generation failures, duplicate
  IDs, exact limits and limit+1, truncated EOF, corruption, and stale frames. Cross-language tests
  must encode on each side and decode on the other.

### Task 4 — Supervise the packaged sidecar and prove native-module readiness

- **What:** Bundle the staged Node executable as a target-specific external binary and the sidecar
  JS/native tree as resources. From Rust only, resolve the fixed external-binary name and canonical
  app-owned script path, then configure `set_raw_out(true)`, `set_process_group(true)`, and
  `kill_on_drop(true)` before spawning with an argument array. Retain stdin/stdout/stderr handles,
  enforce a readiness deadline, and keep the child inaccessible to the WebView.
  Add fixed sidecar routes that load both native addons and perform a write/read/close against one
  temporary synthetic SQLite database under the spike profile.
- **Pattern:** Use Tauri's `externalBin` target-triple bundle convention and Rust-side sidecar API.
  Initialize the plugin for Rust use but grant no shell permission to the WebView capability. Keep
  process-group ownership and raw framed bytes explicit. Mirror `src/main/db/index.ts` close
  ownership without importing the production DB service.
- **Gotcha:** Verify the packaged `.app`, not only the development tree. A native load failure must
  report only category/ABI/architecture, not loader paths. The sidecar must not inherit Electron-only
  variables. Its database must never alias a production path, and every connection/WAL/SHM handle
  must close before readiness reset, restart, or shutdown.
- **Validate:** Rust lifecycle tests cover missing executable/resource, escaped path, wrong arch/ABI,
  startup timeout, early exit, stderr flood limit, native load failure, and successful ready state.
  Packaged smoke proves the actual bundled runtime and both addons load, a synthetic row round-trips,
  the DB closes, and no database artifact exists outside the disposable root.

### Task 5 — Prove PTY semantics, bounded throughput, and cancellation

- **What:** Add fixed synthetic PTY routes implemented with the sidecar's staged `node-pty`: spawn,
  write, resize, credit, cancel, and terminal status. Exercise input/output echo, Unicode split across
  chunks, reported columns/rows after resize, clean and non-zero exits, and exactly 10 MiB of
  deterministic output with byte count and SHA-256. Chunk output to at most 32 KiB and permit at
  most eight unacknowledged chunks (256 KiB) per stream; pause the PTY producer when credit reaches
  zero and cancel on a bounded credit timeout.
- **Pattern:** `src/main/pty/index.ts:105-219` supplies one-owner/one-exit cleanup behavior;
  `src/main/ipc/stream.ts` supplies cancel/complete race behavior. Register every PTY/helper PID in
  the sidecar registry and process group before reporting success.
- **Gotcha:** A checksum after buffering all output does not prove backpressure. The pause test must
  observe the queue/in-flight high-water mark while the Rust consumer intentionally withholds
  credit. Cancellation, exit, crash, and shutdown must converge on one terminal path and ignore late
  output; reused logical IDs need a new generation so stale exit cannot remove a replacement.
- **Validate:** focused sidecar tests cover write/resize/Unicode/exit, pause/resume credit, exact byte
  count/checksum, bounded high-water mark, cancel-vs-exit, backpressure timeout, late frames, and
  ID reuse. Packaged smoke repeats the native PTY scenario through Rust and records only counts,
  checksum, bounds, timings, exit category, and cleanup state.

### Task 6 — Prove crash recovery and deterministic shutdown

- **What:** Model supervisor states explicitly (`starting`, `ready`, `recovering`, `failed`,
  `shutting_down`, `stopped`) with a monotonically increasing generation. On unexpected exit or
  protocol failure, stop intake, fail every pending operation exactly once with a bounded typed
  `sidecar_unavailable` error, kill and reap the whole old process group, then allow one restart in
  the configured recovery window. Accept new work only after fresh readiness. On a second failure,
  restart failure, or shutdown, open the circuit and never replay interrupted work. App/window close
  must run idempotent graceful protocol shutdown, bounded wait, `SIGTERM`, bounded wait, `SIGKILL`,
  reap, and temp cleanup.
- **Pattern:** `src/main/process/kill.ts:37-94`, `src/main/process/registry.test.ts:109-177`, and
  `src/main/index.ts:1240-1345` define hard-bounded tree teardown and ordered shutdown. Keep Rust as
  the ultimate process-group owner even when Node is unresponsive or gone.
- **Gotcha:** Sidecar exit does not prove descendant exit. PID reuse, a late ready frame, crash during
  startup, cancellation during recovery, DB work at crash, and concurrent close/restart can resurrect
  work unless state transitions and generations are guarded. Never auto-retry a DB write, PTY, MCP,
  hook, or launcher operation.
- **Validate:** Rust state-machine and real-process tests crash the sidecar while idle, starting,
  holding a temp DB, streaming a paused 10 MiB PTY, and running each helper plus a synthetic
  grandchild. Assert exactly-once failures, no replay, one fresh restart, circuit-open on second
  crash, idempotent concurrent close, and zero live PIDs/process groups after every terminal path.

### Task 7 — Run the closed proof through a packaged macOS application

- **What:** Add a minimal spike-only proof screen and Rust commands that start only the fixed
  synthetic scenarios above. In smoke mode the real packaged WebView requests the sequence, Rust
  owns all sidecar calls, and the app writes one sanitized schema-versioned result marker plus a PID
  ledger used by the external runner. The runner launches the `.app` with a fresh temp profile,
  validates handshake/native DB/helpers/PTY/backpressure/crash/restart/shutdown results, requests
  close at hostile lifecycle points, then independently checks every recorded PID and process group.
- **Pattern:** Reuse the self-reporting packaged-smoke approach from `scripts/tauri-spike-smoke.mjs`;
  macOS still has no supported Tauri WebDriver path for this proof. Copy no production renderer or
  production data service.
- **Gotcha:** The marker/ledger may contain only protocol version, versions/ABI/arch, booleans,
  categories, counts, checksums, timings, generations, and numeric PIDs for immediate cleanup
  assertion; delete the ledger with the temp root afterward. No paths, commands, environment,
  secrets, SQL, terminal text, prompts, or raw frames may be committed or logged. A dev-mode pass is
  not packaged evidence.
- **Validate:** build and execute arm64 release `.app` smoke for normal close, close during startup,
  active DB operation, paused PTY, cancellation, recovery, and active helper/grandchild. Inspect the
  built capability and bundle contents, verify the architecture of the app/runtime/native `.node`
  files and the nested bundle signature, prove no forbidden WebView permission, and assert zero
  surviving app/sidecar/PTY/helper/hook/grandchild PIDs. Run the same smoke on x64 hardware before
  marking dual-architecture readiness; otherwise record it as pending. Notarization and production
  signing identity remain explicitly unproven.

### Task 8 — Gate, review, verify, and record the readiness decision

- **What:** Add the opt-in sidecar gate for formatting/typecheck, pure TS tests, Node-runtime sidecar
  tests, Rust fmt/clippy/tests, runtime staging audit, release bundle, packaged smoke, capability
  audit, and process-tree cleanup. Run the unchanged full Electron gate after the helper-runtime
  refactor. Write the evidence report with exact versions, architecture matrix, commands/results,
  process cleanup, high-water bounds, crash/restart behavior, weakest evidence, pending baseline and
  x64 items, human-review status, and a binary go/no-go for the later production sidecar extraction.
- **Pattern:** Follow `ci/tauri-spike-gates.sh` and the Tauri 02 report structure. Delegate tests to
  the independent test author, run a named heightened-scrutiny review for process/PTY,
  native-module/supply-chain, protocol/authentication, and packaging/capabilities, then use an
  independent verifier against every acceptance criterion.
- **Gotcha:** Keep target downloads/builds opt-in and out of ordinary Electron CI, but never report a
  skipped packaged smoke as passed. The current pending controlled Electron baseline and human
  transport review do not block disposable learning, but they do block performance conclusions and
  production promotion. A successful arm64 proof does not close x64.
- **Validate:** `bash ci/tauri-sidecar-gates.sh` passes for the available target;
  `bash ci/harness-gates.sh` passes unchanged; `git diff -- src/shared` is empty; the report contains
  no absolute paths/secrets/content; named review and independent verification are recorded; and all
  skipped/pending evidence is explicit.

## Execution Strategy

Implement in four gated waves:

1. **Package and portability foundation (Tasks 1-2):** one coder owns the sidecar staging graph and
   another may own the three-file helper-runtime refactor because these paths do not overlap. A test
   author independently defines checksum/ABI/path and Electron-default regression coverage. Do not
   start native packaging until the isolated dependency tree is proven not to mutate root modules.
2. **Protocol and supervisor (Tasks 3-4):** one owner controls both Rust/TypeScript golden vectors
   and lifecycle state vocabulary so framing and errors cannot drift. Land authenticated readiness
   and packaged native loading before PTY or restart logic.
3. **PTY and lifecycle (Tasks 5-7):** add the credit window first, then hostile cancellation/crash,
   then restart, and finally packaged UI smoke. A separate test author should write the real process
   and golden-task cases; the implementer must not weaken them.
4. **Evidence (Task 8):** freeze code, run the named security review, resolve findings, run the
   independent verifier, and only then write the final go/no-go report.

Do not parallelize files inside `src-tauri/src/{protocol,supervisor,process_group}.rs` or the sidecar
registry/PTY implementation: they share generation, ownership, and terminal-state invariants. It is
safe to parallelize documentation/staging tests and the narrow production helper-runtime seam after
their interfaces are fixed. No task may modify another worker's files or revert existing migration
work.

## Validation and Acceptance

- [ ] The packaged app launches a checksum-verified app-owned Node runtime from Rust, with no system
  Node, Electron executable, network listener, frontend process API, or WebView shell permission.
- [ ] The packaged runtime reports the expected target architecture, Node version/ABI, and exact
  native dependency versions; both addons load from the isolated Node-ABI tree.
- [ ] Missing/incorrect auth, version/ABI/arch mismatch, malformed/oversized/corrupt frames,
  duplicate IDs, bad sequence/generation, stdout contamination, and handshake timeout fail safely
  with bounded content-free errors.
- [ ] Fragmented and coalesced pipe reads remain synchronized, and Rust/TypeScript golden vectors
  interoperate in both directions.
- [ ] The temp SQLite proof writes, reads, closes, and leaves no database/WAL/SHM artifact outside
  the disposable root; no production profile is opened.
- [ ] `node-pty` proves input/output, resize, Unicode, terminal size, clean/non-zero exit, and
  cancellation in the packaged app.
- [ ] Exactly 10 MiB arrives in order with the expected checksum while 32 KiB chunks, eight-credit/
  256 KiB in-flight limit, producer pause/resume, and bounded queue high-water are observed.
- [ ] The PTY-command, MCP launcher, and hook launcher execute under injected packaged Node without
  `process.execPath` selection or `ELECTRON_RUN_AS_NODE`; current Electron defaults still pass.
- [ ] Sidecar crash fails pending work once, kills/reaps its old process group, never replays work,
  restarts at most once after fresh auth/readiness, and opens the circuit on a second failure.
- [ ] Close during startup, DB work, PTY throughput/pause/cancel, crash recovery, and helper/
  grandchild execution is idempotent and leaves zero recorded PIDs/process groups.
- [ ] The capability audit shows only the closed synthetic proof commands and required Tauri core
  permissions; no shell/process/filesystem/SQL/HTTP/opener/updater/secret-store grant exists.
- [ ] `spikes/tauri-shell/**` and `src/shared/**` remain unchanged, Electron stays runnable, and the
  full Electron gate remains green.
- [ ] The packaged arm64 proof passes. x64 is either executed and evidenced on a matching runner or
  explicitly pending; it is never inferred from cross-build success.
- [ ] Named heightened-scrutiny review, independent verification, and human-review requirements are
  recorded. Pending baseline/review evidence blocks promotion and performance claims.

## Risks and Mitigations

- **Dual native ABI contamination:** Electron and Node require different native builds. Use a nested
  locked dependency tree and target staging; assert root module mtimes/hashes are unchanged.
- **Untrusted runtime supply chain:** pin official Node archives and SHA-256 per target, restrict
  download hosts, make cache verification mandatory, and record provenance in the report.
- **Pipe desynchronization or memory growth:** binary lengths, HMAC/sequence/generation, strict
  frame/buffer/request limits, credit-based PTY output, and corruption-as-terminal policy.
- **Orphan descendants:** dedicated process groups, Rust ownership, graceful/TERM/KILL/reap sequence,
  external PID-ledger assertion, and real grandchild fixtures.
- **Unsafe replay after crash:** fail pending work exactly once, never replay, fresh generation and
  auth on restart, and a one-restart circuit breaker.
- **False packaging confidence:** run the native DB/PTY/helper/recovery scenarios from the release
  `.app`; do not accept dev-mode, unit-test, or cross-compile-only evidence.
- **Scope creep into production backend/data:** sibling spike, three-path portability seam only,
  synthetic temp data, frozen shared contract, and explicit stop/amend conditions.
- **Misleading performance conclusion:** label the 10 MiB run as bounded transport correctness;
  keep the controlled Electron baseline and whole-process-tree benchmark as later gates.

## Implementation Report

After implementation, write `reports/tauri-03-sidecar-runtime-spike-implementation-report.md` with:

- summary of delivered files and any approved deviations from this plan;
- exact Node/runtime ABI/target/native-addon and Rust/Tauri versions;
- task-by-task validation commands and results;
- arm64/x64 package and execution matrix;
- protocol limits, PTY credit/high-water evidence, crash/restart counts, and zero-orphan results;
- helper-runtime regression results and confirmation that Electron remains green;
- named review/verifier findings and resolution;
- pending controlled baseline and human-review items;
- weakest evidence, residual risks, and the go/no-go decision for production sidecar extraction.
