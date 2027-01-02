# HAR-10 Setup discovery

## Ticket and acceptance
Expose read-only project Setup metadata to granted CLI and MCP clients. Preserve exact names and order, distinguish absence from invalid settings and denied access, and disclose no bodies or environment. Creation must re-resolve stale selections.

## Affected files and ordered tasks
1. Follow src/main/control/workspaces.ts (lines 78–88) and settings/projectStore.ts (26–35) for preview and workspace/setupSteps.ts (21–70) for validation. Surface rejected layers and ambiguous names safely. Validate with node scripts/vitest-electron.mjs run src/main/workspace/setupSteps.test.ts src/main/control/workspaces.test.ts.
2. Mirror workspace.list in control/server.ts (93, 790), grantPolicy.ts, contracts/control/v1, harness-protocol, harness-client, harness-cli and harness-mcp. Validate with cargo test --workspace --locked and cargo build --locked --bin harness in crates.
3. Exercise compiled transports in control/workspaceSetup.test.ts and mcp.test.ts. Document in docs/cli/README.md and src/main/AGENTS.md. Run HARNESS_TEST_CLI="$PWD/crates/target/debug/harness" node scripts/vitest-electron.mjs run src/main/control.

## Execution strategy
Medium complexity with sensitive settings. Single agent sequential implementation, tests and separate acceptance review as requested. No delegation. Use disposable fixtures only.

## Execution bounds and validation gate
Plan budget 30 minutes or 40 calls. Stop planning after ten minutes without findings or two failed dependency lookups. Run bash ci/harness-gates.sh and review the final diff against origin/main.
