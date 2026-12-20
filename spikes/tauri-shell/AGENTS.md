# Tauri shell spike

This directory is disposable readiness evidence. It is not production `src-tauri` and must not
access Harness profiles, databases, workspaces, credentials, providers, sidecars, or the network.

## Boundary rules

- The `main` WebView capability is an exact allowlist: the five `spike_*` broker commands plus core
  event listen/unlisten. Do not add default capability sets or shell, process, filesystem, SQL, HTTP,
  opener, updater, or secret-store plugins.
- Every command/event/stream route is a closed match with typed deserialization,
  `deny_unknown_fields` where applicable, bounded identifiers/payloads/frames, and content-free
  errors. Capabilities do not replace broker validation.
- Rust constructs authoritative fields such as broadcast `source`; the WebView may not supply them.
- Subscriptions and producers are owned by their invoking WebView. Enforce per-owner and global
  capacity limits before allocation. A canceled worker retains its capacity slot until that exact
  generation exits.
- Producer completion removes only the generation that started it. Never let a stale worker remove
  a same-ID replacement. Cancellation is idempotent and every terminal/window/app path tears down
  owned state.
- Logs, errors, markers, and fixtures contain no paths, payload content, prompts, terminal output,
  environment values, credentials, or tokens. Only validated `SerializedAppError` details may cross
  to the WebView.

## Tests and gates

- Frontend behavior belongs in `src/*.test.ts`; Rust boundary/state behavior belongs in
  `src-tauri/tests/*.rs`. Tests cover capacity exhaustion/recovery, duplicate IDs, cancellation
  races, stale-generation completion, unknown fields/routes, and bounded errors.
- Run `bash ci/tauri-spike-gates.sh` for the opt-in packaged proof and unchanged full Electron
  regression gate. Keep Rust work out of the ordinary blocking gate until all CI hosts provide the
  pinned toolchain.
