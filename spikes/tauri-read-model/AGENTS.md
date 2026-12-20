# Tauri copied-profile read-model spike

This directory is disposable migration evidence, not a production runtime. It may open only the
private snapshot of a synthetic or explicitly caller-supplied test fixture created by the smoke
owner. It must never discover or open a Harness user profile.

## Trust boundary

- Rust alone resolves the fixture, creates the private destination, owns its lease, and launches
  the packaged Node runtime. The WebView supplies only one of the four allowlisted route names and
  its typed payload; it receives no path, SQL, shell, filesystem, process, or sidecar handle.
- The allowlist is exactly `app:ping`, `project:list`, `workspace:list`, and `workspace:get`.
- Sidecar stdout is authenticated length-prefixed protocol only. Stderr, errors, and markers are
  bounded and content-free; persisted names, paths, IDs, SQL, and opaque fixture bytes are forbidden.
- Bootstrap authentication is per generation and travels through private stdin, never argv,
  environment, frontend state, diagnostics, or evidence markers.
- Frames are at most 64 KiB, receive buffers 128 KiB, request IDs 128 UTF-8 bytes, and at most 32
  requests may be live. Bad authentication, generation, sequence, framing, duplicate ownership, or
  duplicate request ID fails the generation closed.
- The copied database opens read-only and is never migrated, checkpointed, or modified. Exactly one
  destination owner is allowed. Source and destination aliasing is rejected.
- A crashed request fails exactly once and is never replayed. One clean restart is allowed only
  after the old process group and destination ownership are gone; a second crash opens the circuit.
- Shutdown closes requests, database, lease, sidecar process group, and disposable destination in
  that order with bounded escalation and reaping.

## Evidence boundary

Evidence may contain route counts, error categories, booleans, schema/protocol/runtime versions,
ABI, architecture, response digests, and short-lived numeric PIDs/PGIDs. It must not contain fixture
content or local paths. Packaged arm64 execution is required; x64 stays pending until run on matching
hardware. Four read routes do not imply application parity or authorize production promotion.
