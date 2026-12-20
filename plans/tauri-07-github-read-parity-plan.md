# Plan: Tauri 07 — GitHub Read Parity

## Ticket / Feature

Extend the disposable Tauri full-renderer development shell with bounded, read-only GitHub support
for `github:getWorkspacePr`, `github:getPrWorkspace`, `github:getPrActivityPage`,
`github:listPrs`, and `github:listIssues`. Use only a validated synthetic development-repository
fixture and a process-lifetime `gh` CLI credential acquired inside the Node sidecar. Preserve
Electron behavior, keep every GitHub mutation/auth/logout/browser-opening route unsupported, never
open a live Harness profile, and do not create production root `src-tauri/**`.

## Scope and Decisions

Tauri 07 is another bounded development-shell phase. Tauri 06 remains the base: the real Harness
renderer runs in an incognito disposable Tauri app over an authenticated Rust/Node broker, with a
launcher-owned synthetic profile/repository/worktree. Tauri 05's production decision remains
**NO-GO**; this phase does not close benchmark, x64, database-ownership, credential-transition,
updater, signing/notarization, or human-promotion gates.

- Add exactly five command routes: `github:getWorkspacePr`, `github:getPrWorkspace`,
  `github:getPrActivityPage`, `github:listPrs`, and `github:listIssues`. Keep the existing seven
  commands and `pty:open` stream unchanged. No GitHub event or stream route is added.
- Implement a Tauri-only read adapter in `src/main/tauri/**` that reuses the existing
  `GithubClient`, frozen request/response DTOs, and read-only copied-profile repositories. Do not
  refactor Electron's `register.ts`, `PrWorkflow`, `IntegrationService`, `ghCli.ts`, or secret store
  in this phase: Electron's current connected-account/CLI fallback and repository-resolution
  semantics remain authoritative and regression-tested.
- GitHub mode is explicit and opt-in. `npm run tauri:dev` without GitHub arguments stays offline,
  performs no `gh` or network call, and returns a bounded `conflict` for the five GitHub reads.
  GitHub mode requires `--github-repo owner/name --github-pr <positive integer>` and may accept a
  bounded `--github-branch`; it still creates the same private synthetic local repository and
  profile. The coordinates are seeded into that synthetic database; no local repository path or
  Harness profile path is accepted from the caller.
- Treat bootstrap fixture metadata as the only network authority. The sidecar cross-checks the
  fixed project/workspace IDs, repository coordinates, PR number, and branch against the copied
  synthetic database before any request. It never discovers a live remote, follows a database
  `repoPath`, or opens a user worktree.
- The launcher may resolve and validate a canonical executable path for `gh` and pass non-secret
  executable/config-path metadata through Rust. Only the Node sidecar may run
  `gh auth token --hostname github.com`, capture its stdout, or construct an authenticated Octokit.
  The token is process-memory-only for one sidecar generation, is reacquired after the single
  allowed restart, and is never persisted, returned, placed in an environment variable, hashed,
  logged, marked, or reported.
- Before Rust starts, remove inherited `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN`,
  `GITHUB_ENTERPRISE_TOKEN`, and GitHub host/API override variables. Pass only an allowlisted auth
  configuration context needed by `gh`; the sidecar invokes one canonical executable with a fixed
  argument array, no shell, ignored stderr, bounded private stdout, and a timeout. Empty,
  multiline, NUL-containing, or oversized token output fails with a fixed content-free error.
- Configure Octokit only inside Node with a bounded per-request network timeout and a
  deadline-aware retry sleep. Give these five routes a distinct bounded Rust request deadline that
  is longer than the Node budget; keep the existing short deadline for local reads and PTY control.
  Late completions are discarded and never keep shutdown alive.
- Keep renderer-to-Rust request frames at 64 KiB. Rich PR snapshots may exceed that limit, so add
  an independently enforced 1 MiB response-frame ceiling and 2 MiB receive-buffer ceiling on the
  Node-to-Rust direction only. Requests, PTY chunks, errors, and bootstrap data retain their
  existing tighter limits. Oversized GitHub responses fail closed without crashing or widening the
  WebView's input authority.
- Project rich snapshots into a Tauri read-only view before serialization: all mutation
  capability flags are `false`, merge-queue eligibility is `false`, and every thread's
  `viewerCanReply`/`viewerCanResolve` is `false`. The underlying GitHub data remains readable, but
  the existing renderer must not advertise comments, reviews, reviewer changes, thread resolution,
  state changes, merge, or queue actions.
- Normalize Tauri GitHub failures to fixed `AppError` code/message pairs without repository
  coordinates, PR numbers, URLs, cursors, usernames, response bodies, headers, paths, or third-party
  messages. Do not reuse Electron's repository-clarification error text at this boundary.
- Keep the Tauri capability file unchanged: the WebView still has only the three custom broker
  commands. It gains no HTTP, shell, filesystem, opener, dialog, SQL, updater, secret-store, or raw
  sidecar authority.
- Deterministic mocked-API tests are blocking and exercise all five routes, pagination, failures,
  bounds, restart credential reacquisition, and read-only projection without network access. The
  existing native smoke remains offline. Add a separate opt-in authenticated native smoke using a
  developer-selected read-only fixture; completing Tauri 07 requires one explicit passing run, but
  absence of local `gh` authentication is recorded as `PENDING`, never converted to a fake pass.
- Authenticated markers and reports contain only status, route counts, booleans, bounded error
  categories, timing buckets, and safe fixture/source digests. They contain no token or token
  derivative, repository coordinate, PR number, cursor, username, URL, DTO/API content, `gh` path,
  profile path, raw frame, or environment value.

Explicitly unsupported in Tauri 07: `github:accounts`, `github:connect`, `github:disconnect`,
`github:cliStatus`, `github:connectGhCli`, `github:logoutGhCli`, `github:addPrComment`,
`github:replyPrThread`, `github:setPrThreadResolved`, `github:submitPrReview`,
`github:searchPrReviewers`, `github:requestPrReviewers`, `github:removePrReviewer`,
`github:rerequestPrReview`, `github:setPrState`, `github:setPrMergeQueue`, `github:openPrUrl`,
`pr:open`, `pr:push`, `pr:merge`, all generic external-browser routes, GitHub events/streams,
production credential migration, and arbitrary repository/profile selection.

## Affected Files

### Read before implementing

- `AGENTS.md:1-45` and `.claude/rules/{security,architecture,conventions}.md` — frozen shared
  contracts, renderer hardening, secret/process/network heightened scrutiny, typed error boundary,
  and Definition of Done.
- `src/main/integrations/AGENTS.md`, `src/main/integrations/github/AGENTS.md`,
  `src/renderer/features/github/AGENTS.md`, and `spikes/tauri-dev-shell/AGENTS.md` — credential,
  GitHub route, UI-state, and disposable-shell constraints.
- `plans/tauri-migration-plan.md:23-56,201-260`,
  `reports/tauri-06-full-renderer-dev-shell.md:3-88`, and
  `reports/tauri-06-full-renderer-dev-shell-implementation-report.md:25-150` — approved sidecar
  model, completed Tauri 06 behavior, privacy rules, unsupported surface, and production blockers.
- `src/shared/ipc.ts:431-434,671-674,933-955` and `src/shared/github.ts:189-360` — already-frozen
  request/response contracts, activity cursors, thread flags, mutation capabilities, and rich
  snapshot DTOs. No edits are expected.
- `src/main/ipc/register.ts:1055-1111,4334-4377,4775-4933` and
  `src/main/ipc/register.githubPr.test.ts:57-177` — Electron repository/auth resolution, exact five
  read handlers, unsupported mutation/browser handlers, and boundary regression coverage that must
  remain unchanged.
- `src/main/integrations/github/client.ts:516-930,1140-1457` and its focused tests — owner/name
  parsing, list/summary/rich-workspace/activity reads, fixed REST/GraphQL calls, rate limits,
  injected sleep/clock, and sanitized errors to reuse.
- `src/main/integrations/github/pr.ts:464-489,777-843` and its tests — current rich-read resolution
  semantics. Use as parity reference; do not instantiate the mutation-heavy workflow in Tauri.
- `src/main/integrations/github/ghCli.ts:13-128` — production CLI discovery/auth behavior and its
  Electron/path dependency. Do not import it into the sidecar bundle; create a narrower
  Electron-neutral provider.
- `src/main/tauri/devShellSidecar.ts:19-63,81-356,363-422,429-651` and its tests — authenticated
  frames, exact bootstrap, copied-profile session, route dispatch, content-free errors, restart, and
  shutdown boundaries to extend.
- `spikes/tauri-dev-shell/src/transport.ts:17-164` and tests — renderer allowlist and early
  unsupported-route rejection.
- `spikes/tauri-dev-shell/src-tauri/src/protocol.rs:7-142`, `broker.rs:19-245`,
  `supervisor.rs:21-29,240-275,570-635,900-1027`, and `lib.rs:10-80` — current 64 KiB framing,
  exact serde validation, five-second request timeout, environment-cleared sidecar startup, and
  fixed real-renderer smoke driver.
- `scripts/tauri-dev-shell.mjs:28-78,115-279,480-555` and tests — argument parser, synthetic
  database/repository/worktree seed, inherited launch environment, marker handling, and cleanup.
- `scripts/tauri-dev-shell-stage.mjs:459-497` and tests — esbuild sidecar closure and Electron-import
  rejection; keep Octokit bundled without adding runtime package resolution or native dependencies.
- `src/renderer/features/github/useWorkspacePr.ts:20-42`,
  `usePullRequestWorkspace.ts:75-234`, `PullRequestPanel.tsx`, and their tests — automatic PR lookup,
  rich snapshot, pagination, and capability-controlled mutation UI exercised by the same renderer.
- `ci/tauri-dev-shell-gates.sh`, `scripts/tauri-dev-shell-smoke.mjs`, `package.json:47-58`, and
  `docs/tauri-route-parity.md:24-55` — existing offline gate/smoke commands and Tauri 06 parity record
  that must remain truthful.

### Modify

- `spikes/tauri-dev-shell/AGENTS.md` and `README.md` — append the exact five-route manifest,
  credential trust boundary, fixture schema, limits, unsupported GitHub surface, evidence privacy,
  and non-promotion statement.
- `src/main/tauri/devShellSidecar.ts` and its tests — accept optional validated non-secret GitHub
  bootstrap metadata, compose the Tauri GitHub read adapter, route only the five exact reads, enforce
  directional response limits, reacquire credentials after restart, and close pending work.
- `spikes/tauri-dev-shell/src/transport.ts` and its tests — add only the five read commands and prove
  all GitHub mutations/auth/logout/browser routes reject before Rust.
- `spikes/tauri-dev-shell/src-tauri/src/protocol.rs` — separate bounded outbound-request and
  inbound-response framing/decoder limits without weakening HMAC, sequence, generation, or buffer
  validation.
- `spikes/tauri-dev-shell/src-tauri/src/broker.rs` — add five allowlist entries, exact request shapes,
  route-specific output bounds, privacy-safe smoke evidence, and negative tests for every excluded
  GitHub route.
- `spikes/tauri-dev-shell/src-tauri/src/supervisor.rs` — pass only validated non-secret fixture/auth
  context to Node, use the bounded GitHub deadline, discard late results, and retain existing
  restart/circuit/shutdown ownership.
- `spikes/tauri-dev-shell/src-tauri/src/lib.rs` — extend only the fixed internal smoke driver needed
  to observe real-renderer GitHub reads; do not add a renderer-callable automation channel.
- `scripts/tauri-dev-shell.mjs` and its tests — parse/validate opt-in coordinates, resolve the
  canonical `gh` executable, seed only the synthetic fixture, scrub inherited credential/host
  variables, and preserve process-tree/temp-root cleanup.
- `scripts/tauri-dev-shell-stage.mjs` and its tests — include the new Electron-neutral GitHub module
  in sidecar closure checks and continue rejecting Electron, production secret-store, and unmanaged
  runtime imports.
- `scripts/tauri-dev-shell-smoke.mjs` and its tests — update the offline route manifest/count while
  retaining a no-network/no-credential default smoke and privacy-safe validation.
- `src/renderer/features/github/PullRequestPanel.test.tsx` and
  `src/renderer/features/github/usePullRequestWorkspace.test.tsx` — prove a read-only projected
  snapshot renders and paginates while mutation/open-browser controls remain disabled or fail
  closed. Production renderer code should not need changes.
- `ci/tauri-dev-shell-gates.sh` — include deterministic Tauri 07 tests while keeping authenticated
  network work out of the ordinary gate.
- `package.json` — add the explicit `tauri:dev:github:smoke` command; no dependency change is
  expected because Octokit is already present and bundled.
- `docs/tauri-route-parity.md` — append the five development-only read rows and keep every other
  GitHub route and production gate unsupported/pending.

### Create

- `src/main/tauri/devShellGithub.ts` — Electron-neutral fixture validator, sidecar-only `gh` token
  provider, Octokit/GithubClient factory with bounded deadlines, exact five-route dispatcher,
  content-free error projection, and rich-snapshot read-only projection.
- `src/main/tauri/devShellGithub.test.ts` — deterministic mocked CLI/Octokit tests for all five
  routes, branch/number resolution, pagination, error classes, timeout/rate limit, bounds,
  credential reacquisition, and sentinel non-leakage.
- `scripts/tauri-dev-shell-github-smoke.mjs` and `.test.ts` — opt-in native authenticated runner,
  strict fixture arguments, real-window evidence validation, post-exit residue checks, and
  content-free result handling.
- `ci/tauri-github-read-gates.sh` — offline deterministic TypeScript/Rust/renderer/privacy gate plus
  an explicit authenticated-smoke mode that is never entered implicitly.
- `reports/tauri-07-github-read-parity.md` — route, mocked-API, native-auth, credential-confinement,
  privacy, lifecycle, and production-boundary evidence with `PASS`/`FAIL`/`PENDING` states.
- `reports/tauri-07-github-read-parity-implementation-report.md` — implementation results,
  deviations, validation, review, verification, residual risks, and next-phase recommendation.

Do not modify `src/shared/**`, `src/preload/**`, `src/main/ipc/register.ts`,
`src/main/integrations/github/**`, `src/main/integrations/secrets.ts`, production Electron behavior,
current production release/update files, earlier Tauri spike directories, or Tauri 01–06 evidence.
Do not create root `src-tauri/**`, accept a live profile/repository path, or add a dependency unless
the plan is amended first.

## Ordered Tasks

### Task 1 — Freeze the route, fixture, credential, and evidence manifest

- **What:** Update the dev-shell rules/README and parity matrix with the exact five reads, exact
  unsupported GitHub surface, normal-offline versus explicit-GitHub modes, validated coordinate
  grammar, fixed synthetic IDs, gh executable/config metadata, environment scrub list, credential
  lifecycle, network/route timeouts, directional frame bounds, read-only projection, restart policy,
  and marker/report schema. State that one authenticated smoke is required to close the phase but is
  never part of default CI.
- **Pattern:** `spikes/tauri-dev-shell/AGENTS.md` and `reports/tauri-06-full-renderer-dev-shell.md` —
  freeze privileged authority and evidence before implementation.
- **Gotcha:** Repository coordinates are fixture metadata, not permission to open or clone a local
  repository. “Read parity” does not include account management, external URL opening, or a generic
  GitHub tunnel.
- **Validate:** `rg -n "github:getWorkspacePr|github:getPrWorkspace|github:getPrActivityPage|github:listPrs|github:listIssues|gh auth token|read-only|unsupported|1 MiB|NO-GO" spikes/tauri-dev-shell/{AGENTS.md,README.md} docs/tauri-route-parity.md`

### Task 2 — Implement the deterministic Tauri GitHub read adapter

- **What:** Add the Tauri-only module with exact fixture/database cross-checks and a typed dispatcher
  for the five requests. Reuse `GithubClient` with an injected Octokit and deadline-aware sleep.
  Resolve the fixed project/workspace, prefer the seeded PR number while testing branch fallback,
  fetch rich snapshots/activity, project mutation authority to false, and map every failure to a
  bounded content-free error. Inject CLI, client, clock, and timer ports so tests use no network.
- **Pattern:** `src/main/ipc/readModelRoutes.ts` for a closed route table and
  `src/main/integrations/github/client.test.ts` for plain mocked Octokit request/GraphQL responses.
- **Gotcha:** Do not instantiate `PrWorkflow`, `IntegrationService`, production secret storage, Git
  remote discovery, or Electron paths. Do not forward `GithubClient` error details or allow response
  payloads beyond the negotiated ceiling.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/tauri/devShellGithub.test.ts src/main/integrations/github/client.test.ts`

### Task 3 — Confine the ephemeral `gh` credential to the Node sidecar

- **What:** In the Tauri module, spawn the validated canonical executable with the fixed
  `auth token --hostname github.com` argv, no shell/stdin, ignored bounded stderr, private bounded
  stdout, and a short timeout. Validate a single non-empty token line, construct Octokit inside the
  sidecar closure, and retain it only for the generation. Reacquire after the allowed sidecar restart
  and discard it on shutdown. Add sentinel tests covering success, timeout, nonzero exit,
  multiline/NUL/oversized output, restart, errors, stdout/stderr, frames, and marker/report scans.
- **Pattern:** `src/main/integrations/github/ghCli.ts:100-128` for fixed CLI intent, narrowed further
  to avoid Electron/path imports and credential-bearing error objects.
- **Gotcha:** Promisified process errors often retain stdout/stderr. Never attach the child error,
  token, argv environment, token digest, or Octokit options to `AppError`, logs, test snapshots, or
  evidence. Do not put the token in `process.env`.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/tauri/devShellGithub.test.ts src/main/tauri/devShellSidecar.test.ts scripts/tauri-dev-shell-github-smoke.test.ts`

### Task 4 — Extend the closed Node/Rust/WebView transport

- **What:** Add the five commands independently to renderer, Rust, and Node allowlists. Validate
  exact `{projectId}`, `{workspaceId}`, and `{workspaceId,cursor}` objects; bound IDs/cursors and
  reject controls, extra fields, wrong types, unknown routes, and oversized payloads. Split protocol
  limits by direction so only authenticated Node responses may reach 1 MiB/2 MiB buffer. Add a
  longer route-specific GitHub deadline while local/PTY timeouts remain unchanged. Preserve HMAC,
  monotonic sequence, generation/owner isolation, one restart, circuit opening, and deterministic
  shutdown.
- **Pattern:** `spikes/tauri-dev-shell/src-tauri/src/broker.rs:158-227` and
  `src/main/tauri/devShellSidecar.ts:123-235` — duplicate validation at both privileged boundaries.
- **Gotcha:** A larger response is not a larger request. Do not raise the WebView payload limit,
  PTY chunk size, bootstrap limit, error size, or concurrent-request count. A timeout must release
  pending state and ignore a late result rather than restart/replay a read automatically.
- **Validate:** `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/main/tauri/devShellSidecar.test.ts && cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check && cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings && cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml`

### Task 5 — Add the validated disposable repository fixture and scrub launch authority

- **What:** Extend the launcher argument parser with an all-or-none GitHub fixture. Validate a
  github.com owner/name pair, positive bounded PR number, optional bounded branch without controls,
  and a canonical executable regular file. Seed the existing synthetic project/workspace with those
  values while retaining synthetic repo/worktree paths. Remove credential/host override variables
  from the environment before Rust launches; pass only the owned root, fixed fixture metadata,
  canonical executable, and allowlisted configuration paths. Cross-check again in Rust and Node.
- **Pattern:** `scripts/tauri-dev-shell.mjs:52-78,134-279,505-527` — extend the existing private
  fixture and explicit spawn, not the live Harness path discovery used by Electron.
- **Gotcha:** `...process.env` currently carries ambient tokens into Rust. Build a scrubbed copy
  before adding Tauri variables. Never accept `--profile`, `--repo-path`, a Git remote URL with
  credentials/host aliases, an enterprise host, or a fallback executable discovered by Node.
- **Validate:** `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts && npm run tauri:dev:stage -- --target "$(rustc -vV | sed -n 's/^host: //p')"`

### Task 6 — Prove real-renderer reads and read-only UI behavior

- **What:** Extend the adapter tests for the five commands and explicit denial of every mutation,
  connect/logout, reviewer search, merge, and open-browser route before Rust. Feed a projected rich
  snapshot into the existing hooks/panel, prove PR discovery and activity pagination, and assert all
  mutation/open controls are absent, disabled, or fail with the standard unavailable capability.
  Keep Electron's default transport and existing hook behavior unchanged.
- **Pattern:** `useWorkspacePr.test.tsx`, `usePullRequestWorkspace.test.tsx`, and
  `PullRequestPanel.test.tsx` — exercise the current renderer through `@renderer/ipc` rather than
  adding runtime branches to feature code.
- **Gotcha:** Snapshot-level capabilities are not sufficient if per-thread reply/resolve flags or
  merge-queue eligibility remain true. Do not hide a route only after a click; unsupported commands
  must be absent from the Tauri allowlist and rejected locally.
- **Validate:** `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/renderer/features/github/useWorkspacePr.test.tsx src/renderer/features/github/usePullRequestWorkspace.test.tsx src/renderer/features/github/PullRequestPanel.test.tsx src/renderer/ipc/index.test.ts`

### Task 7 — Add deterministic gates and the opt-in authenticated native smoke

- **What:** Keep `npm run tauri:dev:smoke` offline and update its exact manifest/count. Add
  `npm run tauri:dev:github:smoke -- --repo owner/name --pr N [--branch name]` to stage the same
  native runtime, launch the real renderer, observe automatic `getWorkspacePr`, open the existing PR
  tool, observe `getPrWorkspace`, and exercise list routes through the fixed Rust smoke driver.
  Exercise `getPrActivityPage` only when the fixture's initial page supplies a cursor; otherwise emit
  the bounded category `fixture-insufficient` and leave that native sub-proof `PENDING` while mocked
  pagination remains blocking. Verify source integrity, one credential acquisition per generation,
  restart reacquisition, close/shutdown, process/temp-root residue, and privacy-safe output.
- **Pattern:** Tauri 06's native smoke and PID/PGID ledger — real renderer plus externally checked
  lifecycle evidence, without a renderer-callable control channel.
- **Gotcha:** Never print the child environment, `gh` output, repository/PR/cursor/DTO content, raw
  API errors, or raw marker on failure. The authenticated command must refuse missing explicit
  fixture args; default CI must never discover credentials or access the network.
- **Validate:** `bash ci/tauri-github-read-gates.sh --local && npm run tauri:dev:smoke && npm run tauri:dev:github:smoke -- --repo "$HARNESS_TAURI_GITHUB_FIXTURE_REPO" --pr "$HARNESS_TAURI_GITHUB_FIXTURE_PR"`

### Task 8 — Review, verify, and record the bounded result

- **What:** Run deterministic TypeScript/renderer/Rust tests, capability and sidecar-closure audits,
  offline native smoke, explicit authenticated smoke, Electron regression, privacy scans, and
  protected-boundary checks. Obtain a named heightened-scrutiny review for secret confinement,
  environment scrubbing, process execution, network egress, protocol sizes/timeouts, read-only UI,
  fixture/profile isolation, restart, and shutdown. Use an independent verifier to try token
  exfiltration, route widening, oversized/late responses, hostile fixtures, and residue. Write both
  reports with honest `PASS`/`FAIL`/`PENDING` states and preserve production **NO-GO**.
- **Pattern:** `ci/tauri-dev-shell-gates.sh` and Tauri 06 review/evidence reports — focused opt-in
  proof plus the unchanged Electron gate.
- **Gotcha:** A passing mock suite is not the authenticated native proof; a passing authenticated
  proof is not permission to enable mutations or promote production Tauri. If credentials or a
  cursor-rich fixture are unavailable, record the exact pending evidence rather than broadening the
  fixture or leaking diagnostics.
- **Validate:** `bash ci/tauri-github-read-gates.sh && bash ci/tauri-dev-shell-gates.sh --local && bash ci/harness-gates.sh && git diff --check && test ! -d src-tauri && test -z "$(git diff -- src/shared src/preload src/main/ipc/register.ts src/main/integrations/github src/main/integrations/secrets.ts spikes/tauri-shell spikes/tauri-sidecar spikes/tauri-read-model spikes/tauri-promotion)"`

## Execution Strategy

*How `/harness-implement` should build this. `/harness-implement` reads this verbatim.*

- **Task shape:** Cross-cutting and heightened-scrutiny across a credential-bearing Node subprocess,
  GitHub network client, copied-profile repositories, authenticated Node/Rust framing, real-renderer
  UI capabilities, native smoke, and deterministic multi-process cleanup.
- **Pattern:** parallelize only independent foundations, then serialize protocol integration,
  adversarial testing, evaluator-optimizer review, and independent verification.
- **Agents:** coder (Tauri GitHub adapter/credential provider and Node composition, Tasks 1–3) · coder
  (Rust protocol/broker/supervisor and adapter allowlist, Task 4) · coder (launcher/staging/smoke/gates,
  Tasks 5 and 7) · independent test-author (mocked API, token sentinels, malformed fixtures,
  response bounds/timeouts, renderer read-only behavior, restart/shutdown) · code-review (named
  secrets/process/network/IPC/profile-isolation review) · verifier (Task 8 and every acceptance
  criterion).
- **Parallel decomposition + file ownership:** the Node owner exclusively owns
  `src/main/tauri/devShellGithub*` and the GitHub composition changes in `devShellSidecar*`; the Rust
  owner exclusively owns `spikes/tauri-dev-shell/src-tauri/src/**` and the renderer adapter allowlist;
  the tooling owner exclusively owns `scripts/tauri-dev-shell*github*`, launcher/stage changes, and
  `ci/tauri-github-read-gates.sh`. The independent test author adds adversarial cases only after
  interfaces freeze and must not weaken limits. `package.json`, existing CI gate, docs, shared spike
  config, and reports are integration-owner-only.
- **Serialization points:** freeze the fixture/bootstrap schema before Node and Rust edits; freeze
  directional frame/deadline constants before protocol tests; integrate launcher/Rust/Node before
  native smoke; run test-author before code-review; code-review and verifier are distinct and both
  mandatory before reports claim completion.
- **Rationale:** mocked GitHub mapping, Rust transport, and launcher parsing are independently
  testable, but credential lifetime plus authenticated framing plus restart/shutdown form one trust
  chain and must be integrated and reviewed together.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls per implementation wave; split Node credential/routes,
  Rust framing, and native authenticated smoke into resumable waves rather than weakening evidence.
- **Progress watchdog:** stop after 10 minutes without a verified finding or newly passing task gate.
- **Blocked-stop condition:** stop after two failed attempts at the same required dependency. A
  missing `gh` login or suitable pagination fixture is an explicit `PENDING` evidence condition, not
  authorization to use a stored Harness token, ambient environment token, or live profile.

## Validation Gate

Run after all tasks from the repository root:

```sh
node scripts/vitest-electron.mjs run \
  src/main/tauri/devShellGithub.test.ts \
  src/main/tauri/devShellSidecar.test.ts \
  spikes/tauri-dev-shell/src/transport.test.ts \
  src/renderer/features/github/useWorkspacePr.test.tsx \
  src/renderer/features/github/usePullRequestWorkspace.test.tsx \
  src/renderer/features/github/PullRequestPanel.test.tsx \
  scripts/tauri-dev-shell-stage.test.ts \
  scripts/tauri-dev-shell.test.ts \
  scripts/tauri-dev-shell-smoke.test.ts \
  scripts/tauri-dev-shell-github-smoke.test.ts

npm run tauri:dev:typecheck
npm run tauri:dev:frontend:build
cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml

bash ci/tauri-github-read-gates.sh --local
npm run tauri:dev:smoke
npm run tauri:dev:github:smoke -- \
  --repo "$HARNESS_TAURI_GITHUB_FIXTURE_REPO" \
  --pr "$HARNESS_TAURI_GITHUB_FIXTURE_PR"
bash ci/tauri-github-read-gates.sh
bash ci/tauri-dev-shell-gates.sh --local
bash ci/harness-gates.sh
git diff --check
test ! -d src-tauri
test -z "$(git diff -- src/shared src/preload src/main/ipc/register.ts src/main/integrations/github src/main/integrations/secrets.ts spikes/tauri-shell spikes/tauri-sidecar spikes/tauri-read-model spikes/tauri-promotion)"
```

The default/offline gate never invokes `gh` or GitHub. The authenticated command is explicit and
requires operator-supplied fixture coordinates plus an existing `gh auth login` for github.com. Its
absence leaves the native-auth criterion `PENDING`; it must not cause a fallback to ambient tokens,
production Harness credentials, or a live profile.

## Acceptance Criteria

- [ ] Renderer, Rust, and Node allow exactly the prior Tauri 06 surface plus
  `github:getWorkspacePr`, `github:getPrWorkspace`, `github:getPrActivityPage`, `github:listPrs`, and
  `github:listIssues`; no generic GitHub route exists.
- [ ] Every GitHub connect/account/status/disconnect/logout, mutation, reviewer-search, merge,
  open-browser, event, and stream route rejects locally and independently in Rust/Node without
  spawning `gh` or reaching GitHub.
- [ ] Default `npm run tauri:dev` and `npm run tauri:dev:smoke` remain offline, use the synthetic
  fixture, and do not inspect `gh`, credential stores, live profiles, or the network.
- [ ] GitHub mode accepts only a validated github.com `owner/name`, positive bounded PR number, and
  optional bounded branch; it seeds a launcher-owned synthetic repository/profile/worktree and
  accepts no profile, DB, or local repository path.
- [ ] Inherited GitHub token and host/API override variables are removed before Rust launches; Rust
  and the WebView receive no credential, auth header, token-bearing environment, Octokit options, or
  `gh` stdout.
- [ ] Only the Node sidecar runs the canonical `gh auth token --hostname github.com` command. Output
  is private, bounded, validated, process-lifetime-only, acquired once per generation, reacquired
  after restart, and discarded on shutdown without persistence or token-derived evidence.
- [ ] Mocked Octokit tests deterministically exercise all five reads, PR-number and branch lookup,
  rich snapshot mapping, non-null activity pagination, PR/issue filtering, 401/403/404/rate-limit/
  timeout behavior, partial GraphQL data, malformed fixtures, and oversized responses.
- [ ] Tauri rich snapshots force every mutation capability and per-thread reply/resolve flag false
  and merge-queue eligibility false; the real renderer renders read data/pagination without exposing
  an enabled mutation or browser-opening action.
- [ ] Requests remain bounded to 64 KiB while authenticated Node responses are bounded to 1 MiB and
  the directional receive buffer to 2 MiB. Oversized, malformed, late, wrong-sequence,
  wrong-generation, or unauthenticated frames fail closed and release pending state.
- [ ] GitHub network/retry work has a Node deadline shorter than the route-specific Rust deadline;
  timeout, window close, app exit, Ctrl-C, SIGTERM, crash, and circuit opening cannot retain an API
  request, sidecar, PTY, process group, snapshot, marker, or temporary root.
- [ ] The separate authenticated native smoke drives the real renderer, proves PR discovery and rich
  workspace reads plus list routes, records activity pagination only when the fixture supplies a
  cursor, reacquires credentials after the allowed restart, and leaves zero process/filesystem
  residue.
- [ ] Logs, stderr, errors, frames visible to Rust/WebView, smoke markers, and both reports contain no
  token or derivative, repository coordinate, PR number, cursor, username, URL, API/DTO content,
  `gh` path, profile path, raw frame, or environment value; sentinel scans cover success and failure.
- [ ] Electron `register.ts`, `PrWorkflow`, `GithubClient`, production `ghCli`, secret storage,
  preload, frozen shared contracts, production renderer behavior, and prior Tauri evidence remain
  unchanged and the full Electron gate passes.
- [ ] The WebView capability remains the exact three custom broker permissions with no shell,
  filesystem, dialog, HTTP, opener, updater, SQL, secret-store, or raw-sidecar permission.
- [ ] No root `src-tauri/**`, live-profile access, schema migration, production credential migration,
  release/update change, Electron removal, or weakening of Tauri 05 **NO-GO** is introduced.
- [ ] A named heightened-scrutiny review and independent verification pass for credential
  confinement, process/network boundary, frame/time bounds, route denial, read-only UI, fixture
  isolation, restart, shutdown, privacy, and residue; reports truthfully record any missing native
  credential/pagination evidence as `PENDING`.
