# Phase 4 live CLI review

Reviewed the working tree on d6cb46d. Independent lint and type checks passed.

## Findings

- **Medium** — Task run returned the same runId and turnId. Session wait on this completed Codex task returned not_found. The manual chat lookup in src/main/control/sessionOps.ts excludes scheduler turns. Use task status with the task ID. Document this in help or provide task wait with scheduler ownership checks.
- **Low** — Session status returned completed for a pending structured question. Session wait returned needs_input with the correct question ID. Document the difference between provider completion and pending input in CLI help.

## Live evidence

- Registered a disposable Git checkout and created a current-workspace project context. Operation watch recovered creation and workspace watch replayed activity.
- Claude returned a login error. Watch and wait reported error. Codex successfully read the README and returned its first line.
- Listed a structured question and answered SQLite via stdin. The follow-up completed with usage. Duplicate answers conflicted before and after restart.
- Finish rejected a turn without visible output. After REVIEW_READY appeared, Finish preserved that text as completed. Resumed JSONL delivered sequences 2 through 9 once each. Stop on another live turn persisted interrupted. Stale stop conflicted.
- Seeded one saved task directly in the isolated database. Task run executed it, rejected overlap and persisted TASK_OK and done.
- Restarted Electron. The old cursor returned resync_required and a fresh completed snapshot. The saved task still reported done.

## Scope and security

No running instance or signing identity was available. Temporary Electron and Rust builds used an isolated socket, database, file grant and individually checked file confirmations. Live server, scheduler, agent and persistence paths ran locally. Signed peer verification, Keychain, native approval UI, successful Claude login and Tauri remain unverified. Stopped the instance, removed the CLI credential and moved the test directory to Trash.

## Live retest after both fixes — PASS

A fresh isolated Electron instance ran the updated Desktop handlers with a real Git checkout and Codex. As in the initial review, the temporary test builds used file credentials and per-request approvals. The saved task was seeded in the isolated database. Production signing, Keychain and native dialogs were outside this retest.

1. Task turn `01a2c521-753a-70e6-a58d-b470dc29057f` returned running and then completed through session status. The eight-event watch stream ended with the same completed result and usage as wait. A second wait after completion succeeded. Task status was done and the recorded response was TASK_OK.
2. Chat turn `01a2c521-b855-73d0-b169-a8c4d6a37c3b` returned needs_input through status, wait and watch. All three question IDs matched the explicit question in question list. After answering SQLite, status, wait and resumed watch returned completed without a question ID. The list cleared, duplicate submission returned conflict and the follow-up completed with “Got it, SQLite.”
