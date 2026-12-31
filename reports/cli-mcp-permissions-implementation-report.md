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
