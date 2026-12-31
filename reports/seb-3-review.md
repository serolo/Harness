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

## Follow-up — P2 creation monitoring and project isolation

Independent review of 727faeb found a gap between approval and the durable checkout reservation. Local review of the fix covered every workspace creation source.

- A live operation belongs to the originating client, method and request ID. Every read requires observe and current membership in the recorded project. Only the matching run may publish stages, reserve or clear its record. Closing control clears transient state. Nothing from Jira, script bodies, the setup environment or credentials is added to watch payloads.
- Base and current checkout can now be watched through settings revalidation. Jira lookup follows approval and reports its stage while pending. PR resolution before approval stays private. The approved PR recheck is visible as running. Non-PR explicit skip already reserves before lookup. Batch creation uses separate run monitoring and still skips setup.
- Concurrent operations with the same client and ID cannot replace an approved lookup. The existing ledger still handles exact replay and post-reservation uncertainty. A pre-mutation failure releases the transient record. New attempts reset the operation cursor epoch to avoid replaying prior progress. A successful attempt keeps the same cursor through reservation and completion.
- Observer reads never control the producer. The cancellation test simulates an inactive requesting connection during lookup and verifies that approval cannot advance to checkout. It does not exercise real ACLI or wait for a wall-clock socket timeout. Existing deadlines, grant checks and post-reservation ownership remain unchanged.

Human security review remains open for the complete branch.

## Follow-up — P1 legacy settings validation and script execution

Independent review of bc4917d identified a case where the tolerant preview kept a legacy script that Desktop rejected. Local review checked the complete settings selection path against the Desktop resolver in src/main/index.ts and the validation and read functions in src/main/settings.

- The preview and migration use the same strict validation before selecting a legacy layer. Passing an explicit empty object on rejection prevents a second read of the rejected file by the tolerant merge. Valid user and local layers retain Desktop precedence. SQLite-backed projects continue to bypass legacy import.
- The preview mode returns before either file removal or database persistence. Revalidation uses the same resolver. Automatic approval still requires the existing grant and actions. The fixed marker scripts and policy changes are confined to synthetic tests.
- Read-only preview cannot predict later migration I/O failures such as a failed SQLite write or file removal. The tested parity covers layer selection and validation. No migration, schema or live profile was changed by the preview.
- Independent human review of settings, execution and workspace handling remains required before integration. Signed packaged pairing and remote CI were outside the local checks.
