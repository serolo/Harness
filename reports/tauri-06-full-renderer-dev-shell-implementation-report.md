# Tauri 06 Full-Renderer Development Shell — Implementation Report

## Summary

Implemented `plans/tauri-06-full-renderer-dev-shell-plan.md`. Developers can run the existing
Harness renderer in a disposable Tauri app with:

```sh
npm run tauri:dev
```

The supported Tauri surface is deliberately narrow: four isolated read commands and one complete
terminal vertical slice. Electron remains authoritative for every other capability. No production
root `src-tauri/**`, live-profile access, schema migration, shared-contract change, or preload
change was introduced.

## Orchestration

The harness skill used its parallel-subagent fallback because experimental teams were enabled but
the team-creation API was unavailable. Separate owners implemented renderer transport/bootstrap,
Node/Rust runtime, tooling/smoke/gates, and independent tests. A distinct code-review agent and
verifier evaluated the integrated result. Shared package/config/docs/report files were integrated
after the owned foundations converged.

## Delivered

- Runtime-neutral typed renderer transport behind `@renderer/ipc`, with the lazy Electron adapter
  retained as the default and file-path lookup removed from feature-level `window.api` access.
- Reusable renderer bootstrap shared by Electron and the disposable Tauri entry; the existing
  Harness `<App />` and feature graph are not copied or forked.
- Disposable `spikes/tauri-dev-shell/**` app with a restrictive CSP, incognito WebView, and exact
  command/stream capability.
- Authenticated Node/Rust sidecar composed from the neutral read routes and a bootstrap-confined PTY
  registry. SQLite worktree paths never grant execution authority.
- Owner- and generation-scoped terminal open/write/resize/close with started-first ordering,
  bounded 32 KiB chunks, eight-credit/256 KiB in-flight ceiling, UTF-8-safe chunking, cancellation,
  crash handling, and deterministic teardown.
- Isolated Node 22.12.0 / ABI 127 native staging for `better-sqlite3` 12.11.1 and `node-pty` 1.1.0,
  without rebuilding or borrowing root Electron bindings.
- One-command launcher that creates a private mode-0700 synthetic profile/repository/worktree,
  starts strict-port Vite and Tauri, and removes its owned process tree and temporary root on every
  tested exit path.
- Focused gates, native real-window smoke, route-parity documentation, and privacy-safe evidence.

## Task results

| Task | Status | Result |
| --- | --- | --- |
| 1. Freeze manifest | complete | exact seven commands, one stream, no events, synthetic-only data, and NO-GO boundary documented |
| 2. Neutral renderer transport | complete | Electron lazy default, one-time Tauri install, error/event/stream/abort/file-path behavior tested |
| 3. Mount same renderer | complete | both entries call the same renderer bootstrap; unsupported Tauri calls fail closed |
| 4. Node read/PTY sidecar | complete | four neutral reads plus confined started-first, bounded, UTF-8-safe terminal runtime |
| 5. Rust broker/supervisor | complete | authenticated concurrent protocol, ownership, one restart, circuit open, graceful-then-forced cleanup |
| 6. Native stage/dev launcher | complete on native arm64 | pinned Node/ABI/addons and `npm run tauri:dev`; x64 release proof remains Tauri 05 scope |
| 7. Real-renderer smoke | complete | renderer boot/read/select/terminal plus close, abort, restart, second crash, circuit, and residue proofs |
| 8. Gate/review/verify | complete | focused/Rust/native/Electron gates, final zero-finding review, and independent verification |

## Exact transport and authority

The Tauri adapter and Rust broker allow commands `app:ping`, `project:list`, `workspace:list`,
`workspace:get`, `pty:write`, `pty:resize`, and `pty:close`, plus stream `pty:open`. All other
commands and streams reject with bounded typed behavior; event subscriptions are inert and
synchronously disposable. There is no generic route tunnel and no renderer-callable smoke control
channel. The WebView cannot select paths, programs, argv, cwd, environment, SQL, native modules,
authentication material, or raw sidecar frames.

Electron remains the lazy transport default. The production renderer now has a single direct
`window.api` site in `src/renderer/ipc/transport.ts`; feature code uses `@renderer/ipc`. Preload
behavior, error revival, stream cancellation, production build, and the frozen shared IPC contract
remain unchanged.

## Native and behavioral evidence

- Native arm64 stage: Node `v22.12.0`, ABI `127`, isolated arm64 `better-sqlite3` and `node-pty`
  load successfully; sidecar closure and architecture checks pass.
- Real-window smoke: PASS in the final independent run with route count `8`, restart count `1`, and
  status `passed`.
- The Rust-owned fixed smoke driver observed the actual main renderer list/select the synthetic
  workspace and click the existing terminal tool. Marker booleans require both `rendererBooted` and
  `rendererTerminalOpened`; backend startup alone cannot pass.
- Reads use a private WAL-safe destination snapshot and exact neutral DTO/error routes. The source
  fixture digest is stable, and neither WebView nor copied SQLite path controls PTY cwd.
- Terminal proof covers started-before-data, ASCII/Unicode, resize, bounded multi-credit output,
  normal/nonzero end, explicit close, abort, and consumer teardown.
- Crash proof covers exactly-once active failure, no interactive replay, a new explicit PTY open
  after the sole restart, a second active crash, circuit opening, and rejection without another
  restart.
- External PID/process-group and private-root probes were empty after the final smoke.

## Validation

- Focused suite: PASS — 12 files / 110 tests.
- Tauri TypeScript typechecks and frontend build: PASS.
- Rust `fmt --check`, Clippy with `-D warnings`, and tests: PASS — 6 tests.
- Capability, protected-boundary, privacy-marker, and sidecar-closure checks: PASS.
- `npm run tauri:dev:smoke`: PASS — route count 8, restart count 1, zero residue.
- Final exact `bash ci/tauri-dev-shell-gates.sh`: PASS end to end.
- `bash ci/harness-gates.sh`: PASS — 245 files / 2,634 tests, Electron production build,
  formatting, lint, typecheck, dispatch isolation, dependency dry-run, and native rebuild.
- `git diff --check`: PASS. Root `src-tauri/**` is absent. Shared/preload/prior-spike paths have no
  tracked diff; because earlier migration spike trees are untracked in this worktree, Git cannot
  independently reconstruct their historical immutability.
- `npm audit` is advisory in the repository gate and reported 42 existing findings: 21 moderate,
  16 high, and 5 critical. This phase does not claim that dependency audit is clean.

One Tauri-wrapper run encountered an unrelated same-timestamp task FIFO test failure after the
Tauri-specific portions passed. It passed immediately in isolation, and the following complete
Harness gate passed all 2,634 tests. Earlier load-sensitive DiffService and delegation tests also
passed in isolation and in the next full run. No affected test or implementation belongs to the
Tauri 06 change.

## Defects found and resolved

Implementation and independent testing caught and fixed immediate Electron abort settlement,
missing-target fallback, symlink cleanup escape, split UTF-8 corruption, competing sidecar stdin
consumers, snapshot permissions, staged `.bin` links escaping deleted roots, hook cwd, and detached
launcher cleanup. The native smoke was strengthened after it initially proved only backend work: it
now requires the real renderer and renderer-owned terminal.

The first named heightened-scrutiny review then found two critical Rust defects:

1. Concurrent senders could allocate authenticated sequences before acquiring the write mutex and
   put frames on the wire out of order.
2. Pre-readiness failures could escape process ownership, while shutdown sent TERM without waiting
   for the existing `shutdown_ack` and natural cleanup.

The fix introduced an atomic send-state mutex, launch mutex, RAII startup guard, bounded readiness,
ack waiter, natural-exit grace, and TERM/KILL/reap fallback. Six adversarial Rust tests now include
forced concurrent ordering, silent hostile startup reaping/destination removal, committed ownership,
bounded silent reads, and delayed acknowledgement. Final re-review returned PASS with zero findings.
Independent verification reproduced focused/Rust/native evidence and returned **COMPLETE WITH
CONCERNS**, with no technical blocker. Per repository policy, a human heightened-scrutiny reviewer
is still required before merge.

## Unsupported surface and residual risk

Chat/harness execution, Git/diff/worktree mutations, run scripts, terminal actions, integrations,
settings writes, updater, scheduler, menus, deep links, attachment paths, and filesystem access
remain unsupported in Tauri. Controls may still be visible because this phase deliberately mounts
the full existing renderer; unsupported calls fail closed.

The evidence is native arm64 development evidence, not an x64 package or signed release. Tauri 05's
controlled benchmarks, matching-host x64 execution, production database locking, credential
transition, real updater rollback, Developer ID signing/notarization, and human promotion decision
remain pending. Production Tauri remains **NO-GO**; root `src-tauri/**`, live-profile migration,
stable cutover, and Electron removal remain unauthorized.

The recommended next bounded phase is route-by-route mutation parity for the minimum daily workflow,
starting with project/workspace lifecycle and its event model, while retaining Electron as the
fallback and keeping production promotion gates separate.
