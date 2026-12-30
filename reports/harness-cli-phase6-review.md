# Review — Phase 6 CLI and MCP

## Follow-up review

**PASS for the four reported findings.** The independent security recheck covered batch ownership, permission handoff, answer recovery and checkout validation. Release signing, human review and the live integration limits below remain separate.

- Resume reconciles each branch independently. Failed or interrupted answers become retryable. Retry runs the original instructions in a fresh isolated attempt and never replays the manual answer.
- A manual message in a batch chat requires a separate Desktop confirmation, defaulting to denial. Project permissions can include tools, writes, network and delegation. Batch budgets and cancellation do not govern the manual turn. Use Stop in the chat.
- Chained questions retain their turn and question IDs. Displacing an unanswered question with another message cannot release dependencies, even before the first resume.
- Planning warns about incompatible local Codex configuration. Execution checks the pinned revision before checkout. An isolated Electron socket run against a Harness clone returned `codex_project_config` with remediation and created zero workspaces, chats, turns or additional worktrees.

The follow-up used automated test approvals and a debug control endpoint. The native confirmation was tested with a mocked dialog. The live Jira and model workflows described below were not repeated after the fixes.

## Original verdict

**FAIL for release readiness.** Core scheduling, cancellation and restart worked in an isolated live run. Question recovery and permission continuity need work.

## Findings

| Severity | File and line | Finding | Suggested fix |
| --- | --- | --- | --- |
| High | src/main/control/batches.ts 496–530, desktopBatches.ts 41–51 | A failed or interrupted answer leaves the original question claimed. Resume requires a completed answer and retry requires a failed run. The paused run has no retry path for that branch. | Distinguish pending, running and failed answers. Make failed follow-ups explicitly retryable without duplicating completed work. |
| High | src/main/control/questions.ts 68, chats.ts 281–305 | Answering starts a manual turn with project permissions. The approval prompt mentions project permissions, but batch isolation, budgets and cancellation no longer cover this turn. | Preserve batch ownership and permissions through follow-ups or require an explicit, clearly explained handoff. |
| Medium | src/main/control/batches.ts 525–530 | Any unanswered question prevents resuming other answered branches. | Reconcile per branch, retaining blocked dependencies only where needed. |
| Medium | src/main/harness/batchPolicy.ts 97–116 | The Harness checkout contains .codex/config.toml. Planning succeeded but execution failed with unsupported_capability after creating a workspace and turn. Retrying repeated the refusal. | Preserve the safeguard. Report a specific cause and preflight known incompatibilities where possible. |

The first three findings come from code review. The live test confirmed pending-question conflict and did not grant manual follow-up permissions or simulate a failed answer.

## Acceptance evidence

Tested the working tree based on 0d7add0 with Codex CLI 0.180.0-alpha.5.1, the Rust debug CLI, Rust MCP server, running Electron Desktop, SQLite and real Git worktrees. Used local clones of ai-workforce and Harness for smoke tasks only. Neither repository was treated as the implementation repository for the tickets.

- Retrieved W2BT-26921, W2BT-26918 and W2BT-25756 from Jira via the Atlassian connector. Verified their associations in Desktop's database. No Jira edits.
- CLI run `6971f9a4-00a9-44c2-a39d-184aa82818df` had two overlapping successful Codex turns, one producing a structured question. A third item failed closed. CLI and MCP agreed on the paused state and question ID.
- Codex started `d1557dd1-53a8-4ff1-a34f-369bf5956500` via MCP. CLI cancellation interrupted only that turn. MCP wait confirmed cancellation. The earlier run stayed paused.
- Retrying `784467cf-de52-40db-a98d-f007d4322ece` retained the workspace and chat, changed attempt and turn IDs, and preserved the configuration refusal.
- Stopped the isolated Desktop during `27d3dc47-d060-4873-88bf-0b24c7b69328`. After relaunch it was interrupted. Explicit CLI resume reused the workspace and chat. CLI wait and MCP read both confirmed completion.
- Codex completed ten MCP calls covering project, workspace, chat and question discovery, plan, start, status and wait. A separate MCP dry run created no checkout. All six worktrees were clean before test cleanup.

## Heightened-scrutiny paths and limits

The review covered local transport and grants, Git checkout, provider execution, workspace claims and question follow-ups. Format, lint and type checks passed. Human security review remains outstanding.

No signing identity, installed signed CLI or Atlassian CLI was available. A temporary copy of the built Electron entry point enabled the isolated control endpoint, supplied the retrieved Jira records and matched test approvals programmatically. A private test bridge supplied the scoped grant for the debug CLI. This did not exercise release signature verification, production Keychain pairing, interactive approvals or native Atlassian CLI access. No production Tauri run. The temporary Desktop, bridge, grants and clones were removed. No code was pushed.
