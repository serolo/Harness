# Tauri 19 implementation report — offline Knowledge Search

[Plan](../plans/tauri-19-offline-knowledge-search-plan.md) · [Run instructions](../spikes/tauri-dev-shell/README.md#offline-knowledge-search-on-apple-silicon) · [Route matrix](../docs/tauri-route-parity.md#tauri-19-offline-knowledge-search)

**Tauri 19 is complete for disposable profiles only. Production Tauri remains NO-GO.**
This proof covers a disposable native Apple silicon macOS
development shell with three authored pages. Electron remains authoritative. No production root
`src-tauri`, live data, remote services or credential access were added.

## Orchestration and completed work

The implementation used a sequential TypeScript baseline followed by separate work on the
bridge, launcher, broker and renderer. Independent agents authored the reference cases,
reviewed the changes and checked the evidence. The environment supported subagents.

| Task                       | Owner                                                          | Evidence                                                                                                                                                                                                                      |
| -------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Capture Basic behavior  | Primary implementer and independent test author `oracle_tests` | Two service checks passed before extraction. The same service still enumerates canonical pages sequentially, preserves the early return and QMD fallback, and shares the actual match and snippet helpers with the reference. |
| 2. Compare the Rust kernel | Primary implementer and `oracle_tests`                         | The initial 18 cases were recorded before the Rust port. A review regression extended the final recording to 19. The separate valid cases and deliberate fault never enter that recording.                                    |
| 3. Restrict the read path  | Primary implementer, `shell_boundary` and `oracle_tests`       | The launcher, authenticated bootstrap, live main window, seeded project, Settings snapshot, manifest membership, result checks, native resource and private counters are all enforced.                                        |
| 4. Exercise the real panel | `panel`, `shell_boundary` and primary implementer              | Browser, ranked snippets, open-page, result limit, empty, rapid edits, visible failure, restart and cleanup were exercised. The UI skips writes, initialization, mutation events, history and proposals.                      |
| Automated security review  | `boundary_review`                                              | Passed after the two fixes below. No remaining blocking code findings.                                                                                                                                                        |
| Independent verification   | `verification`                                                 | Independent parity and both packaged scenarios passed. Another 188 focused tests and the dispatch isolation gate passed.                                                                                                      |

## Parity evidence

The proof used the [Rust Anything v6.1.0 release](https://github.com/erkamyaman/rust-anything/releases/tag/v6.1.0)
at revision `489969b887e6b9d2fa78944a19869a4f7675db2a`, rustc and Cargo 1.100.0, Node
22.12.0, ICU 76.1, locale en-US, seed 19. It regenerated the N-API bridge in a private minimal
source copy with a scrubbed environment. The checked-in binding retains only the string entry
point. One JSON batch contains bounded numeric arrays of UTF-16 units. Rust Anything and the
app use the same Rust entry point, core, manifest, build script and dependency lock. The app
loads the binding directly through the pinned descriptor. No generic binary wire, alternative
allocator or TypeScript fallback is shipped.

| Measurement                                | Observed                                                                                                 |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Rust Anything record, build, diff and gate | 19/19 recorded, 100 fresh and 50 perturbed, zero mismatches, accepted exceptions or dropped cases        |
| Independent valid held-out inputs          | 32/32 matched exactly, including order, score and snippet units                                          |
| Scratch negative control                   | Doubling score increments produced 15 mismatches and a failed diff. Original recording digest unchanged. |
| Two-file source fingerprint                | `dc5befbf54f1f992`                                                                                       |
| Prepared fixture SHA-256                   | `10700671d499fdc23a11f70e5aed13c217cf3b5562da3929852d9cebb24073a2`                                       |
| Recording SHA-256                          | `a408a3081beb256404b9713693b1279e65e8d8e823ca43cb73688197662c0d99`                                       |
| Addon Cargo.lock SHA-256                   | `1d4ccaf5a560c2c6842f2d00a17d2cc7d93fd4d120e6615523418c61bf48f9f3`                                       |
| Verified stage addon SHA-256               | `86abef66c5a9ba9e58fb156bf004c6eaaa0844e732e51d825b398aa6378abe0f`                                       |

The first held-out run caught six numeric decoding differences. The Rust decoder now checks
the value as a JavaScript integer even when its JSON spelling contains a decimal point.
The review also identified that Unicode lowercasing can produce 256 two-unit terms from a
512-unit input. A regression reproduced the old rejection before the correction in the
reference, Rust kernel and broker. The second review finding concerned swapping a file
between digest verification and loading. Both the stage probe and runtime now load the
verified descriptor on Darwin. Cache admission compares the loader digest and the independent
stage copy of the manifest.

## Validation

| Gate                                                               | Result                                                                                                                                                                                              |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Knowledge service, reference and gateway                           | PASS, 52 tests                                                                                                                                                                                      |
| Launcher, stage, authenticated sidecar and Knowledge authority     | PASS, 76 tests                                                                                                                                                                                      |
| TasksPanel, SettingsPanel and Tauri transport                      | PASS, 195 tests                                                                                                                                                                                     |
| Tauri renderer and sidecar type checks                             | PASS                                                                                                                                                                                                |
| Development shell Cargo fmt, Clippy with warnings denied and tests | PASS, 52 tests                                                                                                                                                                                      |
| `npm run tauri:dev:knowledge:parity`                               | PASS                                                                                                                                                                                                |
| `npm run tauri:dev:knowledge:smoke`                                | PASS, packaged debug app, five validated native searches across one restart. Second run omitted the addon in a private copy and displayed the typed failure.                                        |
| `npm run tauri:dev:settings:behavior:smoke`                        | PASS, sound preview, retention, restore, registered Settings and interruption cleanup.                                                                                                              |
| `npm run tauri:dev:smoke`                                          | PASS, default Vite development entry point, 22 routes and one restart. Default stage contained no Knowledge addon.                                                                                  |
| `bash ci/harness-gates.sh`                                         | PASS, all blocking checks including 3,065 tests in 268 files and Electron build. The advisory npm audit reported 30 moderate, 16 high and 7 critical findings. No dependency upgrades were applied. |

The network policy denies outbound connections to the supervised Node process in the packaged
proof. Each generation must observe the policy denial before consuming its bootstrap. The
WebView retains the existing CSP. The launcher checked the source profile, repository and
worktree digests, observed process exits and fixture removal. Rust compared the corpus digest
to the embedded manifest and stripped private receipts before returning the frozen DTOs.
The smoke does not measure performance, run on Intel or exercise a production wiki.

The independent verifier sampled the private source, repository and worktrees 52 times in the
positive run and 25 times in the missing-addon run. All were stable. No session roots remained.
The packaged arm64 addon and loader hashes matched the staged copies.

## Implementation passes and deviations

The first pass established the reference, port, launch boundary and packaged proof. A bounded
second pass covered the Unicode and descriptor corrections, reran parity and packaging,
then ran independent verification and the default-shell regressions. The first synthetic
recording and a byte-identical reproduction of the final recording were retained locally in
the ignored spike cache. The generated working directories are disposable. Rust Anything runs
only during verification. The reviewed binding drops unused generated interfaces and uses
the system allocator. The normal launch path needs neither the verification CLI nor an
additional native build.

## Files changed

- Added `src/main/knowledge/basicSearch.ts`, `basicSearchReplay.ts` and `basicSearch.test.ts`.
  Updated `index.ts` at the stop-word definition and Basic branch, `index.test.ts` and `AGENTS.md`.
- Added `src/main/tauri/devShellKnowledge.ts`, `devShellKnowledgePages.json` and
  `devShellKnowledge.test.ts`. Updated `devShellSidecar.ts` and its tests at bootstrap,
  session setup and command dispatch. Included the JSON manifest in `tsconfig.main.json`.
- Added the locked `spikes/tauri-dev-shell/knowledge-search-rs/` crate, bridge metadata, loader
  and fixtures. Added `src-tauri/src/knowledge.rs` and `knowledge_smoke.js` inside the spike.
  Updated `broker.rs`, `supervisor.rs`, `lib.rs` and the shared grant check in `fixture_runs.rs`.
- Updated the spike's `src/transport.ts` and tests, renderer `ipc/transport.ts`, `app/AppLayout.tsx`,
  `features/tasks/TasksPanel.tsx` and `features/settings/SettingsPanel.tsx` with their focused tests.
- Added `scripts/tauri-dev-shell-knowledge-{parity,smoke}.mjs`, registered both commands in
  `package.json` and updated the launcher, stage, related tests and packaged build helper.
  Updated the spike README, its AGENTS agreement and `docs/tauri-route-parity.md`.

## Acceptance and review

- [x] Exact recorded and held-out replay and negative control.
- [x] Packaged offline search, projection, restart, missing-addon failure and cleanup.
- [x] No change to frozen shared contracts, preload, Electron IPC, gateway, schema or Tauri capabilities.
- [x] Independent packaged verification and all regression gates recorded.
- [x] Sebastian Romero approved the Tauri 19 security boundary on December 16, 2026, for
      disposable profiles only. The approval covers IPC, synthetic fixtures, native addon
      loading, smoke processes and development packaging for offline Knowledge Search.
      Live profiles and production deployment remain outside this approval.

The worktree contains earlier migration changes. No unrelated changes were staged or reverted.
Rollback is to omit `--fixture-knowledge` and restage normally. There is no data migration.
