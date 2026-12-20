# Tauri 43 implementation report — Offline Environment and MCP Settings parity

[Plan](../plans/tauri-43-offline-environment-and-mcp-settings-parity-plan.md)

**Tauri 43 is complete.** Independent verification passed and Sebastian Romero approved both decisions on December 19, 2026. Production Tauri remains **NO-GO**. Tauri 41 Browser stays deferred.

Ordinary `npm run tauri:dev` now supports **Settings → User → Environment** on a launcher-owned disposable profile. The editor accepts predefined samples only. It never runs an MCP server or injects settings into another process. The comparison measures offline editor behavior. It grants no support for real configuration, account management or browser access.

## Orchestration and reference

Parallel subagents with separate module owners, independent tests, review and verification. Team creation unavailable. Before implementation HEAD was `2c869481c8a94b62d67d76afd0d58deff752a92e`, 132 modified files and 564 untracked including the plan. Measured 1,211 files matched `df74e5a6fadc94e20945780ff8ad8946c60312e5d82605ddce8e6dd6475d2c07`. Tauri 42 baseline matched `a718191e4bfd7990d8e45dd18d5c77ef2c21e7c3f0c34e7ef67b9423f8a5da95`. Native Apple silicon, macOS 26.7.3, Node 22.23.4, npm 10.9.9, Rust 1.100.0, 163 GiB free. Inventory check and offline arm64 staging with Node 22.12.0 passed.

## Frozen implementation agreement

- Private `__harness:offlineEnvironment`, renderer optional `offlineEnvironment(request)`. Launch marker `offlineEnvironment` same pins format as Agents, distinct slot names per plan. Launcher exports `offlineEnvironmentPins` and `OFFLINE_ENVIRONMENT_SLOTS`.
- Numeric catalog IDs only. Env is an ordered array of up to four [key,value] tuples, keys 1–4, values 1–3. Draft key 0 denotes blank and is omitted on normalization. MCP is up to two ordered {server,args,env} records. Server 1–2, args up to four IDs 0–3 (0 means an empty argument), env same as above. Always include arrays on wire. Omit empty collections only in Electron projection. Requests accept only normalized unique keys. Preserve server duplicates.
- Requests {action:'read'}, {action:'prepare',revision,token,env} or same with mcp instead of env or reset:true instead of env, and {action:'commit'|'cancel',revision,token}. Exact replies {version:1,revision,token,pending,env,mcp} show the committed snapshot. Every accepted action rotates the 32 lowercase hex token. Prepare sets pending true, Commit or Cancel consumes the pending token. Bound revision at 1,000,000. Request and reply each 512 bytes, frame 1024, slot 1024. Maximal valid snapshot including both maximal servers fits. Pending timeout 120s, request 4s. Store ordered {version:1,launch,revision,env,mcp,checksum} with Agents checksum/commit scheme.
- Comparison sequence follows Task 7. Revision 1 uses first name and first value. Revision 2 changes to second value. Revision 3 server one with first and second arguments, first and second nested names each with first value. Revision 4 server two with third and second arguments and only first nested pair. Revisions 5 and 6 remove env then MCP. Cancel at zero uses the same proposal as revision 1. Reads initially, after Cancel and after every commit, including reopen at revision 4. No extra reads except adjacent identical reads. Native receipt field environment with [1,6,6,1,1,binding] for version, revision, commits, cancellations, successful ordered proof and SHA-256 of JSON array [challenge,"environment",markerDigest,6,6,1].

## Checkpoint 1 — Reference

Normal offline reference passed with simultaneous peers, cleanup and 20 ordered rows. Seventeen matched, three were known gaps. All 131 focused tests passed. The exclusive Tauri 42 archive matched the active baseline. Adding the archive yielded 1,212 measured inputs and SHA-256 `8d5dc9e2b5e948f7488b768fad81da9834fdccc88b96cf2c402e5a153b00fc1f`. No reference session remains active.

The independent test author reproduced five failures before implementation, alongside 321 passing tests. The ordinary warning and editors were absent, the private method could not handle duplicate and stale inputs, and the comparison had no way to distinguish a proved Environment grant from a forged claim.

## Checkpoint 2 — Launcher and comparison integration

Implemented ordinary-only Environment slots in the launcher and marker. The route inventory check remained green. Launcher, workspace review, project folder and transport tests passed 329 cases together. Initial coordinator, observations, receiver and report suites passed 115 tests. Added private receipt and independent storage inspection before acknowledgement and after shutdown. The original catalog and baseline remain active. Private package drivers are in development. The next check is sidecar and native integration.

## Checkpoint 3 — Integrated editor and native ledger

The renderer, typed extension, two-slot Node store, handler and Rust ledger are in place. The spike type check and 289 tests across five renderer, transport and policy suites passed. An isolated StrictMode UI probe reached both the invalid draft checkpoint and the sixth revision with a mock transport. The native coder reports 165 default and 172 comparison Rust tests passed, along with formatting and Clippy. This is not yet independent verification.

The first private package failed before exercising the UI. The staged input digest differed from the completed sidecar sources after a concurrent Node edit. Restage and verify exact source identity before the next packaged run. No comparison promotion.

## Checkpoint 4 — Packaged recovery and measurement hardening

Restaging restored the exact sidecar source digest. All 16 private package sessions passed including the real WebView lifecycle, focused keyboard activation, dirty and pending reloads, cancellation, reset, first and alternating publication, torn body and staged recovery, lost replies, restart exhaustion and shutdown. The package driver verified both slot contents independently after exit. The focused renderer gate with eight independent editor tests passed 294 tests. Five existing Node suites passed 104 tests. These totals overlap.

The independent comparison tests exposed a case where an extra Run button alongside the simulation could survive initial inspection. Added an exact visible button check for each settled draft step. The receiver and driver suite passed 68 tests. Repeating the package on this change before the earlier private probes. The catalog and Tauri 42 baseline remain unchanged.

## Checkpoint 5 — Independent tests and pure verification

The focused Node suite passed 110 tests, including 29 independent lifecycle and store tests. The independent author covered launch capture, unchanged Settings, synthetic chat, denied process/network doubles, credentials and foreign profile substitution. The comparison test author also found that altered report metadata could retain a previously authorized positive result after a cleanup or source failure. The report now discards publication authority before reassessment on any incomplete or failed run. Both regressions passed in the independent 143-test comparison and replay suite. All 16 Environment package phases passed again with the stricter control checks.

Rust Anything 6.1.0, seed 43 and staged arm64 Node 22.12.0 recorded 295 matches with no drops or differences. The replay also checked 200 fresh, 100 perturbed, 25 independent and 24 invalid cases, plus three schema checks. All 11 deliberate faults were caught. Source `6452294d9a2a8f261e1a94cd3f36b99a4df3f69569b7fd08c5bd16495cafd6a9`, recording `9de690b5aeb278f80a318e713f1c439292395061d24d7b748385420437116a1d`, metadata `a2bf558a5665fe410026b450e97c0147d9dfa0f3e012108812f07043da0ebafb`, fingerprint `b1f2f955e6185dec`. This covers decisions only.

Integration pass complete. Next pass covers prior private proofs, the original-catalog challenge and the candidate comparison. The lead owns the serialized runner and temporary walkthrough tools. No proof may change the Tauri 42 expectations before the original-catalog challenge.

## Checkpoint 6 — First independent review and corrections

Both technical reviewers withheld approval. The store now checks expiry again immediately before publication. Updating a workspace leaves User proposals valid. Process loss retires the current private lease on its own feed, aborting the local editor lifetime and remasking the draft. This transport cancellation has no Settings event, subscription or configuration payload. The editor, transport and smoke tests passed 207 cases including idle loss. Expiry during readback failed before the fix and passed with the other 40 focused Node and parity-runner tests after it.

The comparison driver now checks painted simulation and disposal language, both legends, visible actions and exact neutral choices, including option title and label overrides. The driver and scratch suites passed 93 tests. Scratch cleanup rechecks the original open directory and refuses replacements. The expanded private package covers an outstanding confirmed save across reload or cancellation, a torn overwrite of the older committed slot, and idle loss during reveal. The new source pin is `b23678f44ecf81903b46d9c04b147e3e1058908288c92bc04c0a347e37ab4e55`. Earlier pins and shared contracts are unchanged.

Agents, registration, project-folder and chat packages passed. The serialized runner still owns the GitHub and Settings checks. The next pass will run final Environment staging, replay, recovery and the original catalog challenge. No catalog or approved baseline change yet. Security, independent verification and baseline decisions remain pending.

## Checkpoint 7 — Original catalog challenge

A second review caught early retirement beating an invoke response and a timeout removing the lease before reader teardown. The transport now checks bounded retirements during a pending request. A failed generation is immediately ineligible and reader teardown still cancels its lease. The deferred-response regression failed before the correction. All 196 transport tests passed after it. The independent editor and security source review passed on reinspection.

Default staging and the updated Rust Anything replay passed with the same outcomes, recording and metadata as checkpoint 5. All 19 private Environment package phases passed, including held reload, held cancellation, torn overwrite and idle loss. The offline GitHub fault runner and original restricted Settings smoke passed. The SQLite experimental warning and stale browser compatibility data notice were informational.

With original catalog and baseline, the normal comparison exited 1 as required. All 20 peer observations were checked against the archive. Seventeen stayed matched. Only Environment improved. Toolbar and Integrations stayed open. There were no faults, reference changes or regressions. The peers overlapped, stayed offline and cleaned up. Source `a46c8343110c7f8561376bf5ffd65a4afec82f48a8fa70b55a4b9d4fc4ec1e55`. JSON `3ec88125a4b2b7982bf1d368bde640187a55a35f68cd52afedb9df8612be654c`. Markdown `f26e4f81fb0343331657a5f30fa36ff0c135c4fc00287f4ad7672ee75bea6281`.

Only the Environment scenario description, scope and guidance changed after this challenge. All 329 comparison and smoke tests passed. The serialized runner owns the two candidate sessions. Next compare both report pairs, obtain independent evidence review and run the ordinary walkthrough. Tauri 42 remains the approved reference.

## Implementation map

| Owner | Changes |
| --- | --- |
| Launcher and Node | `scripts/tauri-dev-shell{,-workspace-review}.mjs`, `src/main/tauri/devShell{WorkspaceReview,Sidecar,OfflineEnvironment,OfflineEnvironmentStore}.ts` and fixture tests. Private launch marker, two pinned files, canonical records, publication and recovery. |
| Native | Development spike `src-tauri/src/{lib,broker,supervisor,offline_environment}.rs` with admission, scope, ownership, bounded parsing, retirement, recovery and inline tests. |
| Renderer | Spike `src/transport.ts`, renderer `ipc/offlineEnvironment.ts`, SettingsPanel, RunScriptEditor, EnvironmentRows, OfflineEnvironmentRows, OfflineEnvironmentEditor, environmentPolicy and adjacent tests. Independent fixture in `src/test/tauriOfflineEnvironment.ts`. |
| Differential and native evidence | Spike `offline-environment-rs/`, both `scripts/tauri-dev-shell-offline-environment-*.mjs` runners and tests, workflow `environment-recovery.{js,rs}`. |
| Comparison | Spike `workflow_comparison.{js,rs}`, coordinator, offline GitHub corruption runner, workflow agent and environment storage readers, Tauri peer, observations, report, scenario catalog and independent tests. Archived Tauri 42 bytes. |
| Guidance | Development spike README and agreement, renderer app agreement, route backlog, comparison runbook and this report. |

Private IPC, native supervision, file ownership and packaging receive heightened scrutiny. The ordinary public route inventory, SQLite schema, Electron preload, shared contracts, command execution and production packaging remain outside the change.

## Checkpoint 8 — Reproducibility and ordinary walkthrough

Both fresh candidates exited 0 with 20 observations, verified overlap, offline operation and cleanup. Corresponding JSON and Markdown reports were byte-identical. Rechecking each observation against Tauri 42 gives 18 matches with toolbar and Integrations still open. Only index 13 changed, from restricted to editable on Tauri. Every Electron outcome and all 20 IDs stayed fixed. No copied evidence was used for promotion.

| Evidence | SHA-256 |
| --- | --- |
| Measured source, 1,244 inputs | `28e6675453a65e0cc7b227247a25f1d01020ea2697ab8d6fe1cd0581162b61bf` |
| Catalog | `55c7f0875805bff9147b84ecdbbd7a7a8302816d2bdbc17107f8779db236631e` |
| Candidate JSON, each | `503b6906858475850b5f0b01c48c32960905a13c8ae578cbdb2bee5ac6d278ce` |
| Candidate Markdown, each | `7a238492982e898bf5704a204527dc3824792ae53efd848eb002bfbbf429caaf` |
| Proposed baseline | `26c8456f81d1862dce9c20c707f4e414bd907eb6068113988e50bc125028af31` |

The independent evidence reviewer reconstructed both source digests, checked both pairs of reports and cleared the technical proposal. The only manual baseline edits were the catalog digest and the Tauri Environment outcome. These bytes remain subject to final verification and human decisions.

### Ordinary walkthrough

Two unflagged `npm run tauri:dev` launches on native Apple silicon, both normal exits with successful cleanup. Used existing macOS accessibility access scoped to the development app. No changes to system permissions or the renderer. No steps required a user handoff.

- Started empty, used keyboard activation and selection, cancelled a pending save, revealed a variable and verified remasking on Save. Confirmed and refreshed. Added an MCP server, two ordered arguments and two nested variables. Observed duplicate validation, corrected the selection, revealed and saved, refreshed and reopened Settings. After a Vite page reload the committed rows remained and a new unsaved row was gone.
- With saved samples, verified Projects excluded the simulation, Agents refreshed and cancelled a simulated connection, a theme change survived reopening, and Integrations displayed the restriction. Verified a simulated chat reply, Usage and Metrics, README preview, Files and Changes refresh, Terminal input, no Browser control, both workspace location choices and results in both GitHub preview pickers. The walkthrough stopped at location selection. Actual creation is covered in the separate paired and lifecycle runs.
- Opening the repository picker without selecting the test repository was rejected. Explicit selection registered it as Settings-only. Confirmed Reset emptied both editors. Saved a new server before exit. Project Settings still excluded the simulation. The next launch had no registered test project or samples.

The serialized final gate now owns native builds, test profiles and default staging. Next inspect its results and run independent verification. Neither human decision has been recorded.

## Checkpoint 9 — Final inputs and replay gate

With the manually proposed bytes, format, lint, both TypeScript checks, route inventory, Cargo formatting and Clippy passed. Focused Electron-hosted tests passed in four groups of 194, 102, 324 and 530. Rust passed 166 default and 173 comparison-feature tests. All 18 differential runs passed, including the separate Environment replay and unchanged Git staging proof. The final serialized gate owns the six private package runs. The remaining checks include restricted smoke modes, both final comparisons, repository-wide gates, independent verification and human decisions.

## Checkpoint 10 — Packaged gate

All six private packages passed on the measured inputs. This includes 19 Environment runs, separate Agents state, registration recovery and re-registration, workspace location lifecycle, interrupted chat recovery and the expected offline GitHub corruption detection. The basic development, workspace and project smoke checks passed. The runner still owns the isolated Settings and Git tests and the upcoming paired comparisons. Human decisions remain pending.

## Checkpoint 11 — Final comparisons

Both Settings smoke modes, diff, Git workbench and Git staging passed. The runner restored default staging. Both paired modes independently returned exit 0 with 18 unchanged matches, two known gaps, zero failures, zero regressions, offline overlap and cleanup. All 20 IDs and Electron observations match the archive, with the same single Tauri delta as both candidates. The strict Git proof passed. Catalog, measured source and inventory match both candidates.

| Mode | JSON SHA-256 | Markdown SHA-256 |
| --- | --- | --- |
| Normal | `f24276bfc798f60048285d3185e96c6a899ab4766a8d91b2cd0c6ebb7ab81e26` | `c8a8c2757efbbd4d4d974aaf6a5b295c99f0338a5420c8005fb26ba89dc2481e` |
| With Rust | `2bc4050c34f286097bdc7fda59b9cac40bffa03a3b8d644b70099ec383747093` | `7a2d3bc8f1f10853e098339b0284a38821e98ac7d11aceafdfe24a57b6a8b3ac` |

The repository gate still owns the test/build job. The next pass checks the full outcome, independent native verification, cleanup and named decisions.

## Validation and acceptance

| Plan task | Result | Evidence |
| --- | --- | --- |
| 1 — Reproduce and preserve reference | Pass | Matched the Tauri 42 archive and historical catalog, proved the existing restriction. |
| 2 — Private launch and contract | Pass | Dedicated slots and allowlisted selectors. No new public channel. Routes remain 64/214 commands, 7/24 events, 6/11 streams and 172 unavailable. |
| 3 — Node persistence and native admission | Pass | Deadline and owner checks on publication, cancellation, generation and document loss, rejection of stale writes and cross-profile access. |
| 4 — User editors | Pass | Both collections, duplicate handling, masking, explicit reveal, pending state, recovery, save, refresh, removal and reset. Actual walkthrough at checkpoint 8. |
| 5 — Pure differential proof | Pass | 295 recorded matches and all 11 deliberate faults detected. Broader gates include all prior replays. |
| 6 — Private native isolation and recovery | Pass | 19 private phases on native Apple silicon, independent file readback, no real settings or execution. |
| 7 — Single-use comparison proof | Pass | Ordered UI and native trace, exact slots checked twice, verified peer binding, replay and publication denials, original-catalog challenge. |
| 8 — Baseline review | Pass | Both candidates reproduced. Normal and strict runs, independent technical review and native verification passed. Both human decisions are recorded below. |

The complete plan gate exited 0. The repository test run passed **4,394 tests in 368 files**. The existing Windows-only PTY test and two opt-in Yarn tests were skipped on this disposable macOS run. No Tauri 43 test was skipped. Focused counts overlap the repository suite. Build, dispatch isolation, dependency verification, whitespace checks, default staging restoration and the production-root absence check passed. The advisory dependency audit reported 30 moderate, 16 high and seven critical findings, matching Tauri 42. No dependency update was attempted.

The inventory digest remains `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8`. Main capability remains `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and native configuration remains `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. No shared API, preload, database schema or native permission change was needed.

## Rollback

Close the owned dev session. Revert only this phase's isolated editor, launch pins, broker, sidecar, native proof and matching scenario and baseline edits together. Preserve the Tauri 42 archive and unrelated working tree edits. Restore default staging, then verify both comparison modes against Tauri 42 with 17 matches and three gaps. Confirm Environment is restricted and Agents still works. There is no user data conversion or live configuration to repair.

## Independent verification and human decisions

The independent verifier passed the frozen inputs on December 19, 2026. The verifier independently reconstructed both source digests and the proposed baseline, checked ten report hashes and both candidate pairs, confirmed arm64 architecture for the rebuilt app, bundled Node and three native modules, and reran all 19 private package phases. Rust Anything repeated the 295 matches and detected all 11 deliberate faults. All 634 focused tests across 16 files and 11 native Environment tests passed. Replaying saved reports in both modes failed closed with exactly five boundary failures and exit 2.

The independent strict comparison returned 18 matches, two gaps and zero regressions. Its JSON and Markdown were byte-identical to the primary strict run at checkpoint 11. The verifier confirmed dispatch isolation, route counts, default staging, root absence, whitespace and cleanup. The owned runs left no session, process, lock, private package or replay scratch directory. The lead removed temporary walkthrough tools and logs after checking their directory and file identities. An unrelated pre-existing session was left untouched.

On December 19, 2026, the reviewer replied “Approved” to the request covering both decisions below. The reviewer name comes from Sebastian Romero’s earlier identification in this conversation.

| Required human decision | Status |
| --- | --- |
| Disposable Tauri 43 security boundary for offline synthetic Environment and MCP editing | Approved by Sebastian Romero |
| Exact comparison baseline `26c8456f81d1862dce9c20c707f4e414bd907eb6068113988e50bc125028af31` | Approved by Sebastian Romero |

At closure, all 1,244 measured inputs, the scenario catalog and the [Tauri 43 baseline](../scripts/tauri-workflow/baseline-tauri-43.json) matched the independently verified digests. Only the catalog digest and the Tauri `clean.environment` observation changed from the [Tauri 42 archive](../scripts/tauri-workflow/baseline-tauri-42.json). Both approvals apply only to the disposable development shell. Production Tauri remains **NO-GO**.
