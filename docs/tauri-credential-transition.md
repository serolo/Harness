# Credential reauthentication transition

Status: Tauri 05 state-machine proof. It does not select the production credential provider or user
entry UX and performs no provider network authentication.

Electron `safeStorage` ciphertext is opaque to Tauri. Discovery may report only that a bounded
credential reference exists; it must not read ciphertext into the WebView, infer plaintext, or try
to convert the blob. Each discovered legacy reference enters `reauthentication_required`.

## State machine

- `reauthentication_required`: legacy reference/blob remain untouched; cancel and restart stay here.
- `writing_replacement`: the new secret is confined to the Rust-owned store call. No integration
  metadata changes yet.
- `connected`: reached only after the replacement store write succeeds. The legacy reference/blob
  still remain for the rollback window.

Store failure before commit returns to `reauthentication_required`. Rollback removes only the newly
namespaced replacement and restores the reauthentication state; it never deletes or rewrites legacy
data. The spike uses persisted, runner-owned legacy fixture bytes plus an injected in-memory fake
store. It proves cancel, failed-write/retry, state-object restart against the same injected store,
byte-identical legacy files, rollback, and store cleanup. A real packaged process-crash/relaunch
with the selected production credential provider remains a promotion blocker.

Plaintext is forbidden from renderer state, SQLite, argv/environment, logs, errors, fixtures,
snapshots, telemetry, markers, and reports. Evidence records only state categories and booleans. A
later production plan must choose a reviewed store and a credential-entry/OAuth flow that preserves
this boundary.
