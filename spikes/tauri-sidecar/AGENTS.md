# Tauri sidecar spike

This directory is disposable readiness evidence. It is not the production Tauri runtime and must
never access a Harness profile, database, workspace, credential, provider, or network service.

## Boundary rules

- Rust is the only sidecar launcher and lifecycle owner. The WebView receives no shell, process,
  filesystem, SQL, HTTP, updater, opener, or secret-store permission and no raw sidecar handle.
- The packaged Node executable, JavaScript resources, and native modules are app-owned and pinned per
  target triple. System Node and Electron-as-Node are forbidden in the packaged proof.
- Build `better-sqlite3` and `node-pty` only in the ignored sidecar staging tree. Never rebuild or
  mutate root `node_modules`, whose native bindings target Electron's ABI.
- Sidecar stdout is protocol-only. Diagnostics on stderr are bounded and content-free: never include
  paths, commands, environment values, payloads, terminal text, SQL, prompts, credentials, or tokens.
- Authentication material is per launch, travels only over the private stdin bootstrap, and is never
  exposed in argv, environment, markers, logs, or frontend state.
- Protocol frames, receive buffers, identifiers, request registries, stderr capture, PTY chunks, and
  stream credit are hard-bounded. Bad authentication, sequence, generation, framing, or stdout bytes
  fail the generation closed.
- Rust owns a separate process group for every sidecar generation. Graceful shutdown is followed by
  bounded TERM, bounded KILL, and reap. Restart is disabled during shutdown and is allowed at most
  once after the previous process group and native resources are gone.
- Only fixed synthetic helpers, PTYs, payloads, and a temporary spike database are permitted. Never
  replay interrupted work after a crash.

## Tests and evidence

- TypeScript protocol/runtime behavior belongs in adjacent `*.test.ts`; Rust lifecycle behavior
  belongs in `src-tauri/tests/*.rs`.
- Packaged evidence must execute the app-owned runtime and both native modules from the release
  `.app`. Development mode, architecture inspection, and cross-compilation are not substitutes.
- The 10 MiB PTY proof records byte count, checksum, and bounded high-water values only. It is
  correctness/backpressure evidence, not a product performance benchmark.
- Evidence may contain versions, ABI/architecture, categories, booleans, counts, checksums, timings,
  generations, and short-lived numeric PIDs. It must contain no local paths or user/product content.
- Keep `spikes/tauri-shell/**`, `src/shared/**`, production data, and schema/migrations unchanged.
