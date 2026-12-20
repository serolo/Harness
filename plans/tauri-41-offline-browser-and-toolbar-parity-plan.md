# Plan: Tauri 41 — Offline Browser and Toolbar Parity

## Ticket / Feature

Give the existing Harness Browser panel a real, isolated, offline guest in ordinary `npm run tauri:dev` on native Apple silicon macOS. Only the current manual conversation in the launcher's disposable Development workspace may own it.

**Planning only. Production Tauri remains NO-GO.** This is a child of [roadmap Task 6](tauri-migration-plan.md#task-6--generate-bounded-child-plans-and-keep-dual-runtime-gates-green). Electron remains authoritative for live work. No production root `src-tauri`, release, signing, publishing or cutover.

| Decision | Scope |
| --- | --- |
| User experience | Open Browser from the existing toolbar, follow a link between real offline pages, use the address bar, Back, Forward, Reload and Stop, recover from errors, resize, switch tools and return to a working Terminal. Label the surface **Offline browser · Sample pages only**. |
| Authorization | Ordinary launcher-owned `dev-project` → `dev-workspace` → verified current manual context → fresh panel. No registered Settings-only projects, other worktrees, project-folder workspaces, tasks, imported or live profiles, or special fixtures. |
| Public surface | Reuse only the manual subset of `browser:control` and the owner-scoped `browser:state` event. Deny `browser:reveal`, ready, sharing, journals, clear, proposals, agent actions and external openers. Preserve frozen contracts, existing three main-window permissions and CSP. |
| Comparison | Only Tauri `clean.toolbar` may move from `terminal-only` to `browser-terminal`. Preserve the order, all 20 Electron and 19 other Tauri outcomes. Target 17 matches, three known gaps (Agents, Environment and Integrations), zero regressions and zero failures. This measures toolbar access to a bounded browser. It confers no general web access. |
| Failure policy | Unproven isolation, rendering, terminal return, ownership or cleanup blocks credit. Keep the approved Tauri 40 reference and the toolbar gap. Never describe an unsafe or inconclusive run as a clean denial. |

## Architecture and security decision before implementation

**Recommended design — one dedicated native macOS WKWebView per panel, owned by Rust.** Keep the trusted React toolbar, address bar and controls in the existing main WebView. Attach a separate AppKit guest only inside the validated viewport. Use the supervised Node sidecar to verify the workspace and conversation from committed disposable state. Rust owns the ephemeral navigation state and emits validated state to the existing main feed. No new SQLite tables, stored browser state, public commands, npm dependencies or helper executable in the app.

Before writing implementation code, complete Task 1 and record an explicit **GO for this isolated design** or **NO-GO** in the phase report. Require the technical security reviewer and lead to document the trust boundaries, guest containment, available public APIs on supported macOS versions, ownership of native callbacks, evidence for outbound denial and cleanup, and the separate Terminal proof. A conditional design choice is not evidence that the implementation works. If a required control cannot be enforced with the existing permissions, stop before enabling the feature, record the gap and request a separate decision. Final named human approvals remain distinct.

- Reject an iframe or injected HTML in the Harness renderer, a second Tauri-managed WebView under the main window, or copying its configuration. The app capability targets the main window. The guest must never join Tauri's bridge, protocol handlers or event registry. Do not reuse Electron's validation preload, sharing or provider broker.
- Create a fresh [WebKit configuration](https://developer.apple.com/documentation/webkit/wkwebviewconfiguration), [nonpersistent data store](https://developer.apple.com/documentation/webkit/wkwebsitedatastore/nonpersistent%28%29) and empty user content controller for each mount. Disable [page JavaScript](https://developer.apple.com/documentation/webkit/wkwebpagepreferences/allowscontentjavascript), inspection, remote debugging, user scripts, message handlers, opener and automatic window creation. No dependency on process-pool separation. Memory-only storage alone cannot prove network denial.
- Serve only bounded, compiled, script-free fixture bytes through a guest-only [WKURLSchemeHandler](https://developer.apple.com/documentation/webkit/wkurlschemehandler). Bind the exact version and content digest to the launcher-owned ordinary review manifest. The guest scheme is private to this configuration, never registered with macOS or Tauri. Use exact synthetic HTTPS display aliases under `https://browser.invalid/` for the address bar and TypeScript validation. Map them to fixed page IDs before WebKit sees a request. No DNS, sockets, HTTP server, disk-backed pages, renderer-provided HTML, filesystem paths or arbitrary scheme dispatch. The existing dev shell's Vite connection is outside the guest and inaccessible to it.
- Layer restrictive document CSP, fixed main-frame navigation and response policy, and independent subresource blocking. Deny default handling of redirects, authentication, child frames, downloads, popups, media, device access, location, file panels, clipboard, drag and drop, external menus and permission prompts. Reject unknown schemes, app/IPC URLs, file/data/blob URLs, localhost and loopback. Require independent observation of WebKit helper egress as well as callback decisions. Inherited Node restrictions do not establish guest isolation.

## Affected Files

### Read before implementing

Line numbers refer to the Tauri 40 working tree. `S/` denotes `spikes/tauri-dev-shell/`, `R/` denotes `S/src-tauri/src/`, `U/` denotes `src/renderer/`, `N/` denotes `src/main/tauri/` and `W/` denotes `scripts/tauri-workflow/`.

- Read root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md` (the referenced `.Codex/rules` is absent), `src/main/browser/AGENTS.md`, `U/app/AGENTS.md:18–27,96–105`, `U/features/{chat,terminal}/AGENTS.md` and `S/AGENTS.md:8–45,170–196,350–393`. Keep the Electron-only reveal and agent rules. Narrow the current Electron-only panel rule explicitly for the offline guest.
- Follow [architecture](tauri-migration-plan.md#architecture-direction), [route backlog](../docs/tauri-route-parity.md#remaining-development-work), [inventory](../reports/tauri-route-inventory.md), [runbook](../docs/tauri-workflow-comparison.md#review-a-change), [approved expectations](../scripts/tauri-workflow/baseline.json) and [Tauri 40 approval](../reports/tauri-40-offline-project-registration-parity-implementation-report.md#human-security-and-baseline-approval).
- Carry forward [34 paired measurements](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md), [35 visible evidence and checkout seals](../reports/tauri-35-files-and-git-changes-parity-implementation-report.md), [36 scoped reads](../reports/tauri-36-offline-usage-and-workspace-metrics-parity-implementation-report.md), [37 interactive picker checks](../reports/tauri-37-offline-github-status-and-pr-issue-picker-parity-implementation-report.md), [38 protected chat](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md), [39 lifecycle](../reports/tauri-39-offline-project-folder-workspace-parity-implementation-report.md) and [40 independent identity and recovery evidence](../reports/tauri-40-offline-project-registration-parity-implementation-report.md).
- Trace `src/shared/browser.ts:1–48`, `src/shared/ipc.ts:1497–1519`, `src/main/ipc/register.ts:2429`, `src/preload/index.ts:75–107,210`, `U/ipc/index.ts:56–76` and `U/ipc/transport.ts:17–92`. Leave these unchanged. See `src/main/browser/{actions.ts:1–12,service.ts:21–79,112–156,268–377,session.ts:32–143,155–205,232–334,389–400,service.test.ts:1–136,privacy.test.ts}` for authoritative behavior.
- Check `U/features/tasks/TasksPanel.tsx:190–194,436–449`, `U/features/terminal/TerminalPanel.tsx:514–521`, `N/devShellPty.ts:227`, `W/fixtures.mjs:28–39` and `W/tauri.mjs:330–331`. Terminal automatically launches a shell. The paired process policy excludes it and its helper. Preserve the policy.
- Check `R/sound_preview.rs:43–119` for main-thread handling, `R/workspace_review.rs:290–367` for full ownership checks, `N/devShellWorkspaceReview.ts:105–138,219–250`, `N/devShellChatStreamStore.ts:168–233`, and `S/src-tauri/{capabilities/main.json,tauri.conf.json}`. Review `scripts/benchmark-desktop.ts:783–786,843–915,1412–1421` for WebKit helper accounting without bringing private selectors into ordinary builds.

### Modify

- Launcher and sidecar — `scripts/tauri-dev-shell-workspace-review.mjs:350–384` and `scripts/tauri-dev-shell.test.ts` for the fixed fixture binding shared by ordinary and paired launches. Trace `scripts/tauri-dev-shell.mjs:2938–2973,3184–3188` and `W/tauri.mjs:342–428`. Keep mode exclusions. `N/devShellSidecar.ts:1033,1536–1550,1654–1686,1819–1867` for private read-only ownership validation.
- Native — `S/src-tauri/Cargo.toml:26–31` and lockfile for the minimum macOS-only features of already pinned objc2 bindings. `R/{lib.rs:697–735,878–904,broker.rs:150,417–459,workspace_review.rs:330–367,ordinary_chat.rs:93–154,supervisor.rs:955–1156,2240–2265,2313–2329,3341–3459,3639–3709,4729–4784}`. Keep native-only state events out of Node's inbound event validator.
- UI — `S/src/transport.ts:39–155,789–793,1099–1130,1297–1388,1398–1492,1618–1648`, `U/app/AppLayout.tsx:335–362,445–470,773–776,974,1082–1087,1230–1244`, `U/features/chat/ChatPanel.tsx:68–82,565–627,775–846,1474–1499,2126–2132`, `U/features/browser/{BrowserPanel.tsx:56–206,277–305,useBrowser.ts:17–82,93–179}`. Extend adjacent tests including AppLayout, AppLayout.nav, ChatPanel.ordinaryChat and transport.
- Evidence — `R/workflow_comparison.{js,rs}` (JS 1–87,492–498 and Rust 131–200,286–358,688–854), `W/{tauri.mjs:63–233,654–774,observations.mjs:15–48,110–149,203–249,report.mjs:61–67,165–182,315–325}`, `scripts/tauri-workflow-compare.mjs:45–108,193–248,336–361,431–516`, `scripts/tauri-dev-shell-offline-github-smoke.mjs:35–94,175–266` and adjacent tests. Preserve `W/electron.mjs:473–475`. Defer `W/scenarios.mjs:26–31` and `W/baseline.json` to Task 8.
- Inventory and guidance — `scripts/tauri-route-inventory.mjs:11–64,105–150`, its tests, generated `reports/tauri-route-inventory.md`, `vitest.config.ts:45–95`, `S/{README,AGENTS}.md`, `U/app/AGENTS.md`, `docs/tauri-route-parity.md:99–116` and `docs/tauri-workflow-comparison.md:139–171`.

### Create

- `N/devShellBrowser.ts` and `.test.ts` for read-only eligibility. `R/offline_browser.rs` for the typed broker and policy, `R/offline_browser/` for native host, lifecycle, fixture bytes and unit tests. Keep route literals visible to the inventory scanner.
- `U/features/browser/OfflineBrowser.test.tsx`, `S/browser-rs/` for verification-only replay, `scripts/tauri-dev-shell-browser-{parity,smoke}.mjs` and matching `.test.ts` files. Use `W/browser-proof.mjs` for the companion check. Put private failure drivers under `W/` and compile them only in throwaway copies.
- `W/baseline-tauri-40.json` as the byte-identical archive and `reports/tauri-41-offline-browser-and-toolbar-parity-implementation-report.md` for the decision, checkpoints, evidence, limitations and approvals.

## Ordered Tasks

### Task 1 — Pin the reference and decide whether implementation may start

1. Before measured edits record HEAD, staged and untracked inputs, disk, caches, tool versions, native arm64 and unlocked desktop. Mirror the sorted-source algorithm in `scripts/tauri-workflow-compare.mjs:193–227`. Restore no files automatically. Investigate drift. Verify the baseline, inventory, capability and configuration hashes below.
2. Run `node scripts/tauri-route-inventory.mjs --check`, `npm run tauri:dev:stage`, `npm run tauri:compare` and `npm run tauri:dev:smoke`. Require 16 unchanged matches, four gaps, zero failures and working Terminal. Preserve the reviewed baseline once with a no-overwrite copy and verify `cmp scripts/tauri-workflow/baseline{,-tauri-40}.json`. Archives are measured inputs.
3. Document and review the architecture decision above before coding. Verify the cached SDK and offline Rust bindings support it. Include a design for proving guest-specific network denial, overlay containment, process attribution and real Terminal return without weakening the paired process policy. Record the decision, reasons and review owner. No silent fallback.
4. On GO have the independent test author capture the missing ordinary browser, stale mount and forged toolbar evidence as failing regressions. Keep existing restricted-mode tests. Validate with `node scripts/vitest-electron.mjs run src/main/browser/service.test.ts src/main/browser/privacy.test.ts src/renderer/app/AppLayout.test.tsx scripts/tauri-workflow/observations.test.ts` and record which new tests failed first.

| Tauri 40 reference | SHA-256 |
| --- | --- |
| Source, 1,180 inputs | `bbaf41525f7525cf721371452361629373236b43ed710721d6e1d786d446b698` |
| Source after archive alone, 1,181 inputs | `6a4df5146072244cfd442a481a81f78c8344ee615966f5403ef7fc69647e605a` |
| Baseline | `45388f43fd26ba3b645511b1e99fe16044932d69fb052375cb8e3c3fcf543c41` |
| Catalog | `4bdda41931c3c77dbf422cc2173ecf9dda211e5e274bbf69f10b48b2dc29d233` |
| Inventory | `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8` |
| Capabilities | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
| Configuration | `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` |

### Task 2 — Establish launcher, conversation and transport ownership

- Extend the authenticated ordinary marker in `prepareWorkspaceReview` with a fixed version and digest over a small immutable page catalog. Rust verifies the compiled assets match it. Keep the existing marker size limit, source seal and canonical owner checks. No extra environment switch, filesystem page loader, public probe, URL-based discovery or new launch family. Reject missing, substituted, oversized, stale or foreign fixture authority.
- Define the exact request, event and error matrix using the frozen DTOs. Allow open, close, bounds, navigate, back, forward, reload and stop. Reject unknown or extra keys, unsupported actions, invalid strings or integers, and oversized messages before work. Accept only the literal synthetic workspace in place of Electron's workspace UUID. Require a real manual context UUID and fresh panel UUID. Return typed, redacted errors without reflecting addresses.
- Rust must bind launch, main window, document feed, sidecar generation, workspace, context and panel before awaiting validation. Synchronously reserve a new mount, invalidate its predecessor and check ownership again after each await and before attach, delivery or commit. Capture a separate read-only context binding from verified ordinary list and history. Never spend `ordinary_chat::Ledger::consume`, change the selected tab, refetch on behalf of Send or authorize from stale tab identity.
- Mirror the private authorization branch at `N/devShellSidecar.ts:1787–1806` for bounded, read-only validation of the pinned workspace and sole active manual context in SQLite. Accept the check only over the authenticated Rust wire. Return eligibility alone. Keep addresses, browsing history and page bytes out of Node. Reject any direct renderer attempt to invoke this private check. Require the full review grant, live feed and correct generation at admission and use. Tauri 40's marker-only recovery cannot restore Browser on changed content. Revoke on workspace invalidation, context change, feed retirement, EOF, process failure, archive, reload, close and shutdown. Keep close and detach possible after authority is lost.
- Snapshot requests before transport waits. Register the event channel before open. Deliver exact, scoped `browser:state` from Rust only to the current owner, never broadcast it or trust a sidecar or page to publish it. Validate payload shape, bounded fields, allowed committed alias, `shared: false`, absent or false `sharingPaused` and empty steps. Drop stale completions without mutating a replacement.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellBrowser.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellOrdinaryChat.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml browser`. Test real disposable SQLite ownership, concurrent opens and every denied mode.

### Task 3 — Implement and isolate the macOS guest

- Follow the Task 1 decision. Keep AppKit objects on the main thread with explicit lifetimes. Never hold a supervisor lock over UI work or block AppKit on the sidecar. Keep the initial guest detached and allow the first approved navigation while no bounds exist. Use three exact paths under the display origin. `/start` shows a sample project overview with a link to `/details`, which shows a distinct task list. `/slow` delays its response for the Stop exercise. Use static fixture content without remote dependencies. Allow one pending navigation per panel and bound the history length. Record the chosen cap and verify its boundary.
- Admit only exact canonical display aliases and exact internal resource identities. Screen raw input before URL normalization. Reject credentials, ports, queries, fragments, alternate spellings, encoded traversal, malformed schemes and overlong input. Policy applies equally to links, response redirects, script or user navigation, history and reload. Never echo a denied address. Denied attempts leave the last committed document intact.
- Follow `BrowserSession` for loading and history flags, committed address, exact one-step traversal, forward truncation and reload. Never display an uncommitted target as the current page. Tie callbacks to the specific navigation and panel. Stop must cancel the real pending scheme task and invalidate delayed delivery. Handle failure, replacement and late completion without committing a cancelled entry or dropping a newer one.
- Validate bounded integer CSS rectangles, translate zoom and coordinate origins, clip to the trusted workbench and content area, and reject impossible or stale bounds. No renderer-controlled overlay over native chrome or other controls. Detach for null, empty, hidden or obstructed viewports including modal transitions. Only reattach to the current visible slot. Hide first on invalidation. Dispose all delegates, pending tasks, data stores, retained views, event listeners and references on every exit path. Reopening always starts fresh.
- Validate with `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml` and the native isolation portion of Task 6 before enabling ordinary access. Cover policy tables, reversed callback order, hidden loads, rapid navigation, double close, overlay races and WebKit process termination.

### Task 4 — Connect the real panel to the ordinary conversation

- Use `ChatPanel`'s hydrated manual context for ordinary Development. The fixture composer does not populate the live composer's `activeContextByWorkspace` relied on by `AppLayout`. Pass a narrowly scoped callback or equivalent derived identity, clear it on stale hydration, failure, switch or unmount and ignore callbacks from prior mounts. Never guess a UUID, fabricate a tab or change the live composer store.
- Gate both the toolbar and actual panel mount. Keep Electron reveal subscription and acknowledgement separate. Preserve the original tool order, accessibility labels, keyboard behavior, focus, pane sizing and restricted views. A saved tool selection, malformed event, tab switch, chat fixture or Settings-only project cannot mount a guest. Keep direct transport calls independently denied.
- Reuse `BrowserPanel` and `useBrowser`. Replace the ordinary sharing and review UI, localhost hints and auto-sharing copy with explicit offline guidance and discoverable working sample destinations. Keep the address field, draft dismissal, committed URL, history buttons, loading indicator, Stop and retry functional. No sharing, proposal or external actions even via shortcuts. Keep Electron behavior and contract files intact.
- Preserve subscribe-before-open and StrictMode's surviving mount. Initial state must arrive without waiting for visible bounds because `showPage` depends on a committed URL. Recompute placement on resize, zoom, pane movement, visibility, overlays and re-entry. Close on tool switch or collapse, conversation change, navigation and unmount. A restarted sidecar requires a fresh validated context and open. No automatic replay or restored browsing history.
- Validate with `node scripts/vitest-electron.mjs run src/renderer/features/browser/OfflineBrowser.test.tsx src/renderer/features/chat/ChatPanel.ordinaryChat.test.tsx src/renderer/app/AppLayout.test.tsx src/renderer/app/AppLayout.nav.test.tsx spikes/tauri-dev-shell/src/transport.test.ts`. Include slow open followed by close, old errors after switching, overlapping settings and menus, invalid input, successful retry and ordinary chat send readiness after browsing.

### Task 5 — Verify pure decisions with Rust Anything

- Mirror `scripts/tauri-dev-shell-ordinary-registration-parity.mjs:135–212,267–332` and `S/project-registration-rs/`. Stage Node, pin offline Rust Anything 6.1.0, lockfile, Rust sources used by the guest, TypeScript source, adapter, fixtures and recordings. Build in temporary storage only. No replay dependency, provider data or test controls in app resources.
- Execute the real `webUrl` and actual `BrowserService` and `BrowserSession` paths with deterministic mocked window, DB, guest and history as in `src/main/browser/service.test.ts`. Compare pure URL eligibility, scope and replacement decisions, exact history indices, loading and committed projection, zoom rounding and clipping. Use the real sidecar eligibility functions where applicable. Do not use a newly written duplicate of the Rust policy as the TypeScript oracle.
- Explicitly separate the stricter raw alias policy, synthetic workspace exception, no sharing and AppKit coordinate conversion from Electron equivalence. A valid HTTP(S) URL can still be forbidden by the fixture. Prove these restrictions independently with positive and negative cases. Native rendering, process isolation and network containment require separate tests.
- Use seeded recordings, fresh and perturbed cases, independent boundary examples, malformed inputs and at least one deliberate fault for each decision family. Require zero unexplained differences, all faults detected and sanitized counts and digests. Refuse source drift, missing tools, skipped cases or mismatched replay metadata.
- Validate with `npm run tauri:dev:stage`, `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-browser-parity.test.ts` and `node scripts/tauri-dev-shell-browser-parity.mjs`. Keep the existing strict Git proof independent and unchanged.

### Task 6 — Prove isolation, recovery and real Terminal return on arm64

Use a throwaway private build like `scripts/tauri-dev-shell-offline-github-smoke.mjs` and `scripts/tauri-dev-shell-ordinary-registration-smoke.mjs`. Prepare the native isolation test first for Task 3. Exercise the real Rust broker, AppKit guest, renderer and supervised sidecar in the integrated run. No ordinary automation hooks, external selectors, debug port, arbitrary evaluation or permission changes. Check app, Node and every native module with `lipo -archs`.

| Proof | Required observations |
| --- | --- |
| Actual rendering | Check two distinct fixture-specific visual markers in a live, attached, visible, non-occluded guest at the correct bounds. Use an independent native snapshot or scoped accessibility observation of the rendered document, plus committed native navigation and matching controls. No stored screenshots, title-only proof, hidden guests, DOM stand-ins or injected success. |
| Navigation | Open A, follow a real link to B, Back to A, Forward to B, reload B without duplicating history, start the delayed page, observe loading, Stop before commit, release the delayed callback and verify B remains. Include invalid alias and failed-page recovery, closing and a fresh empty reopen. |
| Isolation | Verify no page-visible Harness, Tauri, Node, IPC, script handlers, preload or privileged protocol. Check actual configuration and negative probes in an isolated test copy without enabling a page bridge. Reject subframes, redirects, subresources, loopback, remote, file and custom schemes, permissions, popups, downloads and external opens. Test malformed payloads, cross-window requests, substituted catalog and stale grants. |
| Outbound denial | Use only synthetic targets in a network-denied test environment. Exercise top-level and passive resource attempts, including DNS. Independently monitor the guest and relevant WebKit helpers, verify the detector with a safe positive control, and require zero prohibited outbound activity. No live host, real user file or credentials. A missing detector, an empty log alone or an unattributable process is inconclusive. |
| Placement | Exercise narrow and wide windows, resize and zoom, scrolling, pane movement, menu, Settings and dialog overlays, hide/show, focus return and tool switches. Confirm the guest cannot intercept clicks outside its slot, cover a modal or survive in another workspace. |
| Lifetime | Test close before open completes, overlapping mounts, retired callbacks, renderer reload, loss during load and after commit, WebKit failure, sidecar restart and exhausted restart budget, archive and shutdown during pending work. Confirm old authority disappears, no navigation replays and a permitted fresh panel can recover. |
| Disposal | Track session-owned process identities and start times, including helper processes outside a simple parent tree. Require clean closure of owned browser processes, PTYs, sidecars and listeners, no guest storage, profiles, downloads, temporary roots, locks or private builds, and unchanged source and repository seals. Do not kill by name or remove unrelated WebKit data. |

**Terminal evidence decision.** A paired worker cannot launch the ordinary PTY under its existing execution restrictions. Keep both peers and their allowlists unchanged. In the paired clean workflow verify both enabled controls, the real Browser lifecycle and guest teardown. Require a separate **same-run companion check** before issuing toolbar credit. In a fresh launcher-owned disposable instance under the existing ordinary offline sidecar policy, prove a live Development Terminal, switch to the real Browser, navigate, stop and switch back to Terminal. Verify the previous live tab, actual PTY identity and a bounded fixed harmless input/output check, then close and drain it. Use the real controls and no injected success, additional shell rights or arbitrary commands. Keep all raw terminal content out of evidence.

The companion must run serially inside the coordinator lease, bound to the same measured inputs, fresh private challenge and clean pair. Give it its own bounded deadline and cleanup. It must never replace either peer or add a scenario. Use a private observation-only test build if necessary and verify the ordinary uninstrumented app separately. Do not loosen the paired policy, treat an error panel as success or rely on a previous smoke result. If a trustworthy return cannot be established, leave `clean.toolbar` open.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-browser-smoke.test.ts`, `node scripts/tauri-dev-shell-browser-smoke.mjs` and `npm run tauri:dev:smoke`. Halt on failed isolation. Remove or disable ordinary exposure before handing back an unsafe build.

### Task 7 — Protect the comparison and challenge the Tauri 40 baseline

1. Update only the restricted route inventory for `browser:control` and `browser:state`. Require actual implementation literals in transport and Rust. Classify both native routes explicitly alongside the picker in `scripts/tauri-route-inventory.mjs:110–114`. The sidecar only answers the private ownership check. Keep `browser:reveal` unavailable. Update inventory assertions in the coordinator and report and their tests. Run `node scripts/tauri-route-inventory.mjs --write` then `node scripts/tauri-route-inventory.mjs --check`. Require **65/214 commands, 8/24 events, 6/11 streams and 170 unavailable**. Review the generated diff.
2. Preserve Electron's two enabled-button checks. Keep 17 clean and three changed observations. At clean index 3 perform the paired Browser lifecycle before worktree changes can invalidate Development authority. Restore the previous tool and release the mount before subsequent checks. Keep all chat, location, registration and exact Settings event counts unchanged. No Browser step on the changed fixture. Retain `terminal-only` only for an actual absence with working Terminal.
3. Replace the bare toolbar success path in `R/workflow_comparison.rs:338` and the unconditional Browser refusal in `R/workflow_comparison.js:492–498`. Correlate visible fixed UI steps with native view identity, owner, ordered commit and cancellation events, attachment and destruction. Bind the independent companion's terminal evidence to that exact run. Keep the result pending until complete. Respect the paired worker and peer deadlines. Avoid arbitrary sleeps.
4. Add `browser-terminal` to protected results. Mirror registration's single-use receipt and exact object identity checks across the Rust sender, `W/tauri.mjs`, coordinator, scorer and publication. Bind only the original immutable clean result, challenge, current document, generation, panel sequence, launch and both peers. Consume on attempted use, including rejection. Require verified peer overlap, offline status, independent companion, no paired restart, shutdown, seals and cleanup before granting credit. A reviewed expectation can never mint proof. Preserve chat, location and registration protections and bans on `cli-and-key`, `editable` and `managed`.
5. Challenge missing or hidden content, wrong bounds, forged IDs, stale traces, reordered events, cancelled loads that commit later, copied arrays, wrong peer or companion, missing PTY, interrupted publication, cleanup uncertainty and replay. Require exit 2 for unsafe or unverified claims in normal, strict, candidate and publication paths. A measured functional regression exits 1. Keep all reports free of input, page contents, addresses, paths, user data, native identifiers, challenges, raw receipts and logs.
6. Adapt the GitHub corruption probe to verify four raw receipts and reject four unpaired protected matches while retaining its sole PR regression. Preserve private chat, folder and registration splice points including `let count = if token.fixture`, `let expected = usize::from(saved);` and `token.send("result", Some(&records))?;`. No private fault driver may release a paired grant.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts scripts/tauri-dev-shell-*-smoke.test.ts`, the comparison-feature Rust suite and the five private packaged runners in the gate. Run `npm run tauri:compare` with the original catalog and baseline. Require **exit 1 solely for the verified toolbar improvement**, 16 unchanged matches, three known gaps and no regressions or failures. Inspect every row. Otherwise stop promotion, preserve the reference and document the cause.

### Task 8 — Reproduce the change and obtain independent review

- Only after Task 7 update the toolbar entry in `W/scenarios.mjs` for the action, default scope, dependencies including `Events/browser:state`, and limitations. Explain the Electron control inspection, offline guest and companion PTY evidence separately. Update the local agreements, usage instructions, route backlog and comparison runbook. Freeze measured inputs.
- Run `npm run tauri:compare -- --candidate` twice in fresh sessions. Require exit 0, byte-identical sanitized JSON and Markdown, equal source, catalog and inventory hashes and exactly one Tauri cell changed across 20 ordered pairs. An independent technical reviewer must inspect the actual paired and companion evidence, negative cases, isolation and delta. Only after technical PASS manually propose the new catalog digest and Tauri `clean.toolbar` value in `W/baseline.json`. No automatic promotion. Preserve all archives.
- Run the complete gate and walkthrough below. Repeat affected proofs, both candidates and both comparisons after measured source changes. Record sanitized tool versions, hashes, checks, skips, failures, cleanup, exclusions and the exact proposed baseline SHA-256 in the implementation report.
- Have an independent verifier reconstruct hashes, rebuild on native arm64, verify the app and module architectures, replay Rust Anything, challenge proof substitution and independently repeat the packaged isolation and recovery cases and strict paired comparison. Verify no residue. Require separate named human decisions on the Tauri 41 disposable security boundary and the exact proposed baseline digest before closure. Record both in the report and runbook. Earlier approvals do not transfer.

## Execution Strategy

- **Task shape** — High complexity across native view isolation, app IPC, conversation ownership, rendering and proof integrity.
- **Pattern** — Evaluator-optimizer with parallel module owners, independent tests, technical review and mandatory independent verification.
- **Agents** — Lead for architecture decision, launcher, integration, coordinator, inventory, baselines and documentation. Native coder for Rust guest, broker, lifecycle, feature driver and macOS dependencies. Sidecar coder for Node validation. Renderer coder for the existing panel, ordinary context handoff and transport. Parity coder for verification-only replay. Independent test-author for negative and integration tests. Code-review agent and verifier for separate evaluation.
- **Orchestration** — Prefer a team when enabled and available, otherwise parallel subagents. Task 1 precedes edits. Agree on the page catalog, identity and cancellation protocol before splitting Tasks 2–4. The test author owns test files and coordinates inline Rust tests with their owner. The lead owns private harnesses and coordinates Rust driver changes with the native coder. Run Task 5 when the policy stabilizes. Complete native evidence before comparison promotion. Serialize staging, native builds, smoke sessions and gate runs, except for the intended overlapping comparison peers.
- **Rationale** — Buttons, DOM text and valid IPC responses cannot establish native guest isolation or prove that a real page was visible and safely destroyed.

## Execution Bounds

- Budget 30 minutes or 40 tool calls per pass, whichever comes first. Checkpoint verified results, active owned resources, next command and open decisions in the report.
- Stop after 10 minutes without a verified finding or two failed attempts at the same required dependency. Record the blocker and leave the affected proof pending. Never replace missing native evidence with a mock.
- Use an unlocked native Apple silicon Mac, offline caches, rebuilt Electron bindings and disposable profiles. Monitor free disk space, reuse verified build caches, restore default staging and clean only owned temporary outputs after shutdown. Preserve unrelated work, running apps and user profiles.

## Validation Gate

Run from the repository root after the reference, old-catalog challenge, two candidates and technical review. No authenticated or imported fixtures. Keep the guest offline in both comparison modes.

```bash
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
trap 'npm run tauri:dev:stage' EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/browser/service.test.ts src/main/browser/privacy.test.ts src/main/tauri/devShellBrowser.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellOrdinaryChat.test.ts src/main/tauri/devShellOrdinaryRegistration.test.ts
node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/renderer/app/AppLayout.test.tsx src/renderer/app/AppLayout.nav.test.tsx src/renderer/features/browser/OfflineBrowser.test.tsx src/renderer/features/chat/ChatPanel.ordinaryChat.test.tsx
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-browser-*.test.ts scripts/tauri-dev-shell-*-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
node scripts/tauri-dev-shell-browser-parity.mjs
node scripts/tauri-dev-shell-ordinary-registration-parity.mjs
node scripts/tauri-dev-shell-project-folder-parity.mjs
node scripts/tauri-dev-shell-ordinary-chat-parity.mjs
node scripts/tauri-dev-shell-github-picker-parity.mjs
node scripts/tauri-dev-shell-analytics-parity.mjs
npm run tauri:dev:git-workbench:parity
node scripts/tauri-dev-shell-browser-smoke.mjs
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
shasum -a 256 scripts/tauri-workflow/baseline*.json reports/tauri-route-inventory.md spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Both final comparisons must exit 0 on the proposed baseline with 17 matches, three known gaps, zero regressions or failures, verified offline peer overlap, no restarts and clean disposal. Strict mode retains the Git proof. Browser replay is a separate gate. Match the original capability and configuration hashes.

**Ordinary walkthrough.** Launch unflagged `npm run tauri:dev`. Use the existing Development workspace and a real Terminal. Open Browser, check the offline label and actual sample content, exercise links, address entry, invalid input, recovery, Back, Forward, Reload and Stop. Check resizing, Settings overlay, hide/show, close/reopen and return to the live Terminal. Switch through Files, Changes, Usage, Metrics and GitHub pickers. Send a simulated chat message, verify it after reload and check a new browser starts empty. Confirm Browser stays absent on the registered Settings-only row, a new worktree and a project-folder workspace. Use fresh launches where lifecycle changes revoke the checkout grant. Quit and relaunch clean. Obtain a human walkthrough for steps inaccessible to automation and record any skips. No live sites or real credentials.

**Rollback.** Close owned sessions. Restore Tauri 40 runtime, launcher, dependency lock, UI, route inventory, comparison code, catalog and archived expectations together. Restage and verify ordinary Browser denial, working Terminal, protected registration, location and chat, unchanged Electron behavior and both comparison modes at 16 matches and four gaps. No data migration or profile repair.

## Acceptance Criteria

- [ ] A recorded pre-code architecture and security decision permits only the isolated native offline guest with unchanged main capabilities and renderer hardening.
- [ ] Real Development Browser, readable fixture pages, controls, errors, cancellation, overlay safety, switching and return to a functioning Terminal pass in packaged and ordinary apps.
- [ ] Guest has no privileged bridge, network, external navigation, agent, persistent storage or filesystem access. Identity, stale ownership, crash recovery and deterministic shutdown are proven with zero residue.
- [ ] Electron, shared contracts, existing fixtures and protected workflows remain intact. No browser authority for other workspaces, registered projects or imported profiles.
- [ ] Independent mocks, native isolation tests, Rust Anything replay and fault checks pass. Route inventory and documentation match the bounded implementation.
- [ ] Only Tauri `clean.toolbar` changes. Two identical candidates and both final modes prove 17 matches, three known gaps and zero regressions. Otherwise keep the gap open and withhold promotion.
- [ ] All blocking gates, independent review, native verification and `/verify` evidence pass. Record separate named human security and exact baseline approvals before closure. **Production Tauri remains NO-GO.**
