# Harness CLI and MCP trusted keys

## Ticket / Feature

Approve a local key once in Desktop, reuse its permissions across connections and restarts, and control its lifetime independently. Planning only. No grants change on upgrade.

## User experience

In Settings → CLI access, select an existing active client and choose **Manage permissions**. Show label, short client ID, project names and IDs, scopes, expiry, and current mode. Explain that every process using this credential inherits the decision. Distinct keys remain isolated even with identical labels. One host/profile currently has one Keychain slot. Pairing again replaces that slot and can leave a previous grant in Desktop. Show how to revoke obsolete keys. Separate credentials per agent would require named profiles in a later project.

| Mode | Desktop behavior within granted scopes and projects |
| --- | --- |
| Ask each time (default) | Preserve today's prompts. Existing allowed reads stay silent. |
| Custom | Remember specific operations, e.g. workspace creation without scripts, chat creation and message submission. Other authorized writes still ask. |
| Unattended | Preapprove every reviewed operation enabled for this key. Deny excluded or unknown operations with an actionable reason and no prompt. |

Offer **Allow once**, **Always allow this action for this key**, and **Deny** on eligible single-operation prompts. Show the actual project set and action before remembering. Default to Deny. For composite actions open Manage permissions instead of silently remembering multiple rights. Offer the same mode and lifetime choices during initial Desktop pairing with the existing code verification. Existing users can edit without re-pairing. Never trust a new key by label or allow it to grant itself permissions.

**Recommended starting point** — Custom for the relevant projects, 90 days, approve routine work once. Sending a message can initiate code execution. Highlight this separately alongside setup scripts, answering questions, stopping/finishing turns, archive/removal and batch execution. Show a review summary before enabling unattended access. Include a single **Select all granted actions** choice with explicit acknowledgement if registration can add projects. Never widen scopes. No global bypass for future connections with unrelated keys.

**Lifetime** — Keep the one-day CLI default and current short durations. Offer 30, 90, 180, 365 days and **Until revoked** in Desktop. Recommend finite lifetimes. Never preselect indefinite. Require explicit confirmation for indefinite unattended access describing who can use it, what can be changed and how to revoke. Show a persistent badge, optional 90-day review reminder, immediate revoke and shorten/extend controls. A reminder does not expire a key. Expired or revoked keys require fresh pairing. For rotation pair again, verify access and revoke the previous grant. See [OWASP secrets lifecycle guidance](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html).

## Affected files and evidence

Read before implementation and modify where indicated. Line references are for v0.0.19.

- src/main/control/server.ts 67–100, 154–164, 288–329, 378–444, 568–579, 647–685, 745–814, 889–910 — grant store, pairing, four approval paths, automatic project expansion and status.
- src/main/control/desktop.ts 37–84 and src/main/ipc/register.ts 2201 — parented dialogs and management boundary. Mirror src/shared/ipc.ts 1509–1521 using append-only types. Follow the existing typed invoke bridge through src/preload/index.ts and src/renderer/ipc. Keep existing generic transport where sufficient.
- src/renderer/features/settings/SettingsPanel.tsx 2427–2498 and SettingsPanel.test.tsx — existing client list and revocation. Create a focused key editor and tests beside them.
- src/main/control/chats.ts 151–238, workspaces.ts, questions.ts, sessionOps.ts and batches.ts 296,609 — inspect nested approvals and carry typed action context to the policy. Create src/main/control/grantPolicy.ts and grantPolicy.test.ts.
- Read crates/harness-client/src/lib.rs 278–296, crates/harness-cli/src/main.rs 54,130–136, crates/harness-protocol/src/lib.rs 277–279 and contracts/control/v1/request.schema.json. Keep v1 wire TTL unchanged for the first delivery. docs/cli/README.md 70–78,112–149 and src/main/AGENTS.md 15–29 cover verification and adapter limits.

## Ordered tasks

### 1. Define grant policy and lifetime

Inventory every reachable method, including nested setup and batch callbacks. Map typed method plus validated effects to required approvals. Never parse dialog text. Separate read, allowed, ask and deny. Require all effects for automatic approval. Snapshot reviewed operations at consent so new methods never silently inherit trust. Bind decisions to server-generated client ID and verified token, never transport, process, label or request ID.

Extend the private file schema with optional versioned policy, revision, and explicit lifetime. Legacy grants retain exact TTL and prompt behavior. Keep numeric expiresAt for frozen status and compatibility. For indefinite grants use an explicit flag and a bounded numeric fallback for older builds. Older versions must revert to prompting and never extend access beyond that fallback. Reject malformed policy, unknown versions and invalid dates. Centralize active checks for lookup, pruning, admission, monitoring, batch recovery and status. Apply edits atomically using existing private save semantics. No SQLite migration. Test legacy reload, clock boundaries, indefinite persistence, rollback, invalid data and failed save.

Validate with node scripts/vitest-electron.mjs run src/main/control/grantPolicy.test.ts src/main/control/server.test.ts

### 2. Apply decisions at the existing approval boundaries

Keep pairing interactive and rate limited. Route the four authenticated confirmation paths through one policy before acquiring the prompt lock. Only real prompts consume its quota. Preserve target checks, setup previews, ownership, disconnect semantics, reservation timing, replay ledger and limits. Require separate consent for registration because it adds project IDs. Without it deny unattended registration. With it explicitly describe future projects inheriting the policy. Never bypass agent sandbox, tool consent, restricted batch execution or host approvals.

Recheck grant, policy revision and effective targets after waits and immediately before mutation. Reject stale saves and stale prompt responses. Cancel affected pending dialogs where supported or ignore late results. Revocation and disable keep existing cancellation semantics. Do not promise to undo already committed work. Record bounded, redacted decisions and changes by client ID, operation, outcome and revision. Never log tokens, prompt bodies or setup contents.

Validate with node scripts/vitest-electron.mjs run src/main/control

### 3. Deliver Desktop controls

Append typed policy list/update IPC commands. Validate inputs in main, require current revision and a local parented confirmation for escalation or extension. Never expose bearer tokens or digests. Implement the editor and pairing choices above, including accessible keyboard controls, clear defaults and expiry display. Use the new detail response for indefinite keys. Keep legacy status consumers compatible. Ensure editing a key or leaving a dialog open does not block discovery. Disable access remains a kill switch clearing grants.

Validate with node scripts/vitest-electron.mjs run src/renderer/features/settings/SettingsPanel.test.tsx src/main/control/desktop.test.ts

### 4. Compatibility, regression and rollout

Desktop can override the requested TTL at pairing or later with explicit user consent. CLI and MCP continue using the same key. Document that the 30-day flag limit still applies to v1 requests. If direct CLI requests are needed later, negotiate a new capability and strict schema for extended durations, update Rust DTOs, help, diagnostics and fixtures together, and reject unsupported hosts clearly. Never silently downgrade a requested duration. MCP cannot pair or edit policy. Document independent Codex/Claude host prompts. Publish shared decision fixtures for a future Tauri listener. Today's Tauri dev adapter is synthetic and read-only. Test unsupported writes there.

Update docs/cli/README.md and src/main/AGENTS.md. Run the cross-runtime commands below and verify a signed packaged build against disposable repositories. Count actual Desktop dialogs and side effects for CLI and MCP, including simultaneous connections. Clean up test grants and worktrees. Named security review covers authorization, IPC, grant storage, project expansion and batch isolation.

## Execution strategy

High complexity, shared security boundary. Use sequential prompt-chaining with a coder for tasks 1–3, independent test author for regression fixtures, security reviewer and verifier for task 4. Keep server and policy edits under one owner. No parallel writes. Ship the editor and enforcement together behind existing opt-in access.

## Execution bounds

Per implementation slice allow 30 minutes or 40 calls. Stop after 10 minutes without evidence or two failed attempts at a required dependency. Record blockers and remaining checks.

## Validation gate

~~~sh
(cd crates && cargo test --workspace --locked && cargo build --locked --bin harness)
HARNESS_TEST_CLI="$PWD/crates/target/debug/harness" node scripts/vitest-electron.mjs run src/main/control
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
~~~

## Acceptance criteria

- [ ] Upgraded and new default keys preserve existing prompts. Remembering one action persists across CLI reconnects, MCP restarts and Desktop restart. Another key with the same label still prompts.
- [ ] With a different approval pending, discovery and trusted writes succeed. Thirteen trusted operations do not consume the dialog quota. Duplicate requests mutate once.
- [ ] Unattended mode generates zero Desktop prompts for authorized work. Missing scopes, excluded actions, unauthorized targets, new methods and unapproved setup or registration fail closed.
- [ ] Test each approval path, nested batches, stale edits, revocation during preview, expiry mid-stream, disabled access and restart. No new side effect after invalidation.
- [ ] A 90-day grant works on day 31 and expires at its exact deadline. Until revoked survives day 366 and restart, then loses access on revoke. Neither option changes scopes.
- [ ] Verify both clients on packaged Electron, Tauri fixture compatibility, redacted audit, named security review and full gates via /verify.
