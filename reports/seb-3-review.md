# SEB-3 local review

Reviewed the full change against c5e9dae, including the Rust tool registry, transport and lifecycle tests, Desktop E2E assertions and documentation. Sequential self-review only. No independent reviewer was available.

## Security review — project script execution and Git worktrees

The old MCP default was an intentional opt-out. Clients with existing setup permission and automatic approval for both creation and setup may now run configured project code without a new prompt. Clients requiring a skip must send an empty list. The new tool description and guide state this change. Human review of this consent impact is required before integration.

- No new command parameter, shell, filesystem operation or execution path in production. Saved script names still pass through existing validation and project lookup. The manager owns the working directory, environment, status and setup invocation.
- The server checks the setup scope on omission. Grant policy requires both actions for automatic approval. The existing reservation and checkpoint protect against replay. Explicit empty arrays retain restricted checkout behavior.
- Tests use fixed commands and disposable Git, SQLite and socket roots. A test-only listener injects the fixture credential and forwards the actual control frames. No production credential, grant, IPC boundary, database schema, packaging or update changes.
- No blocking code findings. Local results do not cover signed packaged pairing, remote CI or independent human review. See the implementation report for commands and evidence.
