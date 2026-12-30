# MCP availability during approval

[Plan](../plans/mcp-approval-plan.md)

## Execution and acceptance

Sequential reproduction, regression tests, implementation and verification. On macOS an unparented Electron dialog prevented a timer from running until the probe watchdog stopped it. The ownership assertion in desktop.test.ts failed before the change.

- src/main/index.ts resolves a window for each request and can reopen Desktop.
- src/main/control/desktop.ts presents a sheet. desktop.test.ts covers ownership, restore and denial on owner loss.
- src/main/control/compat.test.ts exercises authenticated discovery and reads on separate sockets during a pending write. A competing write receives conflict and the original write succeeds after approval.
- src/main/AGENTS.md documents the main loop constraint.

## Security review

Approval isolation and grant scope reviewed. Deny remains the default and cancel action. No change to protocol, renderer access, credentials or concurrent approval limits.

## Verification

The Rust-enabled control suite passed 148 tests. A disposable macOS Electron probe using the bundled Desktop control module served a real Rust CLI doctor request during a pending pairing sheet and returned denied on cancellation. Two early automated cancellations hit the probe teardown watchdog. Waiting for the sheet to finish opening before cancellation let the probe exit cleanly. The native probe used an unpaired fixture. Authenticated scope checks ran separately over test sockets.

Full repository gates passed including the build and 2,492 tests with 16 skipped. Advisory npm audit reported 49 findings including 7 critical. No dependency changes.

In a follow-up packaged macOS review, Codex listed projects and workspaces while a workspace approval remained open. Five fresh MCP connections each discovered 12 tools and read the project. A competing approval returned conflict. A separate Codex turn completed and its reply was retrieved through MCP. The ad-hoc build used a test client pinned to the Desktop process with temporary credentials. Release signing and Keychain integration remain unverified in this review. Temporary access was disabled and the test project removed.
