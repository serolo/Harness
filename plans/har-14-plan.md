# HAR-14 safe remote archive

## Execution strategy

Sequential, single agent as requested. High risk in Git inspection, process lifecycle, grant checks and the database write. Named human security review remains external.

## Ordered tasks and acceptance

1. Harden the existing workspace.archive route in src/main/control/workspaces.ts (267 onward) and WorkspaceManager.archive (972 onward). Only idle clean verified checkouts qualify. Retain files, block scripts and active or uncertain cleanup, guard the final update. Exercise with node scripts/vitest-electron.mjs run src/main/control/workspaces.test.ts src/main/workspace/index.test.ts.
2. Enforce interactive policy, bind the request ledger and operation.watch to the project and client in control/server.ts (618 onward). Extend the compiled CLI and MCP registry with a keep-only wire guard. Test with cargo test --workspace --locked and cargo build --locked --bin harness in crates.
3. Extend control/workspaceSetup.test.ts with disposable cross-runtime archive and recreation cases. Run HARNESS_TEST_CLI="$PWD/crates/target/debug/harness" node scripts/vitest-electron.mjs run src/main/control and bash ci/harness-gates.sh. Document scope and limitations.
