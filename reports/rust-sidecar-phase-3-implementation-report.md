# Phase 3 implementation report

[Migration plan, Task 3](../plans/rust-sidecar-removal-plan.md) · [Comparison instructions](../scripts/runtime-parity/README.md#rust-reads-and-settings) · [Route inventory](../plans/rust-sidecar-coverage.md)

## Outcome

The test-only Rust session can read the disposable project and workspaces, edit ordinary settings and serve offline simulations and overview dashboards. The macOS isolation test runs a project read inside the helper. The external helper protocol still admits only the original probe. Daily traffic continues to use Node. No schema, shared IPC contract, grant, launch mode or package dependency changed in this phase.

## Implementation

Paths are relative to spikes/tauri-dev-shell/src-tauri/src unless stated otherwise.

| Area | Changes |
| --- | --- |
| runtime/reads.rs and reads/models.rs | Validate request shapes and UTF-16 identifiers. Bind SQLite selectors, preserve ordering and nullable Jira data, filter archived rows and replace checkout paths with synthetic sentinels. Exclude registration UUIDs. |
| runtime/reads/settings* | Implement seven ordinary settings commands. Validate defaults, provenance, issues and edits through the existing native boundary. Publish user and local writes through inactive pinned slots. Commit shared preferences in SQLite. Emit changes only after a successful edit. |
| runtime/reads/offline* | Reuse native selectors, snapshot checks and transitions. Bind proposals to one-use leases. Publish by descriptor-relative rename. Retain exact committed bytes and open descriptors across worker generations. |
| runtime/reads/previews.rs, facts.rs and catalog.json | Serve three GitHub samples and two analytics scopes. Use query-only SQLite over five synthetic facts, embedded definitions for 107 metrics and existing native validation. Check feed, ticket, epoch, range and comparison. |
| runtime/storage.rs, storage/profile.rs and runtime/session* | Pin service directories and settings files. Serialize work on the store owner. Recheck pending tickets before publication and delivery. Reserve capacity for matching cancellation. Require a fresh effective or project read after an uncertain settings write. |
| runtime/isolation.rs, runtime/reads/tests.rs, scripts/runtime-parity/reads* and transport.runtime.test.ts | Exercise isolated delivery, real Node service comparison, synthetic SQLite fixtures and renderer denials. The renderer test uses a mocked bridge. |

## Scope by mode

- Ordinary GitHub samples expose inert URLs and disconnected status. Private GitHub pagination and authenticated fixtures remain behind their existing grants. The candidate rejects those channels.
- Knowledge pages and activity are already embedded by Rust from fixture JSON. The candidate denies knowledge, approval, rejection and run commands. Existing private validators, decision ordering, history, search ranking, UTF-16 boundaries and fixture grants stay unchanged. This slice does not implement a launcher for historical modes. The pinned Anything comparison is unavailable here.
- Sound preview remains in the native sound_preview.rs owner. The worker cannot initiate playback. Imported profiles, registration, sign-in and real integrations remain unavailable.
- The private comparison store uses per-provider files and an in-memory record of publication. It does not open the daily launcher's six slots. Worker replacement within a live session retains this state. A new app session starts clean.

## Review and evidence

Parallel subagents handled settings, offline state, independent comparison cases, review and verification. The team tool was unavailable. The integration owner handled read models, previews, storage lifecycle, dispatch and additional regression tests.

Early review found that missing or older offline files could reset progress, cancellation could lose a race, an out-of-phase request could consume a lease and the legacy receiver could hide a service error. The fixes pin acknowledged publications, revoke pending permits, distinguish a matching cancellation from authorization loss, preserve leases on wrong-phase requests and reject service tickets in the legacy receiver. Focused re-review by reviewfinal passed.

| Check | Result |
| --- | --- |
| Rust reads with Node comparison enabled | 15 passed. All 50 observations matched across 18 routes. The comparison validates rotating tokens before substitution. |
| Rust session | 21 passed including full-queue cancellation, stale previews, lost replies, independent settings rereads, retirement and recovery. |
| Rust storage with cross-open enabled | 14 passed. |
| Dedicated renderer and legacy suites | 181 renderer cases and 26 legacy service cases passed. |
| Focused tooling | TypeScript, ESLint, Prettier, coverage ledger and baseline chat capture passed. |
| npm run check | Typecheck, 532 tests and frontend build passed with existing browser data and chunk warnings. |
| Locked Rust checks | 344 passed, four ignored by default. Isolation invokes two private subprocesses and the two focused filters run the Node comparisons. Cargo check, rustfmt and Clippy passed. |
| Daily launcher compatibility | Both npm run dev and npm run tauri:dev reached renderer bootstrap in sequence and exited with status 0. |
| Independent verification | verify3 reran all 15 read and 21 session tests under Node 22.24.0, confirming 50 matching observations across 18 channels. |

## Limits and rollback

The historical ci/harness-gates.sh script and original private comparison tooling are absent from this derivative. Human security approval for the helper, storage and IPC boundaries remains open before activation. These checks establish synthetic parity for the exercised cases only. They do not approve production or demonstrate a Node-free daily launch.

To back out this slice, remove the test-only read module and service jobs, restore the Phase 2 profile and session hooks, and revert the related visibility, test and documentation edits. There is no user database migration or live data conversion to undo.
