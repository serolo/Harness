# Tauri 15 disposable Settings implementation report

## Plan

[Tauri 15 disposable Settings parity](../plans/tauri-15-disposable-settings-parity-plan.md).
The implementation began on `af35da7ce309b90cf3a092aad5413fe372baca92` with prior Tauri phases in
the working tree. The phase preserves the production **NO-GO** decision.

## Orchestration

Parallel subagents owned the Settings service, renderer, and tests. The lead integrated the
launcher, Rust broker and supervisor, renderer transport, and native smoke. A separate reviewer
and verifier examined the integrated implementation and retested the corrections.

| Role | Outcome |
| --- | --- |
| Backend coder | Implemented seven typed routes, authorized layered storage, and branch suggestions. |
| Renderer coder | Reused User and Projects navigation with supported controls and explicit limits. |
| Test author | Demonstrated the original unsupported calls, then covered renderer, authenticated wire, storage, and crash behavior. |
| Independent code review | Passed after corrections to lost-reply recovery, the shared-layer editor, branch suggestions, and the copied DB startup check. |
| Independent verifier | Passed 210 focused tests, Tauri typecheck, and 41 Rust tests on the corrected code. |
| Named human security review | **Pending** for Tauri 15. The Tauri 14 approval covers its own scope. |

## Tasks and behavior

| Task | Status | Result |
| --- | --- | --- |
| Disposable storage | Implemented | Closed field/layer sets, seeded-project authorization, per-layer provenance, bounded redacted issues, and commit recovery. |
| Transport | Implemented | Seven Settings commands and an empty post-commit invalidation. Only the synthetic main window receives it. Both imported modes deny the surface. |
| Renderer | Implemented | Existing modal and entry points, scoped model preferences, theme applied from committed state, editable synthetic branch prefix, and supported project preferences. Unavailable sections explain their limits without probing live services. |
| Native evidence | Settings workflow passed | The real arm64 macOS WebView applied the theme, used the branch prefix, displayed a project-shared preference, and recovered all three after reload and a supervised sidecar restart. The smoke checked no replay, unchanged source and checkout, and fixture removal. |

## Files changed

- Settings service and tests in `src/main/tauri/devShellSettings*.ts`, and sidecar and workspace
  integration in `src/main/tauri/devShell{Sidecar,Workspace}*.ts`.
- `spikes/tauri-dev-shell/src-tauri/src/settings_boundary.rs`, the broker and supervisor, and the
  Rust WebView smoke driver. `spikes/tauri-dev-shell/src/transport*.ts` connects the shared renderer.
- The existing Settings components and tests, renderer Providers and transport interface, and the
  Composer regression test. The default Electron preferences path still uses its existing storage.
- The disposable launcher and `scripts/tauri-dev-shell-settings-smoke*`, npm command and test
  registration, dev-shell notes, and route matrix.

## Validation

| Check | Result |
| --- | --- |
| Repository blocking gates | Format, lint, typecheck, 2,984 tests across 262 files, Electron build, dispatch isolation, and dependency verification passed. |
| Tauri typecheck and Rust | Passed. Rust formatting, strict Clippy, and 41 tests passed. |
| Native Settings | `npm run tauri:dev:settings:smoke` passed on arm64 with the real Settings modal. Existing sidebar, palette, and Project Actions entry points have renderer regression coverage. |
| Native regressions | `tauri:dev:smoke`, `tauri:dev:workspace:smoke`, `tauri:dev:project:smoke`, `tauri:dev:profile:smoke`, and `tauri:dev:repository:smoke` passed. The imported smokes probe Settings denial at both the broker and sidecar. |
| Interrupted launch cleanup | In a separate native run with a private temporary parent, the harness observed a committed synthetic preference, sent SIGTERM to its launcher, and confirmed the owned descendants exited and the fixture was removed. |
| Loss and partial writes | Authenticated wire and renderer tests cover a committed write with a lost reply. Interrupted slot and failed SQLite transaction tests preserve the last committed state. The current theme recovers even when the invalidation is lost. |
| Protected baseline | Frozen shared types, Electron main/preload, DB schema and migrations, Tauri permissions and capabilities, and earlier Tauri spikes match the entry baseline. Production root `src-tauri` is absent. |

The dependency audit reported non-blocking findings.

## Acceptance

- [x] The default synthetic shell renders searchable User and Projects Settings and edits the
  permitted values.
- [x] The seven commands preserve owner, mode, project, and layer boundaries, and emit a
  content-free invalidation after commit.
- [x] Native proofs demonstrate consumer effects, reload, restart, and normal and interrupted
  cleanup. Fault tests cover rejected writes and recovery without replay.
- [x] Blocking gates and independent technical review and verification passed.
- [ ] Named human review of the Tauri 15 Settings boundary.

## Implementation decisions and limits

- Two fixed, descriptor-pinned files per file-backed layer replace temp-file rename for the
  user and project-local settings. Each write publishes an fsynced, checksummed record to the
  alternate slot. The previous complete record remains available after a torn write. Node writes
  through the pinned descriptors and checks entry identity. Project-shared preferences use the
  copied DB transaction. Rust checks profile and DB identity across generations and rejects
  linked DB or journal files. The existing same-user process trust boundary applies.
- A prefix that matches an existing known root branch falls back to a usable unprefixed
  suggestion. The original lifecycle smoke now checks the configured default prefix as well as
  that fallback. Archive protection, real branch selection, and existing PTY authority stay fixed.
- Rendered model preferences use the disposable WebView session. The filesystem-backed settings
  survive a reload or one supervised restart. Exiting the development shell discards the fixture.
- Live credentials, integrations, commands, telemetry, and service activation stay outside this
  phase. Use the existing Electron app for those Settings operations.

## Review boundary

Heightened scrutiny covers the Settings IPC and egress, the disposable settings files, the copied
project DB, and the interaction with the existing terminal. Technical review passed. The named
human review is still pending. Production Tauri remains **NO-GO**.
