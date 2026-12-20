# Tauri sidecar runtime spike

This sibling of `spikes/tauri-shell/` is a disposable proof that a packaged Tauri application can
supervise an app-owned Node runtime with Node-ABI builds of `better-sqlite3` and `node-pty`. It is not
the production Tauri backend and never opens a Harness profile or runs a real provider.

## Pinned runtime matrix

| Target triple | Node archive | SHA-256 | Execution evidence |
|---|---|---|---|
| `aarch64-apple-darwin` | `node-v22.12.0-darwin-arm64.tar.gz` | `293dcc6c2408da21562d135b0412525e381bb6fe150d688edb58fe850d0f3e13` | Required on arm64 macOS |
| `x86_64-apple-darwin` | `node-v22.12.0-darwin-x64.tar.gz` | `52bc25dd026db7247c3c00439afdb83e95087248267f02d6c1a7250d1f896173` | Pending matching x64 macOS runner |

- Node.js: `22.12.0`
- Node module ABI: `127`
- npm bundled with Node: `10.9.0`
- `better-sqlite3`: `12.11.1`
- `node-pty`: `1.1.0`

The archive digests come from Node's official `v22.12.0/SHASUMS256.txt`. The staging script accepts
only the two entries above and only the `https://nodejs.org` distribution host.

## Staging boundary

Runtime archives, npm cache, compiled native modules, and staged binaries live under ignored
`spikes/tauri-sidecar/.cache/` and `spikes/tauri-sidecar/staging/`. The nested sidecar lockfile is
intentional: it keeps Node-ABI lifecycle scripts completely separate from root `node_modules`, which
remains rebuilt for Electron.

Staging is offline by default. Populate/refresh the verified archive and npm cache only with the
explicit network flag:

```sh
npm run tauri:sidecar:stage -- --target aarch64-apple-darwin --download
```

After the cache exists, repeat deterministically without network access:

```sh
npm run tauri:sidecar:stage -- --target aarch64-apple-darwin
```

The script refuses a host/target architecture mismatch, verifies the archive before extraction,
rejects unsafe archive entries, builds native modules with the extracted Node headers/runtime, checks
every `.node` Mach-O architecture, and confirms root native binding hashes did not change. A stage is
renamed into place only after all checks pass. The verified publish transaction installs exactly:

- `src-tauri/binaries/harness-node-$TARGET` — the checked app-owned runtime;
- `src-tauri/resources/sidecar/main.js` plus its compiled sibling modules;
- `src-tauri/resources/sidecar/node_modules/` and `manifest.json` from the isolated stage.

The binary, resource directory, and retained staging generation are replaced as one rollback-aware
transaction. A failed compile, native check, copy, or rename leaves the previous complete generation
in place rather than exposing a partial Tauri bundle.

## Protocol and lifecycle constants

- maximum frame: 64 KiB
- maximum undecoded receive buffer: 128 KiB
- maximum identifier: 128 bytes
- PTY chunk: at most 32 KiB
- PTY credit window: eight chunks / 256 KiB
- automatic restart budget: one restart in the documented recovery window
- shutdown: authenticated request, bounded graceful wait, process-group TERM, process-group KILL,
  reap

## Promotion boundary

An arm64 pass proves only the bounded runtime/native-module/PTY/lifecycle architecture on arm64.
Dual-architecture readiness remains false until the same packaged proof executes on matching x64
macOS. This spike does not prove production data ownership, credentials, route parity, updater,
notarization, production signing identity, or performance budgets. Human review is required before
any privileged design is promoted.
