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
