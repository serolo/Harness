# Plan: Tauri 10A — Verified Local Repository Reads

## Ticket / Feature

Let a user explicitly authorize one imported project's primary checkout for the lifetime of a
development-shell session, then check its current local branch from the existing read-only UI.

## Starting Point and Scope

- Tauri 09 proved that the isolated copy survives relaunch and that the real Electron profile can
  be rehearsed without activating stored paths or credentials. The follow-up read-only UI keeps
  unsupported background requests quiet. Review and commit both together before Tauri 10A code
  changes. The approved Tauri 09 boundary and its recorded rehearsal are prerequisites, not
  authorization to read a local repository.
- This is the first bounded slice of the Tauri 09 handoff. A single branch read proves that an
  independent user grant can be matched to a copied record before the app looks at Git metadata.
  Safe settings activation and credential-provider selection and reauthentication each need a
  separate phase. GitHub on imported data, linked-worktree reads, dirty/diff/upstream state,
  terminals, scripts, production credentials, and repository and workspace writes are out of scope.
- Use the disposable development shell. No database schema change, data recopy, Electron code
  change, shared contract change, new Tauri capability, or production root `src-tauri`.
  The ADR's production decision remains **NO-GO**.

## Behavior and Authority

```bash
npm run tauri:dev -- --profile imported-read-only --inspect-repository '/absolute/path/to/checkout'
```

- Omitting the flag preserves Tauri 09's four routes and renderer behavior. The flag accepts one
  existing local primary checkout path for one launch, is exclusive to imported mode, and is
  incompatible with GitHub fixture flags and the existing smoke modes. Reject duplicate flags,
  ambiguous combinations, and non-absolute or non-normalized paths. The synthetic lifecycle shell
  retains its own behavior and authority. No stored setting or ambient variable supplies a grant.
- The launcher passes the validated path privately to the Rust shell. Rust pins the selected root's
  descriptor and identity at startup using a no-follow absolute walk. Startup never inspects Git
  metadata. Bind the grant to the main window and the initial authenticated sidecar generation.
  After a sidecar restart, window close, or root or `.git` identity change, require a fresh launch
  to grant access again. A launch without the flag starts with no grant.
- Use the existing `project:getCurrentBranch` contract with exactly `{ projectId }` and a successful
  `{ branch }` response. Only the opt-in imported mode accepts this fifth public route. Node performs
  a current, read-only, active-project lookup and compares its stored `repoPath` byte for byte with
  the independently approved path supplied in the private bootstrap. The copied path is only a
  comparison value. The sidecar returns a boolean on an authenticated private route that Rust alone
  may call. Node does no repository I/O for this feature. False, malformed, stale, timed-out, or
  failed authorization results end the request before Rust touches `.git`.
- Once authorized, Rust may inspect the `.git` directory and read only `.git/HEAD`, without running
  Git or starting a process. Reject symlinks, foreign or non-local filesystem boundaries, unsafe
  ownership or file types, `.git` pointer files, and Git-directory redirections. Use a strict
  branch parser with a conservative ASCII subset. A local symbolic HEAD reports its branch name
  even if the branch is unborn. A valid detached HEAD reports `HEAD` without returning the object
  ID. This is checkout metadata, with no claim about worktree state, objects, or branch reachability.
  [Git repository layout](https://git-scm.com/docs/gitrepository-layout#Documentation/gitrepository-layout.txt-HEAD)
- Keep the existing imported shell and sidebar. In the opt-in mode, show **Check local checkout
  branch** on the selected workspace's project details. There is no automatic probe on selection,
  mount, focus, or retry. Display the checked result as **Local checkout branch**, distinct from the
  copied workspace branch. Use **Detached HEAD** and **Local checkout branch unavailable** where
  applicable. Clear an old result on selection changes and disregard stale responses. Paths, raw
  errors, and repository data besides the validated branch never enter the new renderer surface.

## Affected Files

### Read before implementing

- `plans/tauri-migration-plan.md:249` and `docs/adr/tauri-migration.md:81,144` for child-phase scope,
  trust zones, and the promotion decision. Review `plans/tauri-09-durable-profile-migration-read-shell-plan.md:526,549`
  and both `reports/tauri-09-profile-migration-read-shell*.md` reports for the baseline and handoff.
- `docs/tauri-profile-ownership.md`, `docs/tauri-credential-transition.md`, and
  `docs/tauri-profile-migration-rehearsal.md` for profile ownership and reauthentication constraints.
- `src/shared/ipc.ts:216`, `src/main/git/index.ts:2076`, and `src/main/db/repos/projects.ts:70` for the
  frozen branch contract, its Electron meaning, and the existing active-project lookup.
- `src/main/ipc/readModelRoutes.ts:11` and `src/main/tauri/importedProfileRead.ts:70` for the imported
  baseline. Read `ci/tauri-profile-migration-gates.sh:8` and `scripts/tauri-dev-shell-profile-smoke.mjs`
  for established fixture evidence and cleanup. Load the repository and nearest subsystem rules.

### Modify

- `scripts/tauri-dev-shell.mjs:102,342,1356` and its test for argument parsing, environment scrubbing,
  private launch configuration and smoke isolation.
- `spikes/tauri-dev-shell/src-tauri/src/supervisor.rs:312,358,689,856` for grant lifecycle, ownership,
  and imported bootstrap, `broker.rs:108,262,290,643` for route and mode gates, and `lib.rs:246` for
  fixture-backed native smoke. `spikes/tauri-dev-shell/src-tauri/Cargo.toml:19` already declares `libc`.
- `src/main/tauri/devShellSidecar.ts:109,298,597,742` and `importedProfileRead.ts:70,277`, with the
  adjoining tests, for the private exact boolean authorization request and read-only project lookup.
- `spikes/tauri-dev-shell/src/transport.ts:65,165,233,307`, its test, and `src/main.tsx:8` in that
  same spike directory, plus `src/renderer/app/ImportedProfile.tsx:12,90` and its test for the typed
  renderer path. `src/renderer/app/providers.tsx` and the shared sidebar need no new behavior.
- `scripts/tauri-baseline-inventory.mjs:545` and its test, `package.json:47`, and `vitest.config.ts:34`
  for the phase gate and smoke registration. Document the boundary and launcher in
  `spikes/tauri-dev-shell/{AGENTS,README}.md` and `docs/tauri-route-parity.md`.

### Create

- `spikes/tauri-dev-shell/src-tauri/src/verified_repository.rs` for descriptor-relative scope,
  metadata reading, parser, and native unit tests.
- `scripts/tauri-dev-shell-repository-smoke.mjs` and its `.test.ts` for isolated packaged smoke.
- `ci/tauri-01-09-baseline.json` and `ci/tauri-repository-read-gates.sh` for the reviewed baseline and
  dedicated validation. Preserve the historical Tauri 09 delta gate and run its component checks.
- `reports/tauri-10-verified-local-repository-read.md` and
  `reports/tauri-10-verified-local-repository-read-implementation-report.md` for the evidence,
  independent findings, scope of named review, and any pending optional rehearsal.

## Ordered Tasks

### Task 1 — Review and pin the Tauri 09 baseline

- **What** Review the Tauri 09 implementation, recorded named approval and real rehearsal, and the
  later imported-UI changes. Record the independent review of the follow-up delta. Run the Tauri 09
  gate on that delta and create the reviewed baseline commit with explicit authorization. Record
  the full SHA in the new inventory and enforce the Tauri 10A path allowlist against it.
- **Pattern** `scripts/tauri-baseline-inventory.mjs:545` and `ci/tauri-01-08-baseline.json`.
- **Gotcha** This plan is the only Tauri 10A artifact allowed alongside the pre-implementation
  baseline review. Run the historical Tauri 09 gate from a tree with only its approved delta. Do
  not reuse the Tauri 08 SHA or fold Tauri 10A implementation into that commit.
- **Validate** `bash ci/tauri-profile-migration-gates.sh` on that baseline, then
  `node scripts/tauri-baseline-inventory.mjs --reviewed-01-09` after adding the new inventory.

### Task 2 — Implement the native bounded read

- **What** Use macOS directory-relative opens (`openat`, no-follow, close-on-exec). Check ownership,
  device locality, inode and directory types, and pin the root. After authorization, open and pin a
  real `.git` directory. Check for `gitdir` and `commondir` markers without following them. Open
  `HEAD` nonblocking, with no-follow and a regular, single-link owned-file check. Read at most 4 KiB
  plus one byte and require one line with a terminating LF. Accept `ref: refs/heads/` followed by a
  branch using ASCII letters, digits, dots, underscores, hyphens and slash. Reject an empty component,
  dot-leading component, `.lock` suffix, trailing dot, `..`, leading hyphen, and reserved `HEAD`.
  Accept a 40- or 64-hex detached object ID as the `HEAD` sentinel only.
- **Pattern** Existing file-descriptor safety checks in `supervisor.rs` and the project branch
  response in `src/shared/ipc.ts:216`.
- **Gotcha** An ordinary `HEAD` update can replace its file atomically. If the file changes during a
  check, return unavailable for that call and let the user retry. Compare the selected root and
  `.git` identities with fresh no-follow resolution before success. Revoke the grant on a detected
  directory swap. Keep only fixed, coarse failure categories at the broker boundary. Do not inspect
  repository config, index, objects, refs, or workspace files to infer more state.
- **Validate** `cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml verified_repository`.
  Cover normal, detached, and unborn metadata, wrong types, symlinks, hardlinks, malformed or
  oversized content, stale identities, and bounded reads from blocking special files.

### Task 3 — Wire explicit launch and project authorization

- **What** Add the launcher flag and private `imported-repository-read-only` runtime mode. Reuse the
  Tauri 09 DB ownership lock and read-only session. In the opt-in bootstrap variant pass the exact
  path to Node only for `ProjectsRepo.getById` comparison. Validate the exact bootstrap and private
  `__harness:authorizedRepositoryProject` request shapes. Allow that route on the authenticated
  Rust-to-Node protocol only, returning an exact boolean. Add a broker branch path that requires the
  normal main window, a single project ID, and authorization from the same generation before calling
  the reader. Serialize branch checks. Recheck generation, window, and grant lifetime before
  returning the result. Close descriptors on revocation and shutdown.
- **Pattern** `devShellSidecar.ts:742`, `supervisor.rs:358,856`, and `broker.rs:108`.
- **Gotcha** The runtime string is descriptive. The broker needs the actual held grant and matching
  generation. A failed request cannot start a fresh grant on a restarted sidecar. Scrub inherited
  configuration and avoid printing paths in errors, debug output, markers, or smoke reports.
  Keep imported event and stream paths closed in both imported modes. Keep the new private route
  out of renderer allowlists and reject it if directly requested through the public broker.
- **Validate** `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/importedProfileRead.test.ts src/main/tauri/devShellSidecar.test.ts`
  and `cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml`.

### Task 4 — Add the manual renderer check

- **What** Mount the existing imported view in both modes with one opt-in control. Use the typed
  `project:getCurrentBranch` client. Keep the control disabled while pending, show a local failure
  state, and scope results to the selected workspace/project and request. Suppress background calls,
  retries, and imported listeners for both modes.
- **Pattern** `src/renderer/app/ImportedProfile.tsx:12,52` and
  `spikes/tauri-dev-shell/src/transport.ts:165,233`.
- **Gotcha** The backend determines project eligibility. The renderer has no path input or raw
  Tauri invoke escape hatch. A stale result must not appear in another project's view.
- **Validate** `node scripts/vitest-electron.mjs run src/renderer/app/ImportedProfile.test.tsx spikes/tauri-dev-shell/src/transport.test.ts`
  and `npm run tauri:dev:typecheck`.

### Task 5 — Prove native behavior, regression boundaries, and closure

- **What** Add the packaged, fixture-only `npm run tauri:dev:repository:smoke`. Use a copied synthetic
  DB with an approved project, a stale path, and unrelated imported rows. First launch without a
  grant and verify four routes. Launch opted in and verify a user-triggered branch read that differs
  from the copied workspace branch. Verify mismatch denial, capability denial, loss of grant after
  sidecar crash, and shutdown. Relaunch without the flag and confirm access is gone. Check fixture
  source, copied DB, and repository file sets and bytes before/after, profile owner cleanup, and no
  surviving children. Cover symlink, metadata and replacement cases in native tests so the packaged
  smoke need only exercise valid and denied flows through the real renderer.
- **Pattern** `scripts/tauri-dev-shell-profile-smoke.mjs` and `ci/tauri-profile-migration-gates.sh:10`.
- **Gotcha** Default validation uses only launcher-owned test data. Record any real-project rehearsal
  as **PENDING** unless explicitly approved after automated and independent verification and named
  Tauri 10A security review. If approved, use only the already-copied profile and one owner-selected
  checkout. Publish status and counts without real paths, branch names, repository identifiers,
  object IDs, private hashes, or user content.
- **Validate** `npm run tauri:dev:repository:smoke` and the full gate below. Record named review for
  the new filesystem boundary before phase closure.

## Execution Strategy

- **Task shape** High-stakes, one bounded vertical slice across launcher, Rust, sidecar, and UI.
- **Pattern** Evaluator-optimizer and independent review plus verification.
- **Agents** `coder` → `test-author` → `code-review` and `verifier`. A named human reviewer signs off
  on checkout authority and the evidence boundary. Planning informed by `spec-writer` and `deep-dive`.
- **Orchestration** Task 1 is a gate. Execute Tasks 2–4 in order to establish the native contract and
  transport before integrating the UI. The test author owns the targeted regression files and smoke
  assertions. Run independent review and verification in parallel when the implementation is stable.
- **Key risks** Stored paths accidentally becoming authority, path replacement during a read, grant
  reuse after restart, and changed defaults in Electron or either existing development mode.

## Execution Bounds

- Work budget of 30 minutes or 40 tool calls per run. Record verified checkpoints for resumption.
- Stop after 10 minutes without a verified finding or after two failed attempts at the same required
  dependency. Record the exact blocker and the evidence gathered.

## Validation Gate

```bash
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
bash ci/tauri-repository-read-gates.sh
```

The phase gate includes Tauri 09's focused regression tests, Tauri typecheck and frontend build,
Rust fmt/clippy/test, existing synthetic lifecycle and imported two-launch native smokes, and the
new packaged smoke. Check the tracked and untracked delta against the approved baseline, the exact
three existing Tauri commands and capability file, and the absence of root `src-tauri`. Run `/verify`.

## Acceptance Criteria

- [ ] A reviewed full Tauri 09 commit includes its migration and imported UI fixes before implementation.
- [ ] The standard imported launch still exposes exactly four reads. The opt-in launch can perform
  exactly one additional operation, a manually requested local branch read for the selected checkout.
- [ ] Denied project IDs and malformed requests reach no Git metadata. DB data and renderer input
  grant no filesystem access. Changed root identity, sidecar restart, or window close revokes access.
- [ ] The native reader uses a bounded descriptor-relative read without Git, subprocesses, network,
  worktree changes, or any profile writes beyond the established owner/launch bookkeeping.
- [ ] The renderer shows local branch, detached, or unavailable states and suppresses stale results.
  No path, object ID, credential, unsafe error detail, or real repository metadata enters evidence.
- [ ] Fixture checks prove profile/repository byte stability and clean shutdown. Electron, synthetic
  lifecycle behavior, frozen contracts, and Tauri capabilities pass regression and static checks.
- [ ] Full and phase gates, independent review, verification, and named boundary approval are
  recorded. Any optional real-project rehearsal is classified accurately. Production remains **NO-GO**.
