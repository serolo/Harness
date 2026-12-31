# SEB-3 local review

Reviewed the full change against c5e9dae, including the Rust tool registry, transport and lifecycle tests, Desktop E2E assertions and documentation. The initial self-review missed a P1 consent gap. An independent review of 225123f identified it. The follow-up below is a local self-review.

## Security review — project script execution and Git worktrees

The old MCP default was an intentional opt-out. Clients with existing setup permission and automatic approval for both creation and setup may now run configured project code without a new prompt. Clients requiring a skip must send an empty list. The new tool description and guide state this change. Human review of this consent impact is required before integration.

- No new command parameter, shell, filesystem operation or execution path in production. Saved script names still pass through existing validation and project lookup. The manager owns the working directory, environment, status and setup invocation.
- The server checks the setup scope on omission. Grant policy requires both actions for automatic approval. The existing reservation and checkpoint protect against replay. Explicit empty arrays retain restricted checkout behavior.
- Tests use fixed commands and disposable Git, SQLite and socket roots. A test-only listener injects the fixture credential and forwards the actual control frames. No production credential, grant, IPC boundary, database schema, packaging or update changes.
- The original review incorrectly concluded that the existing confirmation covered setup. Local results do not cover signed packaged pairing, remote CI or independent human review. See the implementation report for commands and evidence.

## Follow-up — interactive consent, settings and workspace execution

**P1 addressed locally.** The server previously displayed the raw non-PR request. Omission gave no indication that project code would execute. Setup-capable requests now use the resolved preview and delayed reservation path. Approval shows the target, configured Setup status, saved startup names and readiness criteria. Current checkout is identified explicitly. An explicit non-PR skip is still approved directly, with Setup shown as disabled.

- Project membership and scope checks precede preview. Grant policy still requires both creation and setup for automatic execution. Jira lookup follows consent. PR approval still includes repository and SHA, with head revalidation. Batch creation still selects an empty list. Archive has its own unchanged preview.
- The preview reads the effective settings without importing or removing a legacy file. The adapter checks the project path and full settings after approval before reserving the request. A stale decision produces a conflict. During checkout the manager uses the approved settings and named steps retain their resolved commands. This pins configuration, not the contents of repository files invoked by those commands.
- Only status, names and readiness information from script configuration appear in the dialog. No command bodies, environment values or new audit fields. No new grants or renderer privileges.
- Human security review remains required for settings, project script execution and workspace handling. The integration fixture captures the actual approval callback text. It does not automate a native approval dialog or pair with a live profile.
