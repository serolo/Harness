# Disposable Tauri promotion candidate

This sibling app combines the reviewed transport, Node-sidecar, native-module, PTY, and
copied-profile patterns for Tauri 05. It collects bounded promotion-readiness evidence on synthetic
data only. It is not the Harness application and makes no full-parity claim.

The proof matrix covers the five benchmark workloads, arm64 and x64 native execution, a prototype
cross-runtime ownership lock and explicit credential reauthentication with an isolated fake store.
The updater portion is currently a signature/state primitive only; real plugin-driven two-version
installation and recovery remain blocking external evidence. Developer ID signing and notarization
are exercised only by the manual non-publishing readiness workflow.

Pending external evidence stays explicit; no production identifier, profile, updater feed,
credential, signing key, or `src-tauri` tree is used.
