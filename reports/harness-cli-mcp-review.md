# Harness CLI review, Phases 1–3

## Verdict

The original review found three blockers. Follow-up review by `cli_review` passed all three fixes. Reviewed Phase 1 at `42faa12`, Phase 2 at `c3dd921` and the local Phase 3 changes. The normal manual workflow worked.

## Original findings (resolved)

| Severity | Location | Evidence and recommendation |
| --- | --- | --- |
| High | src/main/control/server.ts:539 and src/main/control/workspaces.ts:90 | Code review found PR approval precedes resolution of the head. The checkout checks the fetched SHA against the resolved one, but setup may execute a revision the user never reviewed. Resolve first, show repository, SHA and setup steps, then reject a changed head. Test a push during approval. |
| High | src/renderer/features/chat/ChatPanel.tsx:1606 and src/main/harness/startManualTurn.ts:93 | Code review found a chat created without an agent can receive a first CLI message using Codex, then reopen with a Claude default. The latest provider is gated on initialHarness while the session ID is reused independently. Restore the durable session owner and check provider compatibility in main. Test both provider directions. |
| Medium | src/main/control/server.ts:523,549 and src/main/control/workspaces.ts:294 | Reproduced with CLI. Deny archive, then retry the identical request ID. Exit 3 denied becomes exit 1 outcome_unknown. A new ID succeeds. Release reservations after known pre-mutation failures. Retain uncertainty once side effects are possible. |

## Command evidence

The release binary reported 0.1.0. Doctor with auto-start disabled returned unavailable. No live listener was available. For the authenticated smoke run a temporary copy of the debug client used a disposable file for its fixture credential because the stock debug fixture refuses credential storage. A Vitest host ran the Electron control server on a Unix socket with real SQLite, Git and the workspace manager. Approval, navigation, notifications and provider execution were simulated. Temporary harness files and credentials were removed.

- Phase 1 exercised doctor, pair, project add/list/get and removal after archive.
- Phase 2 exercised an isolated manual checkout with setup disabled, list/get/open and archive. The open callback was stubbed. No live PR, Jira or clone was attempted.
- Phase 3 exercised create/list/get/rename, stdin submission, retry, session status, history and close. Two sends with the same ID returned one turn and one stored prompt/reply pair.

## Boundaries and verification

The CLI reviewer checked IPC, process launch, Git, stored grants and chat ownership. Lint and typecheck passed. The referenced .Codex/rules directory was absent. The Rust suite passed all 16 process tests. Tauri evidence covers synthetic reads and rejection of unsupported operations. Signed peer identity, Keychain persistence, live provider sessions and Tauri writes remain unverified. The v1 contract directory contains schemas but no golden request and response fixtures.

The targeted Electron control, workspace, supervisor and ChatPanel run passed 334 tests with two skipped.
