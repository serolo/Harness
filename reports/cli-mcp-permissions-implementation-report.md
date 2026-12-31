# CLI and MCP permissions — Phase 1

[Implementation plan](../plans/cli-mcp-permissions-plan.md)

## Scope and orchestration

A coder owned the policy module and control server. An independent test author wrote unit and socket regressions. A security reviewer inspected the grant boundary. Integration, documentation and validation ran in the main session.

## Changes

- Created `src/main/control/grantPolicy.ts` for explicit method scopes, reviewed action sets, effect checks and lifetime decisions. Ask prompts on eligible writes, Custom prompts on unlisted writes and Unattended denies unlisted writes. Preferences cannot confer a missing scope.
- Updated `src/main/control/server.ts` to validate and persist versioned preferences, return detached details, reject stale edits and consistently check expiry. Only internal Desktop code can edit a grant. No new socket or renderer capabilities.
- Created `src/main/control/grantPolicy.test.ts` and extended `src/main/control/server.test.ts`. Six malformed-profile tests failed against the previous loader before new validation was integrated.
- Documented the authorization boundary in `src/main/AGENTS.md`.

## Compatibility and security review

Legacy grants retain their timestamp, start at revision zero and ask for approval. An indefinite key carries a 30-day numeric fallback from the edit. A downgraded build sees an ordinary prompting key with that deadline and may discard newer metadata when saving. No SQLite migration is needed. Revocation removes the grant. Neither credentials nor stored hashes are returned by the internal API.

Named review of local grant authorization and persistence flagged stale edits after project registration. The regression reproduced before the fix. Project membership changes now invalidate older edits. A human security review remains appropriate before merging.

## Remaining phases

Live confirmations remain in place. Phase 2 must derive effects from validated Desktop state before enforcing policy, including archive scripts, nested batch actions and project registration. Phase 3 exposes trusted settings and pairing choices. Explain that answering a structured question can start a follow-up turn. The v1 pairing request still caps requested durations at 30 days. No packaged release or user grant was modified.

## Validation results

- All 30 focused tests passed, including 26 new regression cases. The security reviewer rechecked the membership revision fix and passed it.
- All 174 control tests passed against the debug Rust CLI. The locked Rust workspace tests and CLI build passed.
- Full repository gate passed formatting, lint, type checking, tests (2,524 passed, 16 skipped), build, dispatch isolation and dependency verification.
- Advisory npm audit reported 49 dependency findings (23 moderate, 19 high, 7 critical). No dependency versions changed.

# Phase 2 — Desktop enforcement

Phase 1 is recorded locally in `506a399`. Two implementation agents split ownership between the control server and operation adapters. An independent test author covered server and adapter behavior. Integration added a Rust CLI and MCP interoperability regression.

## Changes and security review

- `server.ts` routes authenticated writes through the shared decision before acquiring the prompt lock. Pairing stays interactive. A pending dialog does not block trusted requests. Audit retains up to 256 events with grant ID, revision, operation, outcome, timing and authorized target when available. Preview text, scripts, messages and bearer credentials are excluded.
- `grantPolicy.ts`, `workspaces.ts` and `batches.ts` carry typed effects for archive scripts and the full batch project set, including nested checkout previews. Registration prompts explain inheritance. Silent expansion needs separate consent.
- `chats.ts`, `projects.ts` and `sessionOps.ts` recheck authorization before side effects. Stale approvals fail on grant replacement, changed membership, expiry, revocation or disable. Existing reservation, snapshot and restricted provider paths remain in force. Already started mutations cannot necessarily be rolled back.
- Updated `src/main/AGENTS.md` and `docs/cli/README.md`. No IPC, Rust protocol, renderer privilege or database schema changes. Human review of grant enforcement and workspace writes is recommended before merging.

## Evidence

The final control suite passed 185 tests with the Rust binary enabled. Coverage in `server.test.ts`, `compat.test.ts`, `batches.test.ts` and `workspaces.test.ts` includes 13 silent writes during an open dialog, stale archive approvals, batch child consent, retry safety and audit redaction.

The interoperability test uses real Rust CLI and MCP processes, a disposable socket relay supplying the test grant in place of Keychain, and a real Desktop control server with stubbed operation adapters. It verifies two sends, one cross-client replay and no new prompts during a different key’s dialog. This is a fixture test. Packaged-app validation is scheduled for Phase 4.

Phase 3 still owns the editor and pairing controls. No existing key was switched to automatic approval.

All blocking repository checks passed with the Rust CLI enabled (2,547 tests passed, 3 skipped). The final audit retention test was added after the full suite started. Formatting, lint, type checking and all 185 control tests then passed with that case included. Seven new socket regressions reproduced on Phase 1. The nonblocking npm audit still reports 49 findings. No dependencies changed.

## Phase 3 — Desktop controls

Phase 2 was committed locally as 4ec2533. Phase 3 adds pairing choices and
per-key edits under Settings → Advanced. Desktop supports finite expiration
and Until revoked, with optional review reminders in Settings. The Rust CLI
now waits five minutes by default to allow time for review. Desktop caps a
pending pairing at five minutes. No live grant was modified during testing.

The server, UI and regression-test agents covered remembered actions,
the editor and permission boundaries. Integration added typed IPC, parented
confirmation, the pairing modal and keyboard dismissal coverage.

### Security review — Desktop grant IPC and approval lifetime

Reviewed server, socket, renderer and IPC paths for credential exposure,
scope expansion, repeated decisions and stale approvals. Main validates
choices, checks pairing sender and request ID, and confirms edits locally.
Remembering a single action applies across the key’s project set. Compound
operations require explicit editing and retry. No new preload privileges.
A packaged-app exercise with real keys remains part of Phase 4.

All 255 focused control and settings tests passed, including Rust interoperability.
Rust workspace tests passed. The initial Escape test dispatched to the document
instead of the dialog. The corrected test dispatches from a dialog button.

The default gate timed out on different workspace tests across two attempts.
The full suite passed with a one-run 20-second test timeout, with no test
configuration change. Formatting, lint, types, build, dispatch isolation
and dependency verification passed. The advisory audit reported 49 findings.

## Phase 4 — Compatibility and rollout verification

Phase 3 was committed locally as 9ee2e30. The independent test author added
19 cases in contracts/control/v1/approval-decisions.json. Electron evaluates
the policy decisions. The synthetic Tauri listener rejects six valid writes
across five methods even when Desktop would allow them. Production Tauri
authorization is still future work. The v1 request duration remains unchanged.

### Named security review — security4 and verify4

The security4 review of authorization, IPC, storage, project expansion and
batch isolation found one high-severity issue. A duplicate repository path
could bring an existing project outside the grant into its trusted set.
The regression reproduced before the fix. The adapter now returns not_found
unless the existing project ID is in scope. The independent verify4 review
confirmed rejection and authorized reuse with SQLite and Git. All 212 control
tests passed with the debug Rust client. Rust passed 33 tests and built the CLI.

### Packaged check — incomplete

No Developer ID signing identity was available. An ad hoc arm64 bundle passed
deep strict codesign verification. The first Playwright launch overlapped
signing. A second launch after signing exited with code 1 before a window
opened. Stopped at the plan’s two-attempt dependency limit. No test grants or
worktrees were created and the empty profiles were removed. The live CLI and
MCP dialog counts, simultaneous writes, retry side effects and Apple-signed
peer and Keychain checks still require a signed package on a working host.
Socket interoperability tests are separate from that release check.

Full repository gate passed with default timeouts and the Rust client enabled.
2,580 tests passed and 3 were skipped. The advisory audit reported 49 findings.

### Packaged follow-up — startup diagnosis and local verification

The failed archive’s first SHA-256 mismatch was out/types/main/main/control/projects.js.
Reading package.json by its ASAR offset returned TypeScript build metadata before
the JSON. The package job overlapped with tsc. The package now includes only the
three Vite runtime directories from out. The package contents regression checks
those paths, source map exclusion and exclusion of TypeScript output. All 14,128
packed file hashes matched in the rebuilt archive. Deep strict codesign verification
passed for the ad hoc signature. Release signing and notarization remain unverified.

An initial diagnostic launch used a temporary user data directory but the listener
had already resolved the Mac home directory. It briefly enabled the normal control
listener with zero grants. Access was disabled and verified off with zero grants.
Subsequent runs set CFFIXED_USER_HOME before launch and checked the resolved home,
profile and socket. Test grants, repositories and profiles were disposable.

Playwright exercised the packaged Electron app with a mock Keychain. A test relay
supplied the test grant to the Rust debug CLI and MCP server. Native message box
calls were counted and answered by the test. These checks do not validate the
production Keychain, Apple team peer check or physical native dialog presentation.

The initial pairing used the renderer and a 90-day expiration. CLI and MCP each
registered one project while a separate pairing was pending. A CLI retry did not
duplicate the project. The Desktop edit handler accepted 1, 30, 180 and 365 days
and Until revoked. The 90-day key worked after restart at simulated day 31 and
Until revoked worked after restart at simulated day 366. Revocation denied the
next write. Custom without project expansion prompted. Unattended without
expansion denied silently. Both permitted registration with expansion enabled.

Codex exec used the phase4 MCP server and the CLI in a disposable workspace.
Its read-only shell initially could not reach the Unix socket. With workspace
socket access both transports exercised the same four registration cases.
Ask produced two native approval calls, both declined by the test. Custom with
expansion allowed both clients with zero additional prompts. Unattended without
expansion rejected both without prompting. Until revoked with Unattended and
expansion allowed both without prompting. Successful calls returned the same
project ID per checkout. Neither declined checkout appeared in the final list.

The updated full run passed 2,580 tests and skipped three. One workspace city
and port allocation test exceeded five seconds and passed separately in 2.56s.
