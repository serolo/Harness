# Tauri 56 implementation report — Read-only combined uncommitted diff review

[Plan](../plans/tauri-56-read-only-combined-uncommitted-diff-review-in-development-plan.md) · **Technical PASS and human security approval for disposable Development** · Production Tauri **NO-GO**

The corrected candidate is `191ca1be79ae11f0dae1efe887f611f1c833d1398329d977d8bb99502a70ce51`. Local code review and both comparisons passed on these inputs. Earlier full runs used different inputs.

## Entry and design decision

On December 21, 2026 the lead verified `codex/tauri-54-migration` at `245bd197631a08e729494a1cc2e70b1ae2639090`. Entry matched 1,581 inputs and SHA-256 `dd7f9309d74256508bcf2fb288d8cf090697005e3e05e2f2ab96bd257a2fe139`. The scenario catalog, baseline and protected pins matched. A new owner-only archive verified 2,152 preimages, including the untracked plan and both local setup documents.

The build, repository gate, pinned Node staging and all ten requested Rust Anything replays passed before any code or tests changed. T31–33 and T49–55 each matched the T55 checkpoint receipts byte for byte. The T55 receipt was `1841de11d0e6e2f513287fb1151f8952c02e88eba1daa3c315199122bb777135`. The gate passed 5,776 tests with the Windows PTY case and two opt-in Yarn tests skipped. The dependency audit reported 53 advisory findings including 7 critical and 16 high.

Independent security reviewer `design56` recorded **GO for design** on the entry digest. Implementation started after the lead rechecked every entry receipt. Parallel subagents are used because TeamCreate was unavailable.

- Ordinary Development stays limited to a clean README or the exact T35 comparison append. Private combined-only checkouts keep the original README. Fixed recipes cover staged, unstaged, partial, overlapping, canceled, deleted or renamed `alpha.txt`, a second unstaged `bravo.txt`, rename destination `renamed.txt`, a staged or untracked `new.txt` including empty untracked text and denied binary or malformed `binary.bin`. Unsafe and oversized inputs are refusal probes.
- Rust and Node must independently deny legacy rights for richer recipes. Preserve pre-terminal capture, exact marker and registration ownership, descriptor checks, all resource budgets, separate list and preview authority, delivery-time revocation checks and source pins. Never run Git for a combined review request. Keep fault controls private.

## Acceptance

- [x] Entry gate and independent security design decision
- [x] Executable Electron reference and red regression controls
- [x] Runtime changes and focused verification
- [x] Private package, walkthrough, historical proofs, comparisons and full gate on the corrected candidate
- [x] Independent technical verification and local code review
- [x] Separate named human security approval by Sebastian Romero

## Reference and controls before runtime edits

Test author `electron56` ran 19 new registered Electron cases. All 85 tests in the four required suites passed. Two partial edits produced two hunks. A staged edit undone in the working tree produced a status count of one with zero combined rows. An edited rename kept the source path. Electron returned a 65,537-byte preview and decoded invalid UTF-8. T56 must refuse both.

Test authors `backtests56` and `fronttests56` recorded 10 Node failures on unsupported requests, two missing Rust routes, 11 unsupported transport cases and seven missing panel cases. The six exclusion controls passed.

## Integration and interim checks

| Owner | Work | First evidence |
| --- | --- | --- |
| node56, electron56 | Launcher, Node projection, ownership and capture limits | 172 tests across the launcher, shell, inventory and two review suites. All 16 checkouts matched the registered Electron oracle for admitted results. |
| native56, backtests56 | Rust broker, supervisor and membership checks | 13 workspace and three initial Combined cases. Expanded to 14 Combined checks in both feature modes. |
| ui56, fronttests56 | Transport and restricted renderer | 364 boundary tests and 363 panel and transport tests. Development typecheck passed. Counts overlap. |
| Lead | Test discovery, documentation, route inventory | Only the query and file query scope changed. Menu remains fixture-only. Inventory SHA-256 `3bf81e775cc15ceeae3e657fb9876742c0b0237b2ca7d3c3797b2313e371a80b`. |
| prov56, smoke56, proof_tests | Historical proof, private package and independent controls | Initial isolated reconstruction returned eight pins. Final results follow below. |

The 16 KiB marker limits ordinary replies before the larger response ceiling. Tests check the reserved ceiling separately and exercise escaped frames at 1 MiB and one byte over. Private instrumented runs receive no comparison credit.

### Findings before sealing

The first private package built and stopped on the clean phase. No scenario received credit. Two negative receipt tests exposed acceptance of a fifth field and a changed feed during overlapping jobs.

The first independent runtime review by `runtime_review` returned **FAIL**. It required exit notification for an already displayed result, descriptor checks against the original manifest before reading and positive identification of an ordinary checkout before granting legacy access. Five sidecar retirement controls failed before corrective changes.

Test author `ownership_tests` reproduced three additional failures, including two reads on an identity mismatch. `reader_fix` bound reads to the original file and parent and required README-only membership for checkout settings. `exit_fix` separated the displayed list from file authority and sent an exit notification on the matching existing feed. The reviewer passed those three fixes. Wider tests then caught a regression in checkout-free settings. The original two-directory settings fixture with independent store pins and empty index and patch retains only its historical access. Review stays closed. All 143 settings, folder and sidecar tests passed on rerun.

The lead reran Tasks 3–5 after that correction. All 167 capture and workspace tests, 13 workspace and 14 Combined native tests, 373 boundary tests and 369 renderer and transport tests passed. Route inventory validation passed and the arm64 Node 22.12.0 ABI 127 stage was restored.

The first trial had loaded the private coordinator before instrumentation. A fresh scratch import reproduced the two-argument function and confirmed the required three arguments after correction. The revised package adds an idle crash after preview to the original 23 phases. `package_review` identified early click acknowledgement, stale-list refusal during held jobs, exact line comparison and recorded errors while hidden as outstanding proof requirements. Twelve additional controls reproduced these issues.

The reviewer passed the four corrections. Subsequent trials exposed three distinct driver assumptions. Trial 2 stopped at staged text because Monaco folded unchanged lines. Trial 3 reached the partially staged Unified view, where the full renderer retains the original line-number gutter. Trial 4 passed 20 cases and stopped on a missing ready mark in the replacement document. Each received a failing regression first. The driver now unfolds through the visible control, reads lines in screen order, checks the two deletion zones and gutter geometry, then requires a fresh ready mark and a changed feed after reload. All 34 driver tests passed. No changes to renderer behavior or timeouts were needed.

Trial 5 completed all 24 phases with private cleanup before sealing. Its output hash is `47b77858dcc940a3b4141ce6e0da0a6db95faf67684a0a6de7916beaa406d7ae`. Final candidate evidence is required separately.

## First sealed candidate, superseded

Independent reviewer `proof_review` held the first proposal because three existing owners were missing. Added the serialized workspace, retained worktree identity and native project registration decisions to the inventory and corruption tests. The reviewer passed proposal `3bb64c0d910d51b5c5c107b05e3f11f081c7570a51212b66350dc526e5df7fa0` after verifying all 295 live inputs, 18 reversals, seven further preimages, eight original pins and 297 independent corruption refusals.

The lead sealed that proposal and measured 1,601 source inputs at `76d460f3440569301701068e616f888e7330ee6adaf9f1e5d1adfc7934b550f1`. The successor manifest SHA-256 is `219640afbe8b371780c46aecd6351795c19f474a529182f65cabee8d2eb82add`. The verifier SHA-256 is `873347364261992e78910847ea6d61c2935754f35b0d40feadd8d0251ab13d8b`. Task 6 passed all 439 tests in 30 suites covering all 28 parity suites, inventory and successor provenance.

The first unflagged walkthrough passed both send orders and independent history after reload. The first serial attempt stopped at step 7. The unchanged registration test used a shared temporary parent whose change time differed across its directory-open checks. Running one Vitest fork for steps 7 and 86 isolates that parent from concurrent test files. The test, its assertions, command arguments and timeouts are unchanged. Step 7 passed all 1,162 tests on restart.

The next attempt passed steps 1–72, including all 24 Combined phases. Step 73 rejected T39's deliberately changed primary README before the dirty case opened. The T56 proof correctly requires the original primary file. The linked Development checkout was clean. The lead retained these results separately, verified ordinary stage restoration and reproduced the divergent README hashes in a disposable copy.

### T39 proof compatibility and replacement candidate

Reviewer `compat_design` gave a separate design GO for the private dirty fixture only. Three regressions failed before correction. The T39 scratch launcher now verifies the one-use manifest, primary identity and contents, original linked README, clean observations and original T35 fields before creating one legacy marker. It grants neither Combined read. Other launches keep their existing evidence. No application or ordinary launcher code changed between candidates.

All 24 Project Folder tests passed, including identical-byte replacement refusal before marker creation. The private T39 native rerun passed the dirty warning, stale checkout, invalid registration, detached HEAD, contention, reload, six crash windows and cleanup. `compat_design` and `proof_review` independently passed proposal `11efba4e37e70a1af885b532ebfd89afb9fd606c1ba1a50ff3cbb60815225fbf`. All 297 live inputs matched, including 18 reverse edits and nine extra preimages. All eight historical pins returned and 299 corruption checks failed closed.

The **replacement candidate** has 1,601 inputs and source SHA-256 `ea2aa944fa832d4de9d3c3cb8eecd4926aa0430afd998ebe7c32f0eff18db9b3`. The manifest SHA-256 is `71ecad24a47fe12e8453a191dd2740469a3e87c0651eb84459b010a759849894` and the verifier SHA-256 is `4c473f7d792622b7efb9fd1b2d7c2fa6d5b1406076b2812377d6badf021e53f8`. Task 6 passed 441 tests across 30 suites. Only the T39 driver, its tests and the additional provenance assertions changed among the live inputs. The lead regenerated the successor seal.

## Replacement candidate verification, superseded after review

Independent verifier `verify56` reproduced the source digest, 297 live inputs, 18 reversals, nine additional preimages, eight historical pins and 299 rejection checks. All 492 tests in 21 suites passed. These covered 85 registered Electron cases and reference checks, 198 Combined checks, 149 settings and sidecar checks and 60 T39 checks. Private evidence index SHA-256 `9f29960199d7d47e7ee2376f5ead5099ffc55fd3e472dccf6a1c43261cf378bc`. This is a subset verdict.

Two fresh unflagged launches showed both pending drafts. In Alpha then Bravo and Bravo then Alpha order, both tabs offered Stop during the overlap. Each retained its own completed reply after a full Vite reload. Both launchers exited zero with no profile roots left in their respective temporary directories. Walkthrough index SHA-256 `5a9b5c604baaa5bf9ff8462febbe4562e457205d86c3cf562706753f1c26e138`.

The serial run passed steps 1–18. Both T55 receipts matched entry. The run was interrupted during the T54 replay at step 19. There was no exit record or receipt for that attempt. The lead rechecked the candidate and protected inputs, preserved the partial attempt and restored the default Node stage. A private 473 MiB parity scratch directory remains in temporary storage. The interrupted process held the original directory descriptor and the parity cleanup protocol prohibits retrying deletion after it closes.

The lead launched a new unflagged profile and selected Development. The user opened Files, selected Combined and reported **No net changes from HEAD.** after Refresh. The PID-scoped helper independently observed the selected tab, HEAD-to-working-tree heading, Read only label, Refresh control and empty result. The helper did not operate those controls. The app exited zero and removed the profile. Evidence index SHA-256 `40278c149d5101fa0d9cd36824ac73b61f46b2f49de013827fe9814a4736bd3e`.

The lead verified steps 1–18 and resumed at 19. T31–33 and T49–55 all reproduced the entry receipts byte for byte. The native Combined package passed on the replacement candidate. Output SHA-256 `aede0ff1f205909491d7757fdae5aa8a867e1453ff3f7ce6f3430704dac9b9ee`.

| Native cases | Result |
| --- | --- |
| clean, changed, staged, unstaged, partial, overlap, canceled, disjoint | PASS. Net rows and selected text matched the reference. The partial case showed the split columns, Unified gutter and both deletion zones, then returned to split. |
| deleted, renamed, renamed-edit, added, untracked, empty, binary, invalid | PASS. The binary and invalid inputs showed refusals without a preview. |
| list-crash, preview-crash, refresh-crash, idle-crash | PASS. Explicit Refresh recovered. A crash after paint cleared the displayed result. |
| reload, checkout | PASS. A replacement document acquired a fresh feed. A revoked checkout did not regain authority. |
| ab, ba | PASS. Both live jobs survived Refresh and the rejected stale preview in each order. |

The package verified all 24 case receipts and private cleanup. These WebView results are separate from the historical comparison. The concurrent proof uses the existing T55 histories and claims. The read-only phases compare independent SQLite copies.

### Serial verification on the replacement candidate

The goal was to show the net change from HEAD to the working tree in the existing Development panel, with no writes. The clean launch and the exact T35 README edit are the ordinary cases. Only the private package chooses richer synthetic states.

| Gate | Evidence |
| --- | --- |
| Rust Anything, development checks and inventory | Five Rust proof tests passed. Format, lint, repository and development typechecks and route verification passed. |
| Focused Electron runs | Steps 5–9 passed 723, 640, 1,168, 214 and 126 tests respectively. Suites overlap. The one-fork schedule was retained for steps 7 and 86. |
| Rust host | Formatting and Clippy passed with warnings denied. Default and workflow-comparison configurations passed 288 and 299 tests respectively. |
| Staging and historical parity | Node 22.12.0 arm64 ABI 127. Both T55 outputs matched each other and entry. All legacy parity and smoke commands through step 81 passed, including the T39 dirty warning and the 47 T55 phases with 29 crash recoveries. |
| Normal comparison | 19 unchanged, one deferred Browser gap at `clean.toolbar`, zero regressions. JSON SHA-256 `b6c2b177d8a58e0a50771b294e641d869f1416f8aa43be2fcb9485f8433c4b68`. |
| Strict comparison | Same 20 ordered results. Rust recorded 44 matches across 58 Git cases. JSON SHA-256 `63801c04b23ab0ad302fff20ee931976c347555908f05cda799dbcc5a72e161e`. |

Both JSON reports matched the source, baseline, catalog and inventory digests, simultaneous readiness, offline execution and cleanup. A supplementary checker expected a numeric failure count. It now requires the actual empty failure array and byte-identical report copies. The original comparison command and reports were unchanged.

The user authorized both macOS prompts. Xcode supplied system Apple Git 2.50.1 for strict comparison. Restoration started immediately afterward and completed after the runner's wait expired. Before step 84 the lead checked all 83 receipts and confirmed Command Line Tools with system Apple Git 2.39.5 and PATH Git 2.50.1. Inventory and build passed.

### Final gate and focused verification

All 89 steps exited zero. The repository gate passed format, lint, typechecking, tests, build, dispatch isolation and dependency verification. Vitest reported **5,969 passed and three skipped** in 453 files. The skips were the Windows-only PTY test and the two Yarn reuse smoke tests that require an opt-in project. The advisory npm audit reported 51 findings (21 moderate, 23 high, seven critical). No dependency versions changed. Gate output SHA-256 `c2db09583308f612fdb9a6033b7592798f46eb2f7b3ef121812bca7a7b1d564c`. Diff whitespace, protected hashes and absence of a root production shell passed. The default Node stage was restored.

After the full gate, `node scripts/vitest-electron.mjs run src/main/tauri/devShellCombinedDiff.test.ts` passed all 13 tests. The case **delivers the exact lazy HEAD preview and keeps both area and Files permissions independent** refused a preview before listing, returned the exact selected result, kept both previous grants usable and observed the original snapshot afterward. The same file verifies that a rejected refresh retires the old preview and that a superseded request cannot deliver bytes even for the same path. Output SHA-256 `b1cb7beb4da37008c9936229569a550a51197df41824a6869fe5035efa7067c1`.

The changes extend the existing private transport and broker with `diff:query` and `diff:fileQuery`. No public IPC contract or migration was required. The renderer uses the existing restricted viewer. The new behavior is documented in the shell and diff working agreements.

The main maintenance risk is keeping the launcher, Node, Rust and transport checks in sync. The independent checks are intentional. A future file shape needs fresh reference cases, refusal tests at each boundary and a new review. Unsupported content remains unavailable. The clean walkthrough by itself cannot demonstrate changed-file behavior. That evidence comes from the separate visible, instrumented WebView runs.

### Independent review of the second candidate

`technical56` independently passed the 1,601-input `ea2aa944…` candidate. The verifier reproduced all 85 Electron reference checks and 24 native receipts, including shutdown, and confirmed ordinary staging, eight historical pins, all 89 steps and both baseline reports. The native trace differed in three diagnostic lines. All required case outcomes matched. Private evidence index SHA-256 `4849beb99ef3acf716aafa4382fdb21c0d98d8f211ece4501817e9450aa9c8dd`.

The [local review](./tauri-56-read-only-combined-uncommitted-diff-review-in-development-review.md) failed on three ownership checks and two missing proof inputs. The lead withheld human sign-off. None of the above results count as a pass for subsequent edits.

## Corrections after local review

Test author `capture_contract` reproduced five reads before refusal using simulated metadata changes and eight successful deliveries when the project or workspace creation time changed before or during a list or preview. Coder `capture_fix` retained the original descriptor chain through recursive capture, checked each path and descriptor around access and compared the second walk to the first before reading. Node opens a directory stream by path. The launcher rechecks the separate descriptors around the stream open and every read. The Combined purpose now requires the existing seed timestamps of 100 and 200 in the serialized workspace checks. Legacy review keeps its existing behavior.

All 13 regressions passed. The coder passed 349 focused cases. The lead's Task 3 rerun passed all 180 cases. Test author `registration_contract` added a Rust read observer and three focused cases. The initial Rust run failed to compile because the new pin API was absent. The separate provenance assertion failed on the missing registration inputs.

Coder `registration_fix` retained the authenticated onboarding checkout membership at launch. Each Combined check compares paths, descriptors, parent identities, directory membership, change times and the original digest. The existing branch check now uses the sealed HEAD bytes on repeat checks. Legacy registration retains its own original-inode restoration policy. The final read check runs on the blocking worker. The async caller still retires a ticket after a failed join.

The first corrected Rust runs passed 9 registration, 14 Combined and 13 workspace tests, plus formatting and Clippy. The lead confirmed both filtered workspace and Combined suites executed, 381 sidecar and transport cases and 369 panel and transport cases passed, and the inventory matched. `local_review56` independently passed all three functional corrections.

## Corrected candidate

The fourth registration seal test, `restoring_original_bytes_allows_registration_but_not_combined_reads`, passed. It observes that the original inode and bytes can be restored for legacy registration. The Combined check still refuses the changed timestamp before reading. All four read-observer tests, filtered Rust and TypeScript checks and Clippy passed after that addition.

Independent reviewer `finalproof56` passed proposal `acf2289e6ecf36e9c8c4929430cd9d83270b3a2b3e3115c627bc53455c7f5c50` before sealing. All 299 live inputs matched, including `registration_seal.rs` and `verified_repository.rs`. The 18 reversals and 12 additional preimages matched the checkpoint. All eight pins returned and 301 corruption cases were denied. Private evidence index SHA-256 `ce2f0b07bc71f2dfad38b3c974cc662f5d43ae17b724b41fd0f00177f00d7546`.

The corrected 1,601 inputs measure **`191ca1be79ae11f0dae1efe887f611f1c833d1398329d977d8bb99502a70ce51`**. The manifest SHA-256 is `1397a5e4cf19b662a65b628e8fd646360bdff05b1162c1319ebaa2ce510ecaf0` and verifier SHA-256 is `2061007a8278284e8ac2fbc727bf3d29944e5344d0051348c218b74d0051bdbc`. Inventory validation and all 443 tests in 30 Task 6 suites passed after sealing.

The approved PID-scoped helper exercised fresh ordinary launches in Alpha then Bravo and Bravo then Alpha order. Both showed independent drafts, overlapping Stop controls and both completed replies after reload. Both launchers exited zero and removed their profiles. Evidence index SHA-256 `3015f9c4b4a3f4a1e9abcdf638f7674414b760b70f5917fc92154bb2d1827c9c`.

On a third fresh `npm run tauri:dev` launch the user opened Files, selected Combined, clicked Refresh and reported **No net changes from HEAD.** The signed helper independently observed the selected tab, HEAD-to-working-tree heading, Read only label, Refresh control and exact result twice. The launcher exited zero and removed its disposable profile before the serial run. Evidence index SHA-256 `9f20d6ec612f26e066d3c6c06d706352eeff606313cc713d1b5b66fe7851dfa8`.

### Corrected candidate serial run

The source stayed at `191ca1be…` across the pause. Steps 1–14 passed five Rust proof cases, static checks, five focused groups (723, 640, 1,168, 222 and 133), 292 default and 303 workflow Rust tests, Clippy and Node staging. The CLI reported Rust Anything 6.1.0 and matched the binary in the checksum-verified release archive. The two T55 outputs matched each other and entry. All eleven T31–33 and T49–55 replay outputs including that repeat matched the original receipts byte for byte.

Step 57 passed the same 24 named cases listed above on this build, with 24 shutdown records and 24 receipt records. Output SHA-256 `00e7fc052372ac215421889bea40585efef9cd7569e2294a51de188ade13fdef`. Step 58 passed 47 T55 phases including 29 crash recoveries, independent claims, active close, revocation and shutdown. Output SHA-256 `ea72f7393785c742698dafaee997f10f5844fae901a9b66fffd4ff4a6f473a12`.

At the user's request the lead paused the parent shell while step 68 finished shutdown. The same process resumed after the timing investigation, source and pin checks, revalidation of entry and walkthrough hashes, and confirmation that no later command had started. It collected exit zero from step 68 and ran step 69. The original command and exit records and all 68 stdout and stderr pairs matched their saved copies. Step 68's recorded wall interval includes the pause.

Steps 69–73 passed the Integrations, Environment, Agents, registration and project-folder packages. The registration recovery proof retained the original selection and identity checks through six crash windows. The T39 package verified the dirty checkout, stale preview, detached HEAD, invalid registration, contention, reload, six crash windows and cleanup.

Steps 74–81 passed ordinary chat, offline GitHub, native smoke, workspace, project, both settings checks and restoring the default arm64 ABI 127 sidecar. Step 82 matched all 20 baseline rows in order, with 19 unchanged, only the Browser gap at `clean.toolbar` and zero regressions. The JSON recorded offline execution, simultaneous readiness and cleanup on the corrected digest. SHA-256 `73b3dbce541e3ed393aae547db8cd2f06d2fe6ecc9f9488c5baa8aacb7b7074b`. The lead saved the command sequence, exit records and checksums through step 82 before the strict toolchain switch.

The comparison runner reached its wait limit before authorization for the second pair of Mac mini toolchain switches. No strict command started for this candidate. The trap restored the default stage, Command Line Tools remained selected and all 82 prior receipts revalidated. The runner's exit 1 at this boundary is separate from the 82 successful command exits.

Reviewer `close56` passed the corrected candidate and recommended a retained-checkout probe. Test author `retained56` ran seven supplemental owner-level cases twice, each time with 305 matching source copies and 49 matching manifest pins. An initial import failed and the first archive assumption was incorrect. Real archive preview replaced the linked Git index with byte-identical contents. The stale preview and Refresh correctly stayed unavailable after restore and a fresh Node generation. An intact-checkout simulation restored the original SQLite row and required an explicit fresh list. The checks used no Rust or WebView instrumentation. Private index SHA-256 `47e1447ecae9b7496fd6aee8206571511d035ac65788cfec57e42a469016b2ad`.

### Independent evidence through step 82

Independent verifier `technical_final56` reproduced the corrected source and proof chain. The four fresh registered Electron suites passed 85 tests including all 19 Combined cases. The separate arm64 run passed all 24 ordered cases and cleanup. The verifier checked required outcomes rather than relying on byte identity of diagnostic logs. Three additional trace lines concerned repaint, file listing and reload readiness. All 7,745 staged paths retained their identities, bytes, modification times and modes. No app, sidecar or private workflow root was left by the rerun.

The verifier's interim index SHA-256 is `90881e4f54c21012f4312e90557b6c171f11f1a87081700ffa4f687936c16a0e`. The lead checked its contents and saved a separate owner-only, Git-ignored recovery index with SHA-256 `560f13b248bdd832e14e1c9d812fbc031d3952face0827c5c4a2d17dc4274bc4`. Keep all prior attempts. Recheck the 82 recorded exits and their hashes, the measured source, protected pins and original stage before proceeding.

### Resumption at step 83

The user authorized the two macOS prompts for this candidate. The lead verified the recovery index, original source digest, protected pins, previous stage restoration, 82 zero exits and saved evidence. After resumption all 138 original pause checksums and all 168 checksums from the second boundary still matched, including the original scheduling prefix. Only the expected step 86 worker setting was appended.

The external supervisor requested Xcode at 17:25:07 PST. System Git reported Apple Git 2.50.1 before the unprivileged strict comparison started at 17:25:26. It exited zero at 17:27:45. The supervisor immediately requested restoration and confirmed Command Line Tools at 17:27:53 with system Git 2.39.5 and PATH Git 2.50.1. The runner checked both versions before step 84.

The strict report matched all 20 baseline rows, source, inventory and catalog. There were 19 unchanged results, the deferred Browser gap at `clean.toolbar` and zero regressions. Rust Anything recorded 44 matches across 58 Git cases. Offline operation, simultaneous readiness and cleanup passed. Report SHA-256 `c11cf4af6031db1abb2b956b7f4a301828992de42054aa2f5643403bfbf8e3ae`. Inventory and build passed.

### Final repository verification on the corrected candidate

All 89 ordered command exits were zero. The final gate passed formatting, lint, typecheck, tests, build, dispatch isolation and dependency verification. Vitest recorded 5,984 passes and three skips in 453 files. The skips were one Windows PTY test and two opt-in Yarn reuse smoke tests. The advisory audit reported 51 dependency findings (21 moderate, 23 high, seven critical). Dependency versions were unchanged. Gate stdout SHA-256 `2ad90ad62631dba667634c429a0f01827198a0ad379d512263f67fbb4529ea08`.

The separate post-gate run of `src/main/tauri/devShellCombinedDiff.test.ts` passed all 21 cases, including **delivers the exact lazy HEAD preview and keeps both area and Files permissions independent** and the eight project and workspace timestamp checks. Output SHA-256 `55ff89d6a91425eb9e08199447d5f7f814fd5477e432b6374abb01a11a6df1d9`.

Steps 87–89 passed whitespace and protected hash checks and confirmed the production root shell was absent. The exit trap restored the default Node 22.12.0 arm64 ABI 127 stage. The lead confirmed no running development app or sidecar, unchanged frozen contracts, unchanged preload, no schema changes and matching candidate inputs. The only differences since sealing were updates to the two T56 reports.

## Final decisions

Independent verifier `technical_final56` recorded **technical PASS** on the 1,601 inputs at `245bd19` with SHA-256 `191ca1be79ae11f0dae1efe887f611f1c833d1398329d977d8bb99502a70ce51`. The verifier confirmed all 89 exits, both sets of saved receipts, the historical proofs, both ordered comparisons, toolchain restoration and cleanup. The lead rechecked all 247 entries in the independent evidence index, SHA-256 `e1230a3b7354913efc1ce27aaff036c57c3335149afe73fb72068440066797f5`. See the [code review](./tauri-56-read-only-combined-uncommitted-diff-review-in-development-review.md) for the four resolved findings.

On December 21, 2026, **Sebastian Romero approved** this exact candidate for launcher-owned disposable Development only. His security decision covers pre-terminal capture, the read-only grants `diff:query` and `diff:fileQuery`, file confinement and revocation on Refresh, checkout replacement and session loss. Browser and Claude in Chrome remain deferred. Production Tauri remains **NO-GO**.

## Files changed

- Launcher and Node changes span `scripts/tauri-dev-shell-workspace-review.mjs` lines 17–504, `devShellWorkspaceReview.ts` lines 10–664 and `devShellSidecar.ts` lines 111–2680. Added the combined capture and projection modules and their tests, a registered Electron test and `src/test/tauriCombinedDiff.ts`.
- In the development shell, changes cover `broker.rs` lines 21–1308, `lib.rs` line 11, `supervisor.rs` lines 27–5695, `workspace_review.rs` lines 12–701 and `transport.ts` lines 2–2030. Added `combined_diff.rs`, `combined_diff_tests.rs`, `combinedDiff.ts` and its transport tests.
- `DisposableWorkspaceReview.tsx` lines 5–225 mounts the new `CombinedDiffReview.tsx` with `useCombinedDiff.ts`. Added panel tests. Updated both adjacent working agreements, shell README, route parity guide, inventory generator and test, inventory report and `vitest.config.ts` lines 71–73.
- Added the private smoke and provenance runners and tests, JS and Rust workflow fragments and successor manifest. Updated the seven T49–55 parity runners and six corresponding test consumers at the verifier boundary. The T55 test independently restores original bytes first.
- Updated `scripts/tauri-dev-shell-project-folder-smoke.mjs` lines 106–196 and its companion test for the legacy dirty checkout. The original T39 assertions and parity inputs remain intact.
- The corrections extend the launcher capture and tests, the Node owner in `devShellWorkspace.ts` lines 696–728 and its Combined caller and tests. Rust changes include `project_registration.rs` lines 31–153, `registration_seal.rs` and the supervisor's Combined checks. The new provenance assertions cover both native registration helpers.

## Heightened scrutiny and rollback

The private IPC, supervisor, checkout reads, launch capture and package proof require named review. Electron implementation, preload, shared contracts, schema, native capabilities, baseline, dependency locks and historical manifests remain unchanged. Roll back only hash-matching candidate edits and additions using the private inventory and verified originals. Archive SHA-256 `831aed179158ffc1b79b257bba4ac3a37a497077354d74838eafbb47d2560db6`. Preserve prior documents, discard disposable sessions, never reinstate spent seeds and revalidate T55 and both comparisons per the plan.
