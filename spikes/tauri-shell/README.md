# Tauri shell and transport spike

This directory is a disposable architecture proof for the accepted Electron-to-Tauri migration. It
is not the production Tauri runtime and must not access a Harness profile, database, workspace,
credential, provider, shell, or network service.

The React proof screen exercises a closed, synthetic protocol with the same caller-facing
`invoke`, `onEvent`, and `subscribeStream` behavior as the production renderer funnel. Tauri commands
carry bounded control messages, a targeted event carries one small broadcast, and a Tauri channel
carries ordered stream frames.

## Toolchain

Verified on 2026-11-20:

- macOS 26.6.2 arm64
- Xcode 26.5
- Node.js 22.12.0 and npm 10.9.0
- Rust 1.100.0, Cargo 1.100.0, rustfmt 1.11.0, and Clippy 0.1.100
- `@tauri-apps/api` 2.12.5 and `@tauri-apps/cli` 2.12.6
- `tauri` 2.12.7 and `tauri-build` 2.7.6

Rust is installed with the minimal official rustup profile plus the `rustfmt` and `clippy`
components. Before running Cargo directly in a shell that predates the installation, load
`$HOME/.cargo/env`.

## Commands

From the repository root:

```sh
npm run tauri:spike:typecheck
npm run tauri:spike:frontend:build
npm run tauri:spike:dev
bash ci/tauri-spike-gates.sh
```

The opt-in gate checks the closed broker, structured errors, event ownership, ordered channel
streaming, cancellation, exact capability allowlist, release bundle, sanitized smoke marker, and the
unchanged Electron gate. The smoke runner launches only the resolved executable inside the supplied
absolute `.app`, uses argument arrays, and removes its temporary marker directory after both success
and failure.

The sole `main` capability grants five spike broker commands plus core event listen/unlisten. It does
not grant shell, process, filesystem, SQL, updater, opener, HTTP, or secret-store plugins. The
WebView runs incognito and receives no global Tauri API object.

## Promotion boundary

Success proves only that the transport shape is viable in a system WebView. It does not prove the
Node sidecar, PTY, SQLite/data discovery, credentials, updater, signing, route parity, or performance
budgets. Production `src-tauri/**` work requires a later child plan and the controlled Electron
baseline remains a prerequisite for performance claims.
