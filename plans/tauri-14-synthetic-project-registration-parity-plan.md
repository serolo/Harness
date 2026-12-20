# Tauri 14 synthetic project registration parity

## Goal

Close one full renderer workflow on the path to cutover. In the disposable Tauri development
shell, use the existing sidebar to select a launcher-owned repository, register it as a project,
and remove the registration. Prove the existing Electron contracts for selection, cancellation,
list visibility, and non-destructive removal. **Production Tauri remains NO-GO.**

## How this advances cutover

The frozen contract currently declares 209 commands, 22 events, and 10 streams. The synthetic
shell currently allowlists 19 commands, four events, and three streams, including five GitHub
reads available only with the opt-in fixture. An allowlisted route is development evidence within
its stated boundary. Use the existing [route matrix](../docs/tauri-route-parity.md) to track each
route and its end-to-end evidence as coverage grows.

Start with project registration because it is the existing UI entry point to managing a repository.
Follow with a bounded clone stream, then separate slices for normal workspace and Git workflows,
GitHub authentication and mutations, agent and integration workflows, and native desktop features.
Prioritize each slice using the actual Electron journeys and frozen contracts in the
[migration roadmap](tauri-migration-plan.md). Production integration and bridge-release rehearsal
follow the approved readiness decision. Stable cutover requires full route and workflow coverage,
production-profile migration and rollback, signed native packages, performance evidence, and final
review. The pending Intel and signing gates retain their current status during parity work.

## Scope

| Frozen route | Disposable proof |
| --- | --- |
| `project:pickDirectory` | A picker owned by the main window selects one launcher-created fixture or returns `null` on cancellation. The WebView receives an opaque fixture selector in the existing `string` result. |
| `project:add` | Roundtrip the selected fixture through the existing `{ localPath }` argument. Verify the selection and repository identity, register it in the disposable database, and return the existing `Project` DTO. |
| `project:list` | After add and remove, verify the existing sidebar and a fresh list call agree with durable fixture state. |
| `project:remove` | Refuse removal while live workspaces exist. Otherwise soft-remove the registration and preserve repository files and archived workspace history. |

Enable the three added routes only for the explicit launcher-owned synthetic onboarding fixture.
Preserve the existing `dev-project` lifecycle and both imported profiles' allowlists. Keep clone,
arbitrary directories, remote Git, Git hooks, project setup scripts, live profiles, and credential
access outside this slice. Keep the existing three Tauri broker permissions and the Electron path
unchanged.

## Ordered work

### 1. Establish the fixture and selection boundary

- Read `scripts/tauri-dev-shell.mjs:113` for launcher arguments and its synthetic profile seeder.
  Reuse the existing disposable root and ownership checks. Seed one additional Git checkout
  with a known branch and commit. Keep its canonical identity and permissions pinned to the run.
- Follow `src/main/ipc/register.ts:2417` and `src/renderer/features/sidebar/AddProjectMenu.tsx:52`
  for the selection and cancellation contract. Keep the picker behind the existing Rust broker
  command. The renderer cannot pick a starting path or receive filesystem authority. Reject any
  returned selection outside the pinned fixture before inspecting its contents. A cancelled or
  closed picker leaves no grant. Use a deterministic picker substitute for automated tests and
  verify actual native selection and cancellation in the disposable app.
- Bind an opaque, single-use, bounded selection to the main window, current run, and current
  sidecar generation. Recheck pinned identity at consumption. Reject stale or replayed selection,
  sidecar restart, forged selectors, symlink aliases, replacement directories, and a second
  window. The launcher and Rust authorize fixture identity; SQLite rows provide display data.
- Validate the setup and mode restrictions with `npm run tauri:dev:typecheck` and focused
  launcher and Rust broker tests. Confirm development shell smoke still starts in its normal mode.

### 2. Connect registration and removal to the existing sidebar

- Read `src/main/ipc/register.ts:2461`, `src/main/ipc/register.ts:2481`, and
  `src/main/db/repos/projects.ts:44` for registration, the live-workspace conflict, and soft archive.
  Reuse `ProjectsRepo` and the existing list projection. Confine repository inspection to the
  known fixture. Serialize registration for that fixture, prevent duplicate rows from concurrent
  calls, and keep its project ID scoped to registration routes. The new project cannot acquire
  existing workspace, PTY, or GitHub authority simply because the row exists.
- Add only the exact synthetic routes across `spikes/tauri-dev-shell/src/transport.ts`,
  `spikes/tauri-dev-shell/src-tauri/src/broker.rs`, and `src/main/tauri/devShellSidecar.ts`.
  Use exact payload checks, existing typed errors, and the existing `AddProjectMenu` and
  `ProjectGroup` actions. Project DTOs continue to expose synthetic path sentinels. Preserve
  current query/cache behavior so reload reflects the DB rather than optimistic mutation alone.
- Test live-workspace denial at the backend even when the UI hides or disables removal, and
  prove successful removal leaves repository bytes and archived workspace history intact. Test
  concurrent add, invalid ID, duplicate calls, rollback on failure, and restart after commit but
  before reply. A fresh list must reconcile committed state without replaying a request.
  Seed the active and archived workspace cases in disposable fixtures to exercise removal without
  expanding workspace routing for newly registered projects.
- Run existing Electron regression coverage with
  `node scripts/vitest-electron.mjs run src/main/ipc/register.projects.test.ts src/renderer/features/sidebar/Sidebar.test.tsx`.
  Run focused sidecar, transport, and Rust tests for the added routes.

### 3. Verify native UI, durability, and cleanup

- Exercise the real renderer from the existing sidebar. Cancel the picker, register the allowed
  fixture, reload, remove an inactive project, and confirm removal in a fresh list. Verify active
  workspace protection and imported-mode denial. Verify restart revokes old selections, there are
  no mutations outside the launcher root, and shutdown removes the disposable state and processes.
- Use the bounded lifecycle smoke pattern in `scripts/tauri-dev-shell-workspace-smoke.mjs` for
  automated evidence. Run `npm run tauri:dev:smoke`, `npm run tauri:dev:workspace:smoke`, the
  focused native onboarding proof, `bash ci/harness-gates.sh`, and `git diff --check`. Confirm
  that root `src-tauri` is absent and the shared contracts and capability files are unchanged.
- Update the route matrix with the verified synthetic evidence. Record independent verification
  and named security review of path authority, the picker, and the database mutations.

## Execution Strategy

- Implement the launcher fixture and grant together, then integrate the broker and sidecar, then
  exercise the existing renderer. Use one code owner for the cross-runtime route boundary.
- The test author owns the focused cancellation, identity, restart, and repository preservation
  tests. The code reviewer and independent verifier examine the built proof and the named human
  security review covers picker, path, and database authority.
- Keep Tauri 14 scoped to one synthetic workflow. Record a blocked native check as pending if the
  disposable graphical session is unavailable.

## Acceptance

- The existing sidebar registers and removes the authorized fixture through the frozen contracts.
- Cancellation, rejected selections, and imported modes cause zero writes. No attempted input
  grants access to an arbitrary repository or expands an existing route's authority.
- Removal refuses active workspaces and preserves repository data and archived history.
- Concurrent use and restart leave consistent project rows with no replay or duplicate entries.
- Electron regressions, native proof, capability checks, cleanup, and required reviews pass.
  The recorded result covers disposable project registration. Production Tauri stays **NO-GO**.
