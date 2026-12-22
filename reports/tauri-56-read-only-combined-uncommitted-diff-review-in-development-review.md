# Review of Tauri 56 read-only combined changes

[Plan](../plans/tauri-56-read-only-combined-uncommitted-diff-review-in-development-plan.md) · [Implementation and evidence](./tauri-56-read-only-combined-uncommitted-diff-review-in-development-implementation-report.md)

## Verdict

**PASS for code quality** on corrected candidate `191ca1be79ae11f0dae1efe887f611f1c833d1398329d977d8bb99502a70ce51`. Reviewer `close56` passed lint, typecheck and all four corrections. The reviewer reproduced 1,601 source inputs, the 299 live hashes, 18 reversals and 12 additional preimages.

Independent verifier `technical_final56` recorded **technical PASS** on the same candidate. The verifier reproduced 85 Electron tests and 24 native cases, checked the T55 recovery evidence and confirmed all 89 exits, both comparisons and cleanup.

The earlier candidate `ea2aa944fa832d4de9d3c3cb8eecd4926aa0430afd998ebe7c32f0eff18db9b3` received **FAIL**. Local reviewer `local_review56` reproduced the measurement and eight historical pins. Lint and typecheck passed. The reviewer identified four unmet requirements despite green functional runs.

## Findings by severity

| Severity | Location on the reviewed version | Finding | Required correction |
| --- | --- | --- | --- |
| Critical | `scripts/tauri-dev-shell-workspace-review.mjs:194–243` | Capture checked the parent again only after descending. | Verify the original parent, file descriptor and path before and after access, including the second capture. |
| Critical | `supervisor.rs:1971–1975` and `registration_seal.rs:55–70` | Recomputing the onboarding digest read live children before comparing membership to the authenticated original. | Check pinned membership and identity before reading. Retain final validation. |
| Critical | `devShellWorkspaceReview.ts:634` and `devShellWorkspace.ts:725–727` | Combined inherited the legacy review exception for project and workspace creation times. | Require both seed creation times before use and delivery without changing legacy review. |
| High | `spikes/tauri-dev-shell/combined-diff-provenance.json:199` | The successor inventory omitted two files that implement native registration decisions. | Measure both helpers, test corruption and independently review the new seal. |

## Corrections

- `local_review56` passed the three functional corrections. Five launcher and eight SQLite regression cases failed before the changes and passed afterward. The Rust observer verifies pre-read refusal for unexpected members or identities. Disk checks run on the blocking worker.
- The reviewer suggested a low-priority test for restored original bytes on the same inode. The test author added it. It passed for both the legacy and Combined checks.
- `finalproof56` independently passed the corrected inventory and all 301 corruption checks. The 299 live files include both native registration helpers. All 30 modified preimages match Git at `245bd19`.
- Low priority, `devShellCombinedDiff.test.ts:464`. The repository test observes refusal while archived. Reviewer `close56` recommended checking the original list again after restore and restart. Test author `retained56` passed seven supplemental owner-level checks twice in an isolated copy. Real archive preview changed the linked index identity. Review stayed revoked after restore and restart. A separate SQLite simulation restored the exact row without touching the checkout. The old selection remained invalid and an explicit fresh list worked. These supplemental tests remain outside the repository.

## Acceptance criteria

- [x] Entry and independent design approval, registered Electron behavior and red controls.
- [x] Launch and request ownership, stale selection refusal, view and recovery evidence on the corrected candidate.
- [x] Historical proofs, baseline, end-to-end verification and technical decision on that same candidate.
- [x] Named human security approval by Sebastian Romero on that same candidate.
- [x] Browser and Claude in Chrome deferred, no production shell or automatic merge. Production Tauri remains **NO-GO**.

## Heightened-scrutiny paths

Review covered launch capture, filesystem identity, private IPC, supervisor lifetime, SQLite ownership, renderer state and package provenance.

**Sebastian Romero approved** candidate `191ca1be79ae11f0dae1efe887f611f1c833d1398329d977d8bb99502a70ce51` on December 21, 2026. The decision is limited to pre-terminal capture and the read-only grants `diff:query` and `diff:fileQuery` in launcher-owned disposable Development, including file confinement and revocation on Refresh, checkout replacement and session loss.
