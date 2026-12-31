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
