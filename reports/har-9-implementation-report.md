# HAR-9 implementation

[Plan](../plans/har-9-plan.md) · Sequential implementation and review, with no subagents.

The CLI and MCP share the strict workspace.setup request. Desktop checks the project grant, resolves effective settings, verifies the registered checkout and asks for one-time consent. It repeats those checks before admission. The control ledger retains the operation ID for the life of the grant, subject to the existing 1,024-entry capacity. The server refuses new writes when full. A lost completion becomes unknown.

The workspace manager runs project Setup in place with its allocated port and an empty reused-folder list. Existing workspaces skip checkout preparation and folder copying. Named startup steps use the Desktop process runner. The final selected name accepts the readiness port, matching creation. Watch step zero represents project Setup. Later entries correspond to the submitted order. No command output is persisted or streamed to control clients.

## Evidence

- The locked offline Rust workspace suite passed 34 tests with two build jobs. Formatting and Clippy with warnings denied passed.
- The disposable fixture in src/main/control/workspaceSetup.test.ts passed with the debug CLI, stdio MCP and a bundled Electron 43.1.0 main process. It exercised SQLite, real Git worktrees, default and ordered named scripts, a real TCP listener, exit 7, skipped and unknown outcomes, replay after listener restart, conflicts, disconnection, changed settings and branch, revoked and wrong grants, and isolation. It also passed with direct control requests.
- The standalone build used cached lockfile inputs, a locally compiled SQLite binding and a small assertion adapter in place of Vitest. Approval responses and bearer injection were fixture-only. No live profile, Keychain or signed release was used.

## Standard verification on 6ad85bc4964c2f3b11211f9329be18fc87b5e3e7

The earlier dependency blocker was resolved with `npm ci --prefer-offline --no-audit --no-fund` in this worktree. Electron rebuild completed for better-sqlite3 and node-pty. The lockfile was unchanged.

- `cargo build --offline --locked -j2 --bin harness` ran from crates.
- `npm run check` passed with VITEST_MIN_FORKS=1, VITEST_MAX_FORKS=2 and HARNESS_TEST_CLI pointing to crates/target/debug/harness. TypeScript, ESLint, Electron Vitest and the main, preload and renderer builds passed. Vitest reported 2,597 passed and four skipped across 245 passing files and one skipped file. All three workspaceSetup tests passed.
- The remaining gates passed via `bash ci/harness-gates.sh format dispatch_isolation deps_verify deps_audit`. Offline audit provides no current vulnerability assurance.

## Built Desktop verification

A temporary Electron launcher imported the unmodified out/main/index.js and opened the built Desktop window with disposable user data. It exposed packaged status only at the control listener gate, redirected the home path, blocked protocol registration and external fetch, used a mock provider and scripted the native approval responses. A temporary socket relay supplied a synthetic grant to the debug clients. The first launch stalled on a macOS Keychain authorization request and was terminated without approval. The successful launch used --use-mock-keychain and disabled safeStorage. No live credentials were supplied.

The compiled CLI registered a local Git repository, created two worktrees without setup and ran explicit default Setup. The stdio MCP client observed running and successful states, recovered the same operation ID on replay and saw a conflict for an overlapping request. The marker matched the intended checkout, allocated port and configured environment. Denial, configuration changes during approval and MCP cancellation left no marker. An exit of 7 was reported and replayed. A named run executed lifecycle Setup, build and API in order. The final step reported loopback port 53070 open. The other worktree remained untouched. The approval detail identified the workspace, step order and port. The fixture checked operation responses and ledger for command and environment canaries, then shut Desktop down.

SHA-256 of the tested artifacts

- out/main/index.js `e0b970982bdb594fca92c2af43f3719ddeeab70d64f487616f5a97afb66f8a5e`
- crates/target/debug/harness `6598071c4966f88a2eb85dea0dec46a55a20a66c004be3faec17a155aa60e181`

Native dialog appearance, signed-client identity, independent review and hosted CI remain unverified.

## Independent review follow-up on 78eedf2

Three new tests failed before the fixes. Restore reactivated a retained checkout after another workspace acquired it, Setup admitted a checkout with a second owner added during approval, and creation accepted the same client's returned Setup UUID.

All three passed after the fixes. Two additional tests covered a filesystem alias with a distinct worktree and forced Setup UUID collisions with both live and durable creation reservations. Replay retained its original result and another grant could independently use the same ID.

The full local gate passed with two Vitest forks and the compiled debug CLI. Electron Vitest reported 2,603 passing tests and three skipped. The locked offline Rust suite passed 34 tests. Audit was offline.

The disposable Desktop fixture used the newly built main bundle (SHA-256 `218363a4667a47c78d8e3fd3c864db66e34c3dc5de6947a7ec5be62f722a258d`) and the same debug CLI hash recorded above. The CLI archived a project workspace and created a differently named replacement. Restore through the renderer bridge returned conflict and the old row remained archived. Creation with the returned Setup UUID exited 5, left the row count unchanged and preserved the original watch target. The fixture also passed approval, denial, stale settings, cancelled MCP request, default environment, concurrent conflict, replay, exit 7, ordered named scripts, loopback readiness on port 53698 and distinct worktree isolation. The launcher used mock Keychain, disabled secure storage, scripted native approval responses and a synthetic grant. Hosted CI and independent verification of these fixes remain separate.

## Second acceptance review on b47a617

Three integration tests reproduced the reported failures before the fixes. Setup rejected the managed checkout of a linked project, a batch retry acquired the workspace during default Setup, and Setup admitted a checkout held under another batch workspace ID. All three passed after the fixes, including a claim acquired during approval, an alias of the same directory and concurrent use of a disjoint checkout.

A fourth test retried a failed batch chat through the real MetaHarness reservation and supervisor with a disposable provider executable. With the old admission code the retry reached execution and failed. With the fix it returned conflict before the first chat checkpoint. After Setup released the checkout the retry reached the original chat again. All eight batch child tests passed.

The local gate passed with two Vitest forks, including compiled CLI and stdio MCP coverage. The locked offline Rust suite passed 34 tests. After the build completed, the disposable Electron fixture registered a linked worktree through the Desktop project:add bridge and ran Setup on its managed checkout. CLI default Setup, MCP named steps, port 53999 on the selected step, approval, denial, stale settings, cancellation, busy conflict, success and failure replay, creation UUID collision, workspace isolation and output redaction passed.

The tested main bundle SHA-256 was `f72b9b284c4e4c213cd08877fb9b1247456a8c2dc3d12425a2e3030a336fb7f1`. The compiled CLI SHA-256 was `6598071c4966f88a2eb85dea0dec46a55a20a66c004be3faec17a155aa60e181`. The launcher enabled the packaged listener in the development runtime and used isolated profiles, a mock Keychain, scripted decisions and a synthetic project grant. No live provider, native dialog interaction, signing or online audit was tested.

## Third acceptance review on f720a64

Four focused tests failed before the fixes. Creation repopulated a missing live checkout, Git entered worktree creation without a reservation, creation missed the simulated final ownership conflict, and signal termination threw after persistence. All four passed with the changes. The cleanup test also verified removal of the newly added Git worktree and release of the destination claim.

The full local gate passed with two Vitest forks and the compiled CLI. Electron Vitest reported 2,611 passing tests and three skipped. The offline locked Rust suite passed 34 tests. The dependency audit ran offline.

The disposable fixture ran the built Electron main bundle (SHA-256 `b520349f5264c45263fcb94063453fb60974a67acabb62e35fe38c15d2765bb8`) with the same compiled CLI as the second review. It created a workspace through the renderer stream, removed only its temporary Git worktree and requested a different name and branch at the same destination. Desktop returned conflict. The original row remained idle, the path absent and the replacement branch uncreated.

A Setup shell terminated itself with SIGTERM. The Desktop creation stream completed with the row saved as needs_attention. A subsequent stdio MCP run_setup failed with no numeric exit code and replay returned the same operation. The fixture also passed CLI default Setup, named MCP steps, loopback readiness on port 54263, denial, stale settings, cancellation, concurrent conflict, exit 7, replay, isolation and redaction. The test launcher used isolated profiles, scripted approvals, mock Keychain and a synthetic grant. Native approval interaction, signing, hosted CI and live integrations remain untested.
