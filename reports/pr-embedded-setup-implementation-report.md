# Embedded PR workspace setup

Implemented [the plan](../plans/pr-embedded-setup-plan.md) sequentially on top of the pending setup PATH changes.

- WorkspaceManager now runs setup after PR checkout through the regular creation stream. It provides port and folder reuse metadata and can save a successful dependency snapshot.
- Removed the implicit PR setup step from the IPC handler, setup runner and terminal tab mapping. The renderer creation store no longer navigates to Terminal. Explicit named scripts keep their own run tabs.
- Updated the workspace rules and folder reuse documentation. Replaced the former PR handoff expectations with tests for one setup invocation, streamed output, readiness and an empty startup selection.

## Evidence

Both new regression checks failed before the change and passed afterward. All blocking gates passed using Git 2.50.1 with 2,283 tests passing and 3 skipped. The advisory audit reported 51 findings.

A built Electron test used a temporary local Git origin with a PR ref and simulated GitHub account and PR list responses. The actual dialog, checkout, setup and embedded output ran for success and nonzero exit. Both outcomes stayed in the creation panel without a Project setup tab.

## IPC, process and workspace review

The main process still resolves project commands and validates explicit startup names. Checkout precedes setup and a failed script prevents readiness. No new IPC, renderer privileges or schema changes. Human review remains pending.
