# Plan: Harness CLI and MCP server

## Ticket / Feature

Let an authorized local client such as Claude Code, Codex or a shell script register projects, prepare workspaces, give instructions to agents, manage conversations and coordinate tasks under Harness Desktop's control.

Proposal against v0.0.15 (27fe8a5). Complexity high. Commands, limits and paths for new modules are proposed contracts. No implementation is included.

**First useful release:** phases 1–3 support repository → workspace → chat → instruction → saved reply. Phase 4 adds interactive control, phase 5 exposes MCP and phase 6 adds supervised automation. Each milestone should ship independently behind opt-in settings.

### Example target workflow

Pair in Desktop once. Use returned IDs instead of scraping names. This example uses jq only for illustration.

```sh
set -eu
project=$(harness project add "$HOME/src/example" --json | jq -er .data.projectId)
workspace=$(harness workspace create --project "$project" --jira EX-123 --wait --json | jq -er .data.workspaceId)
chat=$(harness chat create --workspace "$workspace" --name "Review" --agent claude --json | jq -er .data.chatId)
turn=$(printf '%s\n' 'Inspect the change and propose a test plan.' | harness chat send --chat "$chat" --stdin --request-id example-123-review --json | jq -er .data.turnId)
harness session wait --turn "$turn" --timeout 600 --json
harness chat history --chat "$chat" --last 1 --json
```

A successful submission means accepted. Callers inspect terminal status and pending questions before continuing. Send an introduction as the first user message. Clients cannot forge assistant messages, set system instructions or inject privileged context.

## Tauri migration contract — applies to all six phases

Build one standalone Rust executable (CLI and MCP server) with two Desktop adapters. Clients depend only on the versioned local protocol. Switching Desktop must preserve command syntax, MCP tool names, IDs for migrated resources, pagination semantics and errors. No Electron imports, Tauri invoke calls, WebView dependency, native SQLite bindings or private sidecar frames in the client.

Migration baseline inspected at `c120d48` on the Tauri worktree. Read `spikes/tauri-dev-shell/AGENTS.md`, `src-tauri/src/broker.rs` within that shell and plans Tauri 05, 11, 12 and 34 on the migration branch before coding. Recheck current ownership at integration. This shell is disposable and production promotion remains blocked there. Use synthetic data and disposable profiles for parity. Never enable production access through the spike.

### Host adapters and phase gates

1. **Foundation.** Define language-neutral JSON schemas and golden request, event and error fixtures under `contracts/control/v1/`. Run them through TypeScript and Rust decoders before freezing v1. Prove the same signed native Rust binary can run doctor and list fixture projects against both hosts. Electron registers in main. For Tauri prototype a Rust-owned listener behind a test flag, dispatching to the existing authorized Rust or Node owner. Keep broker secrets internal. If an owner is missing, return `unsupported_capability` before side effects. Keep the external listener separate from renderer IPC.
2. **Workspaces.** Respect launcher-owned paths, owner checks and single-use archive previews. Compare create, ready, retire and lost-reply outcomes. Never expose private paths or enable live Jira or PR writes using synthetic parity as evidence.
3. **Chat.** Map tab, fork, history and send to the active host's conversation owner. Exercise concurrent first sends and seed isolation with offline fixtures. Advertise live provider execution separately. No second recorder or independent turn store.
4. **Control.** Normalize lifecycle events and cancellation at the adapter. Test window retirement, lost sidecar, stale answers and restart. Invalidate old subscriptions and cursors on instance change. Re-read durable state before resuming. Disable unavailable scheduler and finish operations.
5. **MCP.** Use one stdio configuration for both hosts. Discover the intersection of host features and grants. Refresh tools on reconnect or require a new session. Revalidate every call. Compare CLI and MCP results for supported methods and explicit denials for unavailable ones.
6. **Automation.** Preflight the entire manifest against active capabilities before creating resources. Pin runs to one owner. Pause on runtime change and require explicit reconciliation before resuming. Never launch Electron to fill a missing Tauri capability.

### Cutover and rollback

Use one private discovery record per profile with runtime, protocol, instance and endpoint. Publish atomically only after exclusive profile ownership and recovery. If both apps are installed, launch only the configured owner. Fail closed on ambiguity. Test contention, upgrades and downgrade with the same client binary. Quiesce submissions, drain or explicitly cancel work, close the old listener and release ownership before switching. Re-pair per host. Preserve revocations and ledger evidence through approved migration paths or quarantine uncertain requests for manual reconciliation. Never reuse credentials or replay writes across a switch. Roll back only to a compatible profile or verified snapshot.

## Affected Files

The Electron paths and Vitest commands below describe the existing adapter. Keep shared policy and contracts independent of Electron. Assign Tauri adapter files in the migration worktree after confirming service ownership. Do not copy the spike into production.

### Read before implementing

Line references are baseline anchors. Recheck them before each phase.

| File | Pattern or constraint |
| --- | --- |
| `src/main/index.ts:407,1191,1244–1264`, `src/main/AGENTS.md` | Startup reconciliation, single instance, scheduler and will-quit ordering. |
| `src/main/meta-harness/control-broker.ts:135–211,309–325`, sibling `proxy-client.ts:67–87` and `mcp-stdio.ts:48–134` | Socket authentication, redaction and MCP SDK. Keep coordinator credentials private. |
| `src/main/ipc/register.ts:1486–1605,1677–1972,2571–2621,2700–2765,2779–2915,4026,4175` | Project, workspace, turn, context and task handlers. |
| `src/main/workspace/AGENTS.md`, `src/renderer/features/sidebar/NewWorkspaceDialog.tsx:599–640`, `src/renderer/stores/workspaceCreation.ts:35`, sidebar `hooks.ts:128` | Setup intent, naming, progress, creation and selection. |
| `src/main/harness/supervisor.ts:260,468–595,755–815,938–1045`, `src/main/harness/turns.ts:206`, `src/renderer/features/chat/useChat.ts:215–278` | Context ownership, recorder, completion and busy state. |
| `src/main/question-mcp.ts:21–59`, `src/main/meta-harness/index.ts:113–142,317–421,596–747`, `src/main/{meta-harness,delegation}/AGENTS.md` | Question schema, child isolation, authorization and cleanup. |
| `electron.vite.config.ts:28–38`, `electron-builder.yml:17–26`, `package.json:27–33`, `scripts/migrate.ts:1–16` | Bundle entries, installed resources, existing MCP SDK and scratch DB runner. |

### Modify

- Extract reusable operations from `src/main/ipc/register.ts` incrementally. Keep IPC sender checks, stream framing and typed errors. Wire service lifetimes in `src/main/index.ts`.
- Append narrow settings, grants and event types to `src/shared/ipc.ts`. Use the existing generic typed bridge in `src/preload/index.ts` and `src/renderer/ipc/index.ts`, testing both ends. Never expose Node, a socket or a generic control relay to the renderer.
- Update workspace creation, sidebar, chat stores, Settings, packaging, CI, README and nearest AGENTS.md files. Use npm and package-lock.json for Desktop JavaScript dependencies. Use Cargo and a committed workspace Cargo.lock for Rust.
- Register each additive migration in `src/main/db/migrations/index.ts` through the `scripts/migrate.ts` runner. Pick the next free number at implementation time (0028 is reserved). Include upgrade fixtures and rollback notes with each change.

### Create (proposed)

- `src/main/control/` for listener, grants, audit, request ledger, operations, subscriptions and adapters to existing services.
- `src/shared/control/` for pure DTOs, errors, capability names and method definitions. Keep runtime dependencies outside preload and the shared graph.
- `crates/Cargo.toml` and `crates/Cargo.lock` for a dedicated Cargo workspace independent of the disposable Tauri shell. Pin a tested Rust toolchain and minimum supported version in Phase 1. Keep compiler requirements compatible with the migration branch.
- `crates/harness-protocol/` for Serde DTOs, version negotiation, capabilities, errors and event envelopes. No Desktop or transport dependencies. Tauri can consume it as a path dependency. Keep JSON schemas authoritative and test both Serde and Electron TypeScript against identical valid and invalid fixtures.
- `crates/harness-client/` for Tokio socket I/O, bounded framing with serde_json, connection discovery, OS credential lookup, typed calls, deadlines and subscriptions. Both frontends use this library. Neither owns Desktop services.
- `crates/harness-cli/` for the sole binary target `harness`, Clap subcommands, stdin, output formatting, exit codes and dispatch to the MCP library.
- `crates/harness-mcp/` for the Rust MCP SDK (`rmcp`), stdio lifecycle and tool mappings. Depends on client and protocol, never the CLI parser. Add in Phase 5. Keep the existing internal TypeScript MCP servers separate.
- `crates/harness-cli/tests/` for executable tests, an isolated packaged-app fixture and `docs/cli/` for reference and client examples.

## Architecture and contracts

```text
Terminal or agent -> harness command ─┐
MCP host -> harness mcp (stdio) ──────┴─> authenticated socket -> host policy
Electron UI -> typed preload -> validated IPC ─┐
Tauri UI -> authorized commands ────────────────┴─> respective host operations
                                                                   | services / recorder
                                                                   + authorized events
```

Desktop owns Git, files, credentials, PTYs, SQLite, scheduling and agent execution. No direct client DB access. Allowlist methods and fields per transport. Share operations below authorization. Desktop permissions never imply an external grant.

- **Protocol v1.** Private Unix socket on macOS. Bounded newline-delimited UTF-8 JSON. Negotiate major version, instance ID, features and limits. Authenticate before returning data. Reject malformed frames, incompatible versions, unknown methods and extra fields. Proposed limits: 1 MiB/frame, 256 KiB/prompt, 100 rows/page, 5s handshake, 30s ordinary RPC. Bound clients, queues and rates.
- **Output.** Human-readable by default. `--json` emits one result, `--jsonl` emits framed events. Diagnostics to stderr, no color or prompting for machines. Global flags include `--help`, `--version`, `--timeout` (seconds), `--no-start` and `--request-id`. MCP stdout is SDK-only.
- **Example success** `{"version":1,"ok":true,"requestId":"r1","data":{"turnId":"t1","state":"accepted"}}`
- **Example rejection** `{"version":1,"ok":false,"requestId":"r1","error":{"code":"chat_busy","retryable":true,"message":"Chat already active"}}`
- **Exit codes.** 0 success, 1 execution failure, 2 invalid arguments, 3 denied or pairing required, 4 missing resource, 5 conflict, 6 timeout, 7 unavailable or incompatible, 130 local cancellation. Include IDs on timeout. Separate pending input from failure.
- **Identity.** Project → workspace → chat (durable context) → turn. Provider session IDs remain private. Resolve labels within the granted parent, reject ambiguity and never silently target the focused tab. Recheck ownership, lifecycle and grant immediately before execution.
- **Retries.** Atomically reserve writes by client, method and request ID. Store status, resource IDs and keyed payload fingerprint without extra prompt copies. Same input returns the prior operation, changed input conflicts. Associate created IDs transactionally where possible. Reconcile uncertain outcomes by ID or report `outcome_unknown` after restart. Never blindly replay a prompt, checkout, task or removal. Document retention (proposed seven days).
- **Long operations.** Return an operation ID with `operation get|wait` available before streaming ships. Distinguish checkout creation from readiness and a terminal event from durable completion. Client disconnect detaches the observer. Explicit scoped cancellation is a separate mutation.

## Ordered Tasks

### Phase 1 — CLI foundation, authentication, installation and projects

1. **Freeze contracts.** Scaffold the protocol, client and CLI crates. Test Clap parsing, JSON output and exit codes against a fake Unix socket before connecting either host. Inventory IPC validation and errors. Create closed method schemas, scopes, output fixtures and parser tests. Implement `doctor` for versions, install location, connection and pairing status without secrets.
2. **Listener and pairing.** Default off. Start after startup reconciliation. Desktop shows client label, requested projects, scopes, expiry and a matching short code. Require positive acceptance. Keep credentials in OS-protected storage outside workspaces and issue revocable sessions. Never pass secrets through flags, logs, MCP config, child environments or renderer. Bind discovery to user and profile, verify owner, reject symlinks, use a 0700 directory and 0600 socket. Never unlink a live endpoint. Disable and host shutdown close subscriptions before DB teardown.
3. **Authorization.** Separate metadata, transcript, project registration, workspace creation, script execution, chat send, turn control, questions, tasks, archive and orchestration scopes. Default deny. Require Desktop approval for new roots, removals and privilege increases. Same-user unsandboxed agents can invoke installed utilities. Paths, environment flags and client names cannot prove identity. Require per-action approval for sensitive operations unless enforceable restricted credentials exist. No general shell or permission bypass.
4. **Persistence.** Add grant metadata, revocation, operation ledger and bounded audit entries recording time, client ID, method, target IDs, outcome and duration only. Provide Settings controls for review, expiry, disable and revoke. Recheck subscriptions on revocation. Fail closed if key storage or mutation reservation fails. Rollback disables listener, revokes keys and retains additive tables.
5. **Distribution.** Build the native executable for aarch64-apple-darwin and x86_64-apple-darwin in CI. Sign and verify each artifact before embedding it as a resource in either app. Test the installed binary on each architecture without Node, Cargo or Rust installed. Package independently of either Desktop runtime and verify signing and upgrades in both distributions. Keep fuses intact. Settings → Developer Tools installs and removes only owned user-local links, detects collisions, explains PATH and handles moved apps and upgrades. No sudo or shell profile edits. Start Desktop on demand once, respect `--no-start`, bound readiness retries.
6. **Projects.** Implement `project list|get|add|clone|remove`. Start with local Git repos. Canonicalize and deduplicate paths. Restrict clone destinations and transports, reject embedded credentials and arbitrary helpers. Reuse clone progress and inactive-project soft removal. Refresh sidebar without stealing focus.

**Exit:** clean install, pair, add twice, restart, list only granted projects, revoke and prove access stops. Test simultaneous launch, stale socket, oversized frames, wrong profile, traversal and redaction. Run `node scripts/vitest-electron.mjs run src/main/control` and `npm run migrate -- --scratch`.

### Phase 2 — Manual, Jira and PR workspaces (requires 1)

7. **Creation.** Provide `workspace list|get|create|open|archive`. Require one project and one source: manual base/branch, Jira key/URL or PR number. Default to isolated checkout. Explicit current-folder mode rejects incompatible sources. Resolve PR head SHA, repository and fork permissions in main. Resolve Jira via ACLI before Git and preserve immutable provenance. Apply validated name overrides or explicitly selected templates without changing Desktop preferences.
8. **Setup.** Share main preparation and progress across all sources. Distinguish omitted setup steps from an empty list. Resolve saved scripts from project settings, require setup authorization before repository code runs, preserve login PATH, dependency reuse, readiness and process ownership. Show bounded sanitized progress in CLI and embedded Desktop panel. No separate PR terminal. Return existing workspace ID and remediation on partial failure.
9. **Open and archive.** Explicit open uses workspace navigation. Preview dirty files, worktree ownership and active processes. Bind approval to a short-lived snapshot and recheck before removal. Refuse changed state. Preserve managed-root and orphan checks. Reconcile interrupted creation without automatic script replay.

**Exit:** exercise all three sources, branch collision, expired integration, untrusted fork, missing Yarn, setup failure, dirty archive and duplicate requests. Run `node scripts/vitest-electron.mjs run src/main/workspace src/main/control src/renderer/features/sidebar/NewWorkspaceDialog.test.tsx`.

### Phase 3 — Chat management and instructions (requires 2)

10. **Contexts.** Add `chat list|create|get|rename|fork|close`. Map chat ID to ChatContextsRepo, exclude scheduler tabs and distinguish an empty context from a resumed conversation. Map friendly agent names to installed Harness IDs. Persist optional default agent/model on the context through an additive migration if needed. Validate combinations against current availability. Never override the provider of an existing session silently. Require a completed eligible turn for forks. Refuse active close by default.
11. **Submission.** Extract the `turn:start` orchestration from register.ts into a main service with a main-owned sink. Route Desktop and external callers through the same project settings, model policy, preparation, knowledge lifecycle, ownership recheck, atomic fork claim and `startContextTurn`. Discard preparation on every rejected start. Preserve started-first buffering even on immediate exit. Return the actual turn ID. Reject a busy chat with its active ID when authorized. Defer automatic queueing until delivery semantics are explicit.
12. **Input and retrieval.** Accept exactly one positional message or `--stdin`. Prefer stdin for sensitive/multiline input. Reject empty, binary or oversized content. Start with plain text. Reject unsupported UI-only slash commands explicitly. Implement `chat history --chat ID --last N [--cursor C]` with stable chronological pagination and safe user/assistant fields. Use a chat-filtered projection from turns.ts. The existing `chat:history` clears needs-attention on read. External reads must never acknowledge a badge or include hidden prompts, tool internals or sibling chats.
13. **Desktop synchronization.** The sender currently owns streaming in useChat. Introduce a main event hub before accepting external writes. Bind accepted, delta and terminal events to workspace, context, turn and monotonic sequence. Feed the same store reducers for external turns. Deduplicate local stream plus broadcast, reload history on a gap, invalidate tab lists and busy state without selecting or opening windows. Keep the sink alive after CLI exit. Expose `session status --turn ID` backed by supervisor plus durable records.

**Exit:** send distinct instructions to two chats, disconnect the client, reopen Desktop and see exactly one prompt and response per chat. Retry a lost acknowledgement with the same key, race two senders, simulate provider startup failure and fork replay. Verify notifications and badge preservation. Run `node scripts/vitest-electron.mjs run src/main/control src/main/harness/supervisor.test.ts src/renderer/features/chat/ChatPanel.test.tsx`.

### Phase 4 — Monitoring, questions, interruption and tasks (requires 3)

14. **Observe.** Implement `session wait|watch`, `harness watch` for scoped workspace notifications and `operation watch` for creation. Support JSONL records with version, instance, cursor, scope IDs, sequence, type and allowed payload. Subscribe before reading a history snapshot, replay newer events and drop duplicates. Bound per-client buffers. A slow reader gets `resync_required` and a fresh snapshot instead of stalling the agent. Resume by cursor within the retained window. After restart, invalidate old cursors and rebuild from persisted history. Default watch omits text unless explicitly scoped.
15. **Wait semantics.** Map accepted → running → completed, interrupted or error. Expose `needs_input` as a derived state with the completed source turn and pending question ID. Report completion to waiters after durable finalization. Preserve actual usage and surface persistence failure. Timeout and Ctrl-C detach only. A restart uses existing interrupted-chat reconciliation; never silently resume. A turn may complete with open checklist items. No text or todo heuristics for successful termination.
16. **Controls.** Add `session stop --turn ID` and `session finish --turn ID` with separate grants. Revalidate exact current context and turn in main, including stopping and late-handle races. Never substitute a workspace-wide interrupt. Finish requires a visible answer and explicit human confirmation that child services may stop. Preserve the saved response, fire completion once and distinguish normal stop from manual finish. Exclude force-stop from initial public tools.
17. **Questions.** Share extraction, validation and formatting from `src/renderer/features/chat/Transcript.tsx:446–477,915–920,1232`, `QuestionCard.tsx:66–75` and `ChatPanel.tsx:1513`. Expose `question list --chat ID` and `question answer --question ID --stdin`. Give each group a stable ID bound to source turn, context and schema revision. Validate every selected option, multiplicity, required answer and free-text bound. Submit one ordinary follow-up through phase 3, only on the latest eligible non-streaming turn. Atomically claim the answer for all transports, including Desktop. Store the resulting follow-up ID; stale or competing answers conflict. Explicit structured requests first. Mark inferred prose separately and require opt-in. Never convert approvals, authentication or security prompts into answerable agent questions.
18. **Tasks.** Map `task list|status|run` to existing task ownership and `src/main/scheduler/index.ts:241–362`. Limit runs to approved saved definitions. Return task and run identities and respect workspace claims, overlap limits and scheduled history. Preserve task tabs independently of manual chats. No arbitrary schedule modification in this milestone.

**Exit:** tests cover reconnect mid-token, slow consumers, two subscribers, lost exit, cancellation during startup, stale turn replacement, duplicate answers, expired questions, concurrent UI submission, no automatic permission approval, task overlap and one notification. Run `node scripts/vitest-electron.mjs run src/main/control src/main/scheduler src/main/harness src/renderer/features/chat`.

### Phase 5 — MCP server and client integration (requires 4)

19. **Transport.** Implement `harness mcp` using Rust rmcp over stdio on the same Tokio runtime as harness-client. Pin a compatible SDK release and test initialization, tool schemas and cancellation with an independent MCP client. Do not spawn a shell per tool. Preserve the internal meta-control, delegation and question servers. Pair out of band; return a clear setup error when unauthorized. No surprise prompts on stdout. Use an absolute installed path in client configuration so GUI PATH differences are harmless.
20. **Tool mapping.** Maintain one explicit registry mapping each schema to exactly one service operation, scope, size bound, timeout and error mapping. Filter discovery by grant and reauthorize each call. Return structured results plus concise text for compatibility. Mark reads, mutations and destructive operations accurately. Treat returned repository and agent content as untrusted data. No generic execute, arbitrary IPC or raw token tool.

| MCP tools (proposed) | CLI equivalent | Access |
| --- | --- | --- |
| `list_projects`, `add_project` | project list, add | metadata; new root approval |
| `list_workspaces`, `create_workspace`, `get_operation` | workspace list, create, operation get | project-scoped; setup separately approved |
| `list_chats`, `create_chat`, `rename_chat`, `get_chat_history` | chat list, create, rename, history | chat metadata and transcript grants distinct |
| `send_message`, `get_turn`, `wait_for_turn`, `stop_turn` | chat send, session status, wait, stop | submit, observe and control separate |
| `list_questions`, `answer_question` | question list, answer | explicit question access |
| `list_tasks`, `run_task`, `get_task_status` | task list, run, status | saved definitions only |

Keep remove, archive, finish and grant management human-controlled in v1. Do not expose every CLI verb automatically.

21. **Client experience.** Document Claude Code, Codex and generic MCP client configuration with command = absolute launcher path and args = [`"mcp"`]. Verify client-specific syntax on supported versions before publishing examples. Provide troubleshooting for stale installation paths, unpaired clients, revoked grants and incompatible versions. Map cancellation to detaching waits, never cancelling an accepted turn implicitly. Long waits return a progress snapshot and IDs before host timeout.

**Exit:** launch the packaged executable with an SDK client and test initialize, discovery, validation, denied scope, send, bounded wait, reconnect, EOF and cancellation. Compare CLI/MCP responses against shared fixtures. Run `node scripts/vitest-electron.mjs run src/main/control` and demonstrate a read-only and a delegated workflow in both Claude Code and Codex with test credentials.

### Phase 6 — Multi-agent orchestration and automation (requires 4; expose MCP after 5)

22. **Plan a batch.** Implement `run plan --file batch.json`, `run start --plan ID`, `run status|wait|cancel --run ID`. Accept a bounded declarative manifest containing project IDs, workspace sources, provider aliases, instructions, dependencies, limits and failure policy. Reject cycles, conflicting branches, unknown fields, unsupported permissions and excessive fan-out before side effects. Dry run shows worktrees, script execution, providers, concurrency and approvals. Bind consent to the validated plan digest and recheck grants on start.
23. **Execute under existing ownership.** Reuse MetaHarnessService and scheduler reservations. Keep coordinators read-only, children one level deep, writable children restricted to provider-enforced workspace isolation. Reject unsupported combinations. Do not pass external credentials to child tools. Deny recursive control grants and nested batch creation. If an unsandboxed child can reacquire ambient CLI access, block unattended execution until that route is closed. Apply quotas in main across all clients, not just inside the batch. Start with two concurrent children and a configurable hard cap. Enforce time and turn budgets; label cost estimates as estimates.
24. **Recover and report.** Persist run → item → workspace/chat/turn mappings and checkpoints, reusing existing run records where possible. Reconcile after restart without duplicating work. Resume explicitly. Continue independent items on failure by default, block dependents, support fail-fast and retry failed items with fresh attempt IDs. Pause affected branches for questions. Cancellation revokes child grants, stops only owned work and retains worktrees. Summaries include outcomes, links, pending decisions and costs where available. Never automatically merge, push, publish or answer approval requests.

**Exit:** run three Jira fixtures with two slots, one question and one failed child. Demonstrate independent progress, retry without duplicate workspaces, restart, scoped cancellation, recursion rejection and retained worktrees. Run `node scripts/vitest-electron.mjs run src/main/meta-harness src/main/delegation src/main/scheduler src/main/control`.

## Execution Strategy

- **Task shape:** High complexity. Six dependent milestones share a privileged service boundary and a live session lifecycle.
- **Pattern:** orchestrator-workers, with sequential integration at each phase exit.
- **Agents:** lead owns integration, a main-process coder owns services, a Rust coder owns the CLI, client and MCP server, a frontend designer owns Desktop UI, a test-author owns independent integration fixtures, a code-review agent reviews privileged paths and a verifier reproduces each exit.
- **Orchestration:** use a team if enabled, otherwise parallel subagents where authorized or sequential work in the same roles.
- **Parallel decomposition and ownership:** lead alone edits harness-protocol, shared contracts, IPC registration, preload, migrations, packaging and dependency manifests. After each contract is fixed, split work between main services under `src/main/control` (also scheduler and meta-harness in phases 4 and 6), Rust clients under `crates/harness-{cli,client,mcp}`, and UI under `src/renderer`. Each owner writes colocated unit tests. The test-author can build black-box fixtures concurrently in the E2E suite. Integrate each operation before adding dependent commands. Review and verify after integration.
- **Rationale:** simultaneous clients need identical policy and state transitions. One contract owner and shared tests limit drift.

## Execution Bounds

Budget 30 minutes or 40 tool calls per implementation slice. Split large tasks into separately verifiable slices before starting. Stop after 10 minutes without a verified finding or two failed attempts at the same required dependency. Record the blocker, evidence, last passing check and remaining work.

## Validation Gate

Run from the repo root for every phase. The phase-specific Electron checks supplement these Rust and repository gates. Add the Rust commands to CI explicitly. Run the release build on both macOS targets.

```sh
cargo fmt --manifest-path crates/Cargo.toml --all -- --check
cargo clippy --manifest-path crates/Cargo.toml --workspace --all-targets --locked -- -D warnings
cargo test --manifest-path crates/Cargo.toml --workspace --locked
cargo build --manifest-path crates/Cargo.toml --release --locked --bin harness
```

```sh
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
```

Run `/verify` against an isolated Desktop profile and disposable repositories. Record OS, Git version, packaged app and CLI versions, command results, visible Desktop state and redacted audit evidence. If missing-object fixtures fail with Apple Git 2.39.5, compare with Fork's Git 2.50.1 and record both outcomes. Obtain a named security review covering local transport, grants, filesystem access, child environment and tool invocation. The referenced `.Codex/rules` files were unavailable in this checkout. Resolve their location before claiming compliance.

### Required migration evidence

For each phase run the same black-box client suite against both adapters with separate disposable profiles. Add scenarios to the migration branch’s `npm run tauri:compare` workflow and run Rust tests for touched crates. Record supported, unsupported and fixture-only methods separately. Compare normalized outputs, event ordering, side effects and error codes. An unsupported response passes only a negative test. Require packaged live parity for each advertised production capability before Tauri rollout. Keep migration promotion a separate decision.

## Rollout and rollback

Enable locally for maintainers first. Test upgrading an existing profile and running an older client against the new app. Expand access only after each phase exit passes. Track denied calls, duplicate submissions and orphaned turns using counts without message content. To roll back, disable new connections, disconnect clients, revoke grants and pause scheduling. Keep existing work visible in Desktop and allow explicit cancellation. Remove only installer-owned launchers. Preserve user data and worktrees. Verify older app compatibility against a copy of the upgraded profile before downgrade.

## Acceptance Criteria

- [ ] One signed native Rust binary per architecture provides both Clap commands and the rmcp stdio server without a separate runtime. Rust gates pass and both decoders agree on the v1 fixtures.
- [ ] The same CLI binary and MCP config pass both host suites without client changes. No cross-host fallback, duplicate writes or simultaneous profile owners during cutover.

- [ ] A fresh packaged install supports pairing and revocation. Unauthorized clients cannot read history, subscribe or mutate resources.
- [ ] Manual, Jira and PR workflows produce visible workspaces with stable IDs and no duplicates on retry.
- [ ] A first instruction and follow-up appear once in the correct Desktop chat. Reading history leaves unread badges intact.
- [ ] A disconnected client can recover status, answer a pending question once and distinguish a stalled turn from completed work. Stale answers and attempts to finish unrelated turns fail.
- [ ] Claude Code and Codex can discover and invoke the same permitted operations over stdio. Diagnostics never corrupt protocol output.
- [ ] A bounded multi-workspace run survives restart, isolates failures and prevents recursive delegation or implicit approvals.
- [ ] Each phase has passing regression tests, documented recovery steps, named review evidence and a passing full gate confirmed by `/verify`.
