# HAR-11 — Report creation Setup outcomes

## Affected files and ordered tasks

1. Extend the compiled transport fixture in src/main/control/workspaceSetup.test.ts (60–355). Verify real markers, observation and replay with the command in docs/cli/README.md (94–95).
2. Track lifecycle execution in src/main/workspace/index.ts (649–700) and control/workspaces.ts (180–260). Handle interrupted processes conservatively. Retain SEB-3 approval and snapshot checks.
3. Extend control/server.ts (660–790), monitor.ts and contracts/control/v1. Keep saved identity independent of Setup and persist only terminal metadata. Never send new fields to strict older clients.
4. Negotiate via harness-client after doctor, extend harness-protocol DTOs and normalize the MCP default alias before wire validation. Test with cargo test --workspace --locked from crates.
5. Document outcomes and review grants, retries, execution and sanitized responses against main.

## Execution strategy and bounds

Single-agent sequential implementation and separate review pass per request. High risk at the execution and local control boundaries. Planning limited to 30 minutes or 40 calls, stop after ten minutes without findings or two failed required lookups.

## Validation gate

Run bash ci/harness-gates.sh, Rust checks, compiled control tests and built Desktop script-group Playwright fixture with isolated data.
