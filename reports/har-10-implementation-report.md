# HAR-10 implementation and verification

[Plan](../plans/har-10-plan.md) · Base `62aa869a0727f409824f9bbae47daa0b544d96e5`

One session handled implementation, test authoring and a separate review pass under the no-subagent instruction.

## Completed work

1. Shared the read-only preview in `src/main/settings/projectStore.ts` and name index in `src/main/workspace/setupSteps.ts`. Duplicate saved names now fail resolution instead of selecting the first definition.
2. Added `workspace.setupScripts` in the control server, grant policy, workspace handler and v1 contracts. Added `setupProtocol.ts` for validation. Wired the Rust protocol, client, CLI and MCP registry.
3. Updated the CLI guide, main and workspace working agreements, resolver test, registry test and compiled fixture. HAR-9 remains separate. When integrating, reuse the same index and resolve again at execution time.

## Evidence

| Local check | Result |
| --- | --- |
| Rust fmt, locked Clippy with warnings denied, workspace tests and debug build | Passed, 33 tests |
| Compiled control suite | 220 passed |
| Full `bash ci/harness-gates.sh` with HARNESS_TEST_CLI set to the debug binary | Format, lint, typecheck, Vitest (2597 passed, 4 skipped), build, dispatch isolation and dependency dry run passed |
| Advisory npm audit | 49 findings, including 7 critical and 19 high. No dependency changes |
| Draft 2020-12 request and response schema probes | Eight assertions passed including rejection of extra command, environment and token fields |

Reproduce the transport check from the repository root after the locked Rust build.

```sh
HARNESS_TEST_CLI="$PWD/crates/target/debug/harness" node scripts/vitest-electron.mjs run src/main/control/workspaceSetup.test.ts -t 'discovers only'
```

The test compares CLI data and MCP structured content against the same expected objects. A configured default with Build then API dev preserves that order. After replacement both API dev definitions become ambiguous. Build fails creation with `not_found` and API dev with `invalid_request` before approval. A separate metadata-only grant cannot create. Missing membership yields `denied`, a missing granted project yields `not_found`, and empty settings yield `none` and an empty array. The fixture checks legacy files remain unmigrated and private values stay out of output.

The saved settings schema has no readiness fields. Discovery omits per-request readiness. Skipped layers set `rejectedLayer: true` while preserving the effective creation settings. No renderer, shared IPC, migration or packaging changes.

## Rejected settings layer regression

On `2b5a7e3`, the compiled fixture verified that creation received the SQLite default and both named steps after a malformed local override, then failed because discovery returned an invalid default with no names. After the fix, the same fixture passed through both compiled transports with the configured default, Build and API dev in order, and only a boolean warning. A rejected legacy layer without a fallback yields no effective default plus the warning. A blank effective default remains invalid. All 220 control tests passed.

## Blank default regression

On `4eb5a39`, CLI and stdio MCP creation each completed a whitespace default and ran Build once in a disposable worktree. Discovery incorrectly returned `invalid` for Build. After removing the default check from named availability, all 226 control and setup resolver tests passed. The compiled fixture checks empty and whitespace defaults alongside valid names, duplicates and blank named commands. The default remains invalid while Build is available. Creation and grant logic are unchanged.
