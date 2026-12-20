# Plan: Tauri 40 — Offline Project Registration Parity

## Ticket / Feature

In ordinary `npm run tauri:dev` on Apple silicon, let a developer select one additional launcher-owned synthetic checkout through **Add Project → Add local repo**, manage its supported Settings, remove it safely and register it again.

**Planning only. Production Tauri remains NO-GO.** This is a child of [roadmap Task 6](tauri-migration-plan.md#task-6--generate-bounded-child-plans-and-keep-dual-runtime-gates-green). Electron remains authoritative for live work. No production root `src-tauri`, packaging for distribution, release or cutover.

### Scope and comparison decision

| Area | Required behavior |
| --- | --- |
| Existing Development | Preserve `dev-project`, its primary checkout, linked `dev-workspace`, both workspace locations, archive and restore, terminal, simulated chat, Files, Changes, Usage, Metrics and offline GitHub pickers. |
| Additional project | Only `control/onboarding-repository` inside this launch. Start unregistered. Allow its registration, supported project Settings and confirmed soft removal. No workspace creation, restore, execution, PTY, chat, file browsing, Git workbench or inherited Development grants. |
| Lifetime | Persist committed state through reload and supervised restart within the same launch. A fresh launch starts clean. Removing a project never deletes its checkout or history. Final disposal belongs to the launcher. |
| Frozen channels | Rust handles `project:pickDirectory` through AppKit. Node owns `project:add`, `project:list`, `project:remove`, the existing Settings routes, SQLite, runtime Git and filesystem effects. Keep the current three main-window broker permissions. |
| Comparison | Only Tauri `clean.project` may change, from `registration-denied` to `menu-only`. Preserve all 20 Electron outcomes, the other 19 Tauri outcomes, order and fixtures. Target 16 matches, four known gaps (Browser, Agents, Environment, Integrations), zero regressions and zero failures. |

Electron opens the menu, checks **both** Add local repo and Clone URL are enabled, then closes it. It never picks or clones. Tauri currently clicks Add local repo and expects an invalid-request error. A visible menu alone cannot earn the Tauri result. Require the existing menu checks **and** the verified registration lifecycle in Task 6. This observation cannot establish cloning parity.

Keep the existing Clone URL navigation honest. Show the offline limitation before opening it. Preserve access to the existing form and a working way back, with URL entry and submission unavailable in ordinary offline mode. Never send a clone request. Reject an inert button, a relabeled denial, hidden controls or an automation-only UI. If the menu contract cannot be met safely, leave the fifth gap open and the approved baseline untouched. Report the actual limitation, including any inconclusive result. Never describe a successful add as denied or weaken the scorer to force 16 matches.

No arbitrary directory access, real repositories, remote Git, cloning, hooks, setup scripts, external tools, credentials, network, live profiles or imported-profile mutations. Preserve standalone registration, Settings behavior, authenticated opt-ins, read-only imports and every other fixture's boundaries. No new IPC, shared contract, preload, Electron behavior, production dependency, capability or schema changes.

## Affected Files

### Read before implementing

Line references use the approved checkout. Below, `N/` means `src/main/tauri/`, `S/` means `spikes/tauri-dev-shell/`, `R/` means `S/src-tauri/src/`, `U/` means `src/renderer/` and `W/` means `scripts/tauri-workflow/`.

- Read `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md` (the referenced `.Codex/rules` directory is absent), `U/features/sidebar/AGENTS.md:1–32` and `S/AGENTS.md:10–28,171–196,245–258,351–381`. Review ownership, IPC, Git/filesystem access, Settings, SQLite and packaged verification with a named reviewer.
- Follow the [architecture](tauri-migration-plan.md#architecture-direction), [route backlog](../docs/tauri-route-parity.md#remaining-development-work), [inventory](../reports/tauri-route-inventory.md), [comparison runbook](../docs/tauri-workflow-comparison.md#review-a-change) and [approved baseline](../scripts/tauri-workflow/baseline.json).
- Reuse [14 native selection and registration](../reports/tauri-14-synthetic-project-registration-parity-implementation-report.md), [16 registered Settings and archive preferences](../reports/tauri-16-disposable-settings-behavior-implementation-report.md) and [24 integrated restrictions](../reports/tauri-24-main-integration-and-parity-implementation-report.md).
- Carry forward [34 paired observations](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md), [35 checkout integrity](../reports/tauri-35-files-and-git-changes-parity-implementation-report.md), [36 scoped analytics](../reports/tauri-36-offline-usage-and-workspace-metrics-parity-implementation-report.md), [37 picker interaction](../reports/tauri-37-offline-github-status-and-pr-issue-picker-parity-implementation-report.md), [38 protected chat](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md) and [39 ownership, recovery and approval](../reports/tauri-39-offline-project-folder-workspace-parity-implementation-report.md#human-security-and-baseline-approval).
- Trace `src/shared/ipc.ts:228–242,1021`, `src/preload/index.ts:75–90,210`, `U/ipc/index.ts:56–65`, `src/main/ipc/register.ts:1046–1061,2536–2545,2580–2629` and `register.projects.test.ts:70–115`. Check `src/main/git/index.ts:934–981`, `src/main/projectDirectoryName.ts:4–34`, `src/main/db/repos/projects.ts:19–104` and `src/main/db/migrations/0017_project_directory_name.ts:28–31`. Leave the Electron driver at `W/electron.mjs:480–485` unchanged.
- Compare `N/devShellOrdinaryChatSeed.ts:39–75`, `N/devShellProjectFolderCheckout.ts:291–349`, `scripts/tauri-dev-shell-workspace-review.mjs:125–218`, `R/workspace_review.rs:18–34,102–174` and `R/lib.rs:717–732`. The Development manifest does not recursively seal the contents of `control`.

### Modify

- Launcher and Node — `scripts/tauri-dev-shell.mjs:731–736,1048–1110,1217–1295,1393–1421,2803–2842,3049–3051,3241–3246`, `N/devShellSidecar.ts:540–649,682–701,1424–1438,1581–1592,1950–1969,2010–2038`, `N/devShellProjectRegistration.ts:56–128,153–351`, `N/devShellSettings.ts:620–632,826–831,889–937` as needed and adjacent tests. Reuse the existing repository layer and migrated ordinary seed.
- Native — `R/project_registration.rs:15–181,198–261`, `R/broker.rs:395–441,529–575,826–880`, `R/supervisor.rs:953–999,2455–2665,3631–3640,3995–4005,4478–4494`. Reuse `R/project_folder.rs` ownership checks. Keep ordinary bootstrap validation exact on both sides.
- Renderer — `S/src/transport.ts:42–48,724–746,1344–1374,1508–1537`, `U/features/sidebar/AddProjectMenu.tsx:48–109,129–195` and `ProjectGroup.tsx:39–61,93–128`. Check `U/stores/workspaces.ts:255–291`, `U/features/settings/SettingsPanel.tsx:129–141` and `U/features/sidebar/NewWorkspaceDialog.tsx:210–223` for stale state and Settings-only restrictions. Limit edits to genuine gaps.
- Comparison — `R/workflow_comparison.js:422–434`, `R/workflow_comparison.rs:23–43,302–310,510–660`, `W/tauri.mjs:55–184,281–375,492–545`, `scripts/tauri-workflow-compare.mjs:193–252,340–365,487–515`, `W/observations.mjs:14–49,111–232`, `W/report.mjs:145–179` and adjacent tests. Update `scripts/tauri-dev-shell-offline-github-smoke.mjs:34–86` and its tests. Check private instrumentation in the ordinary-chat and project-folder smoke runners and `W/chat-switch.mjs:1–24`. Defer `W/scenarios.mjs:39–45` and `W/baseline.json` to Task 7.
- Register new script tests in `vitest.config.ts:42–65`. Update `S/README.md:364–380,473–486`, `S/AGENTS.md`, `U/features/sidebar/AGENTS.md`, `docs/tauri-route-parity.md` and `docs/tauri-workflow-comparison.md`. Existing classifications in `scripts/tauri-route-inventory.mjs:15–20` already cover these routes.

### Create

- `N/devShellOrdinaryRegistration.test.ts` and `U/features/sidebar/OrdinaryProjectRegistration.test.tsx`. Extract a small pure `N/devShellProjectRegistrationPolicy.ts` only for decisions the sidecar actually uses.
- `S/project-registration-rs/` for verification only, with the TypeScript replay adapter and independent fixtures. Add `scripts/tauri-dev-shell-ordinary-registration-parity.mjs` and its `.test.ts`.
- `scripts/tauri-dev-shell-ordinary-registration-smoke.mjs`, its `.test.ts`, a private `scripts/tauri-dev-shell-ordinary-registration-probe.cjs` and `W/registration-recovery.{js,rs}` for independent snapshots and packaged faults.
- `W/baseline-tauri-39.json` as a byte-identical archive and `reports/tauri-40-offline-project-registration-parity-implementation-report.md` for checkpoints and decisions.

## Ordered Tasks

### Task 1 — Pin the reference and demonstrate the gap

1. Record HEAD, local changes including untracked inputs, staging, active sessions, disk space, architecture, unlocked desktop, rebuilt bindings and offline caches. Recompute provenance with the coordinator's exact sorted input set, excluding the active baseline and Markdown. Resolve unexplained drift before editing measured files.
2. Run `node scripts/tauri-route-inventory.mjs --check`, `shasum -a 256 scripts/tauri-workflow/baseline*.json reports/tauri-route-inventory.md`, `npm run tauri:dev:stage`, `npm run tauri:compare` and `npm run tauri:dev:project:smoke`. Require 15 matches, five gaps, no regressions and working standalone registration. Archive the verified baseline once. Check `cmp scripts/tauri-workflow/baseline.json scripts/tauri-workflow/baseline-tauri-39.json` and record the changed source digest.

| Approved input | SHA-256 |
| --- | --- |
| Source before archive, 1,157 inputs | `6283c9fe84bb917a9379eaafbf70988e0dd7e18e5587f53235a18c569c5bd6da` |
| Tauri 39 baseline | `01a9fd6c3c7746d2c93a964087475aa84b87e43d6c92b4c63ab0a8ebdf44cd6e` |
| Catalog | `d6b57130d02666ac01491569f646439c8c7a993128e633b2cc71a5a18a40699b` |
| Inventory | `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8` |
| Independent strict JSON report | `fd75c8745253b51c6c7f0e309f771b481c5cb3ee7297ebf29bf33101b9f6f08c` |

3. Have the test author capture the current ordinary denial, a stale picker after document replacement, a duplicate or reused registration, and fabricated `menu-only` receipts before implementation. Retain the original restricted-mode tests. Run `node scripts/vitest-electron.mjs run src/main/ipc/register.projects.test.ts src/main/tauri/devShellProjectRegistration.test.ts src/main/tauri/devShellOrdinaryRegistration.test.ts scripts/tauri-workflow/observations.test.ts`. Record the expected failures.

### Task 2 — Seed and authenticate a second checkout

- Extend the existing ordinary arm64 seed path shared by the launcher and paired worker. Reuse the Tauri 14 isolated Git initialization and README, fixed local `main`, no remotes, no hooks, templates or credential helpers. Include both registered local Settings slots in the disposable profile before copying. Leave Development's seed, worktree and source seal intact. Never add the checkout to executable workspace roots.
- Keep standalone `--project-registration` separate. Simply combining its flag with `ordinaryReview` fails the launcher conflicts, Rust environment allowlist and Node's exact bootstrap shape. Bind the additional fixture to the existing verified ordinary launch with an independently authenticated pin. Preserve strict mode exclusions, reject partial or extra fields and reject a stray folder or environment switch as authority. Admit the same ordinary bootstrap in the comparison build. No new public switch.
- Pin canonical ancestors, owner, modes, device/inode, checkout, Git metadata, HEAD, expected ref and commit before handoff. Independently check them in Rust and Node. Retain the original pins through restarts. Bound reads and reject traversal, links, aliases, metadata substitutions, changed configuration, detachment, same-path replacements and nonregular entries before use. Never traverse unapproved picker results. Seal the second tree including Git and index separately for both ordinary and comparison cleanup. Keep its identity independent of the Development review grant.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellSidecar.test.ts scripts/tauri-workflow/tauri.test.ts`. Exercise every launch family and tampered bootstrap. Ensure an ordinary registration cannot enable the legacy scripted picker.

### Task 3 — Bind selection, persistence and Settings to the current owner

- Mirror the ordinary feed capture in `R/broker.rs:417–441` **before** opening a sheet or queuing work. Allow one attached main-window sheet, one directory and one opaque selection valid for at most the existing 30 seconds. Revoke on new pick, cancellation, expiry, close, reload, feed retirement, restart or shutdown. A late callback cannot overwrite or cancel a newer pick. Consume once before add dispatch, including failed adds. Never accept a raw path or the display sentinel as a WebView grant.
- Bind the private request to the validated run, window, current document, process generation and operation. Recheck after awaits, inside queues before mutation and before delivery. Keep waits off AppKit. Drop stale replies and require fresh reads after ambiguous commits. Reject missing, extra, oversized or malformed fields, foreign owners, reused selectors and stale IDs. Use existing typed errors and redacted DTOs. Never forward native paths or grant values to reports, logs or markers.
- Reuse `DevShellProjectRegistration` and `ProjectsRepo`. Validate the stored project and pinned metadata before add, list projection, registered Settings and removal. Serialize membership with the existing Settings-then-registration lock order. Keep the membership check and write atomic against competing requests using the disposable database layer. Publish one `settings:changed` per committed membership change and none on cancellation, rejected writes or duplicate reuse.
- Match Electron on valid Git metadata, ordering by descending creation time then ID, visibility and soft archive. Document deliberate differences. Electron creates on every add and derives a basename. Tauri shows the fixed safe label and path sentinel, reuses the sole active row on a **fresh** duplicate pick, and rejects ambiguous or malformed ownership. No duplicate inserts. Preserve the unique internal directory name across archived rows without probing the user's projects directory.
- Reject removal of Development, missing, archived or foreign rows and any project with a non-archived workspace. Preserve archived workspace, chat and Settings records. Re-registration creates a new UUIDv7 with a new directory identity and fresh shared/local defaults. Old IDs cannot read or write the new registration. Verify no lost update, duplicate event or deadlock under simultaneous add, remove, list and Settings writes.
- Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellProjectRegistration.test.ts src/main/tauri/devShellOrdinaryRegistration.test.ts src/main/tauri/devShellSettings.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml`. Use both mocked failures and real migrated disposable SQLite. Inject active and archived rows privately without granting workspace creation.

### Task 4 — Use the real sidebar and Settings

- Reuse AddProjectMenu, ProjectGroup and the existing transport. Wait for the current event registration before ordinary project calls, snapshot selectors before asynchronous work and suppress stale successes and errors. A cancelled pick returns `null` and leaves selection, sidebar, database, Settings and events unchanged. Show a bounded explanation for a rejected choice. Require a new pick to retry. Prevent double submission.
- After a confirmed add, show and select one entry, reconcile from a fresh list and keep Development reachable. Verify Settings → Projects shows only the current eligible registration. Exercise supported shared and local overrides, precedence, reload, removal and reset. Prevent delayed query results or Settings writes from reviving a removed row. Use the existing Tauri in-app confirmation. Cancel preserves everything. Confirm hides only the committed row, invalidates affected queries and restores a valid selection.
- ProjectGroup queries workspaces for every project. Allow a truthful empty list for the new registration. Keep creation and restore confined to the seed project. Protect tools independently in Node and Rust even if a renderer sends direct requests. No Development removal, project-folder privilege, shell, Files, Git, provider or task access through a new ID. Keep Electron's native confirmation, clone form and all special modes unchanged.
- Test visible enabled menu navigation, offline explanation, unavailable clone submission, selection cancellation, rapid clicks, failures, removal conflicts, stale replies, reload and Settings isolation. Run `node scripts/vitest-electron.mjs run src/renderer/features/sidebar/*.test.tsx src/renderer/features/settings/SettingsPanel.test.tsx src/renderer/stores/workspaces.test.ts spikes/tauri-dev-shell/src/transport.test.ts`.

### Task 5 — Verify pure decisions with Rust Anything

- Mirror `scripts/tauri-dev-shell-project-folder-parity.mjs:20–100` and `S/project-folder-rs/`. Use the pinned offline Rust Anything 6.1.0 and staged Node runtime in isolated temporary storage. Pin the tool, lockfile, adapter, actual TypeScript sources, fixtures, Rust sources and recordings. Keep verification artifacts out of the app, sidecar resources, public IPC and runtime decisions.
- Replay real TypeScript functions for eligibility, display and managed naming, duplicate versus fresh registration, removal eligibility and redacted list projection. Use `allocateProjectDirectoryName` with supplied entries, the actual sidecar policy and the stored row ordering. Compare deterministic fields or normalized identities. Keep Electron reference behavior and disposable restrictions separately asserted. No hand-copied TypeScript oracle, live root lookup or claim that replay proves OS picker, filesystem, database or concurrency behavior.
- Cover empty, Unicode, case and suffix collisions, mixed archived and active rows, tied timestamps, invalid ownership, duplicate rows, stale IDs, every live status and history preservation. Require recorded, fresh held-out, independently authored, perturbed and malformed cases. Deliberate faults in each decision family must be detected. Record counts, digests and exclusions. Run `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-ordinary-registration-parity.test.ts` and `node scripts/tauri-dev-shell-ordinary-registration-parity.mjs`.

### Task 6 — Prove the paired workflow and packaged failure cases

**Paired comparison, no restarts**

1. Preserve the two independent peers and the 17 clean and three changed observations. At clean index 5 check the original visible enabled menu entries, verify truthful offline navigation and return, and cancel the real local action. Hold the result pending. Follow the deferred location pattern in `R/workflow_comparison.rs:625–651`. Complete registration after theme, chat and project-folder proofs so the new sidebar row cannot change their selectors. Keep the changed fixture limited to its three observations.
2. For automation only, substitute fixed cancel and approved outcomes at the native sheet boundary using the private comparison build. Exercise the real clicks, broker, grant consumption, authenticated Node mutations and repository layer. No synthetic success injected into the renderer. Require actual AppKit cancel and selection separately in the packaged and ordinary walkthroughs before promotion.
3. Prove add → visible row and fresh list → reload and same persisted identity → cancel removal → confirm and verify absence → fresh registration with distinct identity and defaults → final soft removal → return to Development. Cross-check the supervisor's actual operation and read records against the rendered identities. Require independent read-only evidence of committed and archived rows before runtime disposal and unchanged checkout seals. Disable credit on missing writes or stale documents. Keep identifiers private.
4. Preserve the exact theme check of one write and one event before membership changes. Each add and remove also emits `settings:changed` (`R/supervisor.rs:4478–4483`). With two adds, two removals and read-only project Settings in the paired run, require one write and five total events, with each increase tied to its operation. Keep the changed fixture at zero. Test Settings writes in separate sessions. Never loosen equality to a minimum.
5. Protect Tauri `menu-only` exclusively for `clean.project` in observations, including candidate and publication paths. Require a separate bounded, ordered receipt tied to the exact clean challenge, current document sequence, actual paired arrays and launch. Release its single-use authorization only after verified shutdown, seals, peer overlap and cleanup. A reviewed expectation cannot mint evidence. Preserve the separate chat and location proofs and prohibitions on `cli-and-key`, `editable` and `managed`.
6. Reject hidden or inert controls, swapped IDs, forged visible success, missing steps, edited or replayed arrays, foreign receipts, mismatched peers and uncertain teardown. Missing evidence or an unsafe grant must fail closed (exit 2). A verified functional regression exits 1. Keep the old denial observable only when it really occurs. Update the private GitHub corruption check to verify all three raw receipts and reject all three unpaired matches. Retain its sole PR regression. Check ordinary-chat and project-folder private build anchors, including the inert switch-project fixture.

**Separate packaged macOS arm64 tests**

Use isolated private builds patterned on `scripts/tauri-dev-shell-project-folder-smoke.mjs:160–185,368–398,429–534` and its read-only database probe. Verify app, Node and native module architectures. Use fixed private barriers and consistent SQLite snapshots including WAL while the runtime still exists. No public crash control, arbitrary picker input, network, live account or automation hooks in the uninstrumented app.

| Case | Required evidence |
| --- | --- |
| Real main-window AppKit sheet and actual sidebar | Cancel, choose the launcher's folder, reload, confirm removal and register again. Verify the actual sheet separately from scripted results. |
| Add, remove and re-add, each immediately before commit and after commit before reply | Six crash windows. One supervised restart, old state before commit or exactly one committed transition afterward. Fresh list and Settings read, no replay or duplicate history. |
| Concurrent picker, concurrent adds, stale document, expired grant, process replacement, Settings race, lost acknowledgement | One active identity at most. No stale capability, cross-owner result, wrong-row write or duplicate event. Repeated crash exhausts the existing restart budget safely. |
| Live workspace, archived workspace with chat, duplicate row, stale Settings slots | Private fixtures prove refusal or preserved history and correct defaults. No secondary workspace rights exposed. |
| Wrong directory, symlink, swapped ancestor or checkout, hard-linked metadata, changed ref/config, dirty or substituted file, forged payload | Reject invalid authority without following links, repairing or removing repository data. Compare snapshots against the deliberately injected state. No access outside the fixture. |
| Shutdown during sheet, pending mutation, restart or comparison | Verify cancellation, owner-scoped acknowledgements, no callbacks into retired documents, released locks, stopped children and PTYs, no owned session, database, grant, listener or temporary build residue. |

Run `node scripts/vitest-electron.mjs run scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts scripts/tauri-dev-shell-*-smoke.test.ts`, `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --features workflow-comparison` and the four packaged scripts listed in the gate below. With the original baseline and catalog, require `npm run tauri:compare` to exit **1** solely for the proven project improvement, with 15 unchanged matches and four known gaps. Any other change needs investigation. If the menu cannot qualify, retain the approved reference, record the open gap and stop promotion.

### Task 7 — Reproduce, independently verify and review the baseline

- After the preceding proof, update only the project description, scope and dependencies in the ordered scenario catalog. Distinguish Electron's menu inspection from Tauri's actual disposable registration. Describe clone navigation separately from execution. Document restrictions, recovery and rollback. Keep all historical archives intact.
- Freeze measured inputs. Run `npm run tauri:compare -- --candidate` twice in fresh sessions. Require exit 0 and byte-identical sanitized JSON and Markdown, same source, inventory and catalog hashes, and exactly one Tauri cell change across all 20 pairs. Have an independent technical reviewer inspect the receipts, the negative cases and the exact delta. Only then manually propose the catalog digest and Tauri `clean.project` cell in `W/baseline.json`. No automatic acceptance.
- Run the gate and ordinary walkthrough. Repeat affected proofs, both candidates and both final comparisons after measured source changes. Record sanitized versions, hashes, counts, cleanup, failures, skipped checks, limitations and proposed baseline SHA-256. Exclude paths, tokens, raw grant or challenge data, user content, database rows and logs from shared evidence.
- An independent verifier must reconstruct hashes, rebuild on native arm64, verify executable and module architectures, challenge proof substitution, rerun Rust Anything, packaged failure cases and strict comparison, and confirm shutdown and zero residue. Require separate named human decisions on the Tauri 40 disposable security boundary and **exact** proposed baseline digest. Record both in the report and runbook before closure. Prior approvals do not transfer.

## Execution Strategy

- **Task shape** — High complexity across native selection, renderer IPC, SQLite, Git ownership, Settings isolation and comparison integrity.
- **Pattern** — Evaluator-optimizer with independent tests, technical review and mandatory independent verification.
- **Agents** — Lead owns reference, launcher, comparison, staging, gate and documentation. One `coder` owns Node, one owns native runtime and one owns renderer/transport. A parity `coder` owns verification-only replay. A separate `test-author` owns adjacent tests. Independent `code-review` and `verifier` agents evaluate the implementation and reproduce the results.
- **Orchestration** — Prefer a team when enabled and available, otherwise parallel subagents. After Task 1 agree on fixture identity, ownership, bootstrap, lock order and evidence. Split Tasks 2–4 by the file ownership above. Hand off inline Rust tests and any private instrumentation explicitly. Start Task 5 after policy interfaces stabilize. The lead integrates Tasks 6–7 and owns Vitest configuration and baseline files. Serialize staging, builds, native sessions and gate runs except for the intended paired peers.
- **Rationale** — A responsive sidebar can conceal a stale grant, an uncommitted row or an invalid comparison. Verify each independently.

## Execution Bounds

- Budget 30 minutes or 40 tool calls per pass, whichever comes first. Record completed checks, next command, owned resources and pending decisions at each checkpoint.
- Stop after 10 minutes without a verified finding or two failed attempts at the same required dependency. Record the blocker and leave affected checks pending. Never substitute simulated evidence for a missing native session.
- Monitor free space and reuse verified caches. Restore default staging on exit. Clean only owned output after processes stop. Preserve unrelated changes and active sessions. No blanket cleanup or process-name kills.

## Validation Gate

Run from the repository root on an unlocked native Apple silicon Mac with cached offline tools and rebuilt Electron bindings. Run the reference, old-catalog delta and two reviewed candidates in order before this final gate. No authenticated fixture or live profile.

```bash
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
trap 'npm run tauri:dev:stage' EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/ipc/register.projects.test.ts src/main/tauri/devShellProjectRegistration.test.ts src/main/tauri/devShellOrdinaryRegistration.test.ts src/main/tauri/devShellSettings.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellProjectFolder.test.ts
node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/renderer/features/sidebar/*.test.tsx src/renderer/stores/workspaces.test.ts src/renderer/features/settings/SettingsPanel.test.tsx
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-ordinary-registration-*.test.ts scripts/tauri-dev-shell-*-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
node scripts/tauri-dev-shell-ordinary-registration-parity.mjs
node scripts/tauri-dev-shell-project-folder-parity.mjs
node scripts/tauri-dev-shell-ordinary-chat-parity.mjs
node scripts/tauri-dev-shell-github-picker-parity.mjs
node scripts/tauri-dev-shell-analytics-parity.mjs
npm run tauri:dev:git-workbench:parity
node scripts/tauri-dev-shell-ordinary-registration-smoke.mjs
node scripts/tauri-dev-shell-project-folder-smoke.mjs
node scripts/tauri-dev-shell-ordinary-chat-smoke.mjs
node scripts/tauri-dev-shell-offline-github-smoke.mjs
npm run tauri:dev:smoke
npm run tauri:dev:workspace:smoke
npm run tauri:dev:project:smoke
npm run tauri:dev:settings:smoke
npm run tauri:dev:settings:behavior:smoke
npm run tauri:dev:diff:smoke
npm run tauri:dev:git-workbench:smoke
npm run tauri:dev:git-staging:smoke
npm run tauri:dev:stage
npm run tauri:compare
npm run tauri:compare -- --with-rust
node scripts/tauri-route-inventory.mjs --check
bash ci/harness-gates.sh
git diff --check
shasum -a 256 scripts/tauri-workflow/baseline*.json spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Require both comparison modes to exit 0 on the proposed baseline with 16 matches, four known gaps, zero regressions or failures, offline peer overlap, zero restarts and verified cleanup. Strict mode retains its pre-existing Git proof. Registration replay is a separate gate. Preserve the inventory counts of 64/214 commands, 7/24 events and 6/11 streams, capability SHA-256 `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and configuration SHA-256 `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`.

**Ordinary walkthrough.** Launch unflagged `npm run tauri:dev`. Check Development, the offline clone limitation and return navigation. Cancel the native sheet and verify no change. Reopen it and select only `onboarding-repository`. Verify one row, repeat selection, edit supported Settings, reload and check persistence. Confirm no workspace creation or tools for that project. Cancel removal, then confirm. Re-register, check defaults and remove again. Return to Development and exercise chat, Files, Changes, Usage, Metrics, GitHub pickers and terminal. Verify both workspace locations in fresh sessions where needed. Quit, verify disposal and relaunch into a clean profile. Record actual steps and any skips. Obtain a human walkthrough if automation cannot operate the native sheet or ordinary window.

**Rollback.** Stop owned sessions. Restore Tauri 39 code, catalog, evidence rules and archived baseline together, preserving unrelated work. Restage and verify ordinary registration denial, opt-in registration success, protected chat and location, then both comparisons at 15 matches and five gaps. No profile repair or migration.

## Acceptance Criteria

- [ ] Unflagged development supports native selection, cancellation, registration, duplicate prevention, persisted list and Settings, confirmed removal and fresh re-registration on the one allowed repository.
- [ ] Active workspaces block removal. Repository contents, Git state, source profile and archived history survive. Current Settings stay scoped to the correct identity across reload and restart.
- [ ] Independent mocked and SQLite tests and the packaged arm64 WebView prove invalid selection rejection, concurrency, stale ownership, six crash windows, deterministic shutdown and zero residue.
- [ ] Development, special modes, Electron, frozen contracts, hardening and native capabilities remain intact. No URL cloning, live data, new execution rights or production root.
- [ ] Rust Anything matches actual TypeScript decisions and detects deliberate errors. Real picker evidence and the ordinary walkthrough pass separately.
- [ ] Only proven Tauri `clean.project` earns `menu-only`. Two identical candidates and both final modes prove 16 matches, four gaps and zero regressions. Otherwise keep the gap open and withhold baseline promotion.
- [ ] All blocking gates, independent review and native verification pass. Record `/verify` evidence in the implementation report and separate named human approvals for security and the exact baseline digest. **Production Tauri remains NO-GO.**
