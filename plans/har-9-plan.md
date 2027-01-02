# HAR-9 existing workspace Setup

## Affected files and ordered tasks

1. Mirror workspace.create in contracts/control/v1 and crates/harness-{protocol,client,cli,mcp}. Add strict workspace.setup and return an operation ID. Check with cargo test --offline --locked -j 2 from crates.
2. Reuse src/main/workspace/index.ts lines 649–699 and setupSteps.ts for lifecycle and named commands. Serialize conflicting Desktop entry points. Validate the checkout, settings and ownership across approval.
3. Extend src/main/control/server.ts lines 620–698 and 875–934 for grant-bound observation and durable replay. Watch socket EOF until admission. Test via the compiled client and disposable Electron database.
4. Review process execution, authorization, checkout identity and data exposure. Document usage and results.

## Execution strategy

Sequential single agent per user instruction. High complexity due to asynchronous approval and child lifetime. Bound planning to 30 minutes or 40 calls, stop after ten minutes without progress or two failures of a required lookup.

## Validation gate and acceptance

Run bash ci/harness-gates.sh and targeted fixture tests. Verify default and ordered named execution, readiness, safe failure, skipped and unknown results, denial, stale requests, replay, disconnect and workspace isolation.
