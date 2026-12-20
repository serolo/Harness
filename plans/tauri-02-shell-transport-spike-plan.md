# Plan: Tauri 02 — Shell and Transport Spike

## Ticket / Feature

Build the smallest meaningful Tauri v2 architecture proof: a disposable macOS shell under
`spikes/tauri-shell/` that boots a React transport harness and proves the renderer-facing
request, event, stream, cancellation, error, and cleanup contracts through a minimum-capability
system WebView.

## Scope and Decisions

This is the second executable child of `plans/tauri-migration-plan.md`. It follows the accepted ADR
and the definition/baseline child, but it is still a **readiness spike**, not the production Tauri
runtime.

- Combine the foundation and transport proof. A WebView-only shell would not retire a meaningful
  migration risk, while the transport proof necessarily supplies the shell foundation.
- Keep all Tauri/Rust application code under `spikes/tauri-shell/`; do not create production
  `src-tauri/**` yet.
- Mirror `invoke`, `onEvent`, and `subscribeStream` as the spike's only renderer-facing transport
  funnel. Electron remains fully runnable and its production renderer code stays untouched.
- Boot a spike-only React proof screen rather than the complete production entry. The production
  entry immediately invokes pricing, settings, onboarding, update, menu, and other services; mocking
  those routes would create misleading accidental parity. Record this intentional refinement of the
  parent roadmap's phrase "render the existing React entry."
- Use Tauri commands for bounded request/control messages, targeted/global events only for small
  broadcasts, and `tauri::ipc::Channel<T>` for ordered bulk streams. Tauri documents channels as the
  recommended streaming mechanism; JSON events must not carry PTY/token-style throughput.
- Treat Tauri capabilities as an exposure boundary, not payload validation. Declare only the custom
  spike broker commands and minimum core event/window permissions for the main WebView.
- Run against an isolated disposable profile and fixed synthetic payloads. The spike must never open
  a production Harness data root or log product/user content.
- The controlled arm64 Electron baseline remains pending. It may be collected in parallel, but it is
  a hard prerequisite for a later performance comparison or production promotion, not for this
  architecture proof.
- This workstation currently has no `rustc` or `cargo`. Toolchain installation and recording are an
  explicit first implementation preflight.

Out of scope: Node sidecar packaging, `better-sqlite3`, `node-pty`, Git/workspace services, data or
credential migration, updater/signing/notarization, production deep links or native menus, route
parity, Windows/Linux support, performance-budget claims, Electron removal, and production
`src-tauri/**`.

Primary references:

- [Tauri commands, errors, and channels](https://v2.tauri.app/develop/calling-rust/)
- [Tauri frontend events](https://v2.tauri.app/develop/calling-frontend/)
- [Tauri capabilities](https://v2.tauri.app/security/capabilities/)
- [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)

## Affected Files

### Read before implementing

- `plans/tauri-migration-plan.md:180-250` — readiness Tasks 2-4 and the explicit transport spike
  contract.
- `plans/tauri-01-definition-baseline-plan.md:1-250` and
  `reports/tauri-01-definition-baseline-implementation-report.md` — completed predecessor work and
  the still-pending controlled arm64 baseline.
- `docs/adr/tauri-migration.md:1-130` — accepted process model, minimum-capability broker, isolated
  beta profile, and phase gates.
- `AGENTS.md:1-45` — frozen shared contract, renderer hardening, test runner, and Definition of Done.
- `.claude/rules/security.md:1-35` — heightened-scrutiny IPC/process/package boundary.
- `.claude/rules/architecture.md:1-33` — current Electron trust zones that remain authoritative.
- `.claude/rules/conventions.md:1-26` — npm, TypeScript, and gate conventions.
- `src/renderer/app/AGENTS.md` — renderer shell ownership and test conventions.
- `src/renderer/main.tsx:1-32`, `src/renderer/app/providers.tsx`, and
  `src/renderer/app/AppLayout.tsx` — evidence that mounting the production entry would require broad
  service parity; reuse build conventions, not the complete App tree.
- `src/renderer/ipc/index.ts:1-107` — stable feature-facing `invoke`, `onEvent`, and
  `subscribeStream` funnel whose behavior the spike mirrors without editing it.
- `src/renderer/ipc/index.test.ts:1-79` — existing cancellation and `window.api` stubbing patterns.
- `src/preload/index.ts:13-213` and `src/preload/api.d.ts:1-80` — current Electron adapter semantics;
  do not weaken or add Tauri dependencies here.
- `src/main/ipc/register.ts:21-180` — Electron error boundary and stream registration analogue.
- `src/main/ipc/events.ts:1-42` — typed broadcast and unsubscribe analogue.
- `src/main/ipc/stream.ts:1-260` — request ownership, cancellation, completion, and listener cleanup
  analogue.
- `src/shared/ipc.ts:136-156,204-1237` — frozen typed command/event/stream contract and `StreamSink`.
- `src/shared/errors.ts:1-157` — public `AppError` shape and Electron-specific message codec.
- `e2e/boot.spec.ts:24-87` — isolated data root, readiness, shutdown, and no-Node-global assertions.
- `e2e/ipc.spec.ts:45-103` — typed error and ordered stream parity fixtures to mirror.
- `electron.vite.config.ts:1-90`, `package.json:14-98`, and `tsconfig.json:1-10` — current build,
  dependency, and alias setup that the isolated spike must coexist with.
- `ci/harness-gates.sh:29-103` — blocking Electron gate that remains unchanged and green.

### Modify

- `package.json` and `package-lock.json` — add pinned Tauri CLI/API dependencies and explicit spike
  dev/build/test/smoke scripts; do not change Electron scripts or native dependencies.
- `vitest.config.ts` — include the isolated spike frontend and smoke tests in the appropriate Node or
  browser project without changing existing project behavior.
- `.gitignore` — ignore Rust target directories, Tauri generated artifacts, disposable profiles,
  smoke markers, and packaged spike output.

### Create

- `spikes/tauri-shell/README.md` — spike purpose, prerequisites, exact commands, limitations, privacy,
  teardown, and promotion/non-promotion rules.
- `spikes/tauri-shell/index.html`, `spikes/tauri-shell/tsconfig.json`,
  `spikes/tauri-shell/vite.config.ts`, `spikes/tauri-shell/src/main.tsx`, and
  `spikes/tauri-shell/src/TransportProof.tsx` — isolated React/Vite transport proof UI.
- `spikes/tauri-shell/src/transport.ts` — `@tauri-apps/api` adapter with the same typed call shapes as
  the production renderer funnel and structured `AppError` revival.
- `spikes/tauri-shell/src/transport.test.ts` — frontend contract tests with mocked Tauri APIs.
- `spikes/tauri-shell/src-tauri/Cargo.toml`, `Cargo.lock`, `build.rs`, `tauri.conf.json`,
  `rust-toolchain.toml`, and `src/{main.rs,lib.rs}` — pinned disposable Tauri application.
- `spikes/tauri-shell/src-tauri/src/broker.rs` — closed spike route registry, validation, structured
  errors, event ownership, stream ownership, cancellation, and teardown.
- `spikes/tauri-shell/src-tauri/tests/broker.rs` — Rust route/error/state-machine tests independent
  of a live WebView.
- `spikes/tauri-shell/src-tauri/capabilities/main.json` — one main-WebView capability with only the
  declared broker and minimum core permissions.
- `scripts/tauri-spike-smoke.mjs` — bounded packaged macOS smoke using a temporary profile and marker,
  with graceful close and owned-process cleanup.
- `scripts/tauri-spike-smoke.test.ts` — argument, timeout, marker validation, redaction, and cleanup
  tests that do not require the packaged app.
- `ci/tauri-spike-gates.sh` — opt-in deterministic frontend/Rust/build gate; do not add Rust or
  hardware-dependent work to the existing Electron gate in this child.
- `reports/tauri-02-shell-transport-spike.md` — evidence table, commands/results, capability audit,
  weakest evidence, baseline dependency, and go/no-go recommendation for production foundation work.

No existing entry under `src/shared/**` may be removed, reordered, renamed, or semantically changed.
Prefer no shared-contract edit at all; stop for a plan amendment if the spike cannot preserve the
current public types.

## Ordered Tasks

### Task 1 — Bootstrap and pin the isolated Tauri toolchain

- **What:** Verify Xcode Command Line Tools, install Rust through the official `rustup` flow because
  `rustc`/`cargo` are absent on this host, add `rustfmt` and `clippy`, and record the exact Rust,
  Cargo, Node, npm, Tauri CLI/API, macOS, and architecture versions in the spike README/report. Pin
  npm and Cargo dependencies and commit `Cargo.lock`. Scaffold only under `spikes/tauri-shell/` and
  configure Vite aliases to the existing `src` tree.
- **Pattern:** `electron.vite.config.ts:15-89` for aliases/CSP-compatible renderer assets and
  `package.json:16-31` for explicit npm entrypoints. Follow Tauri's official macOS and Rust
  prerequisites rather than an unreviewed installer.
- **Gotcha:** Toolchain installation changes the developer environment and may require an interactive
  Xcode/rustup step. If it cannot complete, stop with the exact prerequisite; do not generate fake
  Cargo evidence or proceed with unpinned transitive versions. Keep all build output outside git.
- **Validate:** recorded `rustc --version`, `cargo --version`, `cargo fmt --version`,
  `cargo clippy --version`, `npm ls @tauri-apps/api @tauri-apps/cli`, and a minimal debug shell boot
  using a disposable profile.

### Task 2 — Build a spike-local typed transport adapter and React proof screen

- **What:** Implement spike-local `invoke`, `onEvent`, and `subscribeStream` functions with the same
  caller-facing TypeScript behavior as `src/renderer/ipc/index.ts`. Use existing shared command/error
  types where applicable and spike-local test route types where the frozen product contract has no
  suitable fixture. Preserve `AbortSignal` behavior, UUID ownership, callback error isolation,
  unsubscribe semantics, and `AppError` revival. Mount a small React screen that visibly reports each
  proof state without importing the full production `App`.
- **Pattern:** Mirror—not move or edit—the behavior at `src/renderer/ipc/index.ts:49-107`; use
  `src/preload/index.ts:78-177` as the current semantic source of truth.
- **Gotcha:** Do not expose a raw Tauri API, broker object, Node global, or transport setter to React
  components or `window`. Do not import `@tauri-apps/api` into Electron preload, shared, or production
  renderer code. Tauri `listen()` registration is asynchronous, so teardown must handle an unmount
  that occurs before its promise resolves.
- **Validate:** focused adapter/component tests cover typed success/error, unsubscribe-before-listen,
  cancellation races, callback throws, and late frames; existing Electron IPC and E2E tests remain
  green without production changes.

### Task 3 — Implement a closed Rust broker and minimum capability boundary

- **What:** Register a small fixed set of spike broker commands for invoke, subscribe/unsubscribe,
  stream start/cancel, smoke readiness, and graceful shutdown. The broker owns route and request IDs,
  validates an explicit allowlist and payload/result/error/frame limits before allocation, and
  returns a serializable `{ code, message, details? }` error envelope. Declare the command manifest
  and one capability for the `main` WebView; explicitly enable only that capability in
  `tauri.conf.json`.
- **Pattern:** Mirror the boundary behavior in `src/main/ipc/register.ts:38-145`, not its Electron
  implementation. Tauri capabilities live under `src-tauri/capabilities` and custom registered
  commands must be scoped rather than relying on their default global availability.
- **Gotcha:** Capabilities do not validate arguments. Reject unknown routes, malformed envelopes,
  duplicate live IDs, overlong identifiers, oversized payloads, and unsafe error details with
  content-free diagnostics. Do not grant shell, filesystem, SQL, updater, process, opener, HTTP, or
  secret-store plugins. No user paths, payloads, terminal text, prompts, tokens, or environment
  values enter logs/errors/markers.
- **Validate:** Cargo unit/integration tests for valid request/response and error round trips plus
  unknown, malformed, duplicate, and oversized inputs; inspect the generated capability schema and
  built artifact permissions.

### Task 4 — Prove broadcasts, channel streams, cancellation, and deterministic teardown

- **What:** Add one synthetic typed broadcast and one fixed multi-megabyte ordered stream through
  `tauri::ipc::Channel<T>`. Track one owner and one terminal state per subscription/stream. Unsubscribe
  must stop delivery immediately. Cancellation must signal the producer, settle once, release state,
  and ignore frames after cancel/complete. App/window exit and WebView reload must cancel all owned
  producers and subscriptions.
- **Pattern:** `src/main/ipc/events.ts:8-40`, `src/main/ipc/stream.ts:104-260`, and
  `e2e/ipc.spec.ts:73-103` define the parity behavior. Use events only for the small broadcast;
  Tauri's documented `Channel<T>` carries stream frames.
- **Gotcha:** Exercise cancel-vs-complete races, receiver closure, callback throws, Rust task panic,
  and reload. Use fixed bounded chunk/frame sizes and a maximum in-flight policy; a successful send
  alone is not evidence of bounded memory. Never use global events for the bulk stream.
- **Validate:** Rust state-machine tests and frontend adapter tests prove ordered bytes/checksums,
  exactly-once terminal delivery, producer termination, zero registry entries, listener cleanup, and
  ignored late frames after both cancellation and completion.

### Task 5 — Run the React proof screen in a packaged macOS smoke

- **What:** Mount the spike-only transport proof screen. Add a bounded smoke mode in which frontend
  JavaScript completes command, error, event, stream, cancellation, and
  hardening checks, then reports a sanitized result to Rust. The smoke runner launches the packaged
  `.app` with a fresh temp profile, waits for that result, requests graceful close, and proves the
  owned process tree exits.
- **Pattern:** `e2e/boot.spec.ts:27-86` for disposable profile/readiness/hardening and
  `e2e/ipc.spec.ts:45-103` for error/stream checks.
- **Gotcha:** macOS has no supported Tauri WebDriver path equivalent to the existing Playwright
  Electron launcher, so make the packaged smoke self-report from the real WebView rather than
  claiming DOM automation. The result marker contains only schema version, booleans, counts,
  checksums, timings, and bounded error categories. The app must not share the Electron production
  profile, access the network, or silently replace missing routes with success.
- **Validate:** build the release bundle, run `npm run tauri:spike:smoke -- --app <absolute .app>`,
  inspect the marker, and assert no owned app/producer process survives. Manually confirm the React
  proof screen renders once; record this as weaker evidence than automated transport checks.

### Task 6 — Gate, audit, and record the spike decision

- **What:** Add a single opt-in gate that runs formatting, frontend typecheck/tests/build, Cargo
  format/Clippy/tests/build, capability denylist audit, packaged smoke, and then the unchanged full
  Electron gate. Document exact reproduction commands and create the evidence report. The report
  must say whether the shell/transport risks are retired, identify failures and weakest evidence,
  keep the controlled Electron baseline pending, and recommend either production foundation
  planning or another bounded spike.
- **Pattern:** `ci/harness-gates.sh:29-103` for fail-fast reporting and the predecessor
  implementation report for evidence/status format.
- **Gotcha:** Do not add wall-clock/RSS assertions or the real Rust build to ordinary Electron CI in
  this child. A passing spike is not production parity, a sidecar proof, or performance evidence.
  Because the renderer boundary and Tauri capability configuration are heightened-scrutiny paths,
  require named security review plus an independent verifier before marking complete.
- **Validate:** `bash ci/tauri-spike-gates.sh` followed by a clean `bash ci/harness-gates.sh`; verify
  `git diff -- src/shared` is empty or append-only and the report links every acceptance criterion to
  evidence.

## Execution Strategy

*How `/harness-implement` should build this child plan.*

- **Task shape:** Cross-language architecture spike with a new privileged capability boundary.
  Complexity is high even though production code remains untouched and product scope is deliberately
  narrow.
- **Pattern:** prompt-chaining + evaluator-optimizer.
- **Agents:** coder (toolchain, spike adapter/shell/broker) · test-author (independent
  protocol/race/smoke coverage) · code-review (named renderer-boundary/capability/security review) ·
  verifier (packaged evidence and acceptance-criterion truth).
- **Orchestration:** Task 1 is sequential. Freeze the transport interface in Task 2 before Rust and
  frontend adapter work. After that, broker tests and frontend adapter tests may proceed in parallel
  with disjoint ownership. Package/smoke only after both halves are green; review and verification
  are mandatory and sequential at the end.
- **File ownership:** coder owns spike frontend, manifests, Rust broker, package/config, and docs;
  test-author owns new `*.test.ts` and Rust integration-test files. Only one owner edits
  `package.json`, `package-lock.json`, `vitest.config.ts`, and `.gitignore`.
- **Rationale:** independent tests must challenge the protocol state machine rather than mirror its
  implementation, and the unchanged production Electron path must still be re-proven beside the
  spike.

## Execution Bounds

- **Work budget:** 45 minutes / 60 tool calls per implementation session. If the toolchain bootstrap
  or Cargo's initial build consumes the session, stop after the latest green task and continue from
  the implementation report; do not weaken gates.
- **Progress watchdog:** stop after 10 minutes without a verified prerequisite, passing focused test,
  or completed artifact.
- **Blocked-stop condition:** after two failed attempts at the same toolchain, dependency, macOS
  bundle, or smoke issue, record the exact error and resume step instead of retrying indefinitely.
- **External prerequisite:** missing Rust is expected at the start. Missing Xcode Command Line Tools,
  blocked rustup access, or an interactive license prompt blocks Task 1 and must be surfaced to the
  user; it does not authorize an alternative installer or unpinned binary.
- **Scope stop:** if the proof requires real backend services, production renderer edits, or broad
  shared-contract changes, keep the transport proof page isolated, document the incompatibility, and
  stop for plan revision rather than expanding into sidecar/parity work.

## Validation Gate

Run after all tasks from the repository root:

```sh
node scripts/vitest-electron.mjs run src/renderer/ipc/index.test.ts \
  spikes/tauri-shell/src/transport.test.ts \
  scripts/tauri-spike-smoke.test.ts
cargo fmt --manifest-path spikes/tauri-shell/src-tauri/Cargo.toml --check
cargo clippy --manifest-path spikes/tauri-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-shell/src-tauri/Cargo.toml
npm run tauri:spike:build
npm run tauri:spike:smoke -- --app <absolute-release-app-path>
bash ci/tauri-spike-gates.sh
bash ci/harness-gates.sh
```

Then manually confirm the packaged main WebView renders the React proof screen and inspect the
final capability list for the explicit denylist. Use a disposable profile only.

## Acceptance Criteria

- [ ] A pinned Tauri/Rust/npm toolchain is recorded, and the isolated spike builds without creating
  production `src-tauri/**`.
- [ ] A packaged macOS Tauri spike opens the React transport proof screen without a blank window.
- [ ] The spike adapter proves the existing typed `invoke`, `onEvent`, and `subscribeStream` caller
  behavior without changing production renderer code; Electron E2E behavior stays green.
- [ ] The WebView cannot access `require`, `process`, `ipcRenderer`, raw Rust internals, a raw sidecar
  transport, or direct shell/filesystem/SQL/updater/secret-store APIs.
- [ ] A typed request/response and both command and stream failures preserve `AppError` code, message,
  and bounded safe details through WebView → Rust → WebView.
- [ ] An allowlisted broadcast stops immediately after unsubscribe and after WebView teardown.
- [ ] A fixed multi-megabyte `Channel<T>` stream arrives in order with a verified byte count/checksum
  and without using global events for bulk data.
- [ ] Mid-stream cancellation terminates the producer, settles exactly once, releases listeners and
  registry state, and ignores late frames; cancel-vs-complete and reload races are covered.
- [ ] Unknown routes, malformed payloads, duplicate live IDs, overlong identifiers, oversized
  command/error/frame data, and closed receivers fail safely without content leakage or ownership
  corruption.
- [ ] The only enabled main-WebView capability contains the declared spike broker and minimum core
  event/window permissions; the plugin denylist is absent from manifests and the built capability
  audit.
- [ ] Closing the spike after both success and failure leaves zero owned producer or application
  processes and no disposable profile outside the smoke runner's temp root.
- [ ] No production `src/main`, `src/preload`, `src/renderer`, or `src/shared` file is changed;
  renderer hardening, the Electron preload bridge, and frozen contracts remain intact.
- [ ] Focused frontend/Rust/smoke tests, Cargo format/Clippy, release build, packaged smoke, opt-in
  spike gate, and the unchanged full Electron gate pass.
- [ ] A named renderer-boundary/capability security review and independent verification are recorded
  in `reports/tauri-02-shell-transport-spike.md`.
- [ ] The report clearly states that sidecar, data, credentials, updater, signing, parity, and
  performance are unproven, and the controlled arm64 Electron baseline remains pending.
