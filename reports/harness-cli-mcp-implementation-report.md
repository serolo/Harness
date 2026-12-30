# Harness CLI implementation report — Phase 1

Work is on `feature/rust-cli-phase1`. The [plan](../plans/harness-cli-mcp-plan.md) covers six phases. This change implements the first phase only. See the [CLI guide](../docs/cli/README.md) for installation and command examples.

## Implementation

| Task | Result | Evidence |
| --- | --- | --- |
| 1. Contracts | Implemented | Rust workspace under crates/, JSON schemas in contracts/control/v1, Clap, Tokio and Serde |
| 2. Listener and pairing | Implemented for packaged macOS Electron | src/main/control, private socket, matching code, opt-in approval, Keychain and signed peer checks |
| 3. Authorization | Implemented for project commands | Metadata, register and remove scopes with explicit project grants and mutation approvals |
| 4. Persistence | Implemented | Private atomic JSON state with hashed grants, bounded audit and seven-day request ledger. No SQLite migration. Disable before downgrade. |
| 5. Distribution | Partially verified | Native release command and macOS CI checks, install link and receipt repair. Apple Silicon unsigned bundle tested locally. Signed and Intel checks await release CI. |
| 6. Projects | Implemented with restrictions | Project list, get, add, clone and soft removal. GitHub HTTPS clone only, local Git metadata lookup, sidebar invalidation. Clone reports a final result without live progress. |

## Verification

- Repository gate passed including format, lint, typecheck, 2348 passing tests, three skipped, build, dispatch and dependency checks. Existing npm audit advisory reported 49 findings. No npm dependency changes.
- Scratch migration passed. Cargo formatting, Clippy with warnings denied, seven Rust integration tests and native release build passed.
- All 14 Electron control tests passed with the debug CLI configured. Coverage includes handshake, approval, replay, revocation, shutdown, invalid frames, real Git and SQLite operations and moved links.
- The same executable negotiated with the Electron control server and the read-only Tauri development adapter over disposable Unix sockets. The adapter advertised doctor and project.list and rejected unsupported operations. It is not wired into a production Tauri application.
- The unsigned arm64 Electron bundle contained Contents/Resources/bin/harness. With a minimal system PATH it printed version 0.1.0 and project clone help. No release was published.

## Security review and limitations

Named code-review agent review covered IPC, socket, credentials, Git and packaging. Follow-up review passed after fixes to signed peer validation, local discovery, clone deadlines, link repair and handshake testing. The referenced .Codex/rules directory was absent. No renderer Node access or preload changes. Debug fixtures isolate home and bypass Keychain and signing checks. Real signed pairing, authenticated live clones, Intel execution and the production Tauri runtime remain unverified.

Before promotion, run the signed install → pair → add twice → restart → list → revoke flow on both supported Mac architectures. Retain the migration's production restrictions until a Tauri listener owns equivalent authorization, operations and lifecycle handling.

## Phase 2 — Workspace lifecycle

Phase 1 was committed locally as `42faa12`. Phase 2 extends the Rust client, protocol, CLI, schemas and Electron control host. See the [workspace examples](../docs/cli/README.md#workspaces).

- Task 7 adds project-scoped list, get and creation from a manual base, Jira, same-repository PR or the current checkout. Name overrides apply per request. PR creation checks the approved head. Forks are refused.
- Task 8 reuses Desktop preparation, saved scripts, readiness and process tracking. Creation reports bounded progress in the CLI and sidebar. A durable workspace ID lets interrupted requests return remediation without repeating setup.
- Task 9 adds explicit navigation and a time-limited archive preview. Changes to checkout identity, dirty paths and process state invalidate approval.

### Verification and security review

The Rust release binary printed workspace help. Cargo formatting, Clippy and 11 Rust process tests passed. Electron tests with the debug CLI enabled passed with 2,362 successes and three skips. Tests cover branch collisions, integration failures, rejected forks, setup failures, duplicate requests, interrupted setup and archive conflicts.

The phase2_review agent reviewed Git execution, process ownership and archive approval. Follow-up passed after fixes including restricted hooks, effective worktree filter checks and expanded dirty paths. The shared IPC change appends a progress event. No preload or database schema changes.

The Tauri adapter exercises read-only workspace operations and rejects unsupported writes. Tests used disposable sockets, real local Git and SQLite, and simulated external integrations. Signed macOS pairing, live Jira and GitHub accounts and a production Tauri listener remain unverified.

All blocking repository gates passed, including the Electron build and dependency verification. npm audit reported non-blocking findings.

## Phase 3 — Chat management and instructions

Phase 2 was committed locally as `c3dd921`. See the [chat guide](../docs/cli/README.md#chats-and-instructions) for pairing and examples.

- Task 10 adds manual chat list, create, get, rename, fork and close. Existing context columns store provider and model defaults. No schema migration is needed.
- Task 11 shares the manual start service between Desktop IPC and CLI submissions. Desktop owns accepted turns after the client disconnects. Chat grants separate metadata, mutations, submission and history. The retry ledger binds acknowledgements to the project.
- Task 12 validates plain text and returns paginated, chat-scoped user and assistant history without acknowledging badges. Internal knowledge text is filtered after joining deltas.
- Task 13 routes external turns through a sequenced main-process sink and the existing chat store. Snapshot repair waits for pending finalization and ignores stale snapshots. Tab invalidation preserves selection. Session status uses the active supervisor and stored turn.

### Verification and limitations

The 226 focused checks passed with the debug CLI enabled. Coverage includes socket disconnect, concurrent attempts, restart replay, provider failure, fork consumption, SQLite reopen across two tabs, hidden text filtering and stale snapshots. The full suite passed 2,379 tests with three skips. Rust formatting, Clippy, 16 process tests and the release build passed. The release binary displayed chat, send, fork and history help.

The review3 code reviewer passed the IPC, privacy and lifecycle follow-up after fixes for hidden knowledge text, stale streaming snapshots and replay after loss of project access. New shared IPC declarations are append-only. The preload is unchanged. The referenced .Codex/rules directory was absent.

Provider execution was simulated. Live signed macOS pairing and end-to-end execution with real provider credentials remain unverified. The disposable Tauri adapter advertises chat list and get only. Electron owns live writes. Session waiting and MCP tools remain in later phases.

All blocking repository checks passed, including the Electron build. The dependency audit remains advisory.

## Follow-up on the Phases 1–3 review

The three [review findings](harness-cli-mcp-review.md) were reproduced before the fixes. The independent test author verified the initial failures. The workspace and chat implementations were reviewed again by `cli_review`, which passed all three changes.

- PR creation previews the resolved repository, commit and setup plan. It rechecks them after approval and still verifies the fetched head at checkout.
- Archive records its durable reservation after preview validation and before mutation. Denials and stale previews allow same-key retries across restarts. An uncertain mutation still blocks automatic replay.
- Desktop restores the session owner for unseeded chats. Main checks provider and session identity before preparation and launch. Explicit provider changes start fresh with bounded transcript recovery.

No migration, new credential storage or renderer privileges were needed. The regression suite uses simulated GitHub and agent responses. The nine initial regression cases passed in a 194-test focused run. Rust formatting, Clippy and 16 integration tests passed.

A tenth regression reproduced hidden knowledge in cross-provider recovery. Filtering after joining deltas fixed it. All 199 focused tests and the final blocking repository gates passed, including the Electron build. The npm audit findings remain advisory.

## Phase 4 — Monitoring, questions, interruption and tasks

Based on local commit `d6cb46d`. The Rust CLI and v1 contracts now support turn wait/watch, workspace and creation watch, stop/finish, question list/answer and saved task list/status/run. Electron provides the operations. The Tauri development fixture remains read-only and capability checks reject unsupported commands. MCP tools follow in Phase 5.

### Acceptance and evidence

- Cursor-based polling returns only metadata. Channels retain 128 events each across up to 256 targets. Tests cover independent subscribers, overflow, restart, terminal usage, snapshot races and disconnects.
- Separate stop and finish grants target the current manual turn. Tests cover startup cancellation, stale approval and preserving a visible response.
- Desktop and external replies compete for one durable claim. Inferred prose requires explicit opt-in. Tests cover stale answers, permissions, sensitive text split across deltas and concurrent responses.
- Existing scheduler claims protect saved tasks. Tests cover overlapping runs and stale Desktop completion after a new run claim.

### Security review and limits

The Phase 4 security review covered the local socket, IPC, DB migration, provider control and scheduler. Follow-up review passed after checking adjacent prompt text, removing a duplicate initial watch snapshot and guarding Desktop completion against state changes. Sensitive language filtering is heuristic. Desktop confirmation remains required. Migration 0029 adds only question claim IDs and follow-up references. Preserve the table on rollback. An ambiguous launch keeps the claim to avoid duplicate execution.

Verification used isolated sockets and simulated hosts. No signed production host or live provider was used. Rust integration tests passed (21), as did the final focused Electron run (673). The CLI guide contains command examples.

All blocking repository gates passed, including format, lint, typecheck, Electron production build, dispatch isolation and dependency verification. Vitest passed 2,413 tests with 3 skipped. The npm audit remains advisory.

## Phase 4 follow-up — Session observation

The live review found a task turn that session wait could not resolve and a pending question that session status reported as completed. Both cases failed in Electron regression tests before the host changes.

- Session status, wait and watch now use the same snapshot. A pending structured question supplies its ID until answered. Status exposes metadata only.
- Scheduled turn lookup checks the saved task's current turn and workspace before and after finalization. Superseded, unowned and meta-run IDs do not qualify. Chat history and manual interruption remain separate.
- The Rust client and response schema allow scheduled status without a chat ID. CLI process tests exercise both response shapes. Scheduler and chat tests cover project access, replacement during finalization, manual control denial, running and completed tasks, and answers clearing pending input.

No new migration, renderer privileges or access scopes were required for these fixes. Verification used the Electron test database and local socket fixtures, without a new live provider run.

The follow-up security review passed. All blocking repository gates passed, including the production build. Electron ran 2,416 passing tests with 3 skipped. All 23 Rust process tests passed, along with formatting, Clippy and both Rust builds.

## Phase 5 — MCP over stdio

Based on local Phase 4 commit `7d2770d`. The Rust executable now hosts `harness mcp` through `harness-mcp` and pinned rmcp 3.17.1. The 18-tool registry maps v1 schemas to the shared client. No new Desktop listener, shell execution, renderer bridge or migration is required. Existing internal MCP servers remain separate.

### Security and compatibility

The Phase 5 security review covered transport, grants, credentials, filesystem access, child environment and tool dispatch. It found no blocking issue. The review identified duplicated transcript content. Text previews now stop at 8 KiB with a truncation marker while structured results retain the complete response. The referenced `.Codex/rules` directory was unavailable.

Opt-in doctor discovery returns authenticated scopes. Older clients retain the original handshake. Calls refresh grants and Desktop checks access again. The Tauri development adapter advertises metadata for synthetic grants only. Real tokens and mutations remain unsupported there. Disconnect the MCP client and revoke the Desktop grant to disable access.

### Client evidence

- macOS 15.7.5, Apple Git 2.50.1, Harness CLI 0.1.0. Configuration commands were tested in temporary directories.
- Codex CLI 0.180.0-alpha.5.1 listed the synthetic Local demo project, sent a message to a test chat and waited for completion. The noninteractive smoke run preapproved only the test server's send_message tool for that invocation.
- Claude Code 2.1.200 reported a connected stdio server. Claude Code was signed out and could not run an authenticated workflow.
- The independent TypeScript SDK exercised the debug binary with disposable socket responses. The release executable initialized without a host, exposed no tools and returned a structured unavailable error. No valid macOS signing identity was present. Signed bundle, production Keychain and authenticated Claude checks remain outstanding. The migration-only tauri:compare script is absent from this branch.

All blocking repository gates passed with the debug CLI enabled. Vitest passed 2,428 tests including 11 independent MCP SDK cases, with 3 skipped. The advisory audit reported 49 dependency findings. Rust formatting, Clippy, 24 process tests and release builds for Apple Silicon and Intel passed. The Rust adapter test verified that synthetic Tauri metadata discovery disappears after revocation.

## Phase 6 — Batch orchestration

Based on local Phase 5 commit `0d7add0`. The Rust CLI and MCP server share seven v1 operations. Electron owns approval, persistence, scheduling and Codex execution. The read-only Tauri fixture still rejects unsupported writes. No renderer bridge or database migration was added.

The private journal stores normalized instructions, project IDs, deadlines, attempt IDs and workspace/chat/turn checkpoints. The grant owner must approve execution in Desktop. Revocation interrupts owned children. Startup never launches them. Resume reconciles saved turns and requires explicit approval. A partial checkout stays on disk for manual inspection. Disable CLI access to stop admission and preserve worktrees.

### Phase 6 security review

Reviewed local socket grants, plan binding, checkout allocation, credential isolation, question claims, process ownership and the Rust MCP boundary. The independent review identified competing workspace allocation and incomplete question-chain validation. Both passed re-review after serialization and bounded same-chat traversal. Additional checks cover journal failure, expired-owner eviction, incomplete checkout reuse, fail-fast question retention and waiting for provider exit. The checkout queue is shared by batch clients. The provider cap remains two by default.

### Evidence and limits

- 300 focused Electron tests passed across 24 files with the debug CLI enabled. Three Jira fixtures exercised two slots, independent work, question handling and failed-item retry. Additional tests cover restart, cancellation, recursion rejection, a real local control socket and a scripted Codex process using the supervisor and database.
- The independent TypeScript MCP SDK exercised the Rust stdio binary against a simulated Desktop socket. Rust formatting, Clippy, 26 process tests, two protocol tests and release builds for Apple Silicon and Intel passed.
- A local Codex 0.180 alpha smoke test used a loopback model fixture and disposable repository. Both profiles denied outside reads, Git metadata writes, network and socket access. Only the write profile allowed workspace edits. No subagent tools were offered.
- Batch execution requires compatible macOS Codex exec permissions. Questions use a constrained final response format without MCP access inside the child. No live Jira tasks, paid model sessions, signed packaged Desktop runs or production Tauri runs were used for this phase.

The full repository gate exited successfully, including the production Desktop build. Electron passed 2,469 tests with 3 skipped. The advisory npm audit reported 49 findings, including 7 critical.

### Phase 6 live review follow-up

The [Phase 6 review](harness-cli-phase6-review.md) records the live CLI and MCP exercises and subsequent fixes. Recovery now tracks answer chains per branch, separates pending questions from retryable failures and protects dependencies when a question is displaced. Manual turns require explicit Desktop consent to switch to project permissions. Batch checkout preflight rejects incompatible Codex configuration before worktree creation. CLI and MCP expose the remediation.

Rust formatting, Clippy with warnings denied, 26 process tests, three protocol tests and both macOS release targets passed. An isolated Electron smoke test verified the checkout refusal and absence of persisted workspace, chat and turn records. The independent security recheck passed.

The final repository gate passed with 2,489 tests passing and three skipped, including all 11 Desktop batch tests. The dependency audit remained advisory.
