# Tauri 55 implementation report — Concurrent offline fork first Sends

[Plan](../plans/tauri-55-offline-concurrent-fork-first-sends-and-independent-seed-consumption-plan.md) · **Independent technical PASS · Approved for disposable offline Development** · Production Tauri **NO-GO**

## Entry on the Mac mini

On December 20, 2026, the Codex lead verified branch `codex/tauri-54-migration`, commit `7408a0b8faca780ff4a37654e9a5888ee6eafe1a`, 1,546 measured inputs and SHA-256 `2efc10aa9febfacdc142dce31664350bb04875f8a0cc7434f1aa98238047489d`. Protected pins matched before and after the walkthrough. The owner-only archive in the ignored development shell directory `.smoke/t55-entry-7408a0b/` covers 2,114 paths including the local setup documents and plan.

The original T09 commit was recovered from the supplied bundle after checking both closure hashes, the exact tree, complete history and strict integrity in a temporary bare repository. Only the baseline ref was imported. No main merge. Standalone Command Line Tools resolved the restricted Git failure. The four affected suites passed 82/82 after building. Two recovery tests needed Xcode Git 2.50.1 for ordinary PATH lookups. The sandbox still uses the selected Command Line Tools. Two registration tests failed on the next run, then passed in isolation. The complete run with a private temporary directory passed 5,556 tests with three existing platform or opt-in skips. The advisory audit reported 53 findings. Reproduction environment follows.

```sh
nvm use 22
source "$HOME/.cargo/env"
export PATH="/Applications/Xcode.app/Contents/Developer/usr/libexec/git-core:$PATH"
npm run build
TMPDIR="$(mktemp -d /private/tmp/harness-gate.XXXXXX)/" bash ci/harness-gates.sh
```

T49–54 replays all passed. The T54 receipt matched `6d29b6e65915ca1f59e7c96347f5fb8535de9c78bca464c8b434abb0a55b31c5`. The [Mac mini setup report](mac-mini-tauri-setup-implementation-report.md) records the fresh packaged proof with 39 cases and 23 recovery checkpoints and the strict 19-match comparison with one deferred Browser gap and zero regressions.

### Ordinary T54 walkthrough

The user selected Development in the first launch. The lead operated the unflagged app via the locally authorized, PID-scoped Accessibility helper. The two disposable arm64 launches used synthetic drafts. Text observations and launcher logs are under `walk/` in the private entry archive.

- Established first. Both tabs showed Stop. Stopping and explicitly resuming the established child kept its draft while the first Send continued. A later follow-up completed. The keyboard shortcut failed its foreground check, so a timestamp-only touch of the development index triggered a Vite full page reload. The launcher logged the reload and the UI returned to Untitled. Reselecting each child showed its own messages and terminal states.
- Pending first. Cancelled close, stopped the first child and observed the established child streaming and then complete. In a new pair confirmed active close of the established child and watched the first Send complete. In another pair closed the first child, sent in a different pending tab while the established child continued, and checked each completed history.
- Both launches exited zero and removed their profiles. Force and crash timing were covered by the packaged proof.

## Design and orchestration

Codex lead and independent security reviewer `design55` recorded **GO for design** on the entry digest before tests. Runtime work requires a passing Electron reference and red T55 controls. The plan uses parallel subagents because TeamCreate was unavailable.

Require one exclusive positive own data field on a scoped first action. `firstWithFirst` permits ordinary and individually eligible first peers. `firstWithFirstAndEstablished` also permits established continuations. Keep existing grants distinct. Pin reciprocal eligible siblings on each read and require fresh permission after release. Bind live peers to their own original pending witnesses through capture. Recheck both budgets, provisional handles and exact owner phases at each serialized write. Never substitute a new live peer for a reservation. Keep observations separate from commit receipts, with no title or status for a claim alone. Retain per-turn evidence through slot reuse and detach. Never infer detached identity or ownership from ambiguous rows. Lost receipts close admission. Revocation ends delivery irreversibly and only exact private accounting may drain under the original seal.

## Acceptance

- [x] Mac mini entry and independent design review
- [x] Electron reference and failing controls
- [x] Implementation, scoped code reviews, T55 replay, ordinary walkthrough and private package
- [x] Complete serial gate, including historical native proofs and both desktop comparisons
- [x] Independent technical verification by `technical55`
- [x] Named human security approval by Sebastian Romero on December 21, 2026

The T55 decision below is separate from the T54 approval. Browser and Claude in Chrome remain deferred.

## Electron reference

`electron55test` added 11 IPC, real SQLite and supervisor cases with a mock harness. All 58 tests in the three reference suites passed. In both admission orders, the children ran together before either terminal. Each seed had one winner. The other contender and a foreign workspace could not claim it. Capturing the later insertion first preserved the first row. Completion in either order, targeted Stop and Force, and a startup error with a null handle preserved the survivor. The workspace reached attention once at the end.

Electron also accepted a third live conversation and identical provider session IDs on distinct siblings. The Tauri development shell must enforce its additional limits itself. No Electron implementation change.

## T54 regression evidence before runtime changes

- `dbtests55` observed only one live child in each same-tick order. All 48 existing SQLite controls passed.
- `rstests55` observed the original ordinary-only grant and rejection of the second first action. All 90 existing ordinary Rust tests passed.
- `electron55test` observed all four new transport cases fail at the private decoder in both orders under both permission shapes. The 281 prior transport and T54 panel checks passed.

The narrower firstWithFirst permission cannot acquire established authority on refresh. To exercise explicit Resume while the other first job remains live, create an idle established conversation before both pending children. Each new action then has the combined permission from the outset.

The completed regression matrix before runtime edits had 40 intended Node failures and 90 passes, 12 intended native failures and 91 passes, and 34 intended transport or panel failures and 304 passes. Five existing SQLite cases now challenge stale requests after a slot releases. The wire shape sent to Node has no permission field. Rust and renderer controls exercise explicit legacy authority. The private T54 package withholds only the new native sibling grant so its original free-slot denial remains mandatory. The new T55 package must exercise ordinary issuance.

## Runtime work

The Node, native ledger and renderer roles are assigned to `node55`, `rust55` and `ui55`. The lead registered both new script suites with Vitest. Independent review covered the SQLite writer, private IPC, renderer, process and packaging boundaries.

### Initial validations

The lead ran Task 3 with 199/199 tests passing, Task 4 with 103/103 Rust and 454/454 TypeScript tests passing, and both development-shell typechecks successfully. The test authors corrected three expectations. Page exit cancels both subscriptions and the event feed. The terminal barrier sees one job at the fault and two by final settlement. Live Resume needs an initially combined permission. Both the narrow refusal and the combined success are covered.

A broader check exposed an older eight-tab test awaiting rejection of a newly eligible fresh first Send. The test now requires refusal of a stale request and a ninth tab and verifies eight-tab dual admission. Added independent duplicate request ID and expired live callback tests. The lead's follow-up Node run passed 545 tests across 31 suites.

### Early ordinary T55 observations

Before final proof assembly the lead ran two unflagged development launches using the same PID-scoped helper. Both pending drafts were visible before deliberate first clicks. Alpha then Bravo and Bravo then Alpha each showed Stop in both tabs before either completion. After full Vite page reload each tab showed its own completed prompt and reply. In the first profile a later pair also showed selective Stop, explicit Resume with the peer still active, and a retained draft. In the second, a third first action stayed disabled until confirmed close released one slot. The replacement and survivor each completed. Both processes exited zero and the disposable profiles disappeared. The private logs in `.smoke/t55/early-walk/` are preliminary observations, separate from final verification.

## Replay and package preparation

`oracle55` owns independent fixtures, malformed inputs, expected results and native port tests. `proof55` owns the standalone parity implementation. The lead confirmed five standalone Rust tests and format, lint and repository typechecks. `provenance55` validated 185 T54 inputs and the eight historical pins against the archive. The historical callers now enter through the new provenance verifier. No historical oracle or locked dependency was replaced.

`smoke55` built the private package proof and `smoke55tests` independently exercised the controls. All 49 controller, trace, SQLite and WAL tests passed. The new trace controls failed as expected when challenged against T54. T49’s eight-tab and T54’s free-slot checks use only the previous permission in their own copies. The preliminary T54 rerun passed all 39 scenarios including 23 crash recoveries with this restriction. The T55 package uses ordinary permission issuance.

## Independent reviews and corrections

- `security55` reproduced a lost turn with the real SQLite writer and a private scheduling barrier. Closing an interrupted child before its sibling's insertion could discard the attached history needed by that sibling after its irreversible claim. `dbtests55` and `rstests55` reproduced four failures each covering either admission order and each side of the claim. Node now withholds detach at the serialized history read and checks admission again on spend. Rust requires evidence of every insertion including the matching receipt when required. An early close expires. Use a new idle edit after settlement. The existing active close after two verified insertions remains available.
- `close_review55` independently passed the corrected runtime. All eight new cases passed in 681 focused TypeScript checks and 107 native checks. This review covered private IPC, renderer isolation, SQLite ownership, supervisor behavior and unchanged capabilities. The implementation owners also passed 203 focused Node tests, 274 default and 285 comparison Rust tests, formatting and Clippy.
- `reviewproof55` found the replay incorrectly assigned attention to two claims without turns. The independent oracle and port tests reproduced the mismatch. The corrected adapters preserve idle in that case and reject a fabricated attention edge. Only the status at fixture index 43 changed. The T55 recording was measured twice. The pinned sidecar matched 55 decisions, 46 independent inputs, 46 malformed inputs and 112 status checks.
- `reviewproof55` passed the corrected proof sources, package restrictions and proposed provenance manifest after checking all 234 live inputs and reconstructing 28 predecessor files and two additional preimages. No historical source pins were changed. The sealed verifier returned all eight historical pins. The lead confirmed discovery of all 62 parity and smoke suites and 840 passing tests.

The first sealed measurement contains 1,580 inputs at `edd220cd0e3c9abd0343263bd5da7c9fac7e80ce4e18f5af7f958c0e29a76a64`. Its replay manifest is `87079d01083deb5a95178a1834737ed2b194c55feb1ac968522551a98c663404`. The preliminary T55 package started before the close and status fixes and cannot verify this candidate.

## First serial run

Two fresh unflagged launches of the first sealed build passed the two orders, separate Stop controls, deliberate clicks and history after Vite reload. Both exited zero, with no change in the profile directory listing or measured digest. An earlier attempt issued the selection before the workspace list loaded and exited cleanly. No credit for that attempt.

The first twelve serial steps passed, including the 723 main, 640 renderer and 1,124 script checks, the native suites and staging. Rust Anything refused the first T55 package despite 55 matching records. Its isolated build lacked the Rust test module. The custom build script and computed include path also violated the tool’s runtime check. This run stopped, restored ordinary staging and preserved its original manifest. The proof needs the standard build script, the complete test module and a literal helper include verified byte for byte against fresh extractions.

## Corrected proof and candidate

The standard bridge script now builds the port. Its source uses a literal include. The runner checks the checked-in helper file against all four functions freshly extracted from the live shell and writes those extracted bytes to the isolated build alongside the test module. Added equality and corruption tests. `reviewproof55` checked the five-file change, all 235 live hashes and the new aggregate digest. Other replay pins and the application runtime are unchanged. A private mirror passed before sealing.

The candidate measures 1,581 inputs at SHA-256 `dd7f9309d74256508bcf2fb288d8cf090697005e3e05e2f2ab96bd257a2fe139`. Its manifest is `2db225ada15c77d35d79b041ca957f62ca3f0bde61c7343b9e5eede25c1dd464`. Two new ordinary launches on this measurement repeated Alpha then Bravo and the reverse. Each showed drafts before distinct first clicks, both Stop controls and separate completed histories after full Vite reload. Both returned zero with unchanged launch root listings. Evidence is in `.smoke/t55/final-walk/`.

The serial run restarted from step one. Format, ESLint, typechecks, inventory, the five standalone tests, 723 main, 640 renderer and 1,128 script tests, default and comparison Rust suites, formatting and Clippy passed. T55 produced byte-identical receipts with SHA-256 `1841de11d0e6e2f513287fb1151f8952c02e88eba1daa3c315199122bb777135`. All 55 cases, 200 fresh and 100 perturbed cases, 46 independent and 46 malformed examples and 94 ordered frames passed. Zero differences and all 28 mutation families detected. Each of T49–54 matched its entry receipt byte for byte. The older replay commands also passed.

Step 53 passed 47 unique native cases with 29 paired fault and recovery markers. Log SHA-256 `2412fb2f27d26e6a6800ccb67c27741a865447345d241c4c8bc2cb792ce5c731`. The cases include both orders, overlap, crossed insertion, double claim without insertion, owner-specific lost receipts, cancellation and completion, targeted Stop and Force, explicit Resume, active close and replacement, reload, revocation, shutdown and private database and WAL checks.

## December 20 T52 interruptions

The corrected run passed steps 1–55. This includes the T54 and T53 packages after the T55 native proof. On December 20, 2026, two attempts at the required T52 package ended with status 1 on unchanged inputs.

| Attempt | Observation |
| --- | --- |
| Serial step 56, 20:16–20:19 PST | The replacement reached a partial reply, then `T52-proof:replaced:replace:252` and `tauri-comparison-shutdown`. Stdout SHA-256 `ff04221334c9ee2659cdf598501142e636605bc35a6e6afb9302c3c29ecb9351`. |
| Same command in isolation, 20:19–20:20 PST | `T52-ready:252` before the first conversation. Log SHA-256 `5d1a546f9112e3bd8f85ff29728c3b0a7484c4ddaa9a97994560a5148659e5a3`. |

The macOS power log shows the display turned off at 20:18:47 PST. The console was locked at 20:21. The driver will not certify a hidden document. Code 252 records a timeout without identifying the last poll condition. The lock prevented a visible retry at the time. These logs alone cannot establish the cause of the first timeout. The plan stops unchanged retries after two failures. No owned launch remained, ordinary Node 22.12.0 arm64 ABI 127 staging was restored after each failure and the measurement and protected pins rechecked.

## December 21 T52 verification on the Mac mini

After the user unlocked the desktop, the lead ran the unchanged native command under `/usr/bin/caffeinate -di` and restarted the complete serial gate on the same 1,581 inputs. Both T52 runs passed all 34 cases and 19 crash and recovery pairs. The standalone log has SHA-256 `18975e828b22a3d5c3652e37c139be5aac5e05d1d6be66cd6b92b69447167edd`. The step 56 stdout has SHA-256 `3da7617b85ee85f12589fd2be00c21ab1c2bfb93ff7f2dc951a50a913faf6f93`. The diagnostic logger matches individual output chunks, so the count of intermediate lines varies. The required native assertions and success conditions were unchanged.

Serial run three passed steps 1–67. The T55 receipts matched the previous digest and the historical T49–54 receipts matched entry. The new step 53 native run again passed all 47 cases and 29 recovery pairs. Its stdout SHA-256 is `88d5df806c0545caf59b383aafbb4609eeabc4d01b86a455ea0a10ead3d9dd02`.

### Project-folder readiness

Step 68, `node scripts/tauri-dev-shell-project-folder-smoke.mjs`, exited 1 at 08:20:04 PST. The first lifecycle window timed out with `T39-ready:252`. Stdout SHA-256 is `8c7b4a472faee79fefe4a6b10f5c78c3a04e166705510d53eeab7410bb6bb4d4`. The display remained awake, but macOS reported a locked session immediately after the failure. That observation cannot establish the precise last poll condition. No timeout, visibility predicate, security setting or success condition was changed. Ordinary staging was restored with Node 22.12.0 arm64 ABI 127.

While the desktop was locked, the route inventory, build and full repository gate passed separately. There were 5,776 passing tests. The three skips were one Windows-only PTY case and two opt-in Yarn project tests. The advisory audit reported 30 moderate, 16 high and seven critical findings. No dependencies were changed. These separate runs do not replace the final serial steps.

Independent verifier `technical55` reproduced both source measurements, the rollback inventory, 13 protected hashes, the T09 baseline, 235 live proof hashes, predecessor reconstruction, T55 receipt and historical receipt matches. The independent T55 replay matched both receipts byte for byte with 55 matches and zero differences. All eight independent corruptions were rejected. The verifier reran formatting, lint, dispatch isolation, route inventory, diff checks and five standalone Rust tests. The verifier also reviewed both ordinary launch records and the complete native phase and recovery counts without relaunching the GUI. Interim verdict **INCOMPLETE** pending steps 68–82 and final technical review.

## December 21 continuation on the same source

The user unlocked the Mac mini. The lead rechecked the branch, measurement, protected pins, previous command sequence, exit codes and hashes of prior evidence before continuing. These are consecutive verified portions of one planned sequence with two interruptions on December 21. The private evidence preserves both failures.

Steps 68–77 passed. The unchanged project-folder package passed all lifecycle cases, six crash windows, storage checks, recovery and cleanup. Its new stdout SHA-256 is `b2a1467422aad635029ae60589f223424f3b8e41054288f173d396ec17337499`. Offline chat passed both corruption controls, four crash windows, Stop, reload, revocation and shutdown. The offline GitHub package detected the fault and verified restart and cleanup. The development shell, workspace, project and both settings checks passed, followed by ordinary staging.

The first step 78 stopped before desktop observations with a Rust evidence failure. The T33 staging replay at step 51 differed from the strict receipt only in Apple Git version. The runner uses `/usr/bin/git` with a restricted environment. Command Line Tools supplied 2.39.5. The existing strict comparison requires 2.50.1. With explicit authorization, macOS temporarily selected `/Applications/Xcode.app/Contents/Developer` for the strict comparison. After it passed, the lead restored `/Library/Developer/CommandLineTools` and checked both the path and Git 2.39.5 before step 79. Neither the runner nor its receipt was edited.

| Comparison | Results | Private JSON SHA-256 |
| --- | --- | --- |
| Normal, step 77 | 19 unchanged, one known gap, zero regressions | `e1a15c99cb9f6f0d6ea930ad901c5ff737ecc3a38d2e55c325228e8296359bcc` |
| With Rust, step 78 | 19 unchanged, one known gap, zero regressions | `370470eaff95ccd74b7af9c5b4aea53b27d0a585baaf31516292b18fd86a572e` |

All 20 ordered observations match the original baseline in both modes. The only partial outcome is the deferred Browser control at `clean.toolbar`. Both receipts confirm offline execution, simultaneous readiness and cleanup. The separate strict Rust receipt passed with 44 matches and 58 Git cases. The [independent code review](tauri-55-offline-concurrent-fork-first-sends-and-independent-seed-consumption-review.md) passed without open findings.

## Final validation on December 21

All 82 commands completed successfully on the same source after the documented resumptions. The owner-only archive includes the original failures, successful exit codes, private package logs and comparison reports. The route inventory, build, full repository gate and `git diff --check` passed at steps 79–82. The final suite passed 5,776 tests with the same three skips. The non-blocking dependency audit still reported 53 findings, including seven critical and 16 high. This phase did not remediate dependencies. The gate restored the default arm64 sidecar and the protected hashes remained unchanged.

`src/main/tauri/devShellOrdinaryForkFirstPairSqlite.test.ts` verifies both claims can commit before insertion and B can insert before A. `src/renderer/features/chat/ChatPanel.ordinaryForkFirstPair.test.tsx` rejects a restored sibling seed after settlement. The native case names below are taken from step 53 in run three. Fault and recovery markers were paired for all 29 crash cases.

```text
crossed revoke ab ba reverse
replace reordered delayed together stop-a
stop-b force-a force-b close-a close-b
late reload stream overtake double-claim
a-lost a-claim-before a-claim-during a-claim-after a-admit-before
a-admit-during a-admit-after a-capture-before a-capture-during a-capture-after
a-finish-before a-finish-during a-finish-after b-lost b-claim-before
b-claim-during b-claim-after b-admit-before b-admit-during b-admit-after
b-capture-before b-capture-during b-capture-after b-finish-before b-finish-during
b-finish-after shutdown
```

The ordinary walkthrough shows overlap and independent histories. Precise crash timing and durable storage observations rely on the private package. The desktop comparison covers one chat and cannot establish dual admission on its own.

Independent verifier `technical55` issued a technical **PASS** after checking the resumed sequence, candidate and comparisons. The audit findings remain advisory. This repository gate has no standalone secrets check.

## Human security decision

On December 21, 2026, after the technical PASS, **Sebastian Romero approved** candidate `dd7f9309d74256508bcf2fb288d8cf090697005e3e05e2f2ab96bd257a2fe139` for two distinct pending forks to execute their first Sends concurrently in either order. Each child may irreversibly consume its own seed once. The approval applies only to launcher-owned disposable offline Development. The two-job and eight-tab limits, distinct sessions, synthetic execution, supervised Node sidecar, Node-owned SQLite and minimal native capabilities remain in force. Production Tauri remains **NO-GO**.

## Changes and rollback

The change inventory is in the owner-only `spikes/tauri-dev-shell/.smoke/t55/verification/` directory alongside the serial runs, receipts, checksums and retry evidence. The main changes cover the Node stream and store, new fork-pair helpers, Rust ledger, private transport and existing chat hook. Tests include the Electron reference, SQLite, native ledger, transport and panel cases. The standalone replay, package drivers, provenance chain and Vitest registration cover verification. The shell README, two nested guidance files and route notes describe the scope. No Electron runtime, schema, preload, shared contract, dependency update, production shell or capability change.

Stop any owned development process before rollback. Verify the T54 preimage archive against its file hashes. For each path in the private change inventory, compare the current bytes to its candidate hash. Restore only unchanged modifications from the entry archive and remove only unchanged T55 additions. Preserve unrelated edits and the three entry documents. Never restore a consumed seed or reuse a profile. Reproduce the T54 measurement, denial, historical receipts, packages and comparisons before accepting rollback.
