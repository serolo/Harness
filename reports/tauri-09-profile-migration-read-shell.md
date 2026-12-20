# Tauri 09 profile migration and imported read-shell evidence

## Decision

Production Tauri remains **NO-GO**. This phase adds a dry-run-first isolated profile migration and
an exact four-route imported read mode to the disposable development shell. No production
`src-tauri/**`, shared/preload contract, or Tauri capability was added.

## Evidence status

| Proof | Status |
| --- | --- |
| Reviewed Tauri 01–08 baseline commit and named Tauri 08 approval | PASS |
| Dry-run/source immutability and WAL-aware candidate backup | PASS |
| Candidate-only existing migrations/newer-schema refusal | PASS |
| Inactive settings/root preference and forbidden-artifact exclusion | PASS |
| Credential ciphertext never read/copied; integrations require reauthentication | PASS |
| Immutable generation plus atomic current-pointer update and rollback | PASS |
| Owner-exclusive recovery after abrupt migration interruption | PASS, seven process-kill and retry cases |
| Dynamic four-route read model and path redaction | PASS |
| Node imported-mode command/stream denial | PASS |
| Rust private mode query and imported-mode route/stream denial | PASS |
| Existing synthetic lifecycle smoke | PASS on macOS arm64 |
| Deterministic imported two-launch native fixture smoke | PASS on macOS arm64 |
| Independent heightened-scrutiny code review | PASS for fixture-backed scope, including recovery |
| Independent implementation verification | PASS for fixture-backed scope |
| Tauri 09 phase gate | PASS with both native smokes and 24 Rust tests |
| Final focused TypeScript regression run | PASS, 197 tests |
| Harness regression gate | PASS, 2,867 tests in the full run, followed by focused validation of the final recovery and smoke changes |
| Named Tauri 09 heightened-scrutiny human review | APPROVED by Sebastian Romero on 2026-11-25 |
| Real Electron-profile dry-run and isolated apply | PASS, schema 27, 5 project records and 92 workspace records |
| Real imported profile two-launch and idempotence check | PASS, both launches returned 4 active projects and 15 non-archived workspaces under those projects |

Reports and markers are restricted to versions, counts, booleans, and categories. The live
rehearsal must not run until automated gates, independent review/verifier, and named Tauri 09 human
approval are complete.

The native fixture displayed two projects and three workspaces through four read routes across
two app launches with one forced sidecar restart. It checked the source file set and bytes before
and after migration, destination stability through runtime reads, path projection, route denial,
rollback and shutdown cleanup.

The approved real rehearsal used the fixed macOS Electron source and isolated Tauri destination.
The dry-run returned ready and apply published a schema-27 copy with 5 project records and 92
workspace records. Two integration references require reauthentication. Both launches selected
an already-read workspace through the renderer, verified all four read routes and denial of
unsupported operations, shut down cleanly and released their owner marker. The active pointer
and copied database stayed byte-identical across both launches. Reapply returned `unchanged` and
retained the same active generation. The copied profile remains available for development use.

Recovery quarantines recognized destination artifacts and preserves the generations referenced by
the current and rollback pointers. A hard kill can leave an owner-private database snapshot in
OS temporary storage. Destination recovery leaves external scratch untouched.
