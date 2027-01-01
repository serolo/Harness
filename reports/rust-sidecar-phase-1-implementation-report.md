# Phase 1 implementation report

[Migration plan, Task 1](../plans/rust-sidecar-removal-plan.md) · [Phase 0 reference](rust-sidecar-phase-0-implementation-report.md)

## Isolation decision

Keep the Tauri broker as the authority for renderer access. Use a supervised Rust helper for sandbox-dependent operations and workloads requiring independent crash recovery. A thread shares the host's process permissions and cannot contain a native abort. Running the current daily operations in the WebView host would lose isolation. The helper replaces Node in the proposed architecture. Packaging the helper is outside this prototype.

Independent technical design and integrated security review by the code-review agent **isolation** passed for this prototype. The verifier **phase1verify** reproduced lifecycle, transport and forced-parent-death checks. No human security approver has signed off on enabling the backend. The daily app still runs the existing Node service and has no backend selector.

### What must survive the migration

- Native supervisor.rs currently chooses sandbox profiles per mode, clears the child environment and starts a separate session. Ordinary Development and chat use the network restriction in knowledge.rs. Every generation must observe EPERM before admission. A refused network connection is insufficient. Retain the paired comparison's stronger inherited policy.
- Private diff and staging use diff.sb and git_staging.sb. Keep read roots and executable allowlists, the write denial and the four staging scratch file exceptions. Preserve the live negative probes for outside reads, database writes, index and checkout mutation and Git child network access. Update executable bindings for Rust and review again before porting these modes. The Phase 1 helper exercises the daily outbound rule only.
- Never inherit arbitrary shell environment, use a renderer-supplied path, reuse a session secret or replay a write after an ambiguous result. Preserve the Phase 0 rollout restrictions and original historical proof inputs.

## Implemented

All native paths below are under spikes/tauri-dev-shell/src-tauri/src.

| Change | Scope |
| --- | --- |
| lib.rs, broker.rs, runtime/mod.rs | Static Backend interface for validated ping, ordinary stream start and cancel. Existing specialized chat, feed, registration and sign-in handling stays in place. DailyBackend uses the same ManagedDevShell methods and error normalization. |
| runtime/session.rs | Test-only Rust session. Immutable session, generation, document, feed and checkout scope. Rechecks admission, simulated commit and result delivery. Stale tickets cannot act on a replacement. |
| runtime/session/tests.rs | Independent lifecycle tests plus adapter error and deadline regressions. Synthetic commits use a counter. No SQLite, Git or PTY port yet. |
| protocol.rs, runtime/isolation.rs | Test-only request decoder and macOS subprocess test. Reuses the authenticated frame protocol and proves a sandboxed Rust ping, loss of the parent and direct-child cleanup. |
| spikes/tauri-dev-shell/src/transport.runtime.test.ts | Verifies the exact renderer ping, start and cancel envelopes, unchanged stream ID and suppression of late data. |
| spikes/tauri-dev-shell/AGENTS.md | Records isolation constraints and repeatable checks. |

The session starts two worker threads with bounded queues. The store lane has four waiting slots and the process lane has eight. The prototype caps outstanding requests at 32, total requests at 4,096 per generation and streams at four. Queue overflow returns a typed failure. The request decoder checks a 64 KiB frame and 128 KiB input buffer. Existing response limits remain 1 MiB per frame and 2 MiB buffered. The only parsed operation is a null-payload ping. Failure injection and test jobs are never parsed from renderer input.

The session advances from starting to ready only after spawning both workers. Failure revokes outstanding work. A restart requires joining the old workers, increments the generation and may happen once. A second failure or join timeout blocks replacement. Shutdown drains and stops. Independent review identified a potentially indefinite reply wait. The final implementation bounds it to five seconds and revokes timed-out work under the same lock as commit authorization. A blocked store test confirms no delayed write.

## Verification

From the repository root, with Node 22.24.0 and the Phase 0 dependencies installed, run the following checks. Run the launch commands separately, quitting each app before continuing.

```sh
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo test --locked --manifest-path "$manifest" runtime::session
cargo test --locked --manifest-path "$manifest" runtime::isolation
npm test -- spikes/tauri-dev-shell/src/transport.runtime.test.ts
npm run tauri:dev:stage
npm run check
cargo fmt --manifest-path "$manifest" -- --check
cargo check --locked --manifest-path "$manifest"
cargo test --locked --manifest-path "$manifest"
cargo clippy --locked --manifest-path "$manifest" --tests
npm run dev
npm run tauri:dev
```

The full suite passed 531 Vitest tests and 309 Rust tests. The focused results were 180 transport, 15 session and two isolation tests. Two private subprocess entry points are marked ignored for top-level Cargo discovery and invoked explicitly by forced_parent_death. Typecheck, build, locked check, formatting, Clippy, focused ESLint, Prettier and ledger checks passed. Both daily launcher aliases reached renderer bootstrap, ran the supervised Node child and exited with status 0. Vite still warns about large chunks.

The forced-death test launches a disposable parent and a Rust helper with a fresh private socket and authentication key. After the authenticated reply proves the helper is live, the observer kills only its own parent fixture. It requires a separate drain receipt after cancellation, join and child cleanup, checks both PIDs disappear, and verifies that an unrelated sentinel survives. This proves the synthetic path. Packaged app death, a blocked external process, real PTY descendants and full filesystem sandbox parity still need evidence before activation.

## Handoff

The main session integrated the broker, helper and checks. Parallel coder and test-author agents owned the lifecycle module and its independent tests. No changes to src/shared, capabilities, dependency locks or schema. Rollback removes the Phase 1 adapter and test modules together and preserves the Phase 0 baseline. No database rollback is needed. The historical ci/harness-gates.sh and original isolated proof suite remain unavailable on this branch.
