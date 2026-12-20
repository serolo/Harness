# Tauri promotion-readiness spike

This directory is disposable evidence. It is not a production runtime and must never discover or
open a Harness user profile, use the production bundle identifier, or contact a production feed.

## Trust boundary

- Rust owns the packaged Node runtime, process group, synthetic profile, ownership lock, credential
  state machine, and updater fixture. The WebView receives only closed proof/status commands.
- Only runner-created synthetic roots are accepted. Paths, shell commands, URLs, signing material,
  credentials, database content, and raw sidecar handles never cross the WebView boundary.
- Sidecar stdout is protocol-only. Authentication is random per launch and travels over stdin, never
  argv, environment, marker, report, or frontend state.
- The runtime uses Node 22.12.0 / ABI 127 with exact `better-sqlite3` and `node-pty` versions staged
  per native target. Never rebuild the repository's Electron native modules.
- Evidence is limited to versions, architecture, counts, booleans, categories, timings, and artifact
  digests. It contains no user content, paths, ciphertext, secret values, commands, or raw frames.
- The real updater rehearsal starts only from a native test launch of a runner-owned macOS bundle.
  Its feed and archive routes are fixed loopback URLs with redirects and proxies disabled. Keep
  HTTP permission in the throwaway configurations and keep the default app feed empty. The
  rehearsal uses signed version metadata, ephemeral signer keys, and a runner-owned install copy.
  The WebView remains limited to the existing commands.
- The ownership rehearsal uses a separate Electron proof entry and a headless packaged Tauri mode.
  Both use one fixed lock inode in a runner-created macOS temporary profile. Electron retains the
  lock descriptor after its native helper exits. Tauri durably records its exact Node worker
  before granting SQLite access. The journal is published separately from the lock inode.
- Recovery verifies the recorded generation and OS process identities under the lock before
  opening SQLite. Recovery code must never signal a process from a journal entry. Keep the
  SQLite WAL and SHM files in place and close the database and worker before publishing clean
  ownership. An unprovable state stays blocked.
- The credential rehearsal is a separate headless macOS mode. It requires a provisioned
  disposable graphical login before any Keychain call. All item operations are scoped to a
  verified fixture keychain and exact transaction. Audit the disposable default for proof
  items because the OS file-based add path can fall back internally.
- macOS can provision the disposable login Keychain with mode `0644`. Before preflight,
  set mode `0600` on the verified disposable account's own login Keychain file only. Verify
  the canonical path, owner, regular file type, and single link before changing its mode.
  Leave the default Keychain selection and search list as provisioned.
- Keep credential material on private pipes and in process memory. The fixture journal stores
  only opaque state and references. Electron's fixture uses injected test encryption, and
  the Tauri proof never reads the Electron plaintext or starts a Node sidecar.
- The private benchmark waits for renderer acknowledgement and a resident Node sidecar. On macOS,
  only that WebView's WebKit process identifiers may supplement the PID/PPID snapshot. These
  identifiers are for measurement and shutdown observation. They grant no process signaling or
  renderer capability. Missing ownership evidence fails the sample.

## Promotion boundary

- arm64 and x64 execution require matching native hosts. Cross-builds and Rosetta do not count.
- Five-sample comparisons require the same host, fixtures, build mode, telemetry state, and complete
  owned process tree.
- Missing hardware, Apple credentials, or a controlled host remains pending. Never weaken a gate.
- No production `src-tauri`, release publication, stable cutover, live migration, or Electron removal
  is authorized by this spike.
