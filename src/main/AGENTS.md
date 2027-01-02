# Main process shutdown

Keep the app context and SQLite available while windows can still cancel a quit.
Begin teardown at Electron's `will-quit`, after the windows have closed. Block Dock
reactivation during cleanup and resume quitting on the next event-loop turn.
Stop database consumers before destroying the database. Closing the last window
on macOS alone must leave the app usable.

# Workspace notifications

Count unseen notified workspaces once per app session. A focused workspace or
archive acknowledges only its own badge. Subscribe to nav:deepLink before sending
nav:workspaceVisible so a click that recreates the window survives renderer startup.

## Local CLI control

Keep the packaged macOS listener opt-in and separate from renderer IPC. Start it after interrupted-chat recovery, close it before DB teardown and exclude E2E or alternate data roots. Keep bearer credentials out of renderer events, logs, persisted grant metadata and process arguments. Recheck grants after approval and before repository writes. Use local-only Git discovery for registration. Preserve existing checkout files on failure or archive. Keep the JSON schemas in contracts/control/v1 and Rust DTOs aligned with server validation. Run the cross-runtime commands in docs/cli/README.md.

### Local control grants

Treat approval preferences as a second check on an authenticated grant. They never confer scopes or project membership. Keep pairing interactive. Route authenticated confirmations through the server's policy decision before taking the dialog lock. Only interactive requests consume the prompt quota. Recheck identity, revision, expiry and target membership across waits. Keep audit records bounded and exclude credentials, user input and preview contents.

Derive effects from resolved Desktop state. An omitted setup list can run defaults. Preview and revalidate using Desktop’s strict legacy import checks without persisting or deleting files. If validation fails, pass an explicit empty shared layer to the tolerant merge so it cannot reload rejected commands. Remote archive rejects configured archive scripts and always requires one-time consent. Never auto-approve it, including for legacy grants. Batch approvals cover every project in the manifest, including nested PR checks. Registration extends project membership and needs separate expansion consent for automatic approval. Preserve previews, idempotency reservations and provider isolation even when the dialog is skipped.

Use the shared grant lifetime predicate everywhere, including batch recovery and status. Only explicit indefinite grants ignore the numeric expiry, which remains for older readers. Old profiles default to finite and interactive. Keep edits local, revision-checked and free of bearer credentials or digests in returned details. Never revive a revoked or expired key by editing it.

### Local control monitoring

Keep observer data limited to validated metadata. Register the target before reading durable state, bind each cursor to its channel epoch, and recover evicted history with a fresh snapshot. Polling must recheck the paired client's project grant and must never acknowledge Desktop notifications or cancel work on disconnect. Creation and archive watches use the originating client's request ID and current project access. Track approved lookups in memory until the durable checkout reservation. A failed preview must release its ID and a fresh attempt must start a new cursor epoch. Keep stop and finish scoped to the exact manual turn and route saved task runs through scheduler claims.

Use the same session snapshot for status, wait and watch. Only report `needs_input` for the latest eligible, unclaimed structured question. Metadata responses omit usage. A contextless turn is observable only while a saved non-meta task in that workspace points to it. Verify the association again after finalization. Never use this exception for chat history, stop or finish.

External MCP discovery uses an authenticated v1 `doctor` request with `includeScopes: true`. Keep the default response unchanged for strict older clients. Only disclose the calling grant's scopes. Never use a cached discovery result as authorization for a tool call.

### Batch control

Keep batch admission in main. The private journal binds normalized plans, attempts and checkpoints to the originating grant. Recovery never starts a provider on boot. Serialize workspace allocation before parallel child execution and only reuse a successfully prepared checkout. Resolve the complete answer chain in the original workspace and chat before unblocking dependents. Batch children claim the shared MetaHarness workspace reservation and use the restricted Codex exec path only. Never fall back to a PTY, project MCP tools, ambient control credentials or automatic approval. Keep the claim through provider exit and durable turn finalization.

Keep dedicated batch chat ownership markers private and independent of journal retention. An approved manual handoff never counts as batch completion until its answer chain succeeds. Resume must reconcile questions per item. A failed or superseded answer requires a separate approved retry of the original task. Never replay a manual answer automatically.

### Automation diagnostics and offline inspection

Keep `doctor --automation` opt-in and derive tool visibility from the MCP registry and scoped discovery. Client approval policy is external. Never grant a tool from a diagnostic check. Report Jira failures through fixed codes and guidance only. Plan once per batch for ACLI readiness and authenticate again at lookup. During batch Git inspection deny all transports, including PTY retries. Only the standalone capability probe may select legacy flags. A failed object lookup must stop checkout.

### Desktop approvals

Always attach control approvals to a live Harness window. On macOS an unparented message box blocks the main loop and prevents other MCP clients from discovering their granted tools. Keep approval prompts exclusive while serving authenticated reads.

Desktop owns CLI and MCP policy changes. Keep grant details free of credentials and digests.
Bind pairing replies to the originating WebContents and a fresh request ID. Confirm edits
in a parented asynchronous native dialog and recheck the revision after approval. Only
remember single eligible actions. Composite requests require an explicit edit and retry.
Keep discovery responsive during approval and cancel pending pairing on disable or disconnect.

Registration consent covers new repositories only. Never return an existing project
for a duplicate path unless its ID is already in the grant. The v1 pair request
remains capped at 30 days. Only Desktop can extend it or remove the expiry.


### Remote archive

Keep CLI and MCP on workspace.archive. New clients send keepCheckout=true so older hosts reject the request. Keep the socket readable through approval, recheck grant and peer at reservation and commit, and bind polling to the same client, project and operation ID. Never reuse an ID across creation and archive. Keep failed previews retryable and preserve uncertainty after reservation. Use a disposable debug fixture for cross-runtime verification.

Check supervisor activity and pending turn finalization on every remote archive admission, including the final mutation check. Desktop status can be manually set to idle during a live turn. Keep unresolved stops keyed by handle until the owner observes exit or sequence completion. A stop promise or synthetic runner completion can precede exit. This tracking is local to the Desktop session and cannot confirm descendant or detached process cleanup.

A matching request fingerprint alone cannot establish that an old archive retained the checkout. Require the durable archiveTarget marker for replay and watch. Missing markers yield outcome_unknown even when an older creation shares the operation ID.
