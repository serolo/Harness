# Plan: Tauri 09 — Durable Profile Migration Rehearsal and Imported Read Shell

## Ticket / Feature

Create a bounded, reversible migration rehearsal that copies the current macOS Electron profile
into a separate durable Tauri development profile and lets the disposable Tauri full-renderer shell
display the copied projects and workspaces after restarts. The Electron profile remains untouched
and authoritative. The imported Tauri mode is read-only and grants no Git, filesystem, terminal,
GitHub, credential, script, lifecycle, or external-application authority.

This phase proves that real, dynamic Harness data can cross the reviewed Rust/Node/WebView boundary
without treating stored paths or legacy credentials as authority. It does not create or promote a
production Tauri application.

## Scope and Decisions

Tauri 09 extends the existing disposable development shell with a second exact runtime mode:
`imported-read-only`. The existing Tauri 08 `synthetic` mode, lifecycle behavior, and smoke remain
unchanged.

Production Tauri remains **NO-GO**. Do not create root `src-tauri/**`, change Electron startup or
storage ownership, select a production secret store, or make the imported profile writable.

### Entry criteria and reviewed baseline

Implementation begins only after a new Tauri 01–08 baseline manifest proves all of the following:

1. Full baseline commit `b45385ecaf6788eff7802321a9846b2b515a975e` exists and is an ancestor of
   the implementation HEAD.
2. The commit contains the completed Tauri 01–08 sources, reports, and evidence, including the
   Tauri 07 authenticated smoke/security closure and Tauri 08 lifecycle closure.
3. Sebastian Romero's 2026-11-21 Tauri 08 heightened-scrutiny approval is recorded.
4. The working tree does not retrospectively alter reviewed evidence, `src/shared/**`,
   `src/preload/**`, Tauri capability files, or create production root `src-tauri/**`.
5. The Tauri 08 synthetic lifecycle native smoke and ordinary harness gates pass before the new
   migration surface is enabled.

The Tauri 09 inventory gate must pin this full commit and allow only the files listed in this plan.
It must not replace or rewrite the historical Tauri 01–07 manifest.

### Fixed source and destination authority

- macOS is the only live-profile platform in this phase. Other platforms fail with a typed,
  content-free `unsupported-platform` result. Unit tests inject temporary roots through internal
  ports; public CLI flags never accept an arbitrary source or destination path.
- The source is the installed Electron Harness profile derived from the platform's fixed
  Application Support location and Electron app identity. The launcher must ignore/scrub ambient
  profile-root overrides for live migration. It never discovers a profile from the renderer,
  SQLite content, `root-directory.json`, or a caller-supplied path.
- The destination is a fixed, distinct, owner-private macOS Application Support root for the
  **Harness Tauri Migration Rehearsal** profile. Its identifier and directory may not equal
  Electron's `com.serolo.harness` identity or the disposable Tauri session root.
- The durable destination is outside every `harness-tauri-dev-shell-*` temporary root. Normal
  launcher cleanup may remove only the ephemeral process/control session and can never recurse
  into the durable profile.
- `npm run tauri:dev` continues to start the synthetic Tauri 08 mode. The copied profile is selected
  only with the exact enum `npm run tauri:dev -- --profile imported-read-only`; no path argument is
  accepted.
- The launcher resolves and validates the fixed profile root, Rust independently canonicalizes it,
  and the Node sidecar receives it only in an authenticated discriminated bootstrap variant. The
  WebView can neither select nor change the mode or any profile path.

### Exact artifact policy

Never recursively copy Electron `userData`. Apply the following closed allowlist:

| Electron artifact | Tauri 09 treatment |
| --- | --- |
| `app.db` plus active WAL state | Copy with SQLite's online backup API into a private candidate; migrate the candidate only through existing migrations when its schema is older; open the published DB read-only at runtime. |
| `settings.toml` | Validate size/type and preserve byte-for-byte as private **inactive** imported data. Never parse it through runtime settings, run commands, import MCP environment, or emit contents/digests. |
| `root-directory.json` | Validate the exact schema and absolute bounded path string without touching/creating the path; preserve as private **inactive** imported data. It grants no filesystem authority. |
| Integration rows and `token_ref` values in `app.db` | Preserve as database history but overlay a private `reauthentication_required` state. Never use a legacy reference to locate or read a secret. |
| `secrets/**` | Do not copy, read, decrypt, convert, hash, inventory by filename, or expose. The unchanged Electron source remains the rollback copy. |
| `privacy.json` | Do not copy. Imported Tauri telemetry defaults off and no telemetry client is started. |
| `onboarding.json` | Do not copy. A later phase must recompute readiness after credential/provider support exists. |
| `pricing-catalog.json` | Do not copy; it is derived cache data. |
| `logs/**`, `tools/**`, `meta-runs/**` | Do not copy or traverse. |
| Chromium/WebView cookies, local storage, cache, updater state | Do not copy or traverse. |
| managed repositories, worktrees, knowledge roots, external CLI homes/auth | Do not copy, stat, canonicalize, invoke Git against, or mutate. Stored database paths remain inert data. |

The published profile contains only the migrated `app.db`, a versioned private migration manifest,
content-free reauthentication state, and an inactive preservation area for the two approved
configuration files. There is no active Tauri credential store in this phase.

### Migration transaction and rollback

- Dry-run is the default. `npm run tauri:profile:migrate` and an explicit `--dry-run` perform the
  same bounded validation and report only categorical/count evidence without creating a candidate,
  lock, destination, or source file.
- `--apply` is required to write. It acquires a private migration lease and refuses while the Tauri
  read shell owns the destination. Conversely, imported mode refuses to start while a migration is
  publishing. Neither side silently steals an unverified stale lease.
- The source is opened read-only. Record source file identity and logical state before backup, use
  `better-sqlite3.backup()` so committed WAL rows are included, then verify source identity/logical
  state again. A bounded source change causes a content-free retry or failure, never a partial
  success.
- Reject a source schema newer than `LATEST_SCHEMA_VERSION`. For an older supported schema, keep a
  raw private copy only inside the staging directory, run the existing migration chain against a
  separate candidate database, and prove source-version-to-current semantic preservation. Never
  call writable `openDbAtPath()` on the source. No new production schema migration is added.
- Validate the candidate with `quick_check`, `foreign_key_check`, current `user_version`, bounded
  row/field/encoded-response limits, exact artifact inventory, and privacy rules before publication.
  Oversized or malformed profiles fail closed because frozen read contracts have no pagination.
- The candidate is an owner-only, non-symlink sibling directory. Files are `0600`, directories are
  `0700`, no hard links are allowed, and every source read uses no-follow/type/identity checks.
  Synchronize candidate files, directory, and manifest before a no-replace atomic publish.
- An identical completed import is an idempotent no-op. An unknown, incomplete, tampered, or
  mismatched destination is never overwritten. Updating an owned completed import uses a journaled
  `candidate → active`, `active → previous` protocol with at most one verified previous generation.
- `--rollback` is explicit and works only when the imported shell is stopped. It may restore the
  manifest-verified previous Tauri generation or remove a first-import destination by moving it to
  a recoverable quarantine. It never deletes or changes Electron data, secret blobs, repositories,
  worktrees, or external authentication.
- Fault recovery reconciles only manifest-owned candidate/active/previous directories. If it cannot
  prove a unique valid active generation, it stops for reviewed recovery rather than guessing.

### Imported read-shell boundary

- Use an exact discriminated bootstrap union. The `synthetic` branch retains all current fixed
  repository/worktree/journal authority. The `imported-read-only` branch carries only the canonical
  durable profile/database identity plus ephemeral session/control roots. Mixed or extra fields are
  rejected.
- In imported mode, Node uses `openCurrentSchemaReadOnly()` and constructs only the existing
  runtime-neutral four-route read model: `app:ping`, `project:list`, `workspace:list`, and
  `workspace:get`.
- Node does not construct `DevShellWorkspaceSession`, `DevShellPtySession`, GitHub support, a
  workspace path registry, lifecycle journal, settings runtime, telemetry runtime, integration
  runtime, or external-app adapters.
- Rust rejects every route outside the four reads and rejects all streams/events before forwarding.
  Node independently enforces the same mode matrix. The renderer transport may learn the
  non-authoritative mode through a private query carried by the existing `dev_shell_invoke`
  command, solely to avoid registering unsupported event/stream surfaces; Rust/Node remain the
  security boundary.
- Keep exactly the existing three custom Tauri commands and exact capability file. Do not grant
  shell, filesystem, SQL, dialog, opener, HTTP, updater, event, or secret-store plugins.
- Imported database IDs are bounded read selectors only. Accept dynamic project/workspace IDs from
  the copied DB, but never turn them or stored paths into Git/filesystem authority.
- Before a DTO reaches the WebView, replace every `repoPath`/`worktreePath` with a stable opaque
  imported-profile sentinel. Never expose an absolute path. Names, titles, branches, and statuses
  are user-visible read data but may not appear in evidence, logs, markers, or error details.
- Imported mode holds a private read-owner lease for the durable generation so publication and
  rollback cannot replace an open database. It performs no other profile write. Graceful close
  releases the database and lease before shutdown acknowledgement; crash recovery requires Rust to
  verify and reap the prior owned process generation before removing its exact marker.
- One permitted Node sidecar restart reopens the same durable generation read-only. A second full
  Tauri app launch must show the same copied data without rerunning migration.

### Explicitly unsupported

Tauri 09 does not support project add/remove/clone, repository or worktree validation, Git
inspection/fetch/mutation, workspace create/update/archive/restore, PTY/terminal routes, setup or
archive scripts, imported environment/MCP configuration, GitHub/Jira/integration routes,
credential conversion or login, telemetry, onboarding completion, directory pickers, external
apps/browser opening, arbitrary profile selection, shared Electron/Tauri database ownership,
production updater/release work, Electron replacement, Windows/Linux live migration, or production
root `src-tauri/**`.

## Affected Files

### Read before implementing

- `AGENTS.md:1-45` and `.claude/rules/{security,architecture,conventions}.md` — frozen shared
  contracts, renderer hardening, DB/filesystem/process/secrets scrutiny, migrations, and Definition
  of Done.
- `plans/tauri-migration-plan.md` and `docs/adr/tauri-migration.md` — profile isolation,
  identity/settings preservation, one-time credential reauthentication, rollback, promotion gates,
  and production **NO-GO** constraints.
- `reports/tauri-08-workspace-lifecycle-event-parity.md` and its implementation report — reviewed
  Tauri 08 baseline, synthetic ownership, native evidence, and remaining production gaps.
- `docs/tauri-profile-ownership.md` and `docs/tauri-credential-transition.md` — single-owner and
  opaque-legacy-credential contracts. Their promotion implementations remain prototypes, not code
  to wire into production.
- `src/main/paths.ts:62-247` — Electron profile/config/cache/secrets/tools/managed-root layout. Do
  not call side-effecting root-resolution helpers while inspecting imported data.
- `src/main/db/profileSnapshot.ts:22-38,67-230,233-361` and its tests — private-root, no-follow,
  WAL-backup, source-integrity, cleanup, and ownership analogues. Its synthetic closed inventory is
  not the Tauri 09 contract and should not be broadened.
- `src/main/db/openAtPath.ts:18-137`, `src/main/db/index.ts:24-38`, and
  `src/main/db/migrations/index.ts` — current-schema read-only opening versus writable migration.
  Writable opening is candidate-only.
- `scripts/migrate.ts:1-80` — Electron-as-Node native-module runtime and explicit migration CLI
  analogue; do not reuse its arbitrary DB path option for the public Tauri migration command.
- `src/main/db/schema.ts:32-83,174-186` and DB repository tests — project/workspace/integration
  columns, token references, and semantic validation targets.
- `src/main/settings/schema.ts`, `src/main/settings/index.ts`, and
  `src/main/settings/projectStore.ts` — imported settings may contain commands, environment, MCP
  configuration, prompts, and project-file side effects; they remain inactive.
- `src/main/integrations/AGENTS.md`, `src/main/integrations/secrets.ts`, and
  `src/main/integrations/index.ts` — Electron `safeStorage` confinement and plaintext boundary. Do
  not import these modules into the sidecar or migration scanner.
- `src/main/telemetry/privacy.ts` and `src/main/onboarding.ts` — fail-closed privacy and readiness
  semantics; both are reset/disabled rather than copied.
- `src/main/ipc/readModelRoutes.ts` and its tests — existing exact four-route, dynamic-ID,
  injectable-projection seam.
- `src/main/tauri/devShellSidecar.ts` and its tests — current fixed synthetic bootstrap, writable
  copied DB, full route/session composition, restart, and shutdown behavior to split by mode.
- `src/main/tauri/devShellWorkspace.ts` and `src/main/tauri/devShellPty.ts` — synthetic-only
  mutation and PTY authority. Do not generalize them to imported IDs or paths.
- `scripts/tauri-dev-shell.mjs` and its tests — fixed synthetic fixture, temporary-session layout,
  launcher environment, process ownership, and unconditional temporary cleanup.
- `scripts/tauri-dev-shell-stage.mjs` and its tests — staged runtime closure and production/Electron
  import audit.
- `spikes/tauri-dev-shell/src/transport.ts` and its tests — current static route/stream allowlists
  and eager event registration.
- `spikes/tauri-dev-shell/src-tauri/src/{broker,supervisor,lib,protocol}.rs` and tests — exact route
  validation, fixed synthetic bootstrap/response checks, one-restart supervision, native smoke, and
  deterministic process cleanup.
- `spikes/tauri-dev-shell/src-tauri/{tauri.conf.json,capabilities/main.json}` — distinct dev-shell
  identity and exact three-command capability boundary; capability file is read-only in this phase.
- `scripts/tauri-baseline-inventory.mjs` and its tests, plus `ci/tauri-01-07-baseline.json` —
  baseline pin/allowlist pattern. Preserve historical evidence and create a separate 01–08 record.
- `scripts/tauri-dev-shell-workspace-smoke.mjs`, `ci/tauri-workspace-lifecycle-gates.sh`, and their
  tests — Tauri 08 regression, native process/residue, privacy, and evidence patterns.

### Modify

- `spikes/tauri-dev-shell/AGENTS.md` and `README.md` — document the two exact modes, durable profile
  isolation, artifact matrix, four-route imported manifest, path/credential rules, rollback, run
  commands, evidence privacy, and non-promotion boundary.
- `scripts/tauri-baseline-inventory.mjs` and its tests — add a distinct reviewed Tauri 01–08
  baseline option and the closed Tauri 09 allowed-path inventory without weakening Tauri 08 gates.
- `scripts/tauri-dev-shell.mjs` and its tests — parse only the exact profile-mode enum, keep
  synthetic default behavior unchanged, separate ephemeral process roots from the fixed durable
  profile, scrub ambient overrides, emit the discriminated bootstrap, and prove cleanup cannot
  reach durable data.
- `scripts/tauri-dev-shell-stage.mjs` and its tests — stage the dedicated migration/imported-read
  modules while retaining the Electron-import, native-runtime, dynamic-import, and production-path
  audits.
- `src/main/tauri/devShellSidecar.ts` and its tests — decode the exact bootstrap union; compose
  read-only imported routes without Git/PTY/GitHub/settings/integration authority; overlay
  reauthentication state; enforce the route matrix; redact paths; and close DB/lease
  deterministically. Preserve the synthetic branch unchanged.
- `spikes/tauri-dev-shell/src/transport.ts` and its tests — resolve the private runtime mode through
  the existing invoke capability, select the appropriate closed frontend manifest, and skip
  imported-mode event/stream registration. Backend enforcement remains authoritative.
- `spikes/tauri-dev-shell/src-tauri/src/broker.rs` and tests — add the private exact runtime-mode
  query, mode-specific route validation, and negative proofs for all imported-mode mutations and
  streams without adding a Tauri command.
- `spikes/tauri-dev-shell/src-tauri/src/supervisor.rs` and tests — validate distinct ephemeral and
  durable roots, construct the discriminated bootstrap, hold/recover the read-owner lease, validate
  dynamic read responses and opaque path sentinels, reuse the generation across restart, and never
  include the durable profile in recursive cleanup.
- `spikes/tauri-dev-shell/src-tauri/src/lib.rs` and tests — add a private imported-profile read
  smoke driver that observes only bounded counts/booleans and denied-route categories; keep the
  existing synthetic lifecycle driver unchanged.
- `scripts/tauri-dev-shell-smoke.mjs` and its tests — recognize the mode-safe native marker without
  including user content and retain process/temp/port residue validation.
- `package.json` and `vitest.config.ts` — add explicit migration dry-run/apply/rollback, imported
  profile native smoke, gate, and script-test entries. Add no production dependency unless the
  implementation proves an existing primitive cannot meet the reviewed atomicity contract.
- `docs/tauri-route-parity.md` — append the imported-read-only four-route matrix, dynamic-ID/path
  redaction behavior, and remaining parity gaps; do not mark mutation, terminal, GitHub, settings,
  or credentials complete for imported profiles.

### Create

- `ci/tauri-01-08-baseline.json` — full reviewed baseline commit, reviewer/date, required closure
  artifacts, ancestry/file inventory, and content-free digests.
- `docs/tauri-profile-migration-rehearsal.md` — versioned source/destination authority, artifact
  classification, state machine, crash barriers, ownership, schema compatibility, privacy,
  rollback, operator commands, and production exclusions.
- `src/main/tauri/profileMigration.ts` — runtime-neutral coordinator with injected filesystem,
  SQLite, clock/randomness, ownership, and fault ports; fixed-root policy stays outside renderer
  control. Reuse narrow helpers where safe but do not broaden `profileSnapshot.ts`.
- `src/main/tauri/profileMigration.test.ts` — WAL/schema/artifact/config/credential/privacy,
  identity/permission/symlink/hard-link/path-swap, atomic publish, idempotence, fault recovery,
  rollback, capacity, and source-immutability tests.
- `src/main/tauri/importedProfileRead.ts` — imported-mode current-schema read-only opener,
  four-route composition, inert reauthentication overlay, DTO path projection, mode matrix, and
  deterministic close. It must not import Electron, safeStorage, Git, PTY, or workspace lifecycle
  modules.
- `src/main/tauri/importedProfileRead.test.ts` — dynamic-ID, response-bound, path-redaction,
  credential/integration denial, no-write, restart, route/stream denial, and shutdown tests.
- `scripts/tauri-profile-migrate.mjs` and `.test.ts` — macOS fixed-root CLI, dry-run default,
  explicit apply/rollback, Electron-as-Node native-module launch, content-free output, signal
  cleanup, and no arbitrary path flags.
- `scripts/tauri-dev-shell-profile-smoke.mjs` and `.test.ts` — deterministic Electron-shaped
  fixture import plus two-launch real-renderer smoke, negative route probes, DB/source invariants,
  rollback/crash cases, privacy scanner, and residue checks. The automated fixture uses injected
  temporary fixed roots and never discovers a real profile.
- `ci/tauri-profile-migration-gates.sh` — entry baseline, static boundary, deterministic tests,
  Rust/TypeScript checks, Tauri 08 regressions, native imported-profile smoke, privacy scan,
  source/destination invariants, and explicit production **NO-GO** checks.
- `reports/tauri-09-profile-migration-read-shell.md` — content-free artifact/route/schema/crash/
  restart/rollback/native/residue evidence, real-profile rehearsal status, named reviews, and
  production **NO-GO**.
- `reports/tauri-09-profile-migration-read-shell-implementation-report.md` — implementation
  results, deviations, validation, review/verifier conclusions, residual risks, and next phase.

Do not modify `src/shared/**`, `src/preload/**`, renderer feature code, Electron IPC/startup/profile
paths, production integrations/secrets/settings/telemetry/workspace/Git behavior, Tauri capability
files, production release/update configuration, or prior evidence except a specifically identified
closure correction approved through a plan amendment. Do not create root `src-tauri/**`.

## Ordered Tasks

### Task 1 — Pin the reviewed Tauri 01–08 entry baseline

- **What:** Create the separate 01–08 manifest, require the full Tauri 08 commit and named approval,
  verify ancestry/required reports, run the Tauri 08 smoke/gate, and define the exact Tauri 09
  allowed-path delta. Refuse dirty or retrospective baseline generation.
- **Pattern:** `scripts/tauri-baseline-inventory.mjs` and `ci/tauri-01-07-baseline.json` — reviewed
  commit provenance plus a phase-specific allowlist.
- **Gotcha:** Do not change the 01–07 artifact, bless the current working tree, use an abbreviated
  SHA, or allow protected shared/preload/capability/root-`src-tauri` changes.
- **Validate:** `node scripts/vitest-electron.mjs run scripts/tauri-baseline-inventory.test.ts && node scripts/tauri-baseline-inventory.mjs --reviewed-01-08`

### Task 2 — Freeze the migration, privacy, and operator contracts

- **What:** Document the exact macOS roots, copied/inactive/reset/forbidden artifacts, CLI states,
  schema range, capacity limits, owner/mode requirements, state journal, publication barriers,
  crash matrix, rollback behavior, imported route matrix, content-free output schema, and all
  unsupported surfaces. Update the nearest AGENTS agreement before executable code.
- **Pattern:** `docs/tauri-profile-ownership.md`, `docs/tauri-credential-transition.md`, and the
  Tauri 08 AGENTS boundary.
- **Gotcha:** Settings can contain scripts, prompts, repository paths, and MCP environment secrets;
  `token_ref` can be sensitive; even their digests are forbidden from logs/reports. Do not imply
  that copying them activates them or that omitting ciphertext disconnects the Electron app.
- **Validate:** `rg -n "dry-run|imported-read-only|inactive|reauthentication_required|never.*source|NO-GO" docs/tauri-profile-migration-rehearsal.md spikes/tauri-dev-shell/{AGENTS.md,README.md}`

### Task 3 — Implement closed discovery and dry-run preflight

- **What:** Add the fixed macOS source/destination resolver and dedicated migration coordinator.
  Validate owner-only destination parents; source entry types/identity; exact approved artifact
  sizes; SQLite schema/health/capacity; settings/root-preference syntax; and excluded artifact
  categories without recursively traversing them. Return only versioned counts, booleans, and
  categorical reasons. Dry-run remains side-effect free.
- **Pattern:** `profileSnapshot.ts:67-230` — pinned directory identity, no-follow regular-file
  reads, bounded inventory, and source integrity, adapted to the explicit real-profile policy.
- **Gotcha:** Do not call `rootDirectory()`, inspect repo/worktree paths, scan `secrets/**`, accept an
  argv/env path override, create a destination during dry-run, or leak a path/name/ID/config value
  in a typed error.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/tauri/profileMigration.test.ts scripts/tauri-profile-migrate.test.ts`

### Task 4 — Build the WAL-safe candidate and candidate-only schema migration

- **What:** Under an explicit apply lease, create a private sibling candidate, capture committed WAL
  state with online backup, copy only validated settings/root preference into the inactive area,
  and recheck source identity/logical state. When required, run the existing migration chain only
  on a separate candidate DB. Validate quick/foreign-key checks, current schema, bounded semantic
  row parity, encoded read-response limits, omitted artifacts, modes, and zero active credentials.
- **Pattern:** `profileSnapshot.ts:273-361`, `openAtPath.ts`, and existing DB migration tests.
- **Gotcha:** `openDbAtPath()` writes pragmas/migrations immediately and must never receive the
  source path. The transient pre-migration copy must remain inside the candidate and be removed
  before publication. A newer schema or source change fails closed.
- **Validate:** Focused tests for active WAL rows, supported older schema, newer schema refusal,
  malformed/FK-broken DB, concurrent source change, settings secrets, excluded artifacts, and
  byte/logical source invariants.

### Task 5 — Publish atomically, recover faults, and roll back safely

- **What:** Write/sync the private manifest and reauthentication overlay; implement no-replace
  first publication and journaled candidate/active/previous rotation for verified updates. Add
  idempotent identical import, explicit rollback/quarantine, and deterministic recovery at every
  barrier. Clean only identity-verified owned candidates after DB handles close.
- **Pattern:** `scripts/tauri-dev-shell-stage.mjs` candidate/backup compensation and
  `scripts/benchmark-provenance.ts` synchronized publication.
- **Gotcha:** POSIX rename can overwrite an unknown destination. Never delete the only valid
  generation, auto-steal an ambiguous lease, follow symlinks, or treat PID absence alone as
  recovery authority.
- **Validate:** Deterministic fault injection before/after backup, config copy, candidate migration,
  DB validation, manifest/file/directory sync, active-to-previous move, candidate publish, and
  cleanup; restart after every point and prove one valid generation or a fail-closed state.

### Task 6 — Add the imported read-only Node composition

- **What:** Implement the imported bootstrap branch and `importedProfileRead` session. Open the
  published current-schema DB read-only, build only the existing four routes with dynamic IDs,
  project all paths to opaque sentinels, overlay integration reauthentication, enforce response
  bounds, and release DB/lease deterministically. Keep the synthetic branch byte-for-behavior
  compatible.
- **Pattern:** `src/main/ipc/readModelRoutes.ts` injected repositories/projectors and
  `openCurrentSchemaReadOnly()`.
- **Gotcha:** Do not instantiate or import workspace lifecycle, PTY, Git, GitHub, settings,
  integrations/secrets, telemetry, onboarding, or external-app authority. Read-only SQLite is not
  sufficient by itself; Node must deny every other route and all streams.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/tauri/importedProfileRead.test.ts src/main/tauri/devShellSidecar.test.ts`

### Task 7 — Separate ephemeral supervision from durable read ownership

- **What:** Extend the launcher and Rust supervisor with the exact two-mode bootstrap. In imported
  mode, create only ephemeral control/process state, independently validate the fixed durable root,
  acquire/recover its read-owner marker, supervise one sidecar restart against the same generation,
  validate dynamic read responses and sentinels, and exclude the profile from cleanup. Preserve
  synthetic startup and fixture layout unchanged.
- **Pattern:** Current Tauri 08 authenticated bootstrap, generation ownership, reaping, and
  deterministic shutdown.
- **Gotcha:** Loosely optional bootstrap fields allow confused-deputy combinations. Reject mixed
  fields, equal/ancestor roots, unverified stale markers, real paths in responses, and any cleanup
  target outside the ephemeral launcher prefix.
- **Validate:** Launcher and Rust tests for both exact variants, root alias/ancestor/symlink swaps,
  destination-in-temp rejection, dead/live generation ownership, one restart, second crash,
  shutdown order, and durable-profile survival.

### Task 8 — Enforce mode-specific transport and broker manifests

- **What:** Add a private exact runtime-mode query using the existing invoke command; select the
  four-route frontend manifest before event registration; and enforce the imported matrix again in
  Rust and Node. Validate arbitrary bounded read selectors and request/response correlation without
  weakening fixed synthetic lifecycle validation.
- **Pattern:** `transport.ts` closed tables and `broker.rs` route-specific validators.
- **Gotcha:** The WebView is not authoritative even if it tampers with the reported mode. Rust must
  reject the other commands and every stream before Node, and Node must reject them if Rust is
  bypassed. Do not add a fourth Tauri command or a generic route.
- **Validate:** Transport, broker, supervisor, and sidecar table-driven tests proving four allowed
  reads and deterministic denial of every remaining command/stream/event in imported mode, plus all
  existing synthetic route tests.

### Task 9 — Prove migration and persistence with a native real-renderer fixture

- **What:** Create an Electron-shaped private fixture with active WAL data, non-fixed project IDs,
  multiple projects/workspaces, inert secret-looking settings, token references, and external-looking
  stored paths. Dry-run, apply, launch the real renderer in imported mode, exercise the four reads,
  probe denials, stop, relaunch without migration, and roll back. Record only counts/booleans/
  categories and approved runtime versions.
- **Pattern:** Tauri 08 native smoke's fixed control token, process-tree accounting, privacy scanner,
  and zero-residue checks.
- **Gotcha:** The automated smoke must use injected temporary fixed roots and never discover the
  user's profile. Durable fixture data is expected during the two launches but must be removed after
  the smoke; no marker may contain IDs, names, paths, branches, config, token refs, or DB contents.
- **Validate:** `npm run tauri:dev:profile:smoke` followed by source/candidate logical invariants,
  no destination writes while open, two-launch persistence, denied-route attribution, zero owned
  processes/control roots/leases/candidates, and unchanged Tauri 08 synthetic smoke.

### Task 10 — Add the dedicated gate and run all regressions

- **What:** Compose the entry baseline, focused Electron-as-Node tests, typecheck/build, Rust format/
  lint/tests, stage audit, imported native smoke, Tauri 08 synthetic GitHub/lifecycle/PTY regression,
  privacy scan, root-absence check, and ordinary Harness gate. Make external real-profile rehearsal
  status explicit rather than fabricating it.
- **Pattern:** Existing phase gates remain independent and green; Tauri 09 adds a new gate instead
  of weakening or replacing them.
- **Gotcha:** A live user-profile apply is not a CI prerequisite. If native prerequisites are
  unavailable, report `BLOCKED/PENDING`; do not substitute mocks for native execution or omit the
  failure from evidence.
- **Validate:** `bash ci/tauri-profile-migration-gates.sh && bash ci/harness-gates.sh && git diff --check && test ! -e src-tauri`

### Task 11 — Perform the opt-in local rehearsal and close the phase

- **What:** After automated gates, independent code review, verifier, and named human security
  approval, run the real fixed-profile dry-run. Only a content-free PASS permits explicit apply.
  Launch imported mode twice, confirm the user's project/workspace counts and selections through
  the existing renderer, shut down cleanly, and rehearse either rollback or verified idempotent
  reapply. Write sanitized evidence and the implementation report.
- **Pattern:** Tauri 07's opt-in authenticated smoke and Tauri 08's named boundary review: native,
  explicit, privacy-safe evidence after deterministic automation.
- **Gotcha:** Stop on any source mutation, ambiguous lock, unexpected artifact, unsupported schema,
  response-capacity failure, credential/config leakage, real path exposure, or residue. Never make
  the rehearsal profile the Electron profile and never delete the Electron source.
- **Validate:** In order: `npm run tauri:profile:migrate -- --dry-run`; after the required approval,
  `npm run tauri:profile:migrate -- --apply`; `npm run tauri:dev -- --profile imported-read-only`
  for two clean launches; then the documented `--rollback` or idempotent reapply proof. Reports
  record only PASS/FAIL/PENDING, counts, categories, schema/runtime versions, and named reviews.

## Execution Strategy

Implement in dependency order and stop at the first failed boundary:

1. Entry baseline and written contract.
2. Pure/injected preflight and migration state machine with exhaustive unit tests.
3. Atomic apply/recovery/rollback and privacy scanning.
4. Imported Node read composition.
5. Launcher/Rust durable supervision and route enforcement.
6. Renderer transport UX restriction.
7. Deterministic native fixture smoke and all regressions.
8. Independent review/verifier, named human security review, then opt-in real-profile rehearsal.

Use the mandatory heightened-scrutiny chain during `/harness-implement`: a coder owns the
implementation; a separate test-author adds adversarial/failure tests; a code-review agent reviews
DB/filesystem/process/credential/transport boundaries; and a fresh verifier tries to refute every
acceptance claim. Resolve review findings before the live rehearsal. Parallel work is safe only for
non-overlapping test/docs/Rust ownership after the baseline and contracts are frozen.

No implementation task may mutate the actual Electron profile. The real apply writes only the
fixed isolated Tauri rehearsal destination and occurs last, after explicit review.

## Validation Gate

The dedicated gate must include at least:

```bash
node scripts/vitest-electron.mjs run \
  scripts/tauri-baseline-inventory.test.ts \
  scripts/tauri-profile-migrate.test.ts \
  scripts/tauri-dev-shell.test.ts \
  scripts/tauri-dev-shell-stage.test.ts \
  scripts/tauri-dev-shell-profile-smoke.test.ts \
  src/main/tauri/profileMigration.test.ts \
  src/main/tauri/importedProfileRead.test.ts \
  src/main/tauri/devShellSidecar.test.ts \
  spikes/tauri-dev-shell/src/transport.test.ts

npm run tauri:dev:typecheck
npm run tauri:dev:frontend:build
cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
npm run tauri:dev:workspace:smoke
npm run tauri:dev:profile:smoke
bash ci/tauri-profile-migration-gates.sh
bash ci/harness-gates.sh
git diff --check
test ! -e src-tauri
```

The gate also mechanically scans generated markers/reports/logs for fixture paths, project/workspace
IDs and names, branches, repository coordinates, settings text/digests, environment values,
commands, token references, secret/ciphertext material or digests, raw protocol frames, and user
content. It verifies the exact capability file remains unchanged and the source fixture is
byte/logically unchanged.

## Acceptance Criteria

- A reviewed Tauri 01–08 baseline pins commit
  `b45385ecaf6788eff7802321a9846b2b515a975e`, the Tauri 08 closure, and Sebastian Romero's named
  approval before Tauri 09 implementation changes are accepted.
- Migration dry-run is the default and is side-effect free. Apply, rollback, and stale-state
  recovery are explicit, content-free, bounded operations.
- The source Electron profile, DB/WAL, settings, root preference, safeStorage ciphertext, managed
  repositories/worktrees, and external authentication remain byte-for-byte/semantically unchanged
  within the measurable contract after success, failure, crash, retry, restart, and rollback.
- Only `app.db`, inactive `settings.toml`, and inactive validated `root-directory.json` are preserved.
  Secrets, privacy/onboarding/pricing state, logs, tools, meta-runs, Chromium state, repositories,
  worktrees, and external CLI state are neither copied nor traversed.
- Committed WAL rows are present in the destination. Supported older schemas migrate only on the
  candidate; newer, corrupt, oversized, or unsupported profiles fail before publication.
- Publication is private, synchronized, no-replace, crash-safe, idempotent, and recoverable. An
  unknown destination is never overwritten, and rollback affects only manifest-owned Tauri data.
- The imported Tauri shell survives a full stop/relaunch and renders dynamic projects/workspaces
  from the durable copied DB through the existing Harness renderer.
- Imported mode exposes exactly `app:ping`, `project:list`, `workspace:list`, and `workspace:get`.
  Rust and Node reject every mutation, PTY, Git, GitHub, settings, integration, event, and stream
  route; the renderer does not register unsupported feeds.
- SQLite is opened current-schema read-only at runtime. No imported path, ID, setting, or token
  reference becomes filesystem, Git, process, network, script, or credential authority.
- No absolute project/workspace/root/profile path reaches the WebView. Evidence, logs, markers, and
  reports contain no user content, configuration, token refs, secret material, or sensitive digests.
- All imported integrations are `reauthentication_required`; Electron ciphertext is never read or
  copied and no production Tauri secret-store choice is made.
- The exact three custom Tauri commands and capability file remain unchanged. `src/shared/**`,
  `src/preload/**`, Electron behavior, and Tauri 08 synthetic behavior remain unchanged.
- Deterministic fixture tests, native two-launch smoke, existing Tauri 08 smokes, Rust checks,
  harness gates, independent code review, verifier, and named human security review pass. Any real
  profile rehearsal not performed is explicitly `PENDING`, never inferred from fixtures.
- No production root `src-tauri/**` exists. Tauri remains **NO-GO** for production promotion after
  this phase; the strongest exit claim is only that a copied Electron profile can be rendered
  persistently and safely through the disposable Tauri shell without mutation authority.

## Next Phase After Successful Closure

Plan Tauri 10 as a separately reviewed settings/credentials and safe repository-read phase: choose
and prove the production Tauri credential provider, implement explicit user reauthentication and
consent/onboarding transitions, activate a reviewed subset of imported settings, and add bounded
repository status only after stored paths are revalidated as authority. Do not combine that work
with Tauri 09 or infer production promotion from this rehearsal.
