# Plan for Tauri 20 — Offline Knowledge Settings parity

## Ticket / Feature

Make **Settings → Projects → Knowledge** control the existing **More → Knowledge** browser in
`npm run tauri:dev -- --fixture-knowledge`. Users can turn the sample wiki and local search
on or off, choose Basic or None, change the result limit, and see the effect in an already
open panel. Preserve the Tauri 19 Rust kernel, supervised Node sidecar and disposable profiles.
**Production Tauri remains NO-GO.**

### Scope and decisions

The launcher grant is the outer boundary. Only the live synthetic main window and active
`dev-project` qualify. A stored preference cannot grant access. Keep the mode exclusive with
imported profiles, repository inspection, registration, GitHub auth, agent sign-in and fixture
runs. Keep ordinary Settings behavior, including its previously allowed shared preferences.

| Project preference             | Admitted values   | Fresh authorized session                                 |
| ------------------------------ | ----------------- | -------------------------------------------------------- |
| `knowledge.enabled`            | boolean           | true, seeded once in the disposable project-shared layer |
| `knowledge.search.enabled`     | boolean           | true                                                     |
| `knowledge.search.provider`    | `basic` or `none` | `basic`                                                  |
| `knowledge.search.max_results` | integer 1–100     | 12                                                       |

Use shared and local layers for all four keys. Project local wins per leaf. The UI starts
with Project shared as the write target and shows the effective value and its source.
Preserve disabled preferences so re-enabling the wiki does not silently change search mode.
Keep the existing retrieval and extraction preferences inert. Runtime config always reports
local storage, review required, OKF 0.1, retrieval off, extraction off and reranking off.

| Effective state after authorization                                       | Browse and read                                                                              | Search behavior                                                                                                                       |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Wiki off                                                                  | Deny list and page reads. Config remains readable so the UI can explain how to re-enable it. | Return an empty list without preparing a batch or touching the addon. Hide all prior content.                                         |
| Wiki on, search off or provider None                                      | Keep the page browser and reader available.                                                  | Return an empty list without invoking Rust. Show search disabled and omit the search input.                                           |
| Wiki on, search on, provider Basic                                        | Keep the Tauri 19 browser and reader.                                                        | Use the verified native kernel. Use the effective project limit when omitted and preserve the existing explicit 1–100 limit contract. |
| Grant absent, project inactive, invalid request or untrustworthy Settings | Deny the affected reads with a bounded typed error.                                          | Fail closed, including explicit-limit calls. Never turn an error into a successful empty search.                                      |

The empty disabled result follows Electron Basic search. Preserve the individual configured
flags and provider in `knowledge:config` so the UI can distinguish disabled search from no
matches. Only the four existing Knowledge reads, existing Settings routes and the empty
`settings:changed` event participate. No new public commands, event types or capabilities.

Keep the three embedded pages immutable. Exclude QMD discovery and installation, model
downloads, indexing, reranking, embeddings, agent execution, retrieval and extraction,
Git-backed wiki initialization, catalog changes, imports, history, proposals, external
repositories, credentials, live profiles and network access. Keep Electron, shared contracts,
the preload, the agent gateway, database schema, native loader and Tauri capability files
unchanged. Do not create a production root `src-tauri`, publish artifacts or change release gates.

## Affected Files

### Read before implementing

- [Migration roadmap](tauri-migration-plan.md), lines 23–65 and 249–262, and the
  [Settings audit](../reports/tauri-settings-parity-audit.md), lines 13–20 and 36–65.
  Use [Tauri 15](../reports/tauri-15-disposable-settings-parity-implementation-report.md)
  for commit and invalidation behavior, [16](../reports/tauri-16-disposable-settings-behavior-implementation-report.md)
  for project isolation, [17](../reports/tauri-17-disposable-agent-sign-in-implementation-report.md)
  for separate auth scope, [18](../reports/tauri-18-disposable-project-actions-implementation-report.md)
  for consuming a committed preference, and the [approved Tauri 19 evidence](../reports/tauri-19-offline-knowledge-search-implementation-report.md)
  for parity, packaging and cleanup. Preserve earlier review statuses.
- Read the root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md`,
  `src/main/knowledge/AGENTS.md`, `src/renderer/app/AGENTS.md:38–42` and
  `spikes/tauri-dev-shell/AGENTS.md:86–106,193–208`.
- `src/shared/ipc.ts:442–465,603–619,916–924,1110`, `src/shared/knowledge.ts:7–59`,
  `src/shared/settings.ts:104–122`, `src/main/ipc/register.ts:4455–4516,4615`,
  `src/preload/index.ts:75–88` and `src/renderer/ipc/index.ts:52–71` define existing contracts.
  `src/main/knowledge/index.ts:465–495,641–665` defines config and disabled search semantics.
- `src/main/settings/schema.ts:212–231` defaults Knowledge off. Read
  `src/main/settings/provenance.ts:101–139`, `src/main/db/repos/projectSettings.ts:1–39`
  and `scripts/tauri-dev-shell.mjs:739–783,1033–1095,2062–2095`. The initial fixture has
  projects and workspaces. Let the existing runtime database open apply its migrations.
- In `spikes/tauri-dev-shell/src-tauri/src/`, read `supervisor.rs:450–489,1534–1543,1629–1632,1769–1786,2152`
  for the grant, offline process, authenticated bootstrap and event ownership. Read
  `lib.rs:644–680,705–723` for smoke phases. Preserve the Tauri 19 comparison inputs and
  loader in `knowledge-search-rs/` and `src/main/tauri/devShellKnowledge.ts:31–78`.

### Modify

- `src/main/tauri/devShellSettings.ts`, `devShellSidecar.ts`, `devShellKnowledge.ts` and
  adjacent tests for scoped storage, the active project check and effective behavior.
- `spikes/tauri-dev-shell/src-tauri/src/{settings_boundary,knowledge,broker}.rs` and their
  tests for exact validation, disabled outcomes and packaged evidence.
- `spikes/tauri-dev-shell/src/transport.ts` and its tests, the existing renderer
  `src/renderer/features/settings/SettingsPanel.tsx` and `src/renderer/features/tasks/TasksPanel.tsx`
  and their adjacent tests for layer selection, event readiness and stale responses.
- `spikes/tauri-dev-shell/src-tauri/src/knowledge_smoke.js` and
  `scripts/tauri-dev-shell-knowledge-smoke.mjs` for the existing packaged proof. Update the
  spike README and AGENTS agreement, renderer app AGENTS agreement, route matrix and audit.

### Create

- `reports/tauri-20-offline-knowledge-settings-parity-implementation-report.md` for evidence,
  deviations, independent results and named human review. Reuse the existing npm commands.

## Ordered Tasks

### Task 1 — Scope the project Settings keys and preserve the fresh fixture

- In `devShellSidecar.ts:412–467,824–857`, pass the authenticated Knowledge grant to the
  Settings service. Use the owned runtime DB after open, pin checks and active-row verification.
  Before generation one becomes ready, seed only `knowledge.enabled=true` through
  `ProjectSettingsRepo` in a transaction if the fixture has no shared row. Never overwrite an
  existing row, reseed on restart, emit a user edit on startup, or write during a read.
  Missing or corrupt state must never be repaired by silently enabling Knowledge.
- In `devShellSettings.ts:63–92,191–273,295–312,439–491,685–710,792–873`, apply the same
  grant, layer and project restrictions to request keys, stored leaves and updates. Keep
  `settings:setProject` shared and `settings:setProjectLayer` explicit. Preserve the ordinary
  shared limit and inert preferences. Reject user-layer attempts, missing values, null,
  coercion, unknown fields, unsupported providers and out-of-range limits. Never flatten defaults.
- In `settings_boundary.rs:86–104,162–205,249–299,399–453` and `broker.rs:326–390,600–608`,
  carry actual authorization and project scope through both request and response checks.
  Permit the corresponding effective values and per-key provenance only in eligible project
  snapshots. Preserve strict global and nonfixture validators. Test that forged granted
  snapshots and keys are denied elsewhere. Keep the current registration guard and lock order.
- Mirror `devShellSettings.test.ts:137–185,334–350,411–470`. Test shared/local conflicts,
  masked shared writes, unrelated siblings, archived projects, failed transactions, invalid
  stored layers, interrupted slot writes, reopen, restart with false saved and fresh launch.
  Require exactly one empty invalidation per changed commit and none on rejection or no-op.
- **Validate** with `node scripts/vitest-electron.mjs run src/main/tauri/devShellSettings.test.ts src/main/tauri/devShellSidecar.test.ts scripts/tauri-dev-shell.test.ts` and
  `cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml settings`.

### Task 2 — Enforce committed preferences before any native search

- Replace the limit-only callback in `devShellSidecar.ts:844–857,1093–1103` and
  `devShellKnowledge.ts:179–265` with a scoped read of the four effective leaves on every
  Knowledge request. Preserve owner, project, payload and exact manifest checks. Reject
  Settings issues. Keep the active-row check, snapshot and synchronous decision to read or
  run the kernel ordered with writes through the Settings queue at `devShellSettings.ts:579–594,658–670`.
  Avoid recursively awaiting a queued Settings call inside that queue. A request after a
  committed disable cannot use an earlier snapshot. Do not cache booleans in Rust or React as authority.
- Apply the state table above before batch preparation or native loading. Keep explicit
  limits and the 512 UTF-16 unit query bound. Preserve the exact Tauri 19 success receipt,
  Rust-only scoring, verified loader and typed failure if Basic search cannot load the addon.
- In `knowledge.rs:58–75,82–151` and `broker.rs:230–266`, validate the narrow dynamic config,
  keeping all other fields fixed. Use an exact private disabled-search response with a fixed
  discriminator and zero rows. Project it to `[]` without incrementing either native success
  counter. Reject mixed, malformed or extra fields. Strip all private evidence before returning
  DTOs. Keep native no-match and missing-addon outcomes distinct.
- Extend `devShellKnowledge.test.ts:41–95,270–335` and `devShellSidecar.test.ts:618–738`.
  Use a spy that fails on any disabled invocation, including oversized or explicit-limit probes.
  Test all eight boolean/provider combinations, invalid config, no grant, foreign owners,
  stale projects, disable/read races, re-enable and unchanged Basic order and snippets.
- **Validate** with `node scripts/vitest-electron.mjs run src/main/tauri/devShellKnowledge.test.ts src/main/tauri/devShellSidecar.test.ts src/main/knowledge/basicSearch.test.ts src/main/knowledge/index.test.ts`,
  `cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml knowledge` and
  `npm run tauri:dev:knowledge:parity`.

### Task 3 — Connect the existing modal and open Knowledge panel

- In `SettingsPanel.tsx:252–265,367–461,1459–1477,1703–1794`, show the four working
  controls only for the admitted seed project. Mirror the Delegation layer selector and
  provenance badges. Explicitly route local edits through `settings:setProjectLayer`.
  Keep the shared limit path compatible with the existing test. Explain when a local value
  masks a shared edit. Preserve the ability to turn Knowledge back on. Do not probe QMD.
- Keep the last committed state on save failure. After a lost reply, refetch without
  replaying the write. Roll back configuration by restoring prior valid values in the
  layer edited. Do not invent a null or omitted-value reset. A new launch discards all edits.
- In `transport.ts:318–357,395–439`, await event registration for admitted Knowledge
  reads. In `TasksPanel.tsx:246–269,586–645,711–750,829–871,967–998`, subscribe to
  `settings:changed` before the first config read, even while disabled. The event carries
  no project ID. Invalidate pending reads, page requests, debounce timers and searches
  immediately, then refetch for the current project. Prevent stale success and failure
  responses from replacing newer state. Clean up on close, project or workspace change,
  archive and unmount. Avoid polling, mutation subscriptions and automatic write retries.
- On disable, remove revoked content immediately. On a limit change, refresh the current
  valid query using the new limit. Keep browsing usable when only search is off. Preserve
  the currently open page on unrelated changes if still authorized. Show distinct states
  for disabled, loading, no matches and failure. Keep Electron and the ungranted UI unchanged.
- Extend `SettingsPanel.test.tsx:886–956`, `TasksPanel.test.tsx:1349–1545` and
  `transport.test.ts:177–251,753–837` with deferred replies, rapid toggles, lost replies,
  masked writes, registration failure, stale pages, cleanup and the enabled-after-disabled case.
- **Validate** with `node scripts/vitest-electron.mjs run src/renderer/features/settings/SettingsPanel.test.tsx src/renderer/features/tasks/TasksPanel.test.tsx spikes/tauri-dev-shell/src/transport.test.ts` and `npm run tauri:dev:typecheck`.

### Task 4 — Prove the configuration transitions in the packaged arm64 app

- Extend the real DOM flow at `knowledge_smoke.js:40–101`, `broker.rs:1031–1110`
  and the exact marker checks in `scripts/tauri-dev-shell-knowledge-smoke.mjs:5–47`.
  Retain every Tauri 19 assertion, including offline enforcement, real native results,
  snippets, page opening, no matches, rapid edits, missing addon and one supervised restart.
- Keep the browser mounted while using the modal. Prove a shared limit, a conflicting
  local limit and its provenance, search off, provider None, browsing without search,
  wiki off with a page open, then restoration. Observe changes without manually reopening
  the panel. Test same-window reload separately from crash recovery. Carry a disabled
  preference and a local override through the restart and verify both before re-enabling
  Basic and checking a fresh native search. A new disposable launch starts from the seed.
- Exercise disabled calls directly through the existing broker in the proof, including
  the missing-addon copy while search is disabled. Assert no native success or addon error
  during those calls, then require the typed missing-addon error when enabled. Pair this
  with the Node spy, since a hidden input or an unchanged success count alone cannot prove
  the addon was never called. Keep evidence content-free and check exact marker keys.
- Verify unchanged corpus, source profile, repository and worktrees, no replay, owned
  process and group exit, fixture removal and zero residue. Run native commands sequentially
  because they publish to the same stage. Use only the existing offline synthetic workflows.
- **Validate** with `npm run tauri:dev:knowledge:smoke`, `npm run tauri:dev:settings:smoke`,
  `npm run tauri:dev:settings:behavior:smoke` and `npm run tauri:dev:smoke`.

### Task 5 — Record evidence, rollback and review

- Update `reports/tauri-settings-parity-audit.md:13–20,43,59–66` to distinguish the default
  session, Tauri 19 reads and Tauri 20 preferences. Update `docs/tauri-route-parity.md:228–240`,
  `spikes/tauri-dev-shell/README.md:190–229` and both relevant AGENTS agreements.
  Document that omitting the grant and restaging restores ordinary behavior. No schema
  change or production data rollback is needed.
- Record actual gate results, the unchanged Tauri 19 reference and lock digests, counts,
  negative control, fresh native observations, cleanup, limitations and reviewer decisions.
  No page text, query text, profiles, paths, process identities or raw frames in evidence.
  Require independent verification and a named Tauri 20 human review of Settings, IPC,
  storage, revocation and native invocation before closure. Tauri 19 approval stays scoped.
- **Validate** with `git diff --check`, the full gate below and a check that no production
  root, frozen contract, capability, schema, Electron handler or kernel change was introduced.

## Execution Strategy

- **Task shape** One cross-cutting, heightened-scrutiny Settings and IPC change.
- **Pattern and agents** Evaluator-optimizer with independent review. A coder owns production
  changes, a test-author owns deterministic tests, a code-review agent examines the trust
  boundary and a separate verifier independently reruns parity, native checks and cleanup.
- **Orchestration** Agree on the state table first. Within each task, the coder and test
  author can work concurrently on disjoint files. Keep inline Rust tests sequential with
  their owning module. Complete storage before enforcement, then integrate the renderer
  and packaged driver. The lead owns smoke integration and evidence. Review and verification
  follow integration. Select team or subagents at implementation time. Serialize native builds.
- **Rationale** One effective settings snapshot must govern several layers. Independent
  disabled-state tests catch UI-only enforcement and false native success claims.

## Execution Bounds

- Budget 30 minutes or 40 tool calls per implementation pass, whichever comes first.
- Stop after 10 minutes without a verified finding or after two failed attempts at the
  same required dependency. Record the last verified checkpoint and the smallest bounded
  continuation. Leave unobserved native checks pending. Never use a live profile as a fallback.

## Validation Gate

Run from the repository root. Follow the spike README for cached build prerequisites.

```sh
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
cargo fmt --check --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
npm run tauri:dev:knowledge:parity
npm run tauri:dev:knowledge:smoke
npm run tauri:dev:settings:smoke
npm run tauri:dev:settings:behavior:smoke
npm run tauri:dev:smoke
bash ci/harness-gates.sh
git diff --check
```

## Acceptance Criteria

- [x] All four project controls work in both layers, show correct provenance and take effect
      without reopening the panel. Rollback, reload, crash recovery and fresh launch are proven.
- [x] Direct requests enforce the state table. Disabled paths never invoke the addon.
      Revoked content and stale replies cannot reappear. Unrelated modes retain their prior scope.
- [x] Rust Anything matches all 19 recorded, 150 generated and 32 valid held-out cases with
      no accepted exceptions. The negative control detects drift. The packaged arm64 proof
      independently verifies offline behavior, native execution, failure handling and cleanup.
- [x] Blocking gates pass. The audit, route map, run instructions and evidence are current.
      Automated review, independent verification and named human review are recorded.
- [x] Electron behavior, frozen contracts, Node supervision, Rust kernel, capability files,
      schema and production boundaries are preserved. Production Tauri remains **NO-GO**.

[Implementation evidence](../reports/tauri-20-offline-knowledge-settings-parity-implementation-report.md)
records the passing gates, automated review and independent verification. Sebastian Romero
approved the Tauri 20 security boundary on December 16, 2026, for disposable profiles only.
Tauri 20 is complete. **Production Tauri remains NO-GO.**
