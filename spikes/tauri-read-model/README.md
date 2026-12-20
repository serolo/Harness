# Tauri 04: copied-profile read-model spike

This bounded spike proves that a packaged Tauri shell can call the same four read-only handlers as
Electron against a WAL-safe, disposable snapshot of an Electron-format synthetic profile.

| Route | Request | Response | Status |
| --- | --- | --- | --- |
| `app:ping` | no payload | `'ok'` | in scope |
| `project:list` | no payload | public `Project[]` | in scope |
| `workspace:list` | `{ projectId, includeArchived? }` | `Workspace[]` | in scope |
| `workspace:get` | `{ id }` | `Workspace \| null` | in scope |

Every other command, event, and stream remains pending. The WebView cannot select a profile or
database path, issue SQL, launch a process, or invoke a generic route. Smoke bootstrap owns a fixed
test fixture and a random `0700` destination; the sidecar reads only the destination under an
exclusive lease.

Pinned runtime: Node 22.12.0, Node module ABI 127, and the repository-pinned `better-sqlite3` build.
Protocol limits are 64 KiB per frame, 128 KiB buffered input, 128-byte request IDs, and 32 live
requests. Recovery is one restart with no replay; a second crash opens the circuit.

The marker schema is deliberately content-free: counts, categories, booleans, schema/protocol and
runtime versions, ABI, architecture, and SHA-256 response digests only. Packaged arm64 is the
required host proof; packaged x64 is pending matching hardware. This spike is not production Tauri,
does not use a live profile, and does not establish whole-application parity.
