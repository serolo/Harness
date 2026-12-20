# Tauri 41 implementation report — Offline Browser and Toolbar Parity

[Implementation plan](../plans/tauri-41-offline-browser-and-toolbar-parity-plan.md)

**Deferred by user decision.** The subsequent merge of local `main` at `00fa0bd` into `2c86948` brought in Electron’s [Disable built-in browser setting](browser-chrome-switch-implementation-report.md). Browser and Claude in Chrome remain unavailable in the disposable Tauri shell. The normal comparison after the merge reproduced 16 matches and four gaps with no regressions and verified cleanup. The 1,181 measured inputs including the restored migration work now hash to `8d6b1264602d3713b5d7162756d7166fab6f1d0831c91a7e021658c72490ba06`. The original hashes below describe the pre-merge reference.

**Stopped at Task 1. The lead and independent technical security reviewer decided NO-GO for browser implementation on the current host.** The proposed guest can be configured, but this environment cannot independently establish that WebKit helpers and delegated DNS requests stay offline. No guest was built or enabled. This is an evidence gap. No browser traffic or isolation failure was observed or tested.

Production Tauri remains **NO-GO**. The [approved Tauri 40 baseline](../scripts/tauri-workflow/baseline.json) remains active. No Tauri 41 approval is implied.

## Checkpoint 1 — Reference and orchestration

Parallel subagents performed read-only reviews. The lead ran the reference checks serially, with intentional overlap of the two comparison peers.

| Owner | Work | Result |
| --- | --- | --- |
| Lead | Source reconstruction, native reference, archive, integration decision | Reference passed. Implementation withheld |
| security41, independent code reviewer | Guest trust boundaries, containment, visibility, proof and terminal policy | NO-GO at the pre-code decision |
| detector41, independent investigator | Local SDK, process attribution, monitoring options and privileges | No qualifying detector identified |

The starting revision was `23e683189b4e7517b0878961e263195803890341`. There were zero staged files, 130 modified entries and 348 untracked entries representing 529 untracked files. The reference includes local changes. No existing changes were reset. The console was active with no lock flag and both desktop peers completed their UI checks.

Native Apple silicon, macOS 26.7.3, SDK 26.5, Node 22.23.4, npm 10.9.9, Electron 43.1.0, Rust and Cargo 1.100.0. Local npm dependencies, the 5.6 GiB Cargo target and pinned objc2-web-kit 0.3.2 sources were present. Staging selected arm64 Node 22.12.0 ABI 127. Native builds used offline Cargo. Free space was 164 GiB before and after.

| Verified input | SHA-256 |
| --- | --- |
| 1,180 source inputs before archive, including untracked files | `bbaf41525f7525cf721371452361629373236b43ed710721d6e1d786d446b698` |
| 1,181 inputs with archive alone | `6a4df5146072244cfd442a481a81f78c8344ee615966f5403ef7fc69647e605a` |
| Approved expectations and [exclusive-create archive](../scripts/tauri-workflow/baseline-tauri-40.json) | `45388f43fd26ba3b645511b1e99fe16044932d69fb052375cb8e3c3fcf543c41` |
| Serialized scenario catalog | `4bdda41931c3c77dbf422cc2173ecf9dda211e5e274bbf69f10b48b2dc29d233` |
| Route inventory | `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8` |
| Main capabilities | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
| Tauri configuration | `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` |

## Reference validation

| Check | Result |
| --- | --- |
| Inventory check, default staging, byte comparison of archive | Passed |
| Normal paired comparison before archiving | Exit 0, all 20 rows recorded, 16 matches, four known gaps, zero regressions or failures. Offline, simultaneous readiness and cleanup all true |
| Development smoke | Passed, 25 routes, real terminal open and close, one supervised restart, terminal after restart and deterministic shutdown |
| Existing browser service, privacy, AppLayout and workflow observation tests | 50 passed in four files. Existing React act and Browserslist warnings |
| Default staging restored, inventory rechecked, Git whitespace check, no root src-tauri | Passed |

The reference JSON digest was `bb9a63a1fe9beb81d379bea63582c942d0d28f54204d46f078eab47176c4fb99` and Markdown digest was `749f7f8bbe483dd90c5f4164de1be375edc5a73899c225bcbbab98c23e228972`. The four gaps are toolbar, Agents, Environment and Integrations. Electron reported `browser-terminal` and Tauri reported `terminal-only`. The ordinary terminal smoke gives no credit for a browser round trip.

## Architecture and security decision

The following are design constraints for reconsideration. None of these guest controls have been implemented or proven.

- The SDK and cached bindings support a separate AppKit WKWebView with a fresh [nonpersistent data store](https://developer.apple.com/documentation/webkit/wkwebsitedatastore), empty content controller, disabled page JavaScript and inspection, content rules and a guest-only [scheme handler](https://developer.apple.com/documentation/webkit/wkurlschemehandler). Use only three sealed, compiled pages. No Tauri registration, copied app configuration, preload, page bridge or network-backed fallback. Confine compiled rule storage to an owned disposable directory and verify removal.
- Rust would reserve each mount synchronously and bind callbacks to the current main document, feed, generation, Development workspace, manual context, panel and navigation. AppKit retains the guest on the main thread. Node would verify the original checkout and sole manual context read-only without spending the chat Send grant. Retire pending work before teardown or replacement. Revalidate after waits and before delivery.
- Keep the first load detached. Require native clipping to the trusted slot, zoom conversion and current visibility before attachment. Hide on stale geometry, modal transitions and tool changes. Verify actual visible content and hit testing independently. The existing renderer mutation observer alone cannot establish overlay safety.
- Keep the paired process policy intact. The clean pair must demonstrate real navigation, cancellation and teardown. A separate serialized companion under the ordinary policy must return to the same working PTY. Bind both proofs to the same lease and challenge before consuming a one-use toolbar receipt.

### Blocking dependency

1. The [current comparison probe](../spikes/tauri-dev-shell/src-tauri/src/workflow_comparison.rs#L264) checks denied connections from the application. The [benchmark](../spikes/tauri-promotion/src-tauri/src/benchmark.rs#L105) can identify WebContent, Networking and GPU helpers in a private verification build. Neither observes network attempts by those helpers or a resolver acting for them. All four packet capture devices were unreadable to this login. DTrace provider enumeration required additional privileges. The selected developer tools lacked xctrace and no system extension was registered.
2. The SDK exposes [per-store proxy routing](https://developer.apple.com/documentation/webkit/wkwebsitedatastore/proxyconfigurations-cdc1). A positive control at a proxy would prove coverage only of traffic routed through it. It cannot independently rule out direct DNS or connections bypassing the proxy. Socket sampling can miss brief activity. Process-filtered logs offered no demonstrated coverage of delegated resolution or lost events. Empty results would be inconclusive.

The two approaches did not meet the [outbound denial requirement](../plans/tauri-41-offline-browser-and-toolbar-parity-plan.md#task-6--prove-isolation-recovery-and-real-terminal-return-on-arm64). No permission changes, broad traffic capture, live targets or guest probes were attempted. Both reviewers and the lead withheld implementation under the plan's stop rule.

## Handoff and acceptance

- [x] Pin and verify the reference and preserve its exact archive. Record the pre-code decision.
- [ ] Obtain a viable independent detector and a new technical GO. Only then add the required failing tests and begin Tasks 2–5.
- [ ] Prove native isolation, disposal, real Terminal return, ordinary walkthrough and recovery. Challenge the old catalog, reproduce two candidates and run the full gate, both comparison modes and independent verification.
- [ ] Obtain separate named human security and exact baseline approvals. No proposal exists yet.

Only this report and the Tauri 40 archive were added. No heightened-scrutiny runtime paths, contracts, permissions or active expectations changed. The comparison lease was released and the smoke exited. No active owned sessions remain. The full implementation gate and Rust Anything replay were not run.

**Resume** on a network-denied Apple silicon test host with an independently operated monitor. Confirm it can attribute synthetic connection and DNS attempts to the correct helpers and delegated resolver, identify process replacement by start time and detect observation loss. Demonstrate safe positive controls inside the isolated environment before interpreting an empty trace. Require zero prohibited attempts from the actual guest and verified helper exit and storage cleanup at Task 6. Keep all monitoring scoped to the disposable test session.

When resuming, revisit the browser preference and revocation behavior from `main`, pin the then-current source and run `cmp scripts/tauri-workflow/baseline{,-tauri-40}.json` without recreating the archive if Tauri 40 is still the active baseline. Repeat the native reference checks on that host and revisit the independent architecture decision. The phase is deferred and is not ready for baseline review.
