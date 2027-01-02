# HAR-2 saved action start and list

Implemented sequentially from `62aa869a0727f409824f9bbae47daa0b544d96e5` per [the plan](../plans/har-2-plan.md). The v1 schemas, CLI, MCP registry, grant checks and Desktop listener share three operations. No renderer capability, native helper, database migration or remote terminal control was added.

## Scope and verification

- `src/main/control/scripts.test.ts` exercises strict inputs, scope and project checks, explicit denial, unattended denial, grant revision changes and timeouts. The compiled fixture uses a temporary profile and SQLite database with a real Git checkout and node-pty. It injects a disposable pairing credential only at the test socket.
- Shell markers check command, working directory and environment. Polling covers live and exited PTYs and exit 7. Replay returns the same IDs. A changed request, an alias, a shared checkout, a lifecycle change, branch switch, directory replacement, stale settings, CLI timeout and stdio MCP disconnect must not start another command.
- Rust workspace tests, formatting and Clippy with warnings denied passed. The control suite ran with the compiled debug CLI and passed all 221 tests.
- The packaged listener remains disabled under E2E. A separate local Playwright fixture instruments a disposable copy of the built Electron main entry to connect the compiled control service to the actual Desktop context. It supplies test credentials and simulates native dialog responses. It uses the renderer API for project settings and workspace creation. No production test switch ships.

## Review boundaries

Review the authorization and request ledger in `control/server.ts`, socket EOF handling, saved settings and checkout resolution in `control/scripts.ts`, workspace lifecycle exclusion and the PTY and process registry changes. Admission is deliberately conservative. Other workspace lifecycle activity or a competing terminal launch can invalidate a prompt. The existing runner starts group members in order and cannot roll back partial native failures. Execution IDs identify observations, not input handles. Exit is scoped to the launcher. Historical observations are in memory and can be evicted.

Signed packaging, live Keychain pairing, CI and independent named security review of the final commit remain outstanding. No push, installation or release.

## Final local evidence

- `bash ci/harness-gates.sh` exited 0. Vitest passed 2,582 tests with 19 skipped. The advisory dependency audit reported 23 moderate, 19 high and 7 critical findings. No dependency changes.
- One workspace creation test exceeded five seconds on an earlier run. All 66 workspace tests passed alone and the complete gate passed unchanged.
- The temporary built Electron fixture passed CLI discovery, single start and replay, MCP denial, idle-only and full group launch, exit 7, archive preview during approval, stale environment, client disconnect and shared checkout rejection. An earlier launch timed out while dependency verification was rebuilding native modules. The rerun after rebuild passed. The existing Playwright `e2e/script-groups.spec.ts` passed against the ordinary build.
