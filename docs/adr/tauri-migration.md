# ADR: Electron-to-Tauri Migration

- **Status:** Accepted
- **Date:** 2026-11-19
- **Decision owners:** Harness product and engineering
- **Roadmap:** `plans/tauri-migration-plan.md`

## Context

Harness currently uses Electron for its native shell, privileged TypeScript main process, sandboxed
React renderer, typed preload bridge, native Node modules, packaging, and updates. That architecture
has strong ecosystem and single-language advantages, but bundling Chromium raises baseline memory and
installed size. The current backend is approximately 55.6K non-test TypeScript lines and exposes 209
commands, 22 events, and 10 streams. Electron's executable is also reused as a private Node runtime
for MCP servers, hooks, and helper entrypoints.

A shell swap therefore cannot safely be treated as a direct dependency replacement. It crosses the
renderer trust boundary, high-throughput PTY and agent streams, child-process ownership, SQLite data,
Electron `safeStorage`, updater formats, telemetry, packaging, and rollback.

## Decision

Harness will migrate in independently verifiable stages to **Tauri v2 with a supervised, app-owned
Node sidecar for the first stable release**.

1. The existing React renderer runs in Tauri's system WebView and keeps the public typed
   `invoke`, `onEvent`, and `subscribeStream` funnel.
2. Rust owns the native window, minimum WebView capabilities, CSP, lifecycle, sidecar supervision,
   menus, dialogs, clipboard, external opening, notifications, deep links, single-instance behavior,
   updater, signing, and shutdown.
3. The Node sidecar initially owns existing TypeScript services, SQLite/Kysely, Git, PTY/process,
   harnesses, integrations, scheduler, knowledge, and observability.
4. A bounded broker transports allowlisted requests, small broadcasts, channel streams,
   cancellation, and typed `AppError` data. Tauri channels—not global events—carry PTY and token
   throughput.
5. Backend domains move from Node to Rust only when profiling or maintainability provides evidence.
   Electron removal and sidecar removal are separate milestones.

### Current and target process models

```text
Current:  sandboxed React renderer -> preload/window.api -> Electron main (Node/TS) -> children
Target:   unprivileged React WebView -> narrow Tauri IPC -> Rust core -> supervised Node sidecar
                                                               \-> native shell services
```

The current Electron model remains authoritative until a child plan proves and cuts over its target
slice. Beta builds use isolated data roots. Electron and Tauri must never open the same production
SQLite database concurrently.

## Approved product constraints

- **Platforms:** macOS arm64 and x64 block the first stable release. Windows and Linux follow.
- **Parity:** every active command, event, stream, deep link, updater flow, and core E2E journey has
  explicit coverage before stable cutover.
- **Identity:** retain `com.serolo.harness` and the `harness://` scheme.
- **Data:** preserve SQLite data, settings, project roots, worktrees, chat history, and task state.
- **Credentials:** the first stable Tauri release requires explicit one-time reauthentication.
  Legacy Electron `safeStorage` ciphertext remains intact through the rollback window and is never
  silently deleted. Plaintext never enters renderer state, SQLite, logs, errors, or reports.
- **Upgrade:** a final Electron bridge release directs users to a signed Tauri installer. Electron
  updater metadata is not treated as compatible with Tauri updater signatures or artifacts.
- **Frozen contract:** existing shared entries are never removed, reordered, or renamed. The legacy
  `AppInfo.electron` field remains in shape; a later contract change appends runtime-neutral fields
  and documents the Tauri sentinel.

## Performance budgets

Compare release-equivalent Electron and Tauri artifacts on identical hardware using the complete
owned process tree, at least five samples per scenario, and reviewed medians:

- at least **35% lower** RSS after five settled idle minutes;
- at least **25% lower** RSS with one workspace and one idle terminal;
- at least **50% smaller** installed application footprint;
- no more than **10% slower** cold start to an `app:ping`-ready renderer; and
- settled idle CPU below **1%**.

Failure to meet a budget is a go/no-go result, not a reason to change the measurement. Amending a
budget requires a new ADR decision with benchmark evidence.

## Trust zones and security invariants

| Zone | Privilege | Invariant |
| --- | --- | --- |
| React WebView | Unprivileged | No raw shell, filesystem, SQL, updater-install, secret-store, Node, or sidecar transport access. |
| Rust core | Full user privilege | Minimum Tauri capabilities; closed route allowlist; validates native operations and owns lifecycle. |
| Node sidecar | Full user privilege | Authenticated bounded framing; validates existing command payloads; no network listener; supervised shutdown. |
| Child tools | User privilege | Fixed executable + argument arrays where possible; existing workspace/path confinement and process registry remain mandatory. |

Tauri capabilities supplement command-level validation; they do not replace it. Existing heightened-
scrutiny requirements continue for IPC, process/PTY execution, workspace filesystem and Git, DB and
migrations, credentials, and packaging/updates. Every cutover touching those paths requires named
security review, independent verification, and human review.

## Alternatives considered

### Keep Electron indefinitely

Rejected as the target because it cannot meet the product goal without first proving that equivalent
memory and footprint reductions are possible. Electron remains the rollback runtime during migration.

### Rewrite the complete backend in Rust before shipping Tauri

Rejected because a big-bang rewrite of 209 commands and process-heavy services makes parity, data
safety, and rollback unprovable. It also delays removal of bundled Chromium until the entire rewrite
is complete.

### Tauri with a permanent Node sidecar

Accepted as a valid first stable architecture, not yet as the permanent endpoint. Complete-process-
tree benchmarks determine whether retaining the sidecar meets the approved budgets. Later Rust ports
must earn their complexity with evidence.

## Phase gates

1. **Definition and baseline:** this ADR, deterministic benchmark tooling, and reviewed Electron
   baselines.
2. **Architecture spikes:** Tauri WebView/transport, packaged Node/native-module sidecar, PTY, data
   discovery, credential UX, and updater signature proof.
3. **Dual runtime:** production Tauri shell and transport while Electron remains green.
4. **Sidecar cutover:** transport-neutral backend, helper runtime injection, crash recovery, and zero
   orphan descendants.
5. **Native shell/data/release:** native service parity, exclusive DB ownership, signed updater, and
   rollback rehearsal.
6. **Stable cutover:** 100% route disposition, golden E2E journeys, budgets met, final Electron
   bridge release, then Electron removal.
7. **Optional Rust extraction:** remove the sidecar only after every route has a verified Rust owner.

No phase removes a working runtime until its replacement passes contract, packaged-smoke, rollback,
performance, and relevant security gates.

## Rollback and amendments

- Beta Tauri builds use an isolated profile and cannot open production data.
- Data migration uses backup, exclusive ownership, a durable marker, and a tested reverse path. A
  schema change still requires the normal migration and rollback note.
- Invalid signatures, offline updater state, sidecar failure, or missed budgets preserve the running
  version and block promotion.
- The final Electron bridge release and its artifacts remain available for the documented rollback
  window.
- Changes to architecture, budgets, platform order, parity, credential handling, data ownership, or
  contract compatibility require an explicit amendment to this ADR before implementation.

## Promotion-readiness decision — 2026-11-21

Tauri 05 produced a passing disposable arm64 package/lifecycle proof and local foundations for
paired benchmarks, profile ownership, explicit credential reauthentication, and release signing.
The controlled arm64 budget comparison, native x64 execution, real plugin-driven updater install and
known-good recovery, Developer ID signing/notarization, and final human review remain pending.

**Decision: NO-GO for planning production `src-tauri/**`.** The pending evidence is blocking under
the existing constraints and budgets. This entry does not amend those constraints, authorize live
profile access, or change the stable-cutover sequence.

### Follow-up evidence — 2026-11-26

The [controlled arm64 comparison](../../reports/benchmarks/arm64-controlled.md) passed all five
architecture-candidate performance budgets. The
[packaged arm64 updater rehearsal](../../reports/tauri-real-updater-arm64.md) proved forward install,
relaunch, and recovery using the real plugin. Native Intel execution, Developer ID signing and
notarization, production ownership and credential integration, and human review remain open.
Production shell planning remains **NO-GO**.
