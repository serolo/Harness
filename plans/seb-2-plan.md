# SEB-2 saved scripts

## Execution Strategy

Sequential single agent per request. High complexity because Desktop and two clients share authorization and PTY ownership.

1. Mirror src/main/ipc/register.ts:1763 and terminalActions.ts:8 in a shared PTY execution tracker. Limit targets to saved custom actions and complete groups. Attach Desktop run tabs without respawning. Validate with npm run typecheck if available, otherwise node_modules/.bin/tsc -b.
2. Extend src/main/control/server.ts:797 and grantPolicy.ts:54 with explicit scopes, preview revalidation and ledger results. Validate with node scripts/vitest-electron.mjs run src/main/control/server.test.ts.
3. Mirror crates/harness-protocol/src/lib.rs:167 and harness-mcp/src/registry.rs:393 in schemas and clients. Validate with cd crates && cargo test --workspace --locked.
4. Prove discovery, group concurrency, scoped stop, retries, failure, expiry and approval with isolated fixtures. Document commands and run npm run check and bash ci/harness-gates.sh plus Rust gates and fixture smoke.

Require human review of process ownership and renderer boundary. No live profiles or subagents.
